import { logger } from "../log";

export const IMAGE_FONT_OPTIONS = [
  {
    value: "default",
    label: "系统默认 (无衬线)",
    font: 'sans-serif, "PingFang SC", "Microsoft YaHei", "Segoe UI"',
  },
  {
    value: "yahei",
    label: "微软雅黑 / 苹方",
    font: '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif',
  },
  {
    value: "simsun",
    label: "宋体 (衬线明体)",
    font: 'SimSun, "Songti SC", STSong, "Source Han Serif CN", serif',
  },
  {
    value: "kaiti",
    label: "楷体 (传统书法)",
    font: 'KaiTi, "Kaiti SC", STKaiti, serif',
  },
  {
    value: "youyuan",
    label: "幼圆 / 圆体 (圆润可爱)",
    font: '"YouYuan", "Yuanti SC", "Rounded Mplus 1c", sans-serif',
  },
  {
    value: "comic",
    label: "手写 / 漫画体",
    font: '"Comic Sans MS", "Chalkboard SE", "KaiTi", cursive, sans-serif',
  },
  {
    value: "monospace",
    label: "等宽字体 (代码/终端)",
    font: 'Consolas, Menlo, Monaco, "Courier New", monospace',
  },
];

export function resolveFontFamily(fontKeyOrCss) {
  if (!fontKeyOrCss) {
    return 'sans-serif, "PingFang SC", "Microsoft YaHei", "Segoe UI"';
  }
  const found = IMAGE_FONT_OPTIONS.find((opt) => opt.value === fontKeyOrCss);
  return found ? found.font : fontKeyOrCss;
}

const IMAGE_TEXT_MIN_FONT = 10;
const IMAGE_TEXT_MAX_FONT = 64;
const IMAGE_TEXT_LINE_HEIGHT = 1.2;
const IMAGE_TEXT_CJK_RE =
  /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u;
// 避头尾：闭合标点与小假名不出现在行首，开括号与开引号不出现在行尾。
const IMAGE_TEXT_OPEN = new Set("「『（【〔〈《｛〝“‘([{");
const IMAGE_TEXT_CLOSE = new Set(
  "、。，．！？：；）」』】〕〉》｝〟・…‥ー々ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ”’.,!?:;)]}"
);
const IMAGE_TEXT_SPACE_RE = /^\s+$/;

// 相邻两个字符之间能否换行。CJK、假名、韩文与全角符号旁可以换行，其余文字只在空白处换行；
// force 用于拆分比整行还宽的单词，此时任意字符间都可换行，但仍遵守避头尾。
const canBreakBetween = (prev, next, force) =>
  !IMAGE_TEXT_OPEN.has(prev) &&
  !IMAGE_TEXT_CLOSE.has(next) &&
  (force || IMAGE_TEXT_CJK_RE.test(prev) || IMAGE_TEXT_CJK_RE.test(next));

// 切分为不可再分的片段：连续空白为一个片段，文字按 canBreakBetween 断开
function tokenizeImageText(text, force = false) {
  const tokens = [];
  let token = "";
  let prev = "";
  for (const ch of text) {
    const isSpace = /\s/.test(ch);
    const tokenIsSpace = IMAGE_TEXT_SPACE_RE.test(token);
    if (
      token &&
      (isSpace
        ? !tokenIsSpace
        : tokenIsSpace || canBreakBetween(prev, ch, force))
    ) {
      tokens.push(token);
      token = "";
    }
    token += ch;
    prev = ch;
  }
  if (token) tokens.push(token);
  return tokens;
}

function wrapImageTextLines(text, maxWidth, measure, splitWords) {
  const lines = [];
  let line = "";
  const flush = () => {
    const trimmed = line.trim();
    if (trimmed) lines.push(trimmed);
    line = "";
  };
  const append = (piece) => {
    const isSpace = IMAGE_TEXT_SPACE_RE.test(piece);
    if (line && measure(line + piece) > maxWidth) {
      flush();
      if (isSpace) return;
    }
    if (!line && isSpace) return;
    if (!line && splitWords && measure(piece) > maxWidth) {
      const parts = tokenizeImageText(piece, true);
      if (parts.length > 1) {
        parts.forEach(append);
        return;
      }
    }
    line += piece;
  };

  for (const token of tokenizeImageText(String(text))) {
    // 显式换行另起一行；连续空行合并为一次换行，图片区域内不保留段间空行
    if (IMAGE_TEXT_SPACE_RE.test(token) && token.includes("\n")) flush();
    else append(token);
  }
  flush();
  return lines;
}

/**
 * 在识别框内为译文选择最大可容纳的字号并自动换行。
 * measure(text, fontSize) 返回该字号下的文本宽度。
 * 优先选择不拆分单词的排版；只有任何字号都放不下完整单词时，才允许拆词。
 * 最小字号仍放不下时返回 null，由调用方回退为单行压缩绘制。
 */
export function layoutImageText(text, boxW, boxH, measure) {
  const maxFont = Math.max(
    IMAGE_TEXT_MIN_FONT,
    Math.min(Math.round(boxH * 0.72), IMAGE_TEXT_MAX_FONT)
  );
  const tryFont = (fontSize, splitWords) => {
    const lines = wrapImageTextLines(
      text,
      boxW,
      (s) => measure(s, fontSize),
      splitWords
    );
    const fits =
      lines.length > 0 &&
      lines.length * fontSize * IMAGE_TEXT_LINE_HEIGHT <= boxH &&
      lines.every((l) => measure(l, fontSize) <= boxW);
    return fits ? { fontSize, lines } : null;
  };
  const largestFit = (splitWords) => {
    let best = null;
    let lo = IMAGE_TEXT_MIN_FONT;
    let hi = maxFont;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const layout = tryFont(mid, splitWords);
      if (layout) {
        best = layout;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  };
  return largestFit(false) ?? largestFit(true);
}

/**
 * 基于 Canvas 将 OCR 识别框中的原文替换绘制为译文，生成译图 Blob
 */
export async function synthesizeTranslatedImage(imageBlob, rows, options = {}) {
  if (!imageBlob || !rows || rows.length === 0) return null;
  const hasPoly = rows.some((r) => r.poly && r.poly.length >= 3);
  if (!hasPoly) return null;
  if (typeof window === "undefined" || typeof document === "undefined")
    return null;
  const fontCss = resolveFontFamily(options?.fontFamily || options?.font);

  let img, canvas;
  try {
    if (typeof createImageBitmap === "function") {
      img = await createImageBitmap(imageBlob);
    } else {
      img = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(imageBlob);
        const image = new Image();
        image.onload = () => {
          URL.revokeObjectURL(url);
          resolve(image);
        };
        image.onerror = (err) => {
          URL.revokeObjectURL(url);
          reject(err);
        };
        image.src = url;
      });
    }

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;

    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // 绘制原图底层
    ctx.drawImage(img, 0, 0, width, height);

    // 取消的区域优先保留原图，避免邻近文字的背景遮罩或重叠框覆盖它们。
    const preservePolygons = options.preservePolygons || [];

    // 逐个替换文字位置
    for (const row of rows) {
      if (!row.target || !row.poly || row.poly.length < 3) continue;

      const xs = row.poly.map((p) => p[0]);
      const ys = row.poly.map((p) => p[1]);
      const minX = Math.max(0, Math.min(...xs));
      const maxX = Math.min(width, Math.max(...xs));
      const minY = Math.max(0, Math.min(...ys));
      const maxY = Math.min(height, Math.max(...ys));
      const boxW = maxX - minX;
      const boxH = maxY - minY;
      if (boxW <= 2 || boxH <= 2) continue;

      // 采样文字区域边缘背景色
      let avgR = 255;
      let avgG = 255;
      let avgB = 255;
      try {
        const samplePoints = [
          [minX, minY],
          [maxX, minY],
          [minX, maxY],
          [maxX, maxY],
          [minX, (minY + maxY) / 2],
          [maxX, (minY + maxY) / 2],
        ];
        let totalR = 0;
        let totalG = 0;
        let totalB = 0;
        for (const [sx, sy] of samplePoints) {
          const px = Math.floor(Math.max(0, Math.min(width - 1, sx)));
          const py = Math.floor(Math.max(0, Math.min(height - 1, sy)));
          const pixel = ctx.getImageData(px, py, 1, 1).data;
          totalR += pixel[0];
          totalG += pixel[1];
          totalB += pixel[2];
        }
        avgR = Math.round(totalR / samplePoints.length);
        avgG = Math.round(totalG / samplePoints.length);
        avgB = Math.round(totalB / samplePoints.length);
      } catch {
        avgR = 250;
        avgG = 250;
        avgB = 250;
      }

      // 绘制背景遮罩覆盖原文字
      const padX = Math.max(2, Math.round(boxW * 0.02));
      const padY = Math.max(2, Math.round(boxH * 0.04));
      ctx.fillStyle = `rgb(${avgR}, ${avgG}, ${avgB})`;
      ctx.fillRect(
        Math.max(0, minX - padX),
        Math.max(0, minY - padY),
        Math.min(width - minX + padX, boxW + padX * 2),
        Math.min(height - minY + padY, boxH + padY * 2)
      );

      // 根据底色亮度选择文字颜色（高对比度）
      const brightness = (avgR * 299 + avgG * 587 + avgB * 114) / 1000;
      const textColor = brightness > 128 ? "#111827" : "#F9FAFB";

      // 自适应字号并绘制译文；放得下时自动换行，否则回退为单行压缩
      const text = String(row.target).trim();
      const layout = layoutImageText(text, boxW, boxH, (s, size) => {
        ctx.font = `bold ${size}px ${fontCss}`;
        return ctx.measureText(s).width;
      });
      ctx.fillStyle = textColor;

      if (layout && layout.lines.length > 1) {
        // 多行译文按段落排版：左上对齐
        const lineHeight = layout.fontSize * IMAGE_TEXT_LINE_HEIGHT;
        ctx.font = `bold ${layout.fontSize}px ${fontCss}`;
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        layout.lines.forEach((line, i) => {
          ctx.fillText(line, minX, minY + lineHeight * (i + 0.5), boxW);
        });
        continue;
      }

      const fontSize = layout?.fontSize ?? IMAGE_TEXT_MIN_FONT;
      ctx.font = `bold ${fontSize}px ${fontCss}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.fillText(
        layout?.lines[0] ?? text,
        minX + boxW / 2,
        minY + boxH / 2,
        boxW
      );
    }

    if (preservePolygons.length) {
      ctx.save();
      ctx.beginPath();
      for (const poly of preservePolygons) {
        ctx.moveTo(...poly[0]);
        poly.slice(1).forEach((point) => ctx.lineTo(...point));
        ctx.closePath();
      }
      ctx.clip();
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      ctx.restore();
    }

    if (canvas.toBlob) {
      return await new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), "image/png");
      });
    }
    return null;
  } catch (e) {
    logger.child("file-translate").error("synthesizeTranslatedImage error:", e);
    return null;
  } finally {
    img?.close?.();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
