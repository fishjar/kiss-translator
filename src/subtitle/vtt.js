import { decodeHTMLEntities } from "../libs/html.js";

/**
 * 将多种格式的VTT时间戳字符串转换为毫秒数。
 * 兼容以下格式：
 * - mmm (例如，纯毫秒数 "291040")
 * - MM:SS (例如，"00:03")
 * - HH:MM:SS (例如，"01:02:03")
 * - MM:SS.mmm (例如，"00:07.980")
 * - HH:MM:SS.mmm (例如，"01:02:03.456")
 * - MM:SS:mmm (例如，"00:07:536"，以冒号隔开毫秒的非标格式)
 *
 * @param {string} timestamp - VTT时间戳字符串
 * @returns {number} - 转换后的总毫秒数数值
 */
function parseTimestampToMilliseconds(timestamp) {
  // WebVTT 结束时间戳后面可能附带 cue settings（如 "00:00:02.5 align:start position:10.5%"），
  // 仅取首个空白分隔的时间 token，避免设置项干扰小数补位或小数点拆分。
  const ts = timestamp.trim().split(/\s+/)[0] || "";
  if (!ts) {
    return 0;
  }

  // 如果时间戳不包含冒号 ":" 且不包含点号 "."，说明它是一个纯毫秒数字符串，直接转换为整型返回
  if (!ts.includes(":") && !ts.includes(".")) {
    return parseInt(ts, 10) || 0;
  }

  let timePart = ts;
  let msPart = "0";

  // 分离时间主部与毫秒部分
  if (ts.includes(".")) {
    // 针对标准的 "时间.毫秒" 格式 (如 01:02:03.456)
    const parts = ts.split(".");
    timePart = parts[0];
    msPart = parts[1];
  } else {
    // 针对非标的 "时间:毫秒" 格式 (如 00:07:536)
    const colonParts = ts.split(":");
    // 如果冒号分隔出的最后一项长度为 3，则视其为毫秒部分并提取出来
    if (
      colonParts.length > 1 &&
      colonParts[colonParts.length - 1].length === 3
    ) {
      msPart = colonParts.pop();
      timePart = colonParts.join(":");
    }
  }

  // 将时间主部按照冒号拆分为分量数组，并转换为整数
  const timeComponents = timePart.split(":").map((p) => parseInt(p, 10) || 0);
  let hours = 0,
    minutes = 0,
    seconds = 0;

  // 根据拆分出的时间分量个数进行映射
  if (timeComponents.length === 3) {
    // 包含 时:分:秒
    [hours, minutes, seconds] = timeComponents;
  } else if (timeComponents.length === 2) {
    // 仅包含 分:秒
    [minutes, seconds] = timeComponents;
  } else if (timeComponents.length === 1) {
    // 仅包含 秒
    [seconds] = timeComponents;
  }

  // 毫秒数部分补齐 3 位（例如 "9" 变为 "900"），转换为整数
  const milliseconds = parseInt(msPart.padEnd(3, "0"), 10) || 0;

  // 计算并返回总毫秒数
  return (hours * 3600 + minutes * 60 + seconds) * 1000 + milliseconds;
}

/**
 * 将毫秒数转换为标准 VTT 时间戳格式的字符串 (HH:MM:SS.mmm)。
 *
 * @param {number} ms - 总毫秒数
 * @returns {string} - 格式化后的 VTT 时间戳字符串 (HH:MM:SS.mmm)
 */
function formatMillisecondsToTimestamp(ms) {
  // Times converted from seconds (e.g. ASR) can be fractional, like 32299.999999999996
  const totalMs = Math.round(ms);
  const totalSeconds = Math.floor(totalMs / 1000);
  const milliseconds = String(totalMs % 1000).padStart(3, "0");

  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");

  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const minutes = String(totalMinutes % 60).padStart(2, "0");

  return `${hours}:${minutes}:${seconds}.${milliseconds}`;
}

/**
 * 解析包含双语字幕的 VTT 文件内容。
 *
 * @param {string} vttText - VTT 文件的完整文本内容
 * @returns {Array<Object>} 包含字幕对象的数组，每个对象包含 start, end, text, 和 translation
 */
export function parseBilingualVtt(vttText) {
  // 清除可能存在的 UTF-8 BOM 头，并统一将 CRLF / CR 规范化为 LF，
  // 避免 Windows 换行符导致块分割失败或行尾残留 \r。
  const cleanText = vttText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!cleanText) {
    return [];
  }

  // 按照空行（含仅包含空格或制表符的空白行）对 VTT 块 (Cue Blocks) 进行分割
  const cues = cleanText.split(/\n[ \t]*\n+/);
  const result = [];

  // A cue identifier may also start with WEBVTT when the response has no header.
  const [firstLine, secondLine = ""] = cues[0].split("\n", 2);
  const hasHeader =
    /^WEBVTT(?:[ \t]|$)/i.test(firstLine) &&
    !/^[ \t]*\d[\d:.,]*[ \t]*-->[ \t]*\d/.test(secondLine);

  for (let i = hasHeader ? 1 : 0; i < cues.length; i++) {
    const cue = cues[i];
    // 每一个合法的字幕块必须包含 "-->" 时间轴指示器，否则跳过
    if (!cue.includes("-->")) continue;

    const lines = cue.split("\n");
    // 寻找包含 "-->" 的那一行作为时间戳行
    const timestampLineIndex = lines.findIndex((line) => line.includes("-->"));
    if (timestampLineIndex === -1) continue;

    // 解析出开始时间戳与结束时间戳字符串
    const [startTimeString, endTimeString] =
      lines[timestampLineIndex].split("-->");
    // 时间戳行之下的行全部视为字幕内容行
    const textLines = lines.slice(timestampLineIndex + 1);

    if (startTimeString && endTimeString && textLines.length > 0) {
      // 第一行字幕内容为原文 (text)
      const originalText = decodeHTMLEntities(textLines[0]?.trim() || "");
      // 第二行字幕内容为译文 (translation)
      const translatedText = decodeHTMLEntities(textLines[1]?.trim() || "");

      result.push({
        start: parseTimestampToMilliseconds(startTimeString),
        end: parseTimestampToMilliseconds(endTimeString),
        text: originalText,
        translation: translatedText,
      });
    }
  }

  return result;
}

/**
 * 将 parseBilingualVtt 生成的 JSON 数据重新构造回标准格式的双语 VTT 字幕字符串。
 *
 * @param {Array<Object>} cues - 包含 start, end, text, translation 属性的字幕对象数组
 * @returns {string} - 重构后的标准 VTT 字幕文件内容文本
 */
export function buildBilingualVtt(cues) {
  if (!Array.isArray(cues)) {
    return "WEBVTT";
  }

  const header = "WEBVTT";

  // 将每一项字幕数据转换为标准的 VTT 字幕块格式
  const cueBlocks = cues.map((cue, index) => {
    const startTime = formatMillisecondsToTimestamp(cue.start);
    const endTime = formatMillisecondsToTimestamp(cue.end);

    const cueIndex = index + 1; // 字幕块序号从 1 开始
    const timestampLine = `${startTime} --> ${endTime}`;

    const textLine = cue.text || "";
    const translationLine = cue.translation || "";

    // 每一块按: 序号 \n 时间轴 \n 原文 \n 译文 结构拼接
    return `${cueIndex}\n${timestampLine}\n${textLine}\n${translationLine}`;
  });

  // 使用双换行符拼接文件头和各个字幕块
  return [header, ...cueBlocks].join("\n\n");
}

/**
 * 将 parseBilingualVtt 生成的 JSON 数据构造为仅含译文的 VTT 字幕字符串。
 * 译文缺失时回退为原文，避免生成空白字幕行。
 *
 * @param {Array<Object>} cues - 包含 start, end, text, translation 属性的字幕对象数组
 * @returns {string} - 仅含译文的标准 VTT 字幕文件内容文本
 */
export function buildTranslationOnlyVtt(cues) {
  if (!Array.isArray(cues)) {
    return "WEBVTT";
  }

  const header = "WEBVTT";

  const cueBlocks = cues.map((cue, index) => {
    const startTime = formatMillisecondsToTimestamp(cue.start);
    const endTime = formatMillisecondsToTimestamp(cue.end);

    const cueIndex = index + 1;
    const timestampLine = `${startTime} --> ${endTime}`;
    const textLine = cue.translation || cue.text || "";

    return `${cueIndex}\n${timestampLine}\n${textLine}`;
  });

  return [header, ...cueBlocks].join("\n\n");
}
