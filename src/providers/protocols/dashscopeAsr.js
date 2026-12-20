import { providerError } from "../capabilities";
import { toIso6391 } from "../sdk/languages";
import { encodeBytes } from "../sdk/encoding";
import { createSSEParser } from "../sdk/stream";
import { buildTextTaskMessages, parseTextTaskResult } from "../sdk/textTasks";

// 通义千问 DashScope 音频与多模态内置协议驱动（静态编译于宿主，替代旧版 script 插件）
const NO_SPEECH = "[NO_SPEECH]";
const AUDIO_FORMATS = {
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
};

function buildDashscopeUrl(baseUrl, path) {
  const raw = typeof baseUrl === "string" ? baseUrl.trim() : "";
  if (!raw) throw providerError("INVALID_INPUT", "Missing DashScope base URL.");
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw providerError("INVALID_INPUT", "Invalid DashScope base URL.");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.search ||
    parsed.hash
  ) {
    throw providerError("INVALID_INPUT", "Invalid DashScope base URL.");
  }
  return `${parsed.href.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

async function readAssetBytes(ctx, ref) {
  const blob = ctx.assets.get(ref);
  // 仅音频转写链路放宽至 16 MiB（与 transport.js 一致）；视觉协议仍保留独立的 8 MiB 限制。
  if (blob.size > 16 * 1024 * 1024)
    throw providerError("RESOURCE_BUDGET_EXCEEDED", "Asset exceeds 16 MiB.");
  const actualMime = String(blob.type || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const expectedMime = String(ref?.mimeType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (actualMime && expectedMime && actualMime !== expectedMime)
    throw providerError("INVALID_ASSET", "Asset MIME type mismatch.");
  return new Uint8Array(await blob.arrayBuffer());
}

async function encodeDashscopeAudio(input, ctx) {
  const mime = String(input.audio?.mimeType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const format = AUDIO_FORMATS[mime];
  if (!format)
    throw providerError("INVALID_ASSET", "Unsupported audio format.");
  const bytes = await readAssetBytes(ctx, input.audio);
  const data = encodeBytes(bytes, "base64");
  // M4A 为 MP4 容器中的 AAC 音频，保持原始字节并以 audio/mp4 标注 data URL
  return {
    data: `data:${format === "m4a" ? "audio/mp4" : mime};base64,${data}`,
    format,
  };
}

function decodeJson(raw) {
  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    throw providerError("INVALID_RESPONSE", "Invalid Qianwen ASR JSON.");
  }
}

export async function runDashscopeMultimodalAsr(resolved, input, ctx) {
  const audio = await encodeDashscopeAudio(input, ctx);
  const parameters = { format: audio.format };
  if (input.language && input.language !== "auto") {
    parameters.language_hints = [toIso6391(input.language)];
  }
  const response = await ctx.http.request({
    url: buildDashscopeUrl(
      resolved.baseUrl,
      "services/aigc/multimodal-generation/generation"
    ),
    method: "POST",
    auth: resolved.auth,
    headers: {
      "Content-Type": "application/json",
      "X-DashScope-SSE": "enable",
    },
    bodyType: "json",
    body: {
      model: resolved.model,
      input: {
        messages: [
          {
            role: "user",
            content: [
              { type: "input_audio", input_audio: { data: audio.data } },
            ],
          },
        ],
      },
      parameters,
    },
  });

  let frames;
  if (response.headers?.["content-type"]?.includes("text/event-stream")) {
    const parser = createSSEParser();
    frames = parser
      .push(response.body)
      .filter((frame) => frame.data.trim() !== "[DONE]")
      .map((frame) => decodeJson(frame.data));
    parser.finish();
  } else {
    frames = [decodeJson(response.body)];
  }

  let text = "";
  const segments = [];
  let stableWords = [];
  let finished = false;
  let previousEnd = 0;

  for (const frame of frames) {
    if (!frame?.output || frame.code) {
      throw providerError("PROVIDER_ERROR", "Qianwen ASR returned an error.");
    }
    const output = frame.output;
    const sentence = output.sentence;
    finished = sentence?.sentence_end === true;
    if (!finished) continue;
    let start = sentence.begin_time;
    const end = sentence.end_time;
    let sentenceText = sentence.text?.trim();
    const words = Array.isArray(sentence.words) ? sentence.words : [];
    if (
      typeof output.text !== "string" ||
      !sentenceText ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end <= start
    ) {
      throw providerError("INVALID_RESPONSE", "Invalid Qianwen ASR sentence.");
    }

    // 3.1 流式响应可能在后续分句中重复前缀文本与词时间戳，需按 previousEnd 对齐裁剪
    if (start < previousEnd) {
      const cutoff = previousEnd;
      const firstNewWord = words.find((word) => word.begin_time >= cutoff);
      if (!firstNewWord || !sentenceText.startsWith(text)) {
        throw providerError(
          "INVALID_RESPONSE",
          "Cannot align cumulative Qianwen ASR sentence."
        );
      }
      sentenceText = sentenceText.slice(text.length).trim();
      start = firstNewWord.begin_time;
    }
    if (!sentenceText || start >= end) {
      throw providerError(
        "INVALID_RESPONSE",
        "Missing new Qianwen ASR sentence."
      );
    }
    segments.push({ start: start / 1000, end: end / 1000, text: sentenceText });
    previousEnd = end;
    text = output.text.trim();

    const currentWords = words
      .filter(
        (word) =>
          word.fixed !== false &&
          Number.isFinite(word.begin_time) &&
          Number.isFinite(word.end_time) &&
          typeof word.text === "string"
      )
      .map((word) => ({
        start: word.begin_time / 1000,
        end: word.end_time / 1000,
        text: word.text + (word.punctuation || ""),
      }));
    if (currentWords.length) {
      stableWords = stableWords
        .filter((word) => word.end <= currentWords[0].start)
        .concat(currentWords);
    }
  }

  if (!finished || !text) {
    throw providerError(
      "INCOMPLETE_RESPONSE",
      "Qianwen ASR ended before the final sentence."
    );
  }
  return ctx.helpers.openai.audio.parseTranscription({
    status: response.status,
    body: { text, segments, words: stableWords },
  });
}

async function readOmniStream(content, resolved, ctx) {
  const sdk = ctx.helpers.openai.chatCompletions;
  const request = sdk.buildRequest({
    ...resolved.parameters,
    baseUrl: resolved.baseUrl,
    model: resolved.model,
    auth: resolved.auth,
    messages: [{ role: "user", content }],
    stream: true,
    enable_thinking: false,
  });
  const parser = sdk.createStreamParser();
  for await (const frame of ctx.http.stream(request)) {
    if (frame.type === "headers") {
      if (frame.status < 200 || frame.status >= 300) {
        throw providerError("HTTP_ERROR", `Qianwen Omni HTTP ${frame.status}`);
      }
    } else if (frame.type === "sse") {
      parser.push(frame.data);
    }
  }
  return parser.finish().text.trim();
}

export async function runDashscopeOmniTranscribe(resolved, input, ctx) {
  if (input.requireTimestamps) {
    throw providerError(
      "TASK_UNSUPPORTED",
      "This Qianwen service returns transcripts without timestamps."
    );
  }
  const audio = await encodeDashscopeAudio(input, ctx);
  const text = await readOmniStream(
    [
      { type: "input_audio", input_audio: audio },
      {
        type: "text",
        text: `Transcribe the speech verbatim in its original language. Return only the transcript, or ${NO_SPEECH} if there is no speech.`,
      },
    ],
    resolved,
    ctx
  );
  if (!text) {
    throw providerError(
      "INVALID_RESPONSE",
      "Qianwen Omni returned an empty transcript."
    );
  }
  return { text: text === NO_SPEECH ? "" : text };
}

export async function runDashscopeOmniVision(
  resolved,
  input,
  ctx,
  descriptor = {}
) {
  const sdk = ctx.helpers.openai.chatCompletions;
  const messages = await sdk.prepareMessages(
    buildTextTaskMessages("parseImage", input, descriptor),
    async (ref) => {
      const blob = ctx.assets.get(ref);
      if (blob.size > 8 * 1024 * 1024)
        throw providerError("RESOURCE_BUDGET_EXCEEDED", "Asset exceeds 8 MiB.");
      if (blob.type !== ref.mimeType)
        throw providerError("INVALID_ASSET", "Asset MIME type mismatch.");
      return blob.arrayBuffer();
    }
  );
  const text = await readOmniStream(messages[0].content, resolved, ctx);
  return parseTextTaskResult("parseImage", text, input, {
    ...descriptor,
    coordinates: false,
  });
}

function qwenMtUniLanguageCode(value) {
  let code = String(value || "")
    .trim()
    .toLowerCase();
  if (code === "ro_ur" || code === "ro-ur") return "ro_ur";
  code = code.replace(/_/g, "-");
  if (/^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(code)) return "zh-tw";
  if (code === "pt-pt") return code;
  const base = code.split("-")[0];
  if (base === "fil") return "tl";
  if (base === "iw") return "he";
  return base;
}

export async function runDashscopeMtUni(resolved, input, ctx) {
  const texts = input.items.map((item) => {
    if (
      input.textFormat === "html" &&
      /<(?:\/?(?:i|a|b|x|span)\d+|(?:i|a|b|x|span) i=\d+)>/i.test(item.text)
    ) {
      throw providerError(
        "INVALID_INPUT",
        "Disable rich-text translation to use Qwen-MT-Uni on this page."
      );
    }
    return item.text;
  });
  const batch = input.translationMode === "batch" || texts.length > 1;
  const requestInput = {
    source_texts: batch ? texts : texts[0],
    target_lang: qwenMtUniLanguageCode(input.targetLanguage),
    ...(input.sourceLanguage &&
      input.sourceLanguage !== "auto" && {
        source_lang: qwenMtUniLanguageCode(input.sourceLanguage),
      }),
  };
  const response = await ctx.http.request({
    url: buildDashscopeUrl(
      resolved.baseUrl,
      "services/aigc/multimodal-generation/generation"
    ),
    method: "POST",
    auth: resolved.auth,
    bodyType: "json",
    responseType: "text",
    body: { model: resolved.model || "qwen-mt-uni", input: requestInput },
  });
  let data;
  try {
    data = JSON.parse(response.body);
  } catch {
    throw providerError("INVALID_RESPONSE", "Invalid Qwen-MT-Uni JSON.");
  }
  const output = data?.output;
  const errorCode = typeof data?.code === "string" ? data.code.trim() : "";
  if (errorCode || output?.Success === false) {
    const detail = data.message || output?.Message || "Translation failed.";
    const code = errorCode || output?.Code;
    const requestId = data.request_id || output?.RequestId;
    throw providerError(
      "PROVIDER_ERROR",
      `Qwen-MT-Uni${code == null ? "" : ` [${code}]`}: ${detail}${
        requestId ? ` (request ID: ${requestId})` : ""
      }`
    );
  }
  const translated = output?.Data?.TranslatedTexts;
  if (
    output?.Success !== true ||
    (batch
      ? !Array.isArray(translated) || translated.length !== texts.length
      : typeof translated !== "string")
  ) {
    throw providerError(
      "INVALID_RESPONSE",
      "Qwen-MT-Uni returned an unexpected translation result."
    );
  }
  const results = batch ? translated : [translated];
  return {
    items: input.items.map((item, index) => {
      const text = results[index];
      if (typeof text !== "string" || !text.trim()) {
        throw providerError(
          "INVALID_RESPONSE",
          "Qwen-MT-Uni returned an empty or invalid translation."
        );
      }
      const placeholders = item.text.match(/\{\{\d+\}\}/g);
      if (
        placeholders &&
        placeholders.sort().join() !==
          (text.match(/\{\{\d+\}\}/g) || []).sort().join()
      ) {
        throw providerError(
          "INVALID_RESPONSE",
          "Qwen-MT-Uni did not preserve the original placeholders."
        );
      }
      return { id: item.id, text };
    }),
  };
}
