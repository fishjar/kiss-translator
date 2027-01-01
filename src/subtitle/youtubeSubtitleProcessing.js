import {
  OPT_LANGS_TO_CODE,
  OPT_TRANS_MICROSOFT,
  OPT_LANGS_SPEC_DEFAULT,
} from "../config";
import { logger } from "../libs/log.js";
import { normalizeLanguageCode } from "../libs/language.js";
import { intelligentSentenceBreak } from "./sentenceBreaker.js";
import {
  isCensoredBracketContent,
  isNonSpeechSegment,
  splitSubtitleWords,
} from "./subtitleTextClassification.js";

const NO_SPACE_LANGUAGES = ["zh", "ja", "ko", "th", "lo", "km", "my"];

export function isAsrCaptionTrack(track) {
  return track?.kind === "asr" || String(track?.vssId || "").startsWith("a.");
}

/**
 * YouTube 字幕文本处理层。
 * 只负责语言映射、timedtext 事件清洗、展平、切块和内置断句，不发起 AI 请求，也不触碰页面 DOM。
 */

/**
 * 将 YouTube 字幕语言编码映射为项目翻译 API 使用的源语言编码。
 *
 * @param {string} lang YouTube timedtext 语言编码。
 * @returns {string} 项目内部识别的语言编码，无法识别时返回 auto。
 */
export function getFromLang(lang) {
  const normalizedLang = normalizeLanguageCode(lang);
  if (normalizedLang) return normalizedLang;

  return (
    OPT_LANGS_SPEC_DEFAULT.get(lang) ||
    OPT_LANGS_TO_CODE[OPT_TRANS_MICROSOFT].get(lang) ||
    "auto"
  );
}

/**
 * 清洗 YouTube timedtext 字幕片段中的 HTML 标签、零宽污染和多余空白。
 *
 * @param {string} [utf8=""] 原始 utf8 字幕片段文本。
 * @returns {string} 可展示和断句的纯文本。
 */
export function cleanTimedText(utf8 = "") {
  return (
    String(utf8)
      .replace(/<[^>]+>/g, "")
      // 当前异常 timedtext 中实际污染字幕的是 U+200B 零宽空格。
      // 这里只移除 U+200B，避免误删 U+200C/U+200D 等对部分语言文字成形有意义的字符。
      .replace(/\u200B/g, "")
      .trim()
      .replace(/\s+/g, " ")
  );
}

/**
 * 按词长比例将自动字幕的粗粒度空格文本展开为连续的时间片段。
 * 无安全分词边界或无有效时长时保持原片段。
 */
function expandCoarseTimedText(text, start, end) {
  const words = splitSubtitleWords(text);
  if (words.length < 2 || !Number.isFinite(end) || end <= start) return null;

  const totalWeight = words.reduce((total, word) => total + word.length, 0);
  let elapsedWeight = 0;

  return words.map((word, index) => {
    const wordStart = start + ((end - start) * elapsedWeight) / totalWeight;
    elapsedWeight += word.length;
    const wordEnd =
      index === words.length - 1
        ? end
        : start + ((end - start) * elapsedWeight) / totalWeight;
    return { text: word, start: wordStart, end: wordEnd };
  });
}

function getTimedTextEventText(event = {}) {
  const segs = Array.isArray(event.segs) ? event.segs : [];
  return cleanTimedText(segs.map((seg) => seg?.utf8).join(" "));
}
function getTimedTextEventKey(event = {}) {
  const visibleText = getTimedTextEventText(event);
  if (!visibleText) return "";
  return `${Number(event.tStartMs) || 0}|${Number(event.dDurationMs) || 0}|${visibleText}`;
}

const shouldRetainTimedTextEvent = (eventKey, lastVisibleEventKey) =>
  !eventKey || eventKey !== lastVisibleEventKey;

function findNextEffectiveEventStart(
  sourceEvents,
  eventIndex,
  lastEventKey,
  currentStart
) {
  for (let index = eventIndex + 1; index < sourceEvents.length; index += 1) {
    const event = sourceEvents[index] || {};
    const eventKey = getTimedTextEventKey(event);
    if (!shouldRetainTimedTextEvent(eventKey, lastEventKey)) continue;
    lastEventKey = eventKey;
    const eventStart = Number(event.tStartMs);
    if (Number.isFinite(eventStart) && eventStart > currentStart) {
      return eventStart;
    }
  }
  return NaN;
}

/**
 * 一次完成 YouTube json3 events 的文本清洗、相邻重复事件去除和时间轴展平。
 * 原始输入不会被修改；统计断句读取 events，规则和 AI 断句读取已过滤非语音片段的 flatEvents。
 *
 * @param {Array<object>} [rawEvents=[]] YouTube 原始 json3 events。
 * @param {string} [fromLang="auto"] 字幕源语言代码。
 * @returns {{events:Array<object>, flatEvents:Array<object>, filteredNonSpeechCount:number}}
 */
export function prepareTimedTextEvents(
  rawEvents = [],
  fromLang = "auto",
  { isAsr = false } = {}
) {
  const sourceEvents = Array.isArray(rawEvents) ? rawEvents : [];
  const canExpandCoarseText = !NO_SPACE_LANGUAGES.some((lang) =>
    String(fromLang).startsWith(lang)
  );
  const events = [];
  const flatEvents = [];
  let filteredNonSpeechCount = 0;
  let buffer = null;
  let lastVisibleEventKey = "";

  const flushBuffer = (endAt) => {
    if (!buffer) return;
    if (!buffer.end || (Number.isFinite(endAt) && buffer.end > endAt)) {
      buffer.end = endAt;
    }
    if (Number.isFinite(buffer.end) && buffer.end > buffer.start) {
      flatEvents.push(buffer);
    }
    buffer = null;
  };

  for (let eventIndex = 0; eventIndex < sourceEvents.length; eventIndex += 1) {
    const rawEvent = sourceEvents[eventIndex];
    const event = rawEvent || {};
    const rawSegs = Array.isArray(event.segs) ? event.segs : [];
    const tStartMs = Number(event.tStartMs) || 0;
    const dDurationMs = Number(event.dDurationMs) || 0;
    const isLineBreak =
      event.aAppend === 1 && rawSegs.length === 1 && rawSegs[0]?.utf8 === "\n";

    const normalizedSegs = rawSegs.map((seg) => ({
      ...seg,
      // 统计断句仍需识别 YouTube 的物理换行控制信号。
      utf8: isLineBreak ? "\n" : cleanTimedText(seg?.utf8),
    }));
    const eventKey = getTimedTextEventKey(event);

    // 只删除相邻且时间、时长、可见文本完全相同的重复事件。
    if (!shouldRetainTimedTextEvent(eventKey, lastVisibleEventKey)) continue;

    const canonicalEvent = { ...event, segs: normalizedSegs };
    events.push(canonicalEvent);
    lastVisibleEventKey = eventKey;

    // Group fragments that cannot be timed separately. Keep explicit timing
    // boundaries and the original whitespace of inline caption fragments.
    const timedSegs = [];
    for (const [segIndex, seg] of normalizedSegs.entries()) {
      const previous = timedSegs[timedSegs.length - 1];
      const offset =
        seg.tOffsetMs == null
          ? (previous?.tOffsetMs ?? 0)
          : Number(seg.tOffsetMs) || 0;
      const rawText = String(rawSegs[segIndex]?.utf8 ?? "");
      const hasAsrConfidence = Object.prototype.hasOwnProperty.call(
        seg,
        "acAsrConf"
      );
      const nonSpeech = isNonSpeechSegment(seg.utf8);
      if (!isLineBreak && previous?.tOffsetMs === offset) {
        if (!seg.utf8) {
          if (canExpandCoarseText && !previous.nonSpeech) {
            previous.rawText += rawText;
          }
          continue;
        }
        if (nonSpeech) {
          filteredNonSpeechCount += 1;
          continue;
        }
        if (previous.nonSpeech || !previous.utf8) {
          if (previous.nonSpeech) filteredNonSpeechCount += 1;
          timedSegs.pop();
        } else {
          const isAsrFragment =
            isAsr || previous.hasAsrConfidence || hasAsrConfidence;
          const separator = canExpandCoarseText && isAsrFragment ? " " : "";
          previous.rawText += separator + rawText;
          previous.utf8 = cleanTimedText(previous.rawText);
          previous.hasAsrConfidence ||= hasAsrConfidence;
          continue;
        }
      }
      timedSegs.push({
        utf8: seg.utf8,
        tOffsetMs: offset,
        rawText,
        hasAsrConfidence,
        nonSpeech,
      });
    }

    for (let index = 0; index < timedSegs.length; index += 1) {
      const { utf8, tOffsetMs, hasAsrConfidence, nonSpeech } = timedSegs[index];
      const text = cleanTimedText(utf8);
      const start = tStartMs + (Number(tOffsetMs) || 0);

      if (!text) {
        // json3 换行控制偶尔比前一事件的末尾词更早；这种倒退断点不能截掉未来词。
        if (!buffer || start > buffer.start) flushBuffer(start);
        continue;
      }

      if (nonSpeech) {
        // 在声音说明开始处结束前一个语音片段，保留真实静音间隔供后续断句判断。
        flushBuffer(start);
        filteredNonSpeechCount += 1;
        continue;
      }

      flushBuffer(start);
      const nextOffset =
        index === timedSegs.length - 1
          ? dDurationMs
          : Number(timedSegs[index + 1]?.tOffsetMs) || 0;
      const declaredEnd = tStartMs + nextOffset;
      const nextEventStart = findNextEffectiveEventStart(
        sourceEvents,
        eventIndex,
        lastVisibleEventKey,
        start
      );
      const effectiveEnd =
        index === timedSegs.length - 1 &&
        Number.isFinite(nextEventStart) &&
        nextEventStart > start
          ? Math.min(declaredEnd, nextEventStart)
          : declaredEnd;
      const isAsrSegment = isAsr || hasAsrConfidence;
      const expanded =
        isAsrSegment && canExpandCoarseText && text.includes(" ")
          ? expandCoarseTimedText(text, start, effectiveEnd)
          : null;
      if (expanded) {
        flatEvents.push(...expanded.slice(0, -1));
        buffer = expanded[expanded.length - 1];
        continue;
      }

      buffer = { text, start };
      if (index === timedSegs.length - 1) {
        buffer.end = tStartMs + dDurationMs;
      }
    }
  }

  flushBuffer(buffer?.end);

  return {
    events,
    flatEvents: flatEvents.filter(
      (item) =>
        item &&
        Number.isFinite(item.start) &&
        Number.isFinite(item.end) &&
        item.end > item.start
    ),
    filteredNonSpeechCount,
  };
}

/**
 * 判断字幕行是否存在过多异常长行。
 * 长行占比过高时，视为源字幕排版质量较差，应停止自动合并分段。
 *
 * @param {Array<object>} lines 待检测的字幕行数组。
 * @param {number} [lengthThreshold=200] 判定为长行的字符数阈值。
 * @param {number} [percentageThreshold=0.1] 长行占比阈值。
 * @returns {boolean} 字幕质量较差时返回 true。
 */
export function isQualityPoor(
  lines,
  lengthThreshold = 200,
  percentageThreshold = 0.1
) {
  if (lines.length === 0) return false;
  const longLinesCount = lines.filter(
    (line) => line.text.length > lengthThreshold
  ).length;
  logger.child("subtitle").debug("Youtube Provider: quality check", {
    longLinesCount,
    totalLines: lines.length,
    percentage: longLinesCount / lines.length,
  });
  return longLinesCount / lines.length > percentageThreshold;
}

// 声音说明也可能按词拆开。对没有闭合的括号只向前查看一行（默认 15 个词），避免反复扫描整条轨道。
function findInlineBracketEnd(events, start, timeout) {
  const closers = [];
  const parts = [];
  for (let i = start; i < events.length && i < start + 15; i++) {
    if (i > start && events[i].start - events[i - 1].end > timeout) break;
    const text = events[i].text || "";
    for (let pos = 0; pos < text.length; pos++) {
      const bracket = text[pos];
      if (bracket === "(" || bracket === "[") {
        closers.push(bracket === "(" ? ")" : "]");
        continue;
      }
      if (bracket !== ")" && bracket !== "]") continue;
      if (closers.pop() !== bracket) return -1;
      if (closers.length) continue;

      parts.push(text.slice(0, pos));
      const content = parts.join(" ").slice(1).trim();
      // 脏话占位符（如 `[ __ ]`、`[***]`）属于行内语音词，不应触发新行断句，
      // 即使后面紧跟冒号（如 `He said [ __ ]: here we go.`）也不能误判为说话人标记。
      if (bracket === "]" && isCensoredBracketContent(content)) return i;
      const next = events[i + 1];
      let suffix = text.slice(pos + 1);
      if (!suffix.trim() && next && next.start - events[i].end <= timeout) {
        suffix = ` ${next.text || ""}`;
      }
      if (/^\s*[:：]/.test(suffix)) return -1; // [A]: 是说话人标记。
      // 没有冒号时只把句首形式视作新说话人；如 [A] and [B] 中的小写续文仍接在上一句。
      if (
        bracket === "]" &&
        /^(?:\p{Nd}+\p{L}?|\p{Lu})$/u.test(content) &&
        /^\s+(?:(?:[\p{Quotation_Mark}…¿¡]|\.{3})\s*)*(?!\p{Lowercase})[\p{L}\p{Nd}]/u.test(
          suffix
        )
      ) {
        return -1;
      }
      // 加号也常出现在声音说明中。用 0 代表每个变量或数值，只接受由这些操作数组成的简单算式。
      const operands = content
        .replace(/\p{Nd}+(?:[.,]\p{Nd}+)?/gu, "0")
        .replace(/0?[a-zA-Z\p{Script=Greek}]/gu, "0");
      const isMath =
        /(?!\+)\p{Sm}/u.test(content) ||
        /^[+-]?0(?:\s*[-+*/^]\s*[+-]?0)*$/.test(operands);
      return isMath ? i : -1;
    }
    parts.push(text);
  }
  return -1;
}

/**
 * 核心断句分行状态机算法，主要用于英文和欧系空格分隔语系。
 *
 * @param {object} [param0={}] 参数对象。
 * @param {Array<object>} param0.flatEvents 展平后的字幕事件流。
 * @param {boolean} [param0.usePause=false] 是否启用弱暂停和逻辑连词辅助断行。
 * @param {boolean} [param0.usePauseWords=true] 是否按英文连词断行，仅在 usePause 时生效。
 * @param {number} [param0.timeout=1000] 单词间静音间隔断行阈值，单位毫秒。
 * @param {number} [param0.maxWords=15] 单行最大单词数。
 * @param {number} [param0.maxDurationMs=10000] 单行最大持续时间，单位毫秒。
 * @returns {Array<object>} 分行后的字幕条目。
 */
export function processSubtitles({
  flatEvents,
  usePause = false,
  usePauseWords = true,
  timeout = 1000,
  maxWords = 15,
  maxDurationMs = 10000,
  maxChars = Infinity,
} = {}) {
  // REVIEW: pause 连词词库仍然硬编码为英文单词。
  // 对西语、法语、德语等其他空格分隔语言，逻辑连词切分支持仍有局限。
  const groupedPauseWords = {
    1: new Set([
      "actually",
      "also",
      "although",
      "and",
      "anyway",
      "as",
      "basically",
      "because",
      "but",
      "eventually",
      "frankly",
      "honestly",
      "hopefully",
      "however",
      "if",
      "instead",
      "it's",
      "just",
      "let's",
      "like",
      "literally",
      "maybe",
      "meanwhile",
      "nevertheless",
      "nonetheless",
      "now",
      "okay",
      "or",
      "otherwise",
      "perhaps",
      "personally",
      "probably",
      "right",
      "since",
      "so",
      "suddenly",
      "that's",
      "then",
      "there's",
      "therefore",
      "though",
      "thus",
      "unless",
      "until",
      "well",
      "while",
    ]),
  };

  const sentences = [];
  let currentBuffer = [];
  let bufferWordCount = 0;
  let bufferLength = 0;
  let inlineBracketEnd = -1;

  const flushBuffer = () => {
    if (currentBuffer.length > 0) {
      sentences.push({
        text: currentBuffer.map((s) => s.text).join(" "),
        start: currentBuffer[0].start,
        end: currentBuffer[currentBuffer.length - 1].end,
      });
    }
    currentBuffer = [];
    bufferWordCount = 0;
    bufferLength = 0;
  };

  flatEvents.forEach((segment, index) => {
    if (!segment.text) return;

    let startsWithSign = segment.text.startsWith("♪");
    if (index > inlineBracketEnd && /^[[(]/.test(segment.text)) {
      inlineBracketEnd = findInlineBracketEnd(flatEvents, index, timeout);
      startsWithSign = inlineBracketEnd < 0;
    }
    const lastSegment = currentBuffer[currentBuffer.length - 1];

    if (lastSegment) {
      const isEndOfSentence = /[.?!…][”’"'\])]*$/.test(lastSegment.text);
      const isPauseOfSentence = /[,]$/.test(lastSegment.text);
      const isTimeout = segment.start - lastSegment.end > timeout;
      const isDurationExceeded =
        segment.end - currentBuffer[0].start > maxDurationMs;
      const isLengthExceeded =
        bufferLength + 1 + segment.text.length > maxChars;
      const isWordLimitExceeded =
        (usePause || isPauseOfSentence) && bufferWordCount >= maxWords;
      // 语音识别的对齐词可能带前导空格（如 " but"），仅匹配时去掉，不改原文。
      const startsWithPauseWord =
        usePause &&
        usePauseWords &&
        groupedPauseWords["1"].has(
          segment.text.trimStart().toLowerCase().split(/\s+/)[0]
        ) &&
        currentBuffer.length > 1;
      // 二次切分时避免产生 start === end 的字幕：
      // 零时长的词（句中或句末）在上一行放得下时（不超字符数、词数、时长，也没有静音间隔）并入上一行，
      // 不再按连词等条件断开；放不下就照常断行，由它开始下一行。
      // 当前行还没有有效时长（只含零时长的词）时不断开，让它并入下一个有时长的词。
      const isZeroDuration = segment.end <= segment.start;
      const fitsPreviousLine =
        !isTimeout &&
        !isDurationExceeded &&
        !isLengthExceeded &&
        !isWordLimitExceeded;
      const hasNoValidInterval = lastSegment.end <= currentBuffer[0].start;
      const keepsZeroDurationAttached =
        usePause &&
        ((isZeroDuration && fitsPreviousLine) || hasNoValidInterval);

      if (
        !keepsZeroDurationAttached &&
        (isEndOfSentence ||
          isTimeout ||
          isDurationExceeded ||
          isLengthExceeded ||
          isWordLimitExceeded ||
          startsWithSign ||
          startsWithPauseWord)
      ) {
        flushBuffer();
      }
    }

    currentBuffer.push(segment);
    bufferWordCount += splitSubtitleWords(segment.text).length;
    bufferLength += segment.text.length + (currentBuffer.length > 1 ? 1 : 0);
  });

  flushBuffer();

  if (usePause && sentences.length >= 2) {
    const tail = sentences[sentences.length - 1];
    const previous = sentences[sentences.length - 2];
    if (tail.end <= tail.start && previous.end > previous.start) {
      // 末尾没有下一行可接收零时长的词。允许上一行超出字数上限，保留其原有时间范围。
      previous.text += ` ${tail.text}`;
      sentences.pop();
    }
  }
  for (const sentence of sentences) {
    sentence.text = sentence.text.trim();
  }
  return sentences;
}

/**
 * 基础字幕格式化处理函数，支持按语言特性自适应分段。
 *
 * @param {Array<object>} flatEvents 展平后的字幕事件流。
 * @param {string} lang 字幕源语言代码。
 * @param {object} [options={}] 格式化配置。
 * @param {number} [options.longSentenceThreshold=120] 超长句二次切分阈值。
 * @returns {Array<object>} 格式化后的字幕条目。
 */
export function formatSubtitles(
  flatEvents,
  lang,
  { longSentenceThreshold = 120 } = {}
) {
  if (!flatEvents?.length) return [];

  if (NO_SPACE_LANGUAGES.some((l) => lang?.startsWith(l))) {
    const subtitles = [];

    if (isQualityPoor(flatEvents, 5, 0.5)) {
      return flatEvents;
    }

    let currentLine = null;
    const MAX_LENGTH = Math.min(30, longSentenceThreshold);
    const PAUSE_THRESHOLD_MS = 1000;

    for (const segment of flatEvents) {
      if (segment.text) {
        // 无标点字幕遇到明显静音时先结束上一句，避免跨越长停顿合并。
        if (
          currentLine &&
          (segment.start - currentLine.end > PAUSE_THRESHOLD_MS ||
            segment.end - currentLine.start > 10000 ||
            currentLine.text.length + segment.text.length > MAX_LENGTH)
        ) {
          subtitles.push(currentLine);
          currentLine = null;
        }

        if (!currentLine) {
          currentLine = {
            text: segment.text,
            start: segment.start,
            end: segment.end,
          };
        } else {
          currentLine.text += segment.text;
          currentLine.end = segment.end;
        }

        // 中文和日文句末可能带引号或括号，仍应在当前时间事件处立即落句。
        const isEndOfSentence = /[。！？.!?…][”’"'」』】）》）\]]*$/.test(
          segment.text
        );
        if (isEndOfSentence || currentLine.text.length >= MAX_LENGTH) {
          subtitles.push(currentLine);
          currentLine = null;
        }
      } else if (currentLine) {
        subtitles.push(currentLine);
        currentLine = null;
      }
    }

    if (currentLine) {
      subtitles.push(currentLine);
    }

    return subtitles;
  }

  // 首轮不限制字符数：若在此处按 longSentenceThreshold 硬截断，
  // 超长句会在任意词后被切开，下面按连词和词数的二次切分将永远不会触发。
  // 多个事件组成的超长句，字符上限由二次切分的 maxChars 保证。
  let subtitles = processSubtitles({ flatEvents });

  const result = [];
  let cursor = 0;
  for (const sub of subtitles) {
    // 只含空白的事件不改变 trim 后的文本，跳过它们，避免被算进本句。
    while (cursor < flatEvents.length && !flatEvents[cursor].text?.trim()) {
      cursor++;
    }
    // 首轮句子由 flatEvents 中连续的非空事件按顺序组成，这里按顺序取回，
    // 避免按时间区间筛选时漏掉零时长事件或重复收录时间重叠的事件。
    // 文本逐个累加（与 flushBuffer 的 join(" ") 等价），长度够了才比较，避免每次重新拼接。
    // 句中只含空白的事件参与文本比对，但不交给二次切分，否则会切出空行。
    const subEvents = [];
    let joined = "";
    let joinedCount = 0;
    while (
      cursor < flatEvents.length &&
      !(joined.length >= sub.text.length && joined.trim() === sub.text)
    ) {
      const event = flatEvents[cursor++];
      if (event.text) {
        joined = joinedCount++ ? `${joined} ${event.text}` : event.text;
        if (event.text.trim()) subEvents.push(event);
      }
    }

    if (sub.text.length > longSentenceThreshold) {
      if (subEvents.length > 1) {
        logger
          .child("subtitle")
          .debug("Youtube Provider: re-processing long sentence with pause", {
            length: sub.text.length,
            text: sub.text.slice(0, 50) + "...",
          });
        const reProcessed = processSubtitles({
          flatEvents: subEvents,
          usePause: true,
          // 连词词库只有英文，其他空格分隔语言只按词数和字符数切分。
          usePauseWords: !lang || lang.toLowerCase().startsWith("en"),
          maxChars: longSentenceThreshold,
        });
        result.push(...reProcessed);
      } else {
        result.push(sub);
      }
    } else {
      result.push(sub);
    }
  }
  subtitles = result;

  return subtitles;
}

/**
 * 基于启发式统计算法提取字幕分句。
 *
 * @param {Array<object>} events 清洗后的 YouTube json3 events。
 * @returns {Array<object>|null} 统计算法生成的字幕条目，异常时返回 null。
 */
export function algorithmicSegment(events, params) {
  try {
    const algorithmicSubtitles = intelligentSentenceBreak({ events }, params);
    return algorithmicSubtitles.map((sub) => ({
      text: sub.text,
      start: sub.start,
      end: sub.end,
      translation: "",
    }));
  } catch (error) {
    logger
      .child("subtitle")
      .warn("Youtube Provider: Error in algorithmic segmentation", error);
    return null;
  }
}

/**
 * 内置兜底断句方法。
 * 根据配置选择统计断句或内置规则断句。
 *
 * @param {Array<object>} events 清洗后的 YouTube json3 events。
 * @param {Array<object>} flatEvents 展平后的字幕事件流。
 * @param {string} fromLang 字幕源语言代码。
 * @param {object} [setting={}] 字幕处理配置。
 * @returns {Array<object>} 格式化后的字幕条目。
 */
export function builtinSegment(events, flatEvents, fromLang, setting = {}) {
  return runBuiltinSegmentation({
    events,
    flatEvents,
    fromLang,
    mode: setting.useAlgorithmBreaker,
    longSentenceThreshold: setting.longSentenceThreshold,
    isAsr: Boolean(setting.isAsrTrack),
  });
}

/**
 * 统一运行规则或统计算法，并始终返回标准 SubtitleCue 结构。
 */
export function runBuiltinSegmentation({
  events = [],
  flatEvents = [],
  fromLang = "auto",
  mode = "rule",
  longSentenceThreshold = 120,
  isAsr = false,
} = {}) {
  const toCues = (items) =>
    (items || []).map((item) => ({
      start: item.start,
      end: item.end,
      text: item.text,
      translation: item.translation || "",
    }));

  if (mode === "statistical") {
    logger
      .child("subtitle")
      .debug("Youtube Provider: Sentence break mode: STATISTICAL");
    const result = algorithmicSegment(events, {
      maxChars: longSentenceThreshold,
      fromLang,
      isAsr,
    });
    if (result?.length) return toCues(result);
    logger
      .child("subtitle")
      .warn(
        "Youtube Provider: Statistical segmentation returned empty, falling back to rule"
      );
  }

  logger.child("subtitle").debug("Youtube Provider: Sentence break mode: RULE");
  return toCues(
    formatSubtitles(flatEvents, fromLang, { longSentenceThreshold })
  );
}

/**
 * 将展平字幕流按文本长度切分为适合 AI 分批处理的块。
 *
 * @param {Array<object>} flatEvents 展平后的字幕事件流。
 * @param {number} [chunkLength=1000] 目标分块字符数。
 * @returns {Array<Array<object>>} 字幕事件分块。
 */
export function splitEventsIntoChunks(flatEvents, chunkLength = 1000) {
  if (!flatEvents || flatEvents.length === 0) {
    return [];
  }

  const eventChunks = [];
  let currentChunk = [];
  let currentChunkTextLength = 0;
  const maxChunkLength = Math.max(1, Number(chunkLength) || 1000);
  const preferredBoundaryLength = Math.floor(maxChunkLength * 0.8);
  const PAUSE_THRESHOLD_MS = 1000;

  const flushChunk = () => {
    if (!currentChunk.length) return;
    eventChunks.push(currentChunk);
    currentChunk = [];
    currentChunkTextLength = 0;
  };

  for (let i = 0; i < flatEvents.length; i++) {
    const event = flatEvents[i];
    const eventLength = String(event?.text || "").length;

    if (
      currentChunk.length &&
      currentChunkTextLength + eventLength > maxChunkLength
    ) {
      flushChunk();
    }

    currentChunk.push(event);
    currentChunkTextLength += eventLength;

    const isLastEvent = i === flatEvents.length - 1;
    if (!isLastEvent && currentChunkTextLength >= preferredBoundaryLength) {
      // 只有句末标点（含中日文句末标点，可带闭合引号或括号）才算句末；单独的 ")" 或 "]"（如 f(x)）不算。
      const isEndOfSentence = /[。！？.?!…][”’"'」』】）》\])]*$/.test(
        event.text
      );
      const nextEvent = flatEvents[i + 1];
      const pauseDuration = nextEvent.start - event.end;
      if (isEndOfSentence || pauseDuration > PAUSE_THRESHOLD_MS) {
        flushChunk();
      }
    }
  }

  flushChunk();

  return eventChunks;
}
