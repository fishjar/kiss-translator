import { logger } from "../../libs/log";
import { blockTask } from "./tasks";
import { asrFailure } from "./status";
import { ASR_SAMPLE_RATE, ASR_MAX_WAV_BYTES } from "./audioChunks";
import { AsrPcmPipeline } from "./pcmPipeline";
import { AudioDownloadManager } from "./downloadManager";
import { asrCacheSignatures } from "./signatures";
import { normalizeCachedChunk } from "./cacheStore";
import { readAsrCache } from "./cacheRecovery";
import { AsrPauseGate } from "./pause";
import { missingIntervals, coverageProgress } from "./coverage";
import { transcribeAudioChunk } from "./transcribeChunk";
import {
  isLocalAsrService,
  asrChunkDurationSeconds,
  asrSegmentCues,
  asrSupportsTimestamps,
} from "./timing";
import { isSameLang } from "../youtubeCaptionTracks";

const fail = (code) => Object.assign(new Error(code), { code });
const abortError = (signal) =>
  signal?.reason || new DOMException("Cancelled", "AbortError");
function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}
const MAX_REMOTE_CHUNK_SPLIT_DEPTH = 3;
const NON_SPLITTABLE_HTTP_STATUSES = new Set([401, 402, 403, 404, 429]);
const SPLITTABLE_HTTP_STATUSES = new Set([408, 413, 504, 524]);
const LEGACY_HTTP_STATUS_RE =
  /(?:HTTP(?:\s+error!?)?\s*(?:status)?[:\s]*|status[:=\s]+)([1-5]\d{2})\b/i;
const REMOTE_SPLIT_SIZE_OR_TIMEOUT_RE =
  /payload\s+too\s+large|request\s+entity\s+too\s+large|file\s+too\s+large|audio\s+too\s+long|exceed(?:s|ed)?\s+(?:the\s+)?(?:max(?:imum)?\s+)?(?:size|length|duration|limit)|too\s+large|too\s+long|duration\s+limit|size\s+limit|timed?\s*out|timeout/i;
const slots = new Map();
const rank = { failed: 0, recognized: 1, segmented: 2, translated: 3 };
const ranges = (chunks, total) =>
  chunks.map((chunk) => ({
    start: chunk.startSample,
    end: chunk.endOfMedia ? total : chunk.endSample,
  }));
async function exclusiveAsr(videoId, signal, execute) {
  const previous = slots.get(videoId) || Promise.resolve();
  const task = previous
    .catch(() => {})
    .then(() => {
      if (signal.aborted)
        throw signal.reason || new DOMException("Cancelled", "AbortError");
      return execute();
    });
  const finished = task
    .then(
      () => {},
      () => {}
    )
    .finally(() => {
      if (slots.get(videoId) === finished) slots.delete(videoId);
    });
  slots.set(videoId, finished);
  return task;
}

/** A video/audio-track/config-bound session. UI and original CC have no ownership here. */
export class AsrVideoSession {
  constructor({
    identity,
    textIdentity = identity,
    language = identity.sourceLanguage,
    selectedLanguage = "auto",
    retainedAudio,
    cacheMode = "persistent",
    audioLookup,
    restoreText = true,
    audioSessionId,
    audioCacheStatus = "checking",
    deferAudio = false,
    asrService,
    setting,
    bridge,
    cache,
    textProcessor,
    onState = () => {},
    onSubtitles = () => {},
    onTask = () => {},
    targetMs = 0,
    signatures,
    getLimits = async () => ({}),
    getAsrContext,
    recognize = transcribeAudioChunk,
    createDownload = (options) => new AudioDownloadManager(options),
    // Subtitle playback and cache hits do not need the MP4 decoder.
    createDecoder = (callback, signal) => {
      const { IncrementalAacDecoder } = require("./aacDecoder");
      return new IncrementalAacDecoder(callback, signal);
    },
    createPipeline = (...args) => new AsrPcmPipeline(...args),
  }) {
    Object.assign(this, {
      identity,
      textIdentity,
      language,
      selectedLanguage,
      retainedAudio,
      cacheMode,
      audioLookup,
      restoreText,
      audioSessionId,
      audioCacheStatus,
      deferAudio,
      asrService,
      setting,
      bridge,
      cache,
      textProcessor,
      onState,
      onSubtitles,
      onTask,
      signatureInput: signatures,
      getLimits,
      getAsrContext,
      recognize,
      createDownload,
      createDecoder,
      createPipeline,
    });
    this.controller = new AbortController();
    this.signal = this.controller.signal;
    this.textController = new AbortController();
    this.signal.addEventListener("abort", () => this.textController.abort(), {
      once: true,
    });
    this.pauseGate = new AsrPauseGate();
    this.waitUntilRunning = (signal = this.signal) =>
      this.pauseGate.wait(signal);
    this.audioController = new AbortController();
    this.signal.addEventListener("abort", () => this.audioController.abort(), {
      once: true,
    });
    this.total = Math.round(identity.durationMs * 16);
    this.target = Math.min(
      this.total - 1,
      Math.max(0, Math.round(targetMs * 16))
    );
    this.blocks = new Map();
    this.streamingSubtitles = new Map();
    this.chunkIndex = new Map();
    this.mediaWaiters = new Set();
    this.postFailures = new Set();
    this.recognitionRetries = new Set();
    this.postRetries = new Set();
    this.writes = Promise.resolve();
    this.cacheFailed = audioLookup === false;
    this.promptUnsupported = false;
    this.asrContextPromise = null;
    this.asrContextData = null;
    this.state = { phase: "restoring", audio: { phase: "missing" } };
  }
  async resolveAsrPrompt(chunk, signal) {
    if (signal?.aborted) throw abortError(signal);
    if (this.promptUnsupported) return "";
    if (this.getAsrContext && !this.asrContextData) {
      if (!this.asrContextPromise) {
        const pending = Promise.resolve()
          .then(() => this.getAsrContext(signal))
          .then((data) => {
            if (signal?.aborted) {
              if (this.asrContextPromise === pending) {
                this.asrContextPromise = null;
              }
              return null;
            }
            if (data && typeof data === "object") {
              this.asrContextData = data;
              if (data.summary)
                this.textProcessor?.setContextSummary?.(data.summary);
            }
            return this.asrContextData;
          })
          .catch((err) => {
            if (this.asrContextPromise === pending) {
              this.asrContextPromise = null;
            }
            if (err?.name === "AbortError") throw err;
            return null;
          });
        this.asrContextPromise = pending;
      }
      const pending = this.asrContextPromise;
      try {
        await raceWithAbort(pending, signal);
      } catch (err) {
        if (err?.name === "AbortError" && this.asrContextPromise === pending) {
          this.asrContextPromise = null;
        }
        throw err;
      }
    }
    const parts = [];
    const basePrompt =
      typeof this.asrContextData?.basePrompt === "string"
        ? this.asrContextData.basePrompt.trim()
        : "";
    if (basePrompt) parts.push(basePrompt);
    let previousBlock;
    for (const block of this.blocks.values()) {
      if (
        block.stage !== "failed" &&
        !block.silent &&
        block.segments?.length &&
        block.endSample <= chunk.startSample &&
        (!previousBlock || block.endSample > previousBlock.endSample)
      ) {
        previousBlock = block;
      }
    }
    if (previousBlock) {
      const prevText = previousBlock.segments
        .map((seg) => seg.text?.trim())
        .filter(Boolean)
        .join(" ")
        .trim();
      if (prevText) {
        parts.push(`Previous transcript: ${prevText.slice(-300).trim()}`);
      }
    }
    return parts.join("\n").trim();
  }
  shouldSplitRemoteChunkOnError(cause, chunk) {
    if (isLocalAsrService(this.asrService)) return false;
    if (cause?.name === "AbortError") return false;
    const minSplitSamples = 10 * ASR_SAMPLE_RATE;
    if (chunk.endSample - chunk.startSample <= minSplitSamples) return false;
    const existing = this.chunkIndex.get(chunk.startSample);
    const splitDepth = existing?.splitDepth ?? chunk.splitDepth ?? 0;
    if (splitDepth >= MAX_REMOTE_CHUNK_SPLIT_DEPTH) return false;
    const code = cause?.code || "";
    if (
      [
        "ASR_PAUSED",
        "AUDIO_CACHE_MISSING",
        "AUDIO_SESSION_MISSING",
        "AUDIO_DECODE_FAILED",
        "CAPABILITY_UNSUPPORTED",
        "SERVICE_UNAVAILABLE",
        "HOST_STARTUP_FAILED",
        "HOST_UNAVAILABLE",
        "HOST_CLOSED",
        "LANGUAGE_DETECTION_UNAVAILABLE",
        "UNSUPPORTED_LANGUAGE",
      ].includes(code)
    )
      return false;
    const rawStatus = cause?.status ?? cause?.httpStatus;
    const status =
      rawStatus === undefined || rawStatus === null || rawStatus === ""
        ? NaN
        : Number(rawStatus);
    const hasStatus = Number.isFinite(status) && status > 0;
    const msg = [cause?.message, cause?.details].filter(Boolean).join(" ");
    // 缺失结构化 HTTP 状态码时仅按严格 HTTP 前缀提取首个状态码，避免正文里的 "audio 401 seconds" / "model-408" 等普通数字误判。
    const legacyStatusMatch = hasStatus
      ? null
      : msg.match(LEGACY_HTTP_STATUS_RE);
    const effectiveStatus = hasStatus
      ? status
      : legacyStatusMatch
        ? Number(legacyStatusMatch[1])
        : NaN;
    if (
      Number.isFinite(effectiveStatus) &&
      NON_SPLITTABLE_HTTP_STATUSES.has(effectiveStatus)
    ) {
      return false;
    }
    if (
      [
        "AUDIO_EXPORT_TOO_LARGE",
        "RESOURCE_BUDGET_EXCEEDED",
        "INPUT_LIMIT_EXCEEDED",
        "TIMEOUT",
      ].includes(code)
    ) {
      return true;
    }
    // 仅在 HTTP/服务错误属于可拆块状态码或明确指向体积/时长超限、超时语义时才拆块，避免 400/500/鉴权/网络异常放大请求次数。
    if (["HTTP_ERROR", "PROVIDER_ERROR", "ASR_FAILED"].includes(code)) {
      if (
        Number.isFinite(effectiveStatus) &&
        SPLITTABLE_HTTP_STATUSES.has(effectiveStatus)
      ) {
        return true;
      }
      return REMOTE_SPLIT_SIZE_OR_TIMEOUT_RE.test(msg);
    }
    return false;
  }
  splitChunkInIndex(
    chunk,
    { shrinkDuration = true, incrementSplitDepth = true } = {}
  ) {
    const frameSamples = 320;
    const span = chunk.endSample - chunk.startSample;
    const half = Math.floor(span / 2 / frameSamples) * frameSamples;
    if (half < ASR_SAMPLE_RATE || span - half < ASR_SAMPLE_RATE) return false;
    const mid = chunk.startSample + half;
    const existing = this.chunkIndex.get(chunk.startSample);
    const currentSplitDepth = existing?.splitDepth ?? chunk.splitDepth ?? 0;
    const nextSplitDepth = incrementSplitDepth
      ? currentSplitDepth + 1
      : currentSplitDepth;
    const endOfMedia = Boolean(existing?.endOfMedia);
    const silent = Boolean(chunk.silent ?? existing?.silent);
    this.chunkIndex.delete(chunk.startSample);
    this.chunkIndex.set(chunk.startSample, {
      startSample: chunk.startSample,
      endSample: mid,
      silent,
      splitDepth: nextSplitDepth,
    });
    this.chunkIndex.set(mid, {
      startSample: mid,
      endSample: chunk.endSample,
      silent,
      splitDepth: nextSplitDepth,
      ...(endOfMedia && { endOfMedia: true }),
    });
    this.blocks.delete(chunk.startSample);
    if (shrinkDuration) {
      const nextMaxSeconds = Math.max(10, Math.floor(half / ASR_SAMPLE_RATE));
      if (this.chunkDurationSeconds > nextMaxSeconds) {
        this.chunkDurationSeconds = nextMaxSeconds;
      }
    }
    this.onTask({
      id: `block-${chunk.startSample}`,
      kind: "block",
      startMs: chunk.startSample / 16,
      endMs: mid / 16,
      recognition: "waiting",
      translation: "waiting",
      errorCode: undefined,
      errorDetail: undefined,
      indexed: true,
    });
    this.onTask({
      id: `block-${mid}`,
      kind: "block",
      startMs: mid / 16,
      endMs: chunk.endSample / 16,
      recognition: "waiting",
      translation: "waiting",
      indexed: true,
    });
    return true;
  }
  setDetectedLanguage(language, confidence) {
    if (!language || this.language !== "auto") return;
    this.language = language;
    this.textProcessor.setLanguage?.(language);
    this.state.effectiveLanguage = language;
    this.state.languageSource = "detected";
    this.state.languageConfidence = confidence;
  }
  takeAudio() {
    if (this.retainedAudio) {
      const retained = this.retainedAudio;
      this.retainedAudio = undefined;
      return retained;
    }
    const download = this.download;
    if (!download || download.disposed) return;
    const lease = this.asrLease;
    this.asrLease = undefined;
    this.download = undefined;
    this.pauseGate.resume();
    download.waitUntilRunning = async () => {};
    download.onState = download.onTask = download.onSegment = () => {};
    return { download, lease, release: () => lease?.release() };
  }
  check() {
    if (this.signal.aborted)
      throw this.signal.reason || new DOMException("Cancelled", "AbortError");
  }
  pause() {
    if (this.signal.aborted) return;
    this.pauseGate.pause();
    this.emit();
  }
  resume() {
    if (this.signal.aborted) return;
    this.pauseGate.resume();
    this.emit();
    this.wake();
    this.queuePostProcessing();
  }
  subtitles() {
    return [...this.blocks.values()]
      .filter((block) => block.stage !== "failed")
      .flatMap((block) => {
        if (block.stage === "translated") return block.subtitles;
        if (block.stage === "segmented") {
          if (this.translationChanging) return block.subtitles;
          if (this.postFailures.has(block.startSample)) {
            // 翻译失败时回退展示断句原文，清空未完成的流式草稿半句。
            return block.subtitles.map((cue) =>
              cue._isDraftTranslation ? { ...cue, translation: "" } : cue
            );
          }
          return block.subtitles.filter((cue) => cue.translation?.trim());
        }
        const streamed = this.streamingSubtitles.get(block.startSample);
        if (!streamed?.length) return [];
        return streamed.filter(
          (cue) => cue.translation?.trim() && !cue._isDraftTranslation
        );
      })
      .sort((a, b) => a.start - b.start);
  }
  emit(patch = {}) {
    if (this.signal.aborted) return;
    const chunks = [...this.blocks.values()];
    const recognition = coverageProgress(
      ranges(
        chunks.filter((chunk) => chunk.stage !== "failed"),
        this.total
      ),
      this.total
    );
    const translation = coverageProgress(
      ranges(
        chunks.filter((chunk) => chunk.silent || chunk.stage === "translated"),
        this.total
      ),
      this.total
    );
    let phase = this.pauseGate.paused
      ? "paused"
      : this.recognitionPaused
        ? "error"
        : !this.restored
          ? "restoring"
          : (recognition.complete && translation.complete) ||
              (recognition.complete &&
                isSameLang(
                  this.language,
                  this.setting.toLang,
                  this.setting.translateVariants ?? true
                ))
            ? this.cacheHit
              ? "cached"
              : "complete"
            : this.recognizing
              ? "recognizing"
              : this.postWork
                ? "translating"
                : patch.recognitionError ||
                    this.state.recognitionError ||
                    this.download?.error ||
                    this.postFailures.size ||
                    chunks.some((chunk) => chunk.stage === "failed")
                  ? "partial"
                  : "waiting";
    this.state = {
      ...this.state,
      ...patch,
      paused: this.pauseGate.paused,
      cuttingActive: !!this.indexWork && !this.indexError && !this.indexWaiting,
      timestampDowngraded: !!this.timestampDowngraded,
      chunkDurationSeconds:
        this.chunkDurationSeconds || asrChunkDurationSeconds(this.asrService),
      cutting:
        this.cacheHit && !this.indexedUntil
          ? undefined
          : {
              samples: this.indexedUntil || 0,
              totalSamples: this.total,
              complete: !!this.indexComplete,
            },
      timingSource: chunks.some((chunk) => chunk.timingSource === "audio-chunk")
        ? "audio-chunk"
        : "asr",
      phase,
      recognition,
      translation,
      audio: this.download?.state || {
        phase: "missing",
        cacheStatus: this.audioCacheStatus,
      },
      targetMs: this.target / 16,
      cacheMode: this.cacheMode,
      cacheSaved: this.cacheMode !== "session" && !this.cacheFailed,
      cacheWarning: this.download?.cacheWriteFailed
        ? "CACHE_WRITE_FAILED"
        : this.download?.memoryOnly
          ? "CACHE_READ_FAILED"
          : undefined,
    };
    const failures = [
      ...(this.download?.error
        ? [{ stage: "audio", code: this.download.error.code }]
        : []),
      ...(this.indexError
        ? [{ stage: "cutting", code: this.indexError.code }]
        : []),
      ...(this.workError
        ? [
            {
              stage: "recognition",
              code: this.workError.code || "AUDIO_DECODE_FAILED",
            },
          ]
        : []),
      ...chunks
        .filter((block) => block.stage === "failed")
        .map((block) => ({ stage: "recognition", code: block.errorCode })),
      ...[...this.postFailures].map((start) => ({
        stage: "translation",
        code: this.postErrors?.get(start),
      })),
    ];
    if (!failures.length && this.state.recognitionError)
      failures.push({
        stage: "recognition",
        code: this.state.recognitionError,
      });
    const audioBusy = ["fetching", "restoring", "cooldown"].includes(
      this.download?.state?.phase
    );
    const runnable =
      !this.recognitionPaused &&
      !this.indexError &&
      !this.workError &&
      [...this.chunkIndex.values()].some(
        (chunk) =>
          !this.blocks.has(chunk.startSample) &&
          (this.recognitionRetries.has(chunk.startSample) ||
            chunk.endSample > this.target ||
            this.indexComplete)
      );
    this.state.failures = failures;
    this.state.working = !!(
      audioBusy ||
      this.work ||
      this.indexWork ||
      this.postWork ||
      this.audioReset ||
      runnable ||
      this.pendingPostBlock()
    );
    this.state.stoppedByError =
      !!failures.length &&
      !this.signal.aborted &&
      !this.pauseGate.paused &&
      !this.state.working;
    this.onState(this.state);
    this.onSubtitles(this.subtitles(), this.state);
  }
  async start() {
    this.emit();
    this.limits = Object.freeze({ ...(await this.getLimits(this.asrService)) });
    this.chunkDurationSeconds = asrChunkDurationSeconds(this.asrService);
    this.check();
    if (this.cacheMode === "session") {
      this.restored = true;
      this.cacheFailed = true;
      this.audioCacheStatus = undefined;
      this.emit();
      if (!this.deferAudio) await this.resumeAudio();
      return this.state;
    }
    this.signatures =
      typeof this.signatureInput === "function"
        ? await this.signatureInput(this.limits)
        : this.signatureInput ||
          (await asrCacheSignatures({
            asrService: this.asrService,
            segmentationService: this.setting.transApis?.find(
              (api) => api.apiSlug === this.setting.segSlug
            ),
            translationService: this.setting.apiSetting,
            setting: this.setting,
            language: this.language,
            limits: this.limits,
          }));
    this.check();
    this.emit();
    let cached;
    try {
      cached = this.restoreText
        ? await readAsrCache(
            () =>
              this.cache.getVideo(this.textIdentity, this.signatures, {
                signal: this.signal,
                onChunk: (chunk) => {
                  if (!this.signal.aborted) {
                    this.blocks.set(chunk.startSample, chunk);
                    this.setDetectedLanguage(
                      chunk.language,
                      chunk.languageConfidence
                    );
                    if (chunk.stage !== "failed")
                      this.onTask({ ...blockTask(chunk), cached: true });
                    this.emit();
                  }
                },
              }),
            this.signal
          )
        : null;
      this.check();
      for (const chunk of cached?.chunks || []) {
        this.blocks.set(chunk.startSample, chunk);
        this.setDetectedLanguage(chunk.language, chunk.languageConfidence);
        if (chunk.stage !== "failed")
          this.onTask({ ...blockTask(chunk), cached: true });
      }
      if ([...this.blocks.values()].some((chunk) => chunk.stage === "failed")) {
        if (this.cacheMode !== "session")
          await this.cache.removeFailed(this.textIdentity);
        this.check();
        for (const [key, chunk] of this.blocks)
          if (chunk.stage === "failed") this.blocks.delete(key);
      }
    } catch (cause) {
      this.check();
      this.cacheFailed = true;
      logger
        .child("subtitle")
        .debug(
          "[YouTube ASR cache] text restore failed",
          cause.code || cause.name
        );
      this.state.cacheError = cause.code || "CACHE_UNAVAILABLE";
    }
    this.restored = true;
    const isTransComplete =
      cached?.translation.complete === true ||
      (this.blocks.size > 0 &&
        this.missing().length === 0 &&
        [...this.blocks.values()].every(
          (chunk) => chunk.silent || chunk.stage === "translated"
        ));
    const isSame = isSameLang(
      this.language,
      this.setting.toLang,
      this.setting.translateVariants ?? true
    );
    const isSameRecognitionComplete =
      isSame &&
      (cached?.recognition.complete === true ||
        (this.blocks.size > 0 && this.missing().length === 0));
    // 同语种命中识别缓存但块尚未进入 translated 阶段时，仍保留 cacheHit 标记并走本地断句与同语种填充，避免 subtitles() 隐藏全部字幕。
    this.cacheHit = isTransComplete || isSameRecognitionComplete;
    this.state.cacheRestored = this.blocks.size > 0;
    this.emit();
    if (isTransComplete) return this.state;
    this.queuePostProcessing();
    if (this.missing().length && !isSameRecognitionComplete && !this.deferAudio)
      await this.resumeAudio();
    return this.state;
  }
  missing(includeFailed = true) {
    return missingIntervals(
      ranges(
        [...this.blocks.values()].filter(
          (block) => includeFailed || block.stage !== "failed"
        ),
        this.total
      ),
      this.total
    );
  }
  ensureDownload() {
    if (this.download) return this.download;
    if (this.audioReset)
      throw new DOMException("Audio is resetting", "AbortError");
    let download;
    const options = {
      bridge: this.bridge,
      cache: this.cache,
      cacheMode: this.cacheMode,
      audioLookup: this.audioLookup,
      identity: this.identity,
      sessionId: this.audioSessionId,
      persistAudio: (this.setting?.audioCacheLimit ?? 100) > 0,
      waitUntilRunning: this.waitUntilRunning,
      onState: () => {
        if (this.download !== download) return;
        if (this.download?.memoryOnly || this.download?.cacheWriteFailed)
          this.cacheFailed = true;
        this.emit();
        this.wake();
      },
      onSegment: () => {
        if (this.download === download) this.wake();
      },
      onTask: (task) => {
        if (!this.signal.aborted && this.download === download)
          this.onTask(task);
      },
    };
    if (this.retainedAudio) {
      const retained = this.retainedAudio;
      this.retainedAudio = undefined;
      download = retained.download;
      Object.assign(download, {
        waitUntilRunning: options.waitUntilRunning,
        onState: options.onState,
        onTask: options.onTask,
        onSegment: options.onSegment,
      });
      this.asrLease = retained.lease;
      this.asrLease?.ready.then(
        () => this.wake(),
        () => this.wake()
      );
      for (const segment of download.index.values())
        if (segment.index > 0)
          this.onTask({
            ...segment,
            id: `media-${segment.index}`,
            kind: "media",
            download: "complete",
          });
    } else download = this.createDownload(options);
    this.download = download;
    return this.download;
  }
  resetAudio(remove = async () => {}) {
    this.check();
    const version = (this.audioVersion = (this.audioVersion || 0) + 1);
    this.audioController.abort();
    this.cancelFullExport();
    this.asrLease?.release();
    this.asrLease = undefined;
    const old = this.download;
    this.download = undefined;
    const disposing = old?.dispose();
    const job = Promise.allSettled([
      this.audioReset,
      disposing,
      this.work,
      this.indexWork,
      this.sentenceJob?.task,
      this.fullJob,
    ]).then(async () => {
      this.check();
      await remove();
      this.check();
      if (version !== this.audioVersion) return;
      this.audioLookup = undefined;
      this.audioSessionId = undefined;
      this.audioCacheStatus = this.cacheMode === "session" ? undefined : "miss";
      this.chunkIndex.clear();
      this.indexedUntil = 0;
      this.indexComplete = false;
      this.indexError = undefined;
      this.workError = undefined;
      this.indexDownloadError = false;
      this.indexWork = undefined;
      this.audioController = new AbortController();
      this.audioReset = undefined;
      this.emit({ fullExport: undefined, exportError: undefined });
      if (this.missing().length) await this.resumeAudio();
    });
    this.audioReset = job;
    return job.finally(() => {
      if (this.audioReset === job) this.audioReset = undefined;
    });
  }
  async resumeAudio() {
    await this.audioReset;
    this.check();
    const download = this.ensureDownload();
    if (!this.asrLease) {
      this.asrLease = download.acquire("asr");
      this.asrLease.ready.then(
        () => this.wake(),
        () => this.wake()
      );
    }
    if (this.missing().length && !this.limits) {
      this.limits = await this.getLimits(this.asrService);
      this.check();
    }
    this.wake();
  }
  async saveBlock(input) {
    this.check();
    const current = this.blocks.get(input.startSample);
    const merged = {
      ...current,
      ...input,
      endOfMedia: input.endOfMedia || current?.endOfMedia || false,
    };
    if (current && rank[current.stage] > rank[merged.stage])
      merged.stage = current.stage;
    const block = normalizeCachedChunk(merged);
    this.blocks.set(block.startSample, block);
    if (
      block.stage !== "failed" &&
      !this.indexError &&
      !this.workError &&
      ![...this.blocks.values()].some((block) => block.stage === "failed")
    )
      this.state.recognitionError = undefined;
    const task = blockTask(block);
    if (
      this.postBlock === block.startSample &&
      this.postPhase === "translating" &&
      task.translation === "waiting"
    )
      task.translation = "translating";
    this.onTask(task);
    this.emit();
    if (this.cacheMode === "session" || this.cacheFailed) return block;
    const signatures = this.signatures;
    const saved = this.writes
      .catch(() => {})
      .then(async () => {
        this.check();
        try {
          await this.cache.putChunk(this.textIdentity, signatures, block, {
            signal: this.signal,
          });
        } catch (cause) {
          if (this.signal.aborted) return;
          this.cacheFailed = true;
          this.emit({ cacheError: cause.code || "CACHE_WRITE_FAILED" });
        }
      });
    this.writes = saved;
    await saved;
    return block;
  }
  async setTranslationTarget(setting, processor, signatures) {
    const version = (this.translationVersion =
      (this.translationVersion || 0) + 1);
    this.translationChanging = true;
    this.textController.abort();
    this.setting = setting;
    this.textProcessor = processor;
    processor.setLanguage?.(this.language);
    // 切换目标语言后复用已生成的视频上下文总结，避免重复请求总结接口。
    if (this.asrContextData?.summary) {
      processor.setContextSummary?.(this.asrContextData.summary);
    }
    this.cacheHit = false;
    this.postFailures.clear();
    this.postErrors?.clear();
    this.postRetries.clear();
    for (const [start, block] of this.blocks) {
      if (block.stage === "failed" || block.silent) continue;
      const cleared = {
        ...block,
        subtitles: block.subtitles.map((cue) => ({
          ...cue,
          translation: "",
          _isDraftTranslation: false,
        })),
        stage: block.stage === "translated" ? "segmented" : block.stage,
      };
      this.blocks.set(start, cleared);
      this.onTask({
        ...blockTask(cleared),
        processing: undefined,
        translationError: undefined,
      });
    }
    this.emit({ translationError: undefined, cacheRestored: false });
    try {
      const [, nextSignatures] = await Promise.all([this.postWork, signatures]);
      if (this.signal.aborted || version !== this.translationVersion) return;
      this.signatures = nextSignatures;
      // Persist the new target signature after all previously queued writes.
      for (const block of this.blocks.values()) {
        if (this.signal.aborted || version !== this.translationVersion) return;
        await this.saveBlock(block);
      }
    } finally {
      if (!this.signal.aborted && version === this.translationVersion) {
        this.textController = new AbortController();
        this.translationChanging = false;
        this.queuePostProcessing();
      }
    }
  }
  pendingPostBlock() {
    // 同语种命中识别缓存时，若仍有未完成本地断句/填充的块，允许进入后处理。
    const hasPendingSameLangCache =
      this.cacheHit &&
      isSameLang(
        this.language,
        this.setting.toLang,
        this.setting.translateVariants ?? true
      ) &&
      [...this.blocks.values()].some(
        (block) =>
          !block.silent &&
          block.stage !== "failed" &&
          block.stage !== "translated" &&
          !this.postFailures.has(block.startSample)
      );
    if (this.cacheHit && !this.postRetries.size && !hasPendingSameLangCache)
      return;
    return [...this.blocks.values()]
      .filter(
        (block) =>
          block.stage !== "failed" &&
          block.stage !== "translated" &&
          !this.postFailures.has(block.startSample) &&
          (this.postRetries.has(block.startSample) ||
            block.endSample > this.target ||
            (this.indexComplete &&
              ![...this.chunkIndex.values()].some(
                (chunk) =>
                  chunk.endSample > this.target &&
                  !this.blocks.has(chunk.startSample)
              )) ||
            this.missing().length === 0)
      )
      .sort(
        (a, b) =>
          (a.endSample <= this.target) - (b.endSample <= this.target) ||
          a.startSample - b.startSample
      )[0];
  }
  queuePostProcessing() {
    if (
      !this.restored ||
      this.signal.aborted ||
      this.postWork ||
      this.translationChanging
    )
      return;
    const signal = this.textController.signal;
    const check = () => {
      this.check();
      if (signal.aborted)
        throw new DOMException("Translation replaced", "AbortError");
    };
    const pending = () => this.pendingPostBlock();
    if (!pending()) {
      this.emit();
      return;
    }
    this.postWork = Promise.resolve()
      .then(async () => {
        let block;
        while (!signal.aborted && (block = pending())) {
          this.postBlock = block.startSample;
          this.postPhase = "segmenting";
          try {
            await this.waitUntilRunning(signal);
            check();
            if (block.stage === "recognized") {
              const blockStart = block.startSample;
              this.onTask({
                id: `block-${blockStart}`,
                processing: "segmenting",
              });
              let previousBlock;
              for (const candidate of this.blocks.values()) {
                if (
                  candidate.stage !== "failed" &&
                  !candidate.silent &&
                  candidate.subtitles?.length &&
                  candidate.endSample <= blockStart &&
                  (!previousBlock ||
                    candidate.endSample > previousBlock.endSample)
                ) {
                  previousBlock = candidate;
                }
              }
              const previousCues = previousBlock?.subtitles?.slice(-4) || [];
              let subtitles;
              try {
                subtitles =
                  block.timingSource === "audio-chunk"
                    ? asrSegmentCues(block.segments, block.timingSource)
                    : (
                        await this.textProcessor.segment(
                          block.segments,
                          signal,
                          this.waitUntilRunning,
                          (partial) => {
                            if (signal.aborted) return;
                            this.streamingSubtitles.set(
                              blockStart,
                              partial.map((cue) => ({
                                ...cue,
                                timingSource: "asr",
                              }))
                            );
                            this.emit();
                          },
                          previousCues
                        )
                      ).map((cue) => ({ ...cue, timingSource: "asr" }));
              } finally {
                this.streamingSubtitles.delete(blockStart);
              }
              check();
              block = await this.saveBlock({
                ...block,
                subtitles,
                stage: "segmented",
              });
            }
            const blockStart = block.startSample;
            await this.waitUntilRunning(signal);
            check();
            const sameLang = isSameLang(
              this.language,
              this.setting.toLang,
              this.setting.translateVariants ?? true
            );
            let subtitles;
            if (sameLang) {
              // 同语种无需调用远端翻译，直接在本地填充译文并进入 translated 阶段。
              subtitles = block.subtitles.map((cue) => ({
                ...cue,
                translation: cue.translation?.trim() || cue.text,
              }));
            } else {
              this.postPhase = "translating";
              this.onTask({
                id: `block-${blockStart}`,
                processing: undefined,
                translation: "translating",
                translationError: undefined,
              });
              subtitles = await this.textProcessor.translate(
                block.subtitles,
                signal,
                (partial) => {
                  if (!signal.aborted) {
                    const latest = this.blocks.get(blockStart);
                    this.blocks.set(blockStart, {
                      ...latest,
                      subtitles: partial.map((cue) => ({ ...cue })),
                    });
                    this.onTask({
                      id: `block-${blockStart}`,
                      translated: partial.filter((cue) =>
                        cue.translation?.trim()
                      ).length,
                      total: partial.length,
                    });
                    this.emit();
                  }
                },
                this.waitUntilRunning
              );
            }
            check();
            await this.saveBlock({
              ...this.blocks.get(block.startSample),
              subtitles,
              stage: "translated",
            });
            this.postErrors?.delete(block.startSample);
          } catch (cause) {
            if (signal.aborted) break;
            this.postFailures.add(block.startSample);
            this.postErrors ||= new Map();
            this.postErrors.set(
              block.startSample,
              cause.code || "TRANSLATION_FAILED"
            );
            this.onTask({
              id: `block-${block.startSample}`,
              processing: undefined,
              translation: "failed",
              translationError: cause.code || "TRANSLATION_FAILED",
            });
            this.emit({ translationError: cause.code || "TRANSLATION_FAILED" });
          } finally {
            this.postRetries.delete(block.startSample);
          }
        }
      })
      .finally(() => {
        this.postWork = undefined;
        this.postBlock = undefined;
        this.postPhase = undefined;
        this.emit();
      });
    this.emit();
  }
  wake() {
    // Download retries and cache rebuilds keep the session; release their scanner error.
    if (
      this.indexDownloadError &&
      !this.indexWork &&
      !this.download?.error &&
      this.download?.index.has(0) &&
      this.download.coverageMs > 0
    ) {
      const error = this.indexError;
      this.indexError = undefined;
      this.indexDownloadError = false;
      this.chunkIndex.clear();
      this.indexedUntil = 0;
      this.indexComplete = false;
      if (this.state.recognitionError === error?.code)
        this.emit({ recognitionError: undefined });
    }
    for (const wake of this.mediaWaiters) wake();
    this.dirty = true;
    if (
      !this.restored ||
      this.audioReset ||
      !this.limits ||
      this.signal.aborted ||
      this.recognitionPaused ||
      this.workError ||
      this.missing().length === 0 ||
      this.work ||
      !this.download
    )
      return;
    this.work = Promise.resolve()
      .then(() => this.runRecognition())
      .catch((cause) => {
        if (
          !this.signal.aborted &&
          !this.audioReset &&
          cause.name !== "AbortError" &&
          cause.code !== "ASR_PAUSED" &&
          !cause.cacheReadError
        ) {
          if (!this.indexError && cause !== this.download?.error)
            this.workError = cause;
          this.emit({ recognitionError: cause.code || "AUDIO_DECODE_FAILED" });
        }
      })
      .finally(() => {
        this.work = undefined;
        if (this.dirty && !this.signal.aborted) this.wake();
        this.emit();
      });
  }
  async waitForMedia(signal = this.signal) {
    this.check();
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        this.mediaWaiters.delete(wake);
        signal.removeEventListener("abort", abort);
      };
      const wake = () => {
        cleanup();
        resolve();
      };
      const abort = () => {
        cleanup();
        reject(signal.reason || new DOMException("Cancelled", "AbortError"));
      };
      this.mediaWaiters.add(wake);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
  }
  ensureIndex() {
    if (this.indexWork || this.indexComplete || this.indexError) return;
    const download = this.download;
    this.indexWork = this.decodeRange({ start: 0, end: this.total }, true)
      .then(() => {
        this.indexComplete = true;
        this.emit();
      })
      .catch((cause) => {
        if (!this.signal.aborted && !this.audioController.signal.aborted) {
          this.indexError = cause;
          this.indexDownloadError =
            cause === download.error || cause.cacheReadError === true;
          this.emit({ recognitionError: cause.code || "AUDIO_DECODE_FAILED" });
        }
      })
      .finally(() => {
        this.indexWork = undefined;
        this.wake();
        this.queuePostProcessing();
      });
    this.emit();
  }
  /** 计算 chunk 区间减去已落盘非失败 blocks 覆盖范围后的实际缺失子区间。 */
  subtractCoveredIntervals(startSample, endSample) {
    const covered = [...this.blocks.values()]
      .filter((block) => block.stage !== "failed")
      .map((block) => ({
        start: Math.max(startSample, block.startSample),
        end: Math.min(
          endSample,
          block.endOfMedia ? this.total : block.endSample
        ),
      }))
      .filter((interval) => interval.end > interval.start)
      .sort((a, b) => a.start - b.start);
    const gaps = [];
    let cursor = startSample;
    for (const interval of covered) {
      if (interval.start > cursor) {
        gaps.push({ startSample: cursor, endSample: interval.start });
      }
      if (interval.end > cursor) cursor = interval.end;
    }
    if (cursor < endSample) {
      gaps.push({ startSample: cursor, endSample });
    }
    return gaps;
  }
  /** 按已保存的 blocks 样本区间对 chunkIndex 裁剪出实际缺口，避免拆块部分落盘后重开永久跳过后半段。 */
  reconcileChunkIndexWithBlocks() {
    const entries = [...this.chunkIndex.entries()];
    for (const [key, chunk] of entries) {
      const gaps = this.subtractCoveredIntervals(
        chunk.startSample,
        chunk.endSample
      );
      if (gaps.length === 0) {
        // 与 block 起点对齐的项仍需保留以兼容失败重试与语言回填；
        // 仅移除未与任何 block 起点对齐、却被已有 blocks 完全吞没的重叠区间。
        if (
          !this.blocks.has(chunk.startSample) &&
          !this.recognitionRetries.has(chunk.startSample)
        ) {
          this.chunkIndex.delete(key);
        }
        continue;
      }
      // 完全未覆盖时保留原索引项，避免破坏既有索引字段。
      if (
        gaps.length === 1 &&
        gaps[0].startSample === chunk.startSample &&
        gaps[0].endSample === chunk.endSample
      ) {
        continue;
      }
      this.chunkIndex.delete(key);
      for (const gap of gaps) {
        if (this.chunkIndex.has(gap.startSample)) continue;
        this.chunkIndex.set(gap.startSample, {
          ...chunk,
          startSample: gap.startSample,
          endSample: gap.endSample,
          ...(chunk.endOfMedia && gap.endSample === chunk.endSample
            ? { endOfMedia: true }
            : { endOfMedia: false }),
        });
      }
    }
  }
  async runRecognition() {
    this.dirty = false;
    this.ensureIndex();
    while (!this.signal.aborted && !this.seeking && !this.recognitionPaused) {
      await this.waitUntilRunning(this.audioController.signal);
      this.ensureIndex();
      this.reconcileChunkIndexWithBlocks();
      // 按 startSample 升序排序，确保 splitChunkInIndex 拆出的子块优先于更晚的大块被调度。
      const pending = [...this.chunkIndex.values()]
        .filter((chunk) => !this.blocks.has(chunk.startSample))
        .sort((a, b) => a.startSample - b.startSample);
      const forward = pending.filter((chunk) => chunk.endSample > this.target);
      // Do not backfill while the canonical scanner is still discovering later blocks.
      const chunk =
        pending.find((chunk) =>
          this.recognitionRetries.has(chunk.startSample)
        ) ||
        forward[0] ||
        (this.indexComplete ? pending[0] : undefined);
      if (!chunk) {
        if (
          this.indexComplete &&
          this.languageAttempts &&
          this.language === "auto"
        ) {
          this.recognitionPaused = true;
          this.emit({ recognitionError: "LANGUAGE_UNCERTAIN" });
        }
        if (
          this.indexComplete ||
          this.state.recognitionError ||
          this.download.error
        )
          return;
        await this.waitForMedia(this.audioController.signal);
        continue;
      }
      // 远端拆块缩减了 chunkDurationSeconds 后，对已索引的超限块在提交前按新上限预拆；
      // 预拆不改写 chunkDurationSeconds，也不消耗错误切分深度 splitDepth，避免无错级联缩水至 10s。
      if (
        !isLocalAsrService(this.asrService) &&
        chunk.endSample - chunk.startSample >
          this.chunkDurationSeconds * ASR_SAMPLE_RATE &&
        this.splitChunkInIndex(chunk, {
          shrinkDuration: false,
          incrementSplitDepth: false,
        })
      ) {
        continue;
      }
      await this.decodeRange({
        ...chunk,
        start: chunk.startSample,
        end: chunk.endSample,
      });
      this.check();
    }
  }
  async decodeRange(range, indexOnly = false) {
    const signal = this.audioController.signal;
    const download = this.download;
    let lastBlock,
      lastIndexStart,
      decodedEnd = 0,
      nextIndex,
      decoder,
      pipeline;
    const checkAudio = () => {
      this.check();
      if (signal.aborted)
        throw signal.reason || new DOMException("Cancelled", "AbortError");
      if (download !== this.download) throw fail("AUDIO_SESSION_MISSING");
      if (!indexOnly && this.recognitionPaused) throw fail("ASR_PAUSED");
    };
    const waitForMore = async () => {
      if (indexOnly) {
        this.indexWaiting = true;
        this.emit();
      }
      try {
        await this.waitForMedia(signal);
      } finally {
        if (indexOnly) {
          this.indexWaiting = false;
          this.emit();
        }
      }
    };
    const onAudio = async (frame) => {
      await this.waitUntilRunning(signal);
      checkAudio();
      decodedEnd = Math.max(
        decodedEnd,
        Math.round(
          (frame.timestamp + frame.channels[0].length / frame.sampleRate) *
            ASR_SAMPLE_RATE
        )
      );
      if (
        frame.timestamp * ASR_SAMPLE_RATE <=
        range.end + (16 * ASR_SAMPLE_RATE) / frame.sampleRate
      )
        await pipeline.push(frame);
    };
    const submit = async (chunk) => {
      await this.waitUntilRunning(signal);
      checkAudio();
      if (indexOnly) {
        this.indexedUntil = chunk.endSample;
        lastIndexStart = undefined;
        const gaps = this.subtractCoveredIntervals(
          chunk.startSample,
          chunk.endSample
        );
        // 已被非失败 blocks 完全覆盖的区间不再入队也不上报 waiting，避免边界不对齐时重复识别产生重叠字幕；
        // 仅在起止边界与已有 block 完全一致时保留原索引位置并记录 lastIndexStart，防止错标中间块为 endOfMedia 或截短已有索引。
        if (gaps.length === 0) {
          const savedBlock = this.blocks.get(chunk.startSample);
          if (savedBlock && savedBlock.endSample === chunk.endSample) {
            this.chunkIndex.set(chunk.startSample, {
              startSample: chunk.startSample,
              endSample: chunk.endSample,
              silent: chunk.silent,
            });
            lastIndexStart = chunk.startSample;
          } else if (
            !savedBlock &&
            !this.recognitionRetries.has(chunk.startSample)
          ) {
            this.chunkIndex.delete(chunk.startSample);
          }
          this.emit();
          this.wake();
          return;
        }
        const targets = gaps.map((gap) => ({
          startSample: gap.startSample,
          endSample: gap.endSample,
          silent: chunk.silent,
        }));
        for (const indexed of targets) {
          this.chunkIndex.set(indexed.startSample, indexed);
          // 仅当缺口终点与原始扫描块终点对齐时才记为 EOF 候选，避免尾部部分重叠时误把前序缺口标为 endOfMedia。
          if (indexed.endSample === chunk.endSample) {
            lastIndexStart = indexed.startSample;
          }
          if (!this.blocks.has(indexed.startSample))
            this.onTask({
              id: `block-${indexed.startSample}`,
              kind: "block",
              startMs: indexed.startSample / 16,
              endMs: indexed.endSample / 16,
              recognition: "waiting",
              translation: "waiting",
              indexed: true,
            });
        }
        this.emit();
        this.wake();
        return;
      }
      const task = {
        id: `block-${chunk.startSample}`,
        kind: "block",
        startMs: chunk.startSample / 16,
        endMs: chunk.endSample / 16,
      };
      this.onTask({
        ...task,
        recognition: "queued",
        translation: "waiting",
        errorCode: undefined,
        errorDetail: undefined,
        cached: false,
      });
      this.recognizing = true;
      this.emit();
      try {
        const result = await exclusiveAsr(
          this.cacheMode === "session" ? this : this.identity.videoId,
          signal,
          async () => {
            await this.waitUntilRunning(signal);
            checkAudio();
            this.onTask({
              id: task.id,
              recognition: "recognizing",
              startedAt: Date.now(),
              progress: undefined,
            });
            const context = await this.resolveAsrPrompt(chunk, signal);
            checkAudio();
            return this.recognize(this.asrService, chunk, {
              signal,
              language: this.language,
              ...(context && { context }),
              maxBytes: this.limits.maxBytes,
              maxDurationSeconds: this.limits.maxModelDurationSeconds,
              prepareAudio: async () => {
                await this.waitUntilRunning(signal);
                checkAudio();
                const startMs = chunk.startSample / 16,
                  endMs = chunk.endSample / 16;
                try {
                  const { cropAacSentence } = require("./audioExport");
                  const result = await cropAacSentence(
                    download.segmentsFor(startMs, endMs, { signal }),
                    startMs,
                    endMs,
                    {
                      signal,
                      maxBytes: Math.min(
                        this.limits.maxBytes ?? ASR_MAX_WAV_BYTES,
                        ASR_MAX_WAV_BYTES
                      ),
                    }
                  );
                  checkAudio();
                  return result;
                } catch (cause) {
                  if (cause.code === "AUDIO_CACHE_MISSING")
                    await this.discardMissingAudio(download);
                  throw cause;
                }
              },
              onProgress: (event) => {
                if (!signal.aborted)
                  this.onTask({
                    id: task.id,
                    progress: event.progress,
                  });
              },
            });
          }
        );
        this.check();
        if (signal.aborted)
          throw signal.reason || new DOMException("Cancelled", "AbortError");
        if (result.promptUnsupported) {
          this.promptUnsupported = true;
        }
        if (result.languagePending) {
          this.languageAttempts = (this.languageAttempts || 0) + 1;
          await this.saveBlock({
            startSample: chunk.startSample,
            endSample: chunk.endSample,
            silent: false,
            segments: [],
            subtitles: [],
            stage: "failed",
            errorCode: "LANGUAGE_DETECTION_PENDING",
          });
          if (this.languageAttempts >= 3) {
            this.recognitionPaused = true;
            this.emit({ recognitionError: "LANGUAGE_UNCERTAIN" });
            throw fail("ASR_PAUSED");
          }
          return;
        }
        this.setDetectedLanguage(result.language, result.languageConfidence);
        if (this.language !== "auto" && this.languageAttempts) {
          for (const [start, block] of this.blocks)
            if (block.errorCode === "LANGUAGE_DETECTION_PENDING") {
              this.blocks.delete(start);
              this.recognitionRetries.add(start);
            }
          this.languageAttempts = 0;
        }
        if (
          asrSupportsTimestamps(this.asrService) &&
          !result.silent &&
          result.timingSource === "audio-chunk" &&
          result.segments.some((segment) => segment.text.trim())
        ) {
          this.timestampDowngraded = true;
        }
        await this.saveBlock({
          startSample: chunk.startSample,
          endSample: chunk.endSample,
          endOfMedia: !!this.chunkIndex.get(chunk.startSample)?.endOfMedia,
          silent: result.silent,
          language: this.language === "auto" ? undefined : this.language,
          languageConfidence: this.state.languageConfidence,
          timingSource: result.timingSource || "asr",
          segments: result.segments,
          subtitles: asrSegmentCues(
            result.segments,
            result.timingSource || "asr"
          ),
          stage:
            result.silent || !result.segments.length
              ? "translated"
              : (result.timingSource || "asr") === "audio-chunk"
                ? "segmented"
                : "recognized",
        });
        lastBlock = chunk.startSample;
        this.queuePostProcessing();
      } catch (cause) {
        if (signal.aborted) throw cause;
        if (cause.code === "ASR_PAUSED") throw cause;
        if (
          this.shouldSplitRemoteChunkOnError(cause, chunk) &&
          this.splitChunkInIndex(chunk)
        ) {
          logger
            .child("subtitle")
            .warn(
              "[YouTube ASR] splitting remote chunk after error",
              cause?.code || cause?.message || cause
            );
          this.emit();
          return;
        }
        const failure = asrFailure(cause, this.asrService);
        await this.saveBlock({
          startSample: chunk.startSample,
          endSample: chunk.endSample,
          silent: false,
          timingSource: "asr",
          segments: [],
          subtitles: [],
          stage: "failed",
          errorCode: failure.errorCode,
        });
        this.onTask({ id: task.id, ...failure });
        if (
          [
            "HOST_STARTUP_FAILED",
            "HOST_UNAVAILABLE",
            "HOST_CLOSED",
            "LANGUAGE_DETECTION_UNAVAILABLE",
            "UNSUPPORTED_LANGUAGE",
          ].includes(failure.errorCode)
        )
          this.recognitionPaused = true;
        this.emit({ recognitionError: failure.errorCode });
        if (this.recognitionPaused) throw fail("ASR_PAUSED");
      } finally {
        this.recognitionRetries.delete(chunk.startSample);
        this.recognizing = false;
        this.emit();
      }
    };
    try {
      while (!signal.aborted) {
        await this.waitUntilRunning(signal);
        checkAudio();
        if (nextIndex === undefined) {
          const candidates = [...download.index.values()]
            .filter((entry) => entry.index > 0)
            .sort((a, b) => a.index - b.index);
          const first = candidates.findIndex(
            (entry) => entry.endMs >= range.start / 16
          );
          if (!download.index.has(0) || first < 0) {
            if (download.error) throw download.error;
            if (download.complete()) throw fail("AUDIO_CACHE_MISSING");
            await waitForMore();
            continue;
          }
          pipeline = this.createPipeline(
            this.chunkDurationSeconds,
            submit,
            signal,
            {
              ...this.limits,
              startSample: range.start,
              endSample: range.end,
              fixedRange: !indexOnly,
              silent: range.silent,
              compressed: !isLocalAsrService(this.asrService),
              earlySilenceSplit:
                this.timestampDowngraded ||
                !asrSupportsTimestamps(this.asrService),
              boundaryPaddingFrames: isLocalAsrService(this.asrService) ? 0 : 2,
            }
          );
          decoder = this.createDecoder(onAudio, signal);
          const init = await download.readAudio(0, {
            signal,
          });
          checkAudio();
          if (!init) throw fail("AUDIO_CACHE_MISSING");
          await this.waitUntilRunning(signal);
          await decoder.append(new Uint8Array(init.data));
          nextIndex = candidates[Math.max(0, first - 1)].index;
        }
        const part = download.index.get(nextIndex);
        if (!part) {
          if (download.error) throw download.error;
          if (download.complete()) break;
          await waitForMore();
          continue;
        }
        const row = await download.readAudio(nextIndex++, { signal });
        checkAudio();
        if (!row) throw fail("AUDIO_CACHE_MISSING");
        await this.waitUntilRunning(signal);
        await decoder.append(new Uint8Array(row.data));
        if (decodedEnd >= range.end + ASR_SAMPLE_RATE / 100) break;
      }
      await this.waitUntilRunning(signal);
      checkAudio();
      const eof =
        download.complete() &&
        range.end === this.total &&
        nextIndex > download.expectedSegments;
      if (eof) await decoder.finish();
      await pipeline.finish();
      if (eof) {
        if (Math.abs(decodedEnd - this.total) > ASR_SAMPLE_RATE / 10)
          throw fail("AUDIO_DURATION_MISMATCH");
        if (indexOnly) {
          const indexed =
            lastIndexStart !== undefined
              ? this.chunkIndex.get(lastIndexStart)
              : undefined;
          if (indexed) {
            indexed.endOfMedia = true;
            const saved = this.blocks.get(indexed.startSample);
            if (saved && saved.stage !== "failed")
              await this.saveBlock({ ...saved, endOfMedia: true });
          } else {
            // 尾块已被已有缓存 block 完全覆盖时，仅在缺失 endOfMedia 标记的情况下补标该覆盖块，避免误标更早的未识别块。
            const coveringTail = [...this.blocks.values()]
              .filter(
                (block) =>
                  block.stage !== "failed" &&
                  block.endSample >=
                    Math.max(0, this.total - ASR_SAMPLE_RATE / 10)
              )
              .sort((a, b) => b.endSample - a.endSample)[0];
            if (coveringTail && !coveringTail.endOfMedia)
              await this.saveBlock({ ...coveringTail, endOfMedia: true });
          }
        }
        const tail = this.blocks.get(lastBlock);
        if (tail && tail.stage !== "failed")
          await this.saveBlock({ ...tail, endOfMedia: true });
      }
    } finally {
      decoder?.close();
      pipeline?.close();
    }
  }
  beginSeek() {
    this.seeking = true;
    this.wake();
  }
  seek(timeMs) {
    this.seeking = false;
    this.target = Math.min(
      this.total - 1,
      Math.max(0, Math.round(timeMs * 16))
    );
    this.emit();
    this.wake();
    this.queuePostProcessing();
  }
  async retryRecognition(taskId) {
    this.check();
    if (taskId !== undefined) {
      const block = [...this.blocks.values()].find(
        (block) => `block-${block.startSample}` === taskId
      );
      if (
        !block ||
        block.stage !== "failed" ||
        this.recognitionRetries.has(block.startSample)
      )
        return;
      this.recognitionRetries.add(block.startSample);
      this.blocks.delete(block.startSample);
      this.recognitionPaused = false;
      this.onTask({
        id: taskId,
        recognition: "queued",
        errorCode: undefined,
        errorDetail: undefined,
        retrying: true,
      });
      this.emit({ recognitionError: undefined });
      this.wake();
      return;
    }
    if (
      [
        "AUDIO_SESSION_MISSING",
        "AUDIO_CACHE_MISSING",
        "CACHE_DISCONNECTED",
        "CACHE_CLOSED",
      ].includes(this.state.recognitionError) ||
      [
        "AUDIO_SESSION_MISSING",
        "AUDIO_CACHE_MISSING",
        "CACHE_DISCONNECTED",
      ].includes(this.download?.error?.code)
    ) {
      const download = this.download;
      this.audioController.abort();
      await Promise.allSettled([this.work, this.indexWork]);
      this.check();
      await this.discardMissingAudio(download);
      this.check();
      this.audioController = new AbortController();
      this.chunkIndex.clear();
      this.indexedUntil = 0;
      this.indexComplete = false;
    }
    if (this.cacheMode !== "session" && !this.cacheFailed) {
      try {
        await this.cache.removeFailed(this.textIdentity);
      } catch (cause) {
        this.check();
        if (
          cause.name === "AbortError" ||
          cause.code === "STALE_VIDEO" ||
          cause.code === "AUDIO_IDENTITY_MISMATCH"
        )
          throw cause;
        this.cacheFailed = true;
        this.emit({ cacheError: cause.code || "CACHE_UNAVAILABLE" });
      }
    }
    this.check();
    for (const [key, block] of this.blocks)
      if (block.stage === "failed") {
        this.blocks.delete(key);
        this.recognitionRetries.add(key);
      }
    if (this.missing().length && !this.download) {
      this.ensureDownload();
      this.asrLease = this.download.acquire("asr");
      this.asrLease.ready.then(
        () => this.wake(),
        () => this.wake()
      );
    }
    this.recognitionPaused = false;
    this.workError = undefined;
    this.indexError = undefined;
    this.indexDownloadError = false;
    this.emit({ recognitionError: undefined });
    this.download?.retry();
    this.wake();
  }
  retryTranslation(taskId) {
    this.check();
    for (const start of [...this.postFailures]) {
      if (taskId !== undefined && `block-${start}` !== taskId) continue;
      this.postFailures.delete(start);
      this.postRetries.add(start);
      this.postErrors?.delete(start);
      this.onTask({
        id: `block-${start}`,
        translation: "waiting",
        translationError: undefined,
        retrying: true,
      });
    }
    this.emit({ translationError: undefined });
    this.queuePostProcessing();
  }
  async retryIncomplete() {
    const recoverAudio =
      !!this.download?.error ||
      !!this.indexError ||
      this.missing().length > 0 ||
      [
        "AUDIO_CACHE_MISSING",
        "AUDIO_SESSION_MISSING",
        "CACHE_DISCONNECTED",
        "CACHE_CLOSED",
      ].includes(this.state.recognitionError);
    await this.retryRecognition();
    this.check();
    if (recoverAudio && !this.download?.complete()) await this.resumeAudio();
    this.check();
    this.retryTranslation();
  }
  async retrySave() {
    this.cacheFailed = false;
    for (const block of this.blocks.values()) {
      await this.saveBlock(block);
      if (this.cacheFailed) break;
    }
    if (!this.cacheFailed) this.emit({ cacheError: undefined });
  }
  async discardMissingAudio(download) {
    if (this.download === download) {
      this.asrLease?.release();
      this.asrLease = undefined;
      this.download = undefined;
      this.audioLookup = false;
      this.audioSessionId = undefined;
      this.audioCacheStatus = this.cacheMode === "session" ? undefined : "miss";
    }
    await download?.dispose().catch(() => {});
  }
  async exportSentence(cue) {
    await this.audioReset;
    this.check();
    const signal = this.audioController.signal;
    const key = `${cue.start}:${cue.end}`;
    if (this.sentenceJob?.key === key) return this.sentenceJob.task;
    if (this.sentenceJob) throw fail("AUDIO_EXPORT_BUSY");
    const download = this.ensureDownload(),
      lease = download.acquire(`sentence-${key}`, cue.end);
    const task = (async () => {
      try {
        await lease.ready;
        this.check();
        const { cropAacSentence } = require("./audioExport");
        const result = await cropAacSentence(
          download.segmentsFor(cue.start, cue.end, { signal }),
          cue.start,
          cue.end,
          { signal }
        );
        if (signal.aborted)
          throw signal.reason || new DOMException("Cancelled", "AbortError");
        return result;
      } catch (cause) {
        if (cause?.code === "AUDIO_CACHE_MISSING") {
          await this.discardMissingAudio(download);
        }
        throw cause;
      } finally {
        lease.release();
        this.sentenceJob = undefined;
      }
    })();
    this.sentenceJob = { key, task };
    return task;
  }
  exportFull() {
    if (this.audioReset) return this.audioReset.then(() => this.exportFull());
    this.check();
    if (this.fullJob) return this.fullJob;
    const download = this.ensureDownload(),
      lease = download.acquire("full-export");
    this.emit({ fullExport: "fetching", exportError: undefined });
    const controller = (this.fullExportController = new AbortController());
    const cancel = () => {
      controller.abort();
      lease.release();
    };
    this.signal.addEventListener("abort", cancel, { once: true });
    this.fullJob = (async () => {
      try {
        await lease.ready;
        this.check();
        if (controller.signal.aborted)
          throw new DOMException("Cancelled", "AbortError");
        const { remuxAac } = require("./audioExport");
        const result = await remuxAac(
          download.segmentsFor(0, Infinity, { signal: controller.signal }),
          {
            signal: controller.signal,
            onProgress: (progress) => this.emit({ fullExport: progress.phase }),
          }
        );
        if (controller.signal.aborted)
          throw (
            controller.signal.reason ||
            new DOMException("Cancelled", "AbortError")
          );
        this.emit({ fullExport: "ready" });
        return result;
      } catch (cause) {
        if (cause?.code === "AUDIO_CACHE_MISSING") {
          await this.discardMissingAudio(download);
        }
        this.emit({
          fullExport:
            controller.signal.aborted || this.signal.aborted
              ? "cancelled"
              : "failed",
          exportError:
            controller.signal.aborted || this.signal.aborted
              ? undefined
              : cause.code || "AUDIO_EXPORT_FAILED",
        });
        throw cause;
      } finally {
        lease.release();
        this.signal.removeEventListener("abort", cancel);
        this.fullJob = undefined;
        this.fullExportController = undefined;
      }
    })();
    controller.signal.addEventListener("abort", () => lease.release(), {
      once: true,
    });
    return this.fullJob;
  }
  cancelFullExport() {
    this.fullExportController?.abort();
    this.emit({ fullExport: "cancelled" });
  }
  async dispose() {
    if (this.signal.aborted) return;
    this.controller.abort();
    for (const wake of this.mediaWaiters) wake();
    this.asrLease?.release();
    this.retainedAudio?.release();
    if (this.cacheMode === "session") {
      this.blocks.clear();
      this.postFailures.clear();
      this.download?.memory?.clear();
    }
    await Promise.allSettled([
      this.download?.dispose(),
      this.retainedAudio?.download.dispose(),
      this.work,
      this.indexWork,
      this.postWork,
      this.writes,
      this.audioReset,
    ]);
  }
}
