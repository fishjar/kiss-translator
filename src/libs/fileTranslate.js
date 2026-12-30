import { logger } from "./log";
import { runBoundedTranslationTasks } from "./translationTasks";
import { hasEpubEntry, readEpubEntry } from "./epub/epubArchive";
import {
  EpubChapterStructureError,
  epubPartKey,
  epubPartMarkup,
  epubPartRoot,
  LARGE_EPUB_CHAPTER,
  readEpubBody,
  storedEpubParts,
} from "./epub/epubSections";
import * as fflate from "fflate";
import { translateFileText } from "../fileTranslation/client";
import {
  parseEpubBook,
  parseXml,
  normalizePath,
  safeDecodeURI,
  updateEpubContainerPaths,
} from "./epub/epubParser";
import {
  parseXhtmlToDoc,
  extractTranslatableUnits,
  applyTranslationToDoc,
  serializeDocToXhtml,
  unmaskEpubInlineElements,
} from "./epub/epubDomHandler";
import {
  DEFAULT_EPUB_BILINGUAL_CSS,
  updateOpfDocument,
  getRelativePath,
  injectCssIntoXhtml,
  injectFooterIntoXhtml,
  getEpubFooterHtml,
  EPUB_FOOTER_HTML,
  EPUB_FOOTER_LINK,
  packEpub,
  packEpubUint8Array,
  updateNavDocument,
  updateNcxDocument,
  extractTitleMapFromChapterStates,
} from "./epub/epubPacker";

export { translateFileText } from "../fileTranslation/client";

export async function translateTxt(
  content,
  scene,
  setting,
  signal,
  onProgress,
  localContext
) {
  const lines = () => content.matchAll(/[^\r\n]+/g);
  let total = 0;
  for (const [line] of lines()) if (line.trim()) total++;
  const positions = [];
  const comparisons = [];
  const progress = { completed: 0 };
  function* tasks() {
    for (const match of lines()) {
      const [source] = match;
      const body = source.trim();
      if (!body) continue;
      const index = positions.push(match.index) - 1;
      yield async (taskSignal) => {
        const prefix = source.match(/^\s*/)[0];
        const suffix = source.match(/\s*$/)[0];
        function* chunks() {
          for (const [chunk] of body.matchAll(/[\s\S]{1,2000}/gu))
            yield (chunkSignal) =>
              translateFileText(
                chunk,
                scene,
                setting,
                chunkSignal,
                localContext
              );
        }
        const translated = await runBoundedTranslationTasks(
          chunks(),
          taskSignal,
          { concurrency: 8 }
        );
        const target = prefix + translated.join("") + suffix;
        comparisons[index] = { source, target };
        onProgress?.(++progress.completed, total, { source, target, index });
      };
    }
  }
  await runBoundedTranslationTasks(tasks(), signal, {
    concurrency: 4,
    collect: false,
  });
  let offset = 0;
  const output = comparisons.map(({ source, target }, index) => {
    const position = positions[index];
    const prefix = content.slice(offset, position);
    offset = position + source.length;
    return prefix + target;
  });
  output.push(content.slice(offset));
  return { text: output.join(""), comparisons };
}

/**
 * 保护行内代码、数学公式、链接 URL、图片等特殊 Markdown 语法，避免被翻译接口破坏
 */
export function maskInlineElements(text) {
  if (!text) return { masked: "", masks: [] };
  const masks = [];

  // 1. 保护行内代码 `...`
  let current = text.replace(/`([^`\n]+)`/g, (match) => {
    const key = `__KTCODE_${masks.length}__`;
    masks.push({ key, original: match });
    return key;
  });

  // 2. 保护行内数学公式 $...$
  current = current.replace(/\$([^$\n]+)\$/g, (match) => {
    const key = `__KTMATH_${masks.length}__`;
    masks.push({ key, original: match });
    return key;
  });

  // 3. 保护图片 ![[alt]](url) 中的 url
  current = current.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (match, alt, url, title) => {
      const key = `__KTIMGURL_${masks.length}__`;
      masks.push({ key, original: url });
      return title ? `![${alt}](${key} "${title}")` : `![${alt}](${key})`;
    }
  );

  // 4. 保护链接 [text](url) 中的 url 部分（排除图片，但链接文本可以是图片，如徽章）
  current = current.replace(
    /(^|[^!])\[((?:!\[[^\]]*\]\([^)\n]*\)|(?!!\[)[^\]])+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (match, lead, linkText, url, title) => {
      const key = `__KTURL_${masks.length}__`;
      masks.push({ key, original: url });
      const linkStr = title
        ? `[${linkText}](${key} "${title}")`
        : `[${linkText}](${key})`;
      return `${lead}${linkStr}`;
    }
  );

  // 5. 保护纯 HTML 标签 <tag ...>
  current = current.replace(/<[^>\n]+>/g, (match) => {
    const key = `__KTHTML_${masks.length}__`;
    masks.push({ key, original: match });
    return key;
  });

  return { masked: current, masks };
}

/**
 * 还原被保护的特殊语法占位符，具备对翻译模型可能引入空格的宽容匹配能力
 */
export function unmaskInlineElements(text, masks = []) {
  if (!text || !masks.length) return text || "";
  // 翻译服务可能把地址两侧的括号改成全角，或在图片的 ! 与 [ 之间插入空格，使链接和图片失效
  let result = text
    .replace(
      /\]\s*[(（]\s*(__\s*KT(?:IMG)?URL_\d+\s*__)([^()（）\n]*)[)）]/gi,
      "]($1$2)"
    )
    .replace(/[!！]\s*\[(?=[^[\]\n]*\]\(__\s*KTIMGURL_)/gi, "![");
  // 后生成的占位符原文中可能包含先生成的占位符，需按逆序还原
  for (const { key, original } of [...masks].reverse()) {
    const cleanKey = key.replace(/^__/, "").replace(/__$/, "");
    const reg = new RegExp(`__\\s*${cleanKey}\\s*__`, "gi");
    // 使用函数替换，避免 original 中的 $$、$& 等被解析为替换模式
    result = result.replace(reg, () => original);
  }
  return result;
}

// 分割线与表格分隔行的判定。重复分组之间必须有明确的分界（符号或竖线），
// 否则同一串空格或短横线有多种切分方式，匹配失败时会指数级回溯并卡死页面。
const HORIZONTAL_RULE_RE = /^\s*[-*_](?:\s*[-*_]){2,}\s*$/;
const TABLE_DELIMITER_RE =
  /^\s*(?:\|\s*)?:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/;

// 去掉行首的 depth 层引用标记；层数不足说明引用已结束，返回 null
const stripQuoteMarks = (line, depth) => {
  if (!depth) return line;
  const match = line.match(new RegExp(`^(?:\\s*>){${depth}} ?(.*)$`));
  return match && match[1];
};

/**
 * 切分表格行。首尾竖线可以省略；`\|` 属于单元格内容，不是分隔符
 */
const splitTableRow = (row) => {
  const cells = row
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
  if (row.trim().startsWith("|")) cells.shift();
  if (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
  return cells;
};

const joinTableRow = (cells) =>
  `| ${cells.map((cell) => cell.replace(/\\?\|/g, "\\|")).join(" | ")} |`;

/**
 * 匹配文首的 YAML `---` 或 TOML `+++` front matter。
 * 第二行须紧接着像键值对或注释，避免把分割线之间的正文当成元数据
 */
const matchFrontMatter = (content) => {
  const match = content.match(
    /^(---|\+\+\+)[ \t]*\r?\n([\s\S]*?\n)??\1[ \t]*(?=\r?\n|$)/
  );
  if (!match) return null;
  const yaml = match[1] === "---";
  const startsLikeData = yaml
    ? /^(#|[\p{L}\p{N}_."'-]+:([ \t]*\r?\n|[ \t]))/u
    : /^(#|\[|[\w."'-]+[ \t]*=)/;
  if (!startsLikeData.test(match[2] || "")) return null;
  return { raw: match[0], lang: yaml ? "yaml" : "toml" };
};

/**
 * 解析并切分 Markdown 结构块（代码块、公式块、标题、列表项、表格、引用块、段落等）
 */
export function splitMarkdownBlocks(content, frontMatter = true) {
  if (!content) return [];
  const lines = content.split(/\r?\n/);
  const blocks = [];
  let i = 0;

  // 0. 文首的 front matter 是元数据，整段原样保留
  const meta = frontMatter && matchFrontMatter(content);
  if (meta) {
    i = meta.raw.split(/\r?\n/).length;
    blocks.push({
      type: "code",
      raw: lines.slice(0, i).join("\n"),
      codeLang: meta.lang,
      quoteDepth: 0,
      translatable: false,
    });
  }

  while (i < lines.length) {
    const line = lines[i];

    // 空行
    if (!line.trim()) {
      blocks.push({ type: "blank", raw: line });
      i++;
      continue;
    }

    // 1. 代码块 ``` 或 ~~~（可以位于引用块内）
    const fenceMatch = line.match(/^((?:\s*>)*\s*)(`{3,}(?!.*`)|~{3,})(.*)$/);
    if (fenceMatch) {
      const quoteDepth = fenceMatch[1].split(">").length - 1;
      const fenceMarker = fenceMatch[2][0];
      const fenceLen = fenceMatch[2].length;
      const fenceLang = fenceMatch[3].trim();
      const codeLines = [line];
      i++;
      while (i < lines.length) {
        const nextLine = lines[i];
        const codeLine = stripQuoteMarks(nextLine, quoteDepth);
        if (codeLine === null) break;
        codeLines.push(nextLine);
        i++;
        const closeMatch = codeLine.match(/^(\s*)(`{3,}|~{3,})\s*$/);
        if (
          closeMatch &&
          closeMatch[2][0] === fenceMarker &&
          closeMatch[2].length >= fenceLen
        ) {
          break;
        }
      }
      blocks.push({
        type: "code",
        raw: codeLines.join("\n"),
        codeLang: fenceLang,
        quoteDepth,
        translatable: false,
      });
      continue;
    }

    // 2. 多行/单行公式块 $$
    const trimmed = line.trim();
    if (trimmed.startsWith("$$")) {
      const mathLines = [line];
      i++;
      const isSingleLineMath =
        trimmed.length > 2 && trimmed.slice(2).includes("$$");
      if (!isSingleLineMath) {
        while (i < lines.length) {
          const nextLine = lines[i];
          mathLines.push(nextLine);
          i++;
          if (nextLine.trim().endsWith("$$")) {
            break;
          }
        }
      }
      blocks.push({
        type: "math",
        raw: mathLines.join("\n"),
        translatable: false,
      });
      continue;
    }

    // 3. 分割线
    if (HORIZONTAL_RULE_RE.test(line)) {
      blocks.push({ type: "hr", raw: line, translatable: false });
      i++;
      continue;
    }

    // 4. 标题 # ~ ######
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const prefix = `${headingMatch[1]} `;
      const text = headingMatch[2];
      blocks.push({
        type: "heading",
        raw: line,
        level,
        prefix,
        text,
        translatable: true,
      });
      i++;
      continue;
    }

    // 5. 引用块 >
    const quoteMatch = line.match(/^(\s*>+\s*)(.*)$/);
    if (quoteMatch) {
      const prefix = quoteMatch[1];
      const text = quoteMatch[2];
      blocks.push({
        type: "blockquote",
        raw: line,
        prefix,
        text,
        translatable: Boolean(text.trim()),
      });
      i++;
      continue;
    }

    // 6. 表格检测
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      lines[i + 1].includes("|") &&
      TABLE_DELIMITER_RE.test(lines[i + 1])
    ) {
      const tableLines = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        tableLines.push(lines[i]);
        i++;
      }
      blocks.push({
        type: "table",
        raw: tableLines.join("\n"),
        tableLines,
        translatable: true,
      });
      continue;
    }

    // 7. 列表项
    const listMatch = line.match(
      /^(\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?)(.*)$/
    );
    if (listMatch) {
      const prefix = listMatch[1];
      const text = listMatch[2];
      blocks.push({
        type: "list_item",
        raw: line,
        prefix,
        text,
        translatable: Boolean(text.trim()),
      });
      i++;
      continue;
    }

    // 8. 普通段落
    const paraLines = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith("#") &&
      !lines[i].startsWith(">") &&
      !lines[i].startsWith("```") &&
      !lines[i].startsWith("~~~") &&
      !lines[i].startsWith("$$") &&
      !HORIZONTAL_RULE_RE.test(lines[i]) &&
      !lines[i].match(/^\s*(?:[-*+]|\d+\.)\s+/)
    ) {
      paraLines.push(lines[i]);
      i++;
    }

    const text = paraLines.join("\n");
    blocks.push({
      type: "paragraph",
      raw: text,
      prefix: "",
      text,
      translatable: Boolean(text.trim()),
    });
  }

  return blocks;
}

/**
 * 将行内 Markdown 语法渲染为安全 HTML
 */
export function renderInlineHtml(text) {
  if (!text) return "";
  let html = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  let sentinel = "\uE000";
  while (html.includes(sentinel)) {
    sentinel += "\uE000";
  }
  const placeholders = [];
  const restoreRe = new RegExp(`${sentinel}KT[CT](\\d+)${sentinel}`, "g");
  const mathRe = new RegExp(`\\$((?:(?!${sentinel}KTT)[^$\\n])+)\\$`, "g");
  const restoreRaw = (value) =>
    value.replace(
      restoreRe,
      (_match, index) => placeholders[Number(index)].raw
    );
  const stash = (fragment, raw = fragment, prefix = "KTC") => {
    const token = `${sentinel}${prefix}${placeholders.length}${sentinel}`;
    placeholders.push({ fragment, raw });
    return token;
  };
  const escapeAttr = (value) => value.replace(/"/g, "&quot;");
  const normalizeUrl = (url) => {
    let out = "";
    for (let i = 0; i < url.length; i++) {
      const code = url.charCodeAt(i);
      if (code <= 0x1f || code === 0x7f || /\s/.test(url[i])) {
        continue;
      }
      out += url[i];
    }
    return out;
  };
  const isSafeUrl = (url) =>
    !/^(?:javascript|vbscript|data):/i.test(normalizeUrl(url));
  const isSafeImageUrl = (url) => {
    const normalized = normalizeUrl(url);
    return (
      !/^(?:javascript|vbscript|data):/i.test(normalized) ||
      /^data:image\//i.test(normalized)
    );
  };

  // 行内代码
  html = html.replace(/`([^`\n]+)`/g, (match, code) =>
    stash(`<code class="kt-md-inline-code">${code}</code>`, match, "KTC")
  );
  // 图片
  html = html.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (match, alt, url) => {
      const rawAlt = restoreRaw(alt);
      const rawUrl = restoreRaw(url);
      if (!isSafeImageUrl(rawUrl)) {
        return match;
      }
      return stash(
        `<img src="${escapeAttr(rawUrl)}" alt="${escapeAttr(rawAlt)}" style="max-width:100%; border-radius:4px;" />`,
        restoreRaw(match),
        "KTT"
      );
    }
  );
  // 链接
  html = html.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_match, label, url) => {
      const rawUrl = restoreRaw(url);
      if (!isSafeUrl(rawUrl)) {
        return label;
      }
      const open = stash(
        `<a href="${escapeAttr(rawUrl)}" target="_blank" rel="noopener noreferrer">`,
        undefined,
        "KTT"
      );
      const close = stash("</a>", undefined, "KTT");
      return `${open}${label}${close}`;
    }
  );
  // 数学公式
  html = html.replace(mathRe, (match, expr) =>
    stash(
      `<span class="kt-md-math">${restoreRaw(expr)}</span>`,
      restoreRaw(match),
      "KTC"
    )
  );
  // 粗体
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  // 斜体
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  html = html.replace(/_([^_]+)_/g, "<em>$1</em>");
  // 删除线
  html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  // 换行
  html = html.replace(/\n/g, "<br />");

  if (placeholders.length) {
    html = html.replace(
      restoreRe,
      (_match, index) => placeholders[Number(index)].fragment
    );
  }

  return html;
}

/**
 * 将 Markdown 块渲染为 HTML 富文本（支持 "source" 原文、"target" 纯译文、"bilingual" 双语穿插三种模式）
 */
export function renderMarkdownBlocksToHtml(
  blocks,
  { mode = "target", textStyleClass = "" } = {}
) {
  if (!blocks || !blocks.length) return "";

  const isBlockCompleted = (b) => {
    if (!b || !b.translatable) return false;
    if (b.type === "table") {
      return Boolean(b.targetHeaderCells && b.targetDataRows);
    }
    return b.targetText !== undefined;
  };

  let lastCompletedIndex = -1;
  if (mode !== "source") {
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (isBlockCompleted(blocks[i])) {
        lastCompletedIndex = i;
        break;
      }
    }
    // 未开始翻译或没有任何可翻译块完成时，结果保持空白
    if (lastCompletedIndex === -1) {
      return "";
    }
  }

  const parts = [];
  const effectiveStyle =
    textStyleClass && textStyleClass !== "style_none" ? textStyleClass : "";
  const styleCls = effectiveStyle ? ` ${effectiveStyle}` : "";

  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      parts.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      parts.push("</ol>");
      inOl = false;
    }
  };

  const maxIndex = mode === "source" ? blocks.length - 1 : lastCompletedIndex;
  for (let i = 0; i <= maxIndex; i++) {
    const block = blocks[i];

    // 翻译模式下：仅上屏已完成翻译的块，未完成的块绝不上屏
    if (mode !== "source" && block.translatable && !isBlockCompleted(block)) {
      continue;
    }

    if (block.type !== "list_item") {
      closeLists();
    }

    if (block.type === "blank") {
      parts.push('<div class="kt-md-blank-gap" style="height: 12px;"></div>');
      continue;
    }

    if (block.type === "hr") {
      parts.push(
        '<hr class="kt-md-hr" style="border:none; border-top:1px solid rgba(128,128,128,0.3); margin: 16px 0;" />'
      );
      continue;
    }

    if (block.type === "code") {
      const codeContent = block.raw
        .split("\n")
        .map((codeLine) => stripQuoteMarks(codeLine, block.quoteDepth))
        .join("\n")
        .replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n?/, "")
        .replace(/\n?(\s*)(`{3,}|~{3,})\s*$/, "");
      const escaped = codeContent
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      const langClass = block.codeLang ? `language-${block.codeLang}` : "";
      parts.push(
        `<pre class="kt-md-code-block" style="background: rgba(128,128,128,0.1); padding: 12px 14px; border-radius: 6px; overflow-x: auto; font-family: monospace; font-size: 13px; margin: 10px 0;"><code class="${langClass}">${escaped}</code></pre>`
      );
      continue;
    }

    if (block.type === "math") {
      const escaped = block.raw
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      parts.push(
        `<div class="kt-md-math-block" style="text-align: center; margin: 12px 0; font-family: serif; font-size: 16px;">${escaped}</div>`
      );
      continue;
    }

    const srcText = block.text || block.raw;
    const tgtText = block.targetText || srcText;

    if (block.type === "heading") {
      const tag = `h${block.level || 1}`;
      if (mode === "source") {
        parts.push(
          `<${tag} class="kt-md-heading" style="margin: 14px 0 8px; font-weight: 700;">${renderInlineHtml(srcText)}</${tag}>`
        );
      } else if (mode === "target") {
        parts.push(
          `<${tag} class="kt-md-heading${styleCls}" style="margin: 14px 0 8px; font-weight: 700;">${renderInlineHtml(tgtText)}</${tag}>`
        );
      } else {
        parts.push(
          `<div class="kt-md-bilingual-block" style="margin: 14px 0 8px;">
            <${tag} class="kt-md-source" style="margin: 0 0 4px; font-weight: 700; color: rgba(128,128,128,0.9); font-size: ${Math.max(14, 24 - (block.level || 1) * 2)}px;">${renderInlineHtml(srcText)}</${tag}>
            <div class="kt-md-target kt-md-target-heading${styleCls}" style="font-weight: 700; font-size: ${Math.max(15, 26 - (block.level || 1) * 2)}px;">${renderInlineHtml(tgtText)}</div>
          </div>`
        );
      }
      continue;
    }

    if (block.type === "blockquote") {
      if (mode === "source") {
        parts.push(
          `<blockquote class="kt-md-quote" style="border-left: 4px solid rgba(128,128,128,0.4); margin: 10px 0; padding-left: 12px; color: inherit;">${renderInlineHtml(srcText)}</blockquote>`
        );
      } else if (mode === "target") {
        parts.push(
          `<blockquote class="kt-md-quote${styleCls}" style="border-left: 4px solid rgba(128,128,128,0.4); margin: 10px 0; padding-left: 12px; color: inherit;">${renderInlineHtml(tgtText)}</blockquote>`
        );
      } else {
        parts.push(
          `<blockquote class="kt-md-quote kt-md-bilingual-block" style="border-left: 4px solid rgba(128,128,128,0.4); margin: 10px 0; padding-left: 12px; color: inherit;">
            <div class="kt-md-source" style="color: rgba(128,128,128,0.85); margin-bottom: 4px;">${renderInlineHtml(srcText)}</div>
            <div class="kt-md-target${styleCls}">${renderInlineHtml(tgtText)}</div>
          </blockquote>`
        );
      }
      continue;
    }

    if (block.type === "list_item") {
      const isOrdered = /^\s*\d+\./.test(block.prefix || "");
      if (isOrdered) {
        if (!inOl) {
          closeLists();
          parts.push(
            '<ol class="kt-md-ol" style="margin: 6px 0; padding-left: 24px;">'
          );
          inOl = true;
        }
      } else {
        if (!inUl) {
          closeLists();
          parts.push(
            '<ul class="kt-md-ul" style="margin: 6px 0; padding-left: 24px;">'
          );
          inUl = true;
        }
      }

      if (mode === "source") {
        parts.push(
          `<li style="margin: 4px 0;">${renderInlineHtml(srcText)}</li>`
        );
      } else if (mode === "target") {
        const liClassAttr = effectiveStyle ? ` class="${effectiveStyle}"` : "";
        parts.push(
          `<li${liClassAttr} style="margin: 4px 0;">${renderInlineHtml(tgtText)}</li>`
        );
      } else {
        parts.push(
          `<li style="margin: 6px 0;">
            <div class="kt-md-source" style="color: rgba(128,128,128,0.85); font-size: 13px;">${renderInlineHtml(srcText)}</div>
            <div class="kt-md-target${styleCls}" style="margin-top: 2px;">${renderInlineHtml(tgtText)}</div>
          </li>`
        );
      }
      continue;
    }

    if (block.type === "table") {
      const lines = block.tableLines || [];
      if (lines.length >= 2) {
        const headerCells = splitTableRow(lines[0]);
        const dataRows = lines.slice(2).map(splitTableRow);
        const tgtHeaderCells = block.targetHeaderCells || headerCells;
        const tgtDataRows = block.targetDataRows || dataRows;

        let tableHtml =
          '<table class="kt-md-table" style="border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 13px;"><thead><tr>';
        for (let col = 0; col < headerCells.length; col++) {
          const hSrc = headerCells[col] || "";
          const hTgt = tgtHeaderCells[col] || hSrc;
          tableHtml +=
            '<th style="border: 1px solid rgba(128,128,128,0.3); padding: 6px 10px; background: rgba(128,128,128,0.08); text-align: left;">';
          if (mode === "source") {
            tableHtml += renderInlineHtml(hSrc);
          } else if (mode === "target") {
            tableHtml += effectiveStyle
              ? `<span class="${effectiveStyle}">${renderInlineHtml(hTgt)}</span>`
              : renderInlineHtml(hTgt);
          } else {
            tableHtml += `<div style="color:rgba(128,128,128,0.8); font-size:12px;">${renderInlineHtml(hSrc)}</div><div class="kt-md-target${styleCls}">${renderInlineHtml(hTgt)}</div>`;
          }
          tableHtml += "</th>";
        }
        tableHtml += "</tr></thead><tbody>";

        for (let r = 0; r < dataRows.length; r++) {
          tableHtml += "<tr>";
          const rowSrc = dataRows[r] || [];
          const rowTgt = tgtDataRows?.[r] || rowSrc;
          for (let col = 0; col < headerCells.length; col++) {
            const cellSrc = rowSrc[col] || "";
            const cellTgt = rowTgt[col] || cellSrc;
            tableHtml +=
              '<td style="border: 1px solid rgba(128,128,128,0.3); padding: 6px 10px;">';
            if (mode === "source") {
              tableHtml += renderInlineHtml(cellSrc);
            } else if (mode === "target") {
              tableHtml += effectiveStyle
                ? `<span class="${effectiveStyle}">${renderInlineHtml(cellTgt)}</span>`
                : renderInlineHtml(cellTgt);
            } else {
              tableHtml += `<div style="color:rgba(128,128,128,0.8); font-size:12px;">${renderInlineHtml(cellSrc)}</div><div class="kt-md-target${styleCls}">${renderInlineHtml(cellTgt)}</div>`;
            }
            tableHtml += "</td>";
          }
          tableHtml += "</tr>";
        }
        tableHtml += "</tbody></table>";
        parts.push(tableHtml);
      }
      continue;
    }

    // 普通段落
    if (mode === "source") {
      parts.push(
        `<p class="kt-md-paragraph" style="margin: 8px 0; line-height: 1.7;">${renderInlineHtml(srcText)}</p>`
      );
    } else if (mode === "target") {
      parts.push(
        `<p class="kt-md-paragraph${styleCls}" style="margin: 8px 0; line-height: 1.7;">${renderInlineHtml(tgtText)}</p>`
      );
    } else {
      parts.push(
        `<div class="kt-md-bilingual-block" style="margin: 10px 0;">
          <p class="kt-md-source" style="margin: 0 0 3px; line-height: 1.6; color: rgba(128,128,128,0.85); font-size: 13.5px;">${renderInlineHtml(srcText)}</p>
          <p class="kt-md-target${styleCls}" style="margin: 0; line-height: 1.75; font-size: 14.5px;">${renderInlineHtml(tgtText)}</p>
        </div>`
      );
    }
  }

  closeLists();
  return parts.join("\n");
}

/**
 * 转义 HTML 特殊字符，防止在标签或文本节点中发生 XSS 注入
 */
export function escapeHtmlText(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 包装为独立、美观的完整 HTML 网页文件字符串
 */
export function generateStandaloneHtml(
  bodyHtml,
  title = "Translation Result",
  customCss = "",
  lang = "zh-CN"
) {
  const safeTitle = escapeHtmlText(title);
  const safeLang = escapeHtmlText(lang || "zh-CN");
  return `<!DOCTYPE html>
<html lang="${safeLang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      line-height: 1.6;
      color: #24292e;
      background-color: #ffffff;
      max-width: 900px;
      margin: 0 auto;
      padding: 32px 24px;
    }
    @media (prefers-color-scheme: dark) {
      body {
        color: #c9d1d9;
        background-color: #0d1117;
      }
    }
    h1, h2, h3, h4, h5, h6 { margin-top: 24px; margin-bottom: 16px; font-weight: 600; line-height: 1.25; }
    p { margin-top: 0; margin-bottom: 16px; }
    code { font-family: monospace; font-size: 85%; padding: 0.2em 0.4em; border-radius: 4px; background-color: rgba(128,128,128,0.15); }
    pre { padding: 16px; overflow: auto; line-height: 1.45; background-color: rgba(128,128,128,0.1); border-radius: 6px; }
    blockquote { padding: 0 1em; color: #6a737d; border-left: 0.25em solid #dfe2e5; margin: 0 0 16px; }
    table { border-spacing: 0; border-collapse: collapse; margin-bottom: 16px; width: 100%; }
    table th, table td { padding: 6px 13px; border: 1px solid #dfe2e5; }
    .kt-md-source { opacity: 0.75; font-size: 0.95em; }
    .kt-md-target { font-weight: 500; }
    .kt-bilingual-target { ${customCss} }
    .kt-epub-footer { display: flex; align-items: center; justify-content: center; margin-top: 3.5em; margin-bottom: 2em; padding: 0; text-align: center; clear: both; width: 100%; }
    .kt-epub-footer, .kt-epub-footer * { text-align: center; }
    .kt-epub-footer-line { display: inline-block; width: 48px; height: 1px; background-color: #d1d5db; vertical-align: middle; flex-shrink: 0; }
    .kt-epub-footer-text { display: inline-block; margin: 0 14px; padding: 0; text-align: center; font-size: 0.82em; line-height: 1.5; color: #888888; white-space: nowrap; }
    .kt-epub-footer a { color: #2563eb; text-decoration: none; word-break: break-all; }
    .kt-epub-footer a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

/**
 * 翻译 Markdown 文档主流程
 * 采用并发入队调度，触发底层 BatchQueue 批量合并与 TaskPool 请求频率管控
 */
export async function translateMarkdown(
  content,
  scene,
  setting,
  signal,
  onProgress,
  localContext
) {
  // 大文件的后续分段不是文首
  const blocks = splitMarkdownBlocks(content, !localContext?.continuation);
  const comparisons = [];

  // 统计总共待翻译的单元数量
  let totalUnits = 0;
  for (const block of blocks) {
    if (!block.translatable) continue;
    if (block.type === "table") {
      const lines = block.tableLines || [];
      const headerCells = splitTableRow(lines[0]);
      const dataRows = lines.slice(2).map(splitTableRow);
      totalUnits += headerCells.filter(Boolean).length;
      for (const row of dataRows) {
        totalUnits += row.filter(Boolean).length;
      }
    } else {
      totalUnits++;
    }
  }

  let completedUnits = 0;

  // 辅助：翻译单个文本并保护其行内语法，翻译完成时流式回传快照
  const translateUnit = async (rawText, onResolved, signal) => {
    if (signal?.aborted) throw new DOMException("已取消", "AbortError");
    if (!rawText || !rawText.trim()) {
      onResolved(rawText);
      return;
    }

    const comparisonIndex = comparisons.length;
    comparisons.push(undefined);
    const { masked, masks } = maskInlineElements(rawText);
    const translatedMasked = await translateFileText(
      masked,
      scene,
      setting,
      signal,
      localContext
    );
    if (signal?.aborted) throw new DOMException("已取消", "AbortError");
    const target = unmaskInlineElements(translatedMasked, masks);

    onResolved(target);
    completedUnits++;
    comparisons[comparisonIndex] = { source: rawText, target };
    onProgress?.(
      completedUnits,
      totalUnits,
      { source: rawText, target, index: comparisonIndex },
      blocks
    );
  };

  // 收集待翻译任务队列并预设存储槽位
  function* tasks() {
    for (const block of blocks) {
      if (!block.translatable) continue;

      if (block.type === "table") {
        const lines = block.tableLines || [];
        const headerCells = splitTableRow(lines[0]);
        const dataRows = lines.slice(2).map(splitTableRow);
        block.targetHeaderCells = new Array(headerCells.length).fill(undefined);
        block.targetDataRows = dataRows.map((r) =>
          new Array(r.length).fill(undefined)
        );

        for (const [colIdx, cell] of headerCells.entries()) {
          if (!cell) {
            block.targetHeaderCells[colIdx] = "";
            continue;
          }
          yield (taskSignal) =>
            translateUnit(
              cell,
              (res) => {
                block.targetHeaderCells[colIdx] = res;
              },
              taskSignal
            );
        }

        for (const [rowIdx, row] of dataRows.entries()) {
          for (const [colIdx, cell] of row.entries()) {
            if (!cell) {
              block.targetDataRows[rowIdx][colIdx] = "";
              continue;
            }
            yield (taskSignal) =>
              translateUnit(
                cell,
                (res) => {
                  block.targetDataRows[rowIdx][colIdx] = res;
                },
                taskSignal
              );
          }
        }
      } else {
        block.targetText = undefined;
        yield (taskSignal) =>
          translateUnit(
            block.text,
            (res) => {
              block.targetText = res;
            },
            taskSignal
          );
      }
    }
  }

  await runBoundedTranslationTasks(tasks(), signal, { collect: false });

  // 组装纯译文 Markdown (translatedMd)
  const translatedMdParts = [];
  // 组装双语对照 Markdown (bilingualMd)
  const bilingualMdParts = [];

  for (const block of blocks) {
    if (block.type === "blank") {
      translatedMdParts.push(block.raw);
      bilingualMdParts.push(block.raw);
      continue;
    }

    if (block.type === "code" || block.type === "math" || block.type === "hr") {
      translatedMdParts.push(block.raw);
      bilingualMdParts.push(block.raw);
      continue;
    }

    if (block.type === "table") {
      const lines = block.tableLines || [];
      const delimiter = lines[1] || "";
      const tgtHeaders = block.targetHeaderCells || [];
      const tgtRows = block.targetDataRows || [];

      const tgtTableMd = [
        joinTableRow(tgtHeaders),
        delimiter,
        ...tgtRows.map(joinTableRow),
      ].join("\n");

      translatedMdParts.push(tgtTableMd);
      // 双语表格：原文表格与译文表格依次排列
      bilingualMdParts.push(`${block.raw}\n\n${tgtTableMd}`);
      continue;
    }

    const prefix = block.prefix || "";
    const srcText = block.text || block.raw;
    const tgtText = block.targetText || srcText;

    translatedMdParts.push(`${prefix}${tgtText}`);

    if (block.type === "heading") {
      bilingualMdParts.push(`${block.raw}\n${prefix}${tgtText}`);
    } else if (block.type === "list_item") {
      bilingualMdParts.push(`${block.raw}\n${prefix}${tgtText}`);
    } else if (block.type === "blockquote") {
      bilingualMdParts.push(`${block.raw}\n${prefix}${tgtText}`);
    } else {
      bilingualMdParts.push(`${srcText}\n\n${tgtText}`);
    }
  }

  const translatedMd = translatedMdParts.join("\n");
  const bilingualMd = bilingualMdParts.join("\n");
  const textStyle = scene?.textStyle || "style_none";

  const translatedHtml = renderMarkdownBlocksToHtml(blocks, {
    mode: "target",
    textStyleClass: textStyle,
  });
  const bilingualHtml = renderMarkdownBlocksToHtml(blocks, {
    mode: "bilingual",
    textStyleClass: textStyle,
  });
  const sourceHtml = renderMarkdownBlocksToHtml(blocks, { mode: "source" });

  return {
    text: translatedMd,
    translatedMd,
    bilingualMd,
    translatedHtml,
    bilingualHtml,
    sourceHtml,
    blocks,
    comparisons,
  };
}

/**
 * 保护整篇 Markdown 中的代码块和公式块，避免在整篇翻译时被破坏
 */
export function maskCodeAndMathBlocks(content) {
  if (!content) return { masked: "", masks: [] };
  const masks = [];
  const meta = matchFrontMatter(content);
  if (meta) {
    masks.push({ key: "__KTFRONTMATTER_0__", original: meta.raw });
    content = masks[0].key + content.slice(meta.raw.length);
  }
  // 保护多行代码块 ```...``` 或 ~~~...~~~
  let masked = content.replace(
    /(^|\n)(\s*(?:`{3,}|~{3,})[\s\S]*?\n\s*(?:`{3,}|~{3,})\s*)/g,
    (match, prefix, block) => {
      const key = `__KTCODEBLOCK_${masks.length}__`;
      masks.push({ key, original: block });
      return `${prefix}${key}`;
    }
  );
  // 保护数学公式块 $$...$$
  masked = masked.replace(
    /(^|\n)(\s*\$\$[\s\S]*?\$\$\s*)/g,
    (match, prefix, block) => {
      const key = `__KTMATHBLOCK_${masks.length}__`;
      masks.push({ key, original: block });
      return `${prefix}${key}`;
    }
  );
  return { masked, masks };
}

/**
 * 还原整篇 Markdown 中被保护的代码块与数学公式块
 */
export function unmaskCodeAndMathBlocks(content, masks = []) {
  if (!content || !masks.length) return content || "";
  let result = content;
  for (const { key, original } of masks) {
    const cleanKey = key.replace(/^__/, "").replace(/__$/, "");
    const reg = new RegExp(`__\\s*${cleanKey}\\s*__`, "gi");
    // 使用函数替换，避免 original 中的 $$、$& 等被解析为替换模式
    result = result.replace(reg, () => original);
  }
  return result;
}

/**
 * 整篇 TXT 文档一次性翻译
 */
export async function translateEntireTxt(
  content,
  scene,
  setting,
  signal,
  localContext
) {
  if (signal?.aborted) throw new DOMException("已取消", "AbortError");
  const translated = await translateFileText(
    content,
    scene,
    setting,
    signal,
    localContext
  );
  return {
    text: translated,
    comparisons: [],
    isEntire: true,
  };
}

/**
 * 整篇 Markdown 文档一次性翻译
 */
export async function translateEntireMarkdown(
  content,
  scene,
  setting,
  signal,
  localContext
) {
  if (signal?.aborted) throw new DOMException("已取消", "AbortError");
  const { masked, masks } = maskCodeAndMathBlocks(content);
  const translatedMasked = await translateFileText(
    masked,
    scene,
    setting,
    signal,
    localContext
  );
  const translatedText = unmaskCodeAndMathBlocks(translatedMasked, masks);

  const blocks = splitMarkdownBlocks(translatedText);
  for (const block of blocks) {
    if (block.translatable) {
      block.targetText = block.text;
    }
  }

  const textStyle = scene?.textStyle || "style_none";
  const translatedHtml = renderMarkdownBlocksToHtml(blocks, {
    mode: "target",
    textStyleClass: textStyle,
  });
  const sourceHtml = renderMarkdownBlocksToHtml(splitMarkdownBlocks(content), {
    mode: "source",
  });

  return {
    text: translatedText,
    translatedMd: translatedText,
    bilingualMd: "",
    translatedHtml,
    bilingualHtml: "",
    sourceHtml,
    blocks,
    comparisons: [],
    isEntire: true,
  };
}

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

/**
 * 单个 EPUB 章节独立试译
 */
export async function translateEpubChapter(
  chapterPath,
  filesMap,
  scene,
  setting,
  signal,
  onProgress,
  localContext,
  { concurrency = 32, compare = true, shouldPreview = () => true, store } = {}
) {
  if (signal?.aborted) throw new DOMException("已取消", "AbortError");
  if (filesMap?.archive?.size(chapterPath) > LARGE_EPUB_CHAPTER) {
    const targets = [];
    const bilingual = [];
    const sources = [];
    const parts = store ? { id: crypto.randomUUID(), count: 0 } : null;
    let unitsCount = 0;
    let prefix, suffix;
    try {
      for await (const part of readEpubBody(
        filesMap.archive,
        chapterPath,
        signal
      )) {
        prefix = part.prefix;
        if (part.suffix !== undefined) {
          suffix = part.suffix;
          continue;
        }
        const result = await translateEpubChapter(
          chapterPath,
          {
            [chapterPath]: fflate.strToU8(epubPartMarkup(part)),
          },
          scene,
          setting,
          signal,
          undefined,
          localContext,
          { concurrency, compare: false }
        );
        const bodyHtml = (html) => {
          const doc = parseXhtmlToDoc(html);
          const serializer = new XMLSerializer();
          return Array.from(epubPartRoot(doc, part).childNodes, (node) =>
            serializer.serializeToString(node)
          ).join("");
        };
        const target = bodyHtml(result.targetHtml);
        const combined = bodyHtml(result.bilingualHtml);
        if (parts) {
          await store.put(epubPartKey(parts.id, parts.count++), {
            target,
            bilingual: combined,
            before: part.before,
            opener: part.opener,
            tail: part.tail,
          });
        } else {
          sources.push((part.before || "") + part.body);
          targets.push((part.before || "") + target);
          bilingual.push((part.before || "") + combined);
        }
        unitsCount += result.unitsCount;
        onProgress?.(unitsCount, unitsCount);
      }
      if (parts) {
        if (signal?.aborted) throw new DOMException("已取消", "AbortError");
        const result = { parts: { ...parts, prefix, suffix }, unitsCount };
        await store.put(chapterPath, result);
        return result;
      }
      const sourceHtml = prefix + sources.join("") + suffix;
      const targetHtml = prefix + targets.join("") + suffix;
      const bilingualHtml = prefix + bilingual.join("") + suffix;
      return {
        sourceHtml,
        targetHtml,
        bilingualHtml,
        targetXhtml: targetHtml,
        bilingualXhtml: bilingualHtml,
        unitsCount,
        comparisons: [],
      };
    } catch (error) {
      if (parts) {
        const keys = Array.from({ length: parts.count }, (_, index) =>
          epubPartKey(parts.id, index)
        );
        await store.remove?.(keys)?.catch(() => {});
      }
      throw error;
    }
  }
  const bytes = filesMap?.archive
    ? await readEpubEntry(filesMap, chapterPath, { signal })
    : filesMap[chapterPath];
  if (signal?.aborted) throw new DOMException("已取消", "AbortError");
  if (!bytes) {
    throw new Error(`找不到章节文件: ${chapterPath}`);
  }
  const xhtmlStr = fflate.strFromU8(bytes);
  const doc = parseXhtmlToDoc(xhtmlStr);
  const sourceHtml = serializeDocToXhtml(doc);

  const hasRichText = scene?.hasRichText ?? "true";
  const units = extractTranslatableUnits(doc, { hasRichText });
  if (!units.length) {
    return {
      sourceHtml,
      targetHtml: sourceHtml,
      bilingualHtml: sourceHtml,
      targetXhtml: sourceHtml,
      bilingualXhtml: sourceHtml,
      unitsCount: 0,
      comparisons: [],
    };
  }

  const textStyle = scene?.textStyle || "style_none";
  const bilingualDoc = parseXhtmlToDoc(xhtmlStr);
  const bilingualUnits = extractTranslatableUnits(bilingualDoc, {
    hasRichText,
  });
  const targetDoc = parseXhtmlToDoc(xhtmlStr);
  const targetUnits = extractTranslatableUnits(targetDoc, { hasRichText });

  const chapterAbort = new AbortController();
  const onParentAbort = () => chapterAbort.abort();
  if (signal?.aborted) {
    chapterAbort.abort();
  } else if (signal) {
    signal.addEventListener("abort", onParentAbort, { once: true });
  }

  const comparisons = [];
  let completedUnits = 0;
  let lastEmitTime = 0;
  let emitTimer = null;
  let isCancelledOrFailed = false;

  const emitLiveProgress = (lastPair, force = false) => {
    if (isCancelledOrFailed || chapterAbort.signal.aborted) {
      if (emitTimer) {
        clearTimeout(emitTimer);
        emitTimer = null;
      }
      return;
    }
    const now = Date.now();
    const doEmit = () => {
      if (isCancelledOrFailed || chapterAbort.signal.aborted) return;
      lastEmitTime = Date.now();
      try {
        if (!onProgress) return;
        if (!shouldPreview()) {
          onProgress(completedUnits, units.length, lastPair);
          return;
        }
        const partialBilingualHtml = serializeDocToXhtml(bilingualDoc);
        const partialTargetHtml = serializeDocToXhtml(targetDoc);
        onProgress?.(completedUnits, units.length, {
          ...lastPair,
          partialBilingualHtml,
          partialTargetHtml,
        });
      } catch {
        onProgress?.(completedUnits, units.length, lastPair);
      }
    };

    if (force || now - lastEmitTime >= 120) {
      if (emitTimer) {
        clearTimeout(emitTimer);
        emitTimer = null;
      }
      doEmit();
    } else if (!emitTimer) {
      emitTimer = setTimeout(
        () => {
          emitTimer = null;
          doEmit();
        },
        120 - (now - lastEmitTime)
      );
    }
  };

  const translateUnit = async (unit, index, taskSignal) => {
    if (taskSignal.aborted) throw new DOMException("已取消", "AbortError");
    if (!unit.maskedText?.trim()) {
      unit.targetHtml = unit.rawHtml;
      return;
    }

    const translatedMasked = await translateFileText(
      unit.maskedText,
      scene,
      setting,
      taskSignal,
      localContext
    );
    if (taskSignal.aborted) return;
    const targetHtml = unmaskEpubInlineElements(translatedMasked, unit.masks);
    unit.targetHtml = targetHtml;
    completedUnits++;
    const pair = { source: unit.rawHtml, target: targetHtml };
    if (compare) comparisons[index] = pair;

    // 实时同步更新到 live bilingualDoc 与 live targetDoc
    if (bilingualUnits[index]) {
      bilingualUnits[index].targetHtml = targetHtml;
      applyTranslationToDoc([bilingualUnits[index]], "bilingual", textStyle);
    }
    if (targetUnits[index]) {
      targetUnits[index].targetHtml = targetHtml;
      applyTranslationToDoc([targetUnits[index]], "target");
    }
    emitLiveProgress(pair, false);
  };

  try {
    function* tasks() {
      for (const [index, unit] of units.entries())
        yield (taskSignal) => translateUnit(unit, index, taskSignal);
    }
    await runBoundedTranslationTasks(tasks(), chapterAbort.signal, {
      concurrency,
      collect: false,
    });
  } catch (error) {
    isCancelledOrFailed = true;
    chapterAbort.abort();
    throw error;
  } finally {
    if (emitTimer) clearTimeout(emitTimer);
    signal?.removeEventListener("abort", onParentAbort);
  }

  const targetHtml = serializeDocToXhtml(targetDoc);
  const bilingualHtml = serializeDocToXhtml(bilingualDoc);
  emitLiveProgress({ source: "", target: "" }, true);

  return {
    sourceHtml,
    targetHtml,
    bilingualHtml,
    targetXhtml: targetHtml,
    bilingualXhtml: bilingualHtml,
    unitsCount: units.length,
    comparisons: comparisons.filter(Boolean),
  };
}

/**
 * 全本 EPUB 并发提交翻译与合规重打包导出
 */
export async function translateEpubBook(
  epubBook,
  scene,
  setting,
  signal,
  onProgress,
  localContext,
  options = {}
) {
  if (signal?.aborted) throw new DOMException("已取消", "AbortError");
  const { filesMap, spineItems } = epubBook;
  const chapterResults = {};
  const chapterErrors = {};

  // 1. 收集待翻译项：spine 章节 + 未列入 spine 的 EPUB 3 导航文档 (nav.xhtml)
  const itemsToTranslate = [...spineItems];
  const hasNavOutsideSpine =
    epubBook.navItemHref &&
    hasEpubEntry(epubBook, epubBook.navItemHref) &&
    !spineItems.some((s) => s.fullPath === epubBook.navItemHref);
  if (hasNavOutsideSpine) {
    itemsToTranslate.push({
      id: "kt-nav-toc",
      href: epubBook.navItemHref,
      fullPath: epubBook.navItemHref,
      title: "目录导航",
      isNavDoc: true,
    });
  }

  const totalChapters = itemsToTranslate.length;
  const progress = { completedChapters: 0, totalParagraphsCount: 0 };

  function* tasks() {
    for (const item of itemsToTranslate)
      yield async (signal) => {
        if (signal?.aborted) throw new DOMException("已取消", "AbortError");
        const previous =
          options.resultStore && options.reuse !== false
            ? await options.resultStore.get(item.fullPath)
            : null;
        let chapterRes;
        try {
          chapterRes =
            previous ||
            (await translateEpubChapter(
              item.fullPath,
              epubBook.archive ? epubBook : filesMap,
              scene,
              setting,
              signal,
              (currentPara, totalParas, lastPair) => {
                if (signal.aborted) return;
                onProgress?.(
                  progress.completedChapters,
                  totalChapters,
                  currentPara,
                  totalParas,
                  {
                    currentChapter: item,
                    currentPara,
                    totalParas,
                    lastPair,
                    partialBilingualHtml: lastPair?.partialBilingualHtml,
                    partialTargetHtml: lastPair?.partialTargetHtml,
                  }
                );
              },
              localContext,
              {
                concurrency: 16,
                compare: options.compare,
                store: options.resultStore,
                shouldPreview: () => options.shouldPreview?.(item) ?? true,
              }
            ));
        } catch (error) {
          if (signal.aborted || !(error instanceof EpubChapterStructureError))
            throw error;
          chapterErrors[item.fullPath] = error.message;
          onProgress?.(++progress.completedChapters, totalChapters, 0, 0, {
            currentChapter: item,
            chapterError: error.message,
          });
          return;
        }

        if (signal.aborted) throw new DOMException("已取消", "AbortError");
        if (options.resultStore && !previous && !chapterRes.parts) {
          await options.resultStore.put(item.fullPath, chapterRes);
          if (signal.aborted) throw new DOMException("已取消", "AbortError");
        }
        progress.completedChapters++;
        progress.totalParagraphsCount += chapterRes.unitsCount;

        onProgress?.(
          progress.completedChapters,
          totalChapters,
          chapterRes.unitsCount,
          chapterRes.unitsCount,
          {
            currentChapter: item,
            chapterCompleted: true,
            ...(options.resultStore
              ? { stored: true }
              : {
                  bilingualHtml: chapterRes.bilingualHtml,
                  targetHtml: chapterRes.targetHtml,
                  sourceHtml: chapterRes.sourceHtml,
                }),
          }
        );
        if (!options.resultStore) return chapterRes;
      };
  }
  const results = await runBoundedTranslationTasks(tasks(), signal, {
    concurrency: 2,
    collect: !options.resultStore,
  });
  itemsToTranslate.forEach((item, index) => {
    if (!options.resultStore && results[index])
      chapterResults[item.fullPath] = results[index];
  });

  // 组装章节状态并提供双语与仅译文打包结果（通过惰性 getter 按需打包，避免翻译收尾时对整书重复全量打包）
  const chapterStates = {};
  for (const [path, res] of Object.entries(chapterResults)) {
    chapterStates[path] = {
      status: "done",
      targetLang: scene?.toLang,
      sourceHtml: res.sourceHtml,
      targetHtml: res.targetHtml,
      bilingualHtml: res.bilingualHtml,
      targetXhtml: res.targetXhtml || res.targetHtml,
      bilingualXhtml: res.bilingualXhtml || res.bilingualHtml,
    };
  }

  // 同步更新 EPUB 2 NCX 目录（若有未匹配到正文标题的目录条目，进行补充翻译）
  if (epubBook.ncxItemHref && hasEpubEntry(epubBook, epubBook.ncxItemHref)) {
    try {
      const titleMap = options.resultStore
        ? await collectEpubTitles(
            epubBook,
            options.resultStore.get,
            "target",
            signal
          )
        : extractTitleMapFromChapterStates(epubBook, chapterStates, "target");
      const rawNcx = fflate.strFromU8(
        await readEpubEntry(epubBook, epubBook.ncxItemHref, { signal })
      );
      const ncxDoc = parseXml(rawNcx);
      const ncxDir = epubBook.ncxItemHref.includes("/")
        ? epubBook.ncxItemHref.slice(
            0,
            epubBook.ncxItemHref.lastIndexOf("/") + 1
          )
        : "";

      const navPoints = Array.from(
        ncxDoc.getElementsByTagName ? ncxDoc.getElementsByTagName("*") : []
      ).filter(
        (el) => el.localName === "navPoint" || el.nodeName?.endsWith("navPoint")
      );

      const scheduledTitles = new Set();
      await runBoundedTranslationTasks(
        navPoints.map((navPoint) => async (signal) => {
          const allChildren = Array.from(
            navPoint.getElementsByTagName
              ? navPoint.getElementsByTagName("*")
              : []
          );
          const contentEl = allChildren.find(
            (el) =>
              el.localName === "content" || el.nodeName?.endsWith("content")
          );
          const rawSrc = contentEl?.getAttribute("src");
          if (!rawSrc) return;

          const [cleanSrc, rawHash = ""] = rawSrc.split("#");
          const targetFullPath = normalizePath(
            ncxDir + safeDecodeURI(cleanSrc)
          );
          const fullKey = rawHash
            ? `${targetFullPath}#${safeDecodeURI(rawHash)}`
            : targetFullPath;

          const hasEntry = rawHash
            ? titleMap.has(fullKey)
            : titleMap.has(fullKey) || titleMap.has(targetFullPath);

          if (!hasEntry && !scheduledTitles.has(fullKey)) {
            scheduledTitles.add(fullKey);
            const labelEl = allChildren.find(
              (el) =>
                el.localName === "navLabel" || el.nodeName?.endsWith("navLabel")
            );
            const textEl = labelEl
              ? Array.from(
                  labelEl.getElementsByTagName
                    ? labelEl.getElementsByTagName("*")
                    : []
                ).find(
                  (el) =>
                    el.localName === "text" || el.nodeName?.endsWith("text")
                )
              : null;
            const origText = textEl?.textContent?.trim();
            if (origText) {
              try {
                const transTitle = await translateFileText(
                  origText,
                  scene,
                  setting,
                  signal,
                  localContext
                );
                if (signal?.aborted)
                  throw new DOMException("已取消", "AbortError");
                if (transTitle) {
                  titleMap.set(fullKey, transTitle.trim());
                  if (!rawHash) {
                    titleMap.set(targetFullPath, transTitle.trim());
                  }
                }
              } catch (e) {
                if (signal?.aborted) throw e;
                logger
                  .child("file-translate")
                  .warn("翻译 NCX 目录条目失败:", origText, e);
              }
            }
          }
        }),
        signal
      );

      if (titleMap.size > 0) {
        const updatedNcx = updateNcxDocument(rawNcx, titleMap, ncxDir);
        // 保存改写后的 NCX 到章节结果与状态中，不污染原始 epubBook.filesMap
        chapterResults[epubBook.ncxItemHref] = {
          sourceHtml: rawNcx,
          targetHtml: updatedNcx,
          bilingualHtml: updatedNcx,
          targetXhtml: updatedNcx,
          bilingualXhtml: updatedNcx,
          unitsCount: 0,
        };
        chapterStates[epubBook.ncxItemHref] = {
          status: "done",
          targetLang: scene?.toLang,
          sourceHtml: rawNcx,
          targetHtml: updatedNcx,
          bilingualHtml: updatedNcx,
          targetXhtml: updatedNcx,
          bilingualXhtml: updatedNcx,
        };
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      logger.child("file-translate").warn("全书翻译 NCX 同步更新失败:", e);
    }
  }

  if (options.resultStore && chapterResults[epubBook.ncxItemHref]) {
    await options.resultStore.put(
      epubBook.ncxItemHref,
      chapterResults[epubBook.ncxItemHref]
    );
  }

  let cachedBilingualExport = null;
  let cachedTargetExport = null;

  return {
    get targetBlob() {
      if (!cachedTargetExport) {
        cachedTargetExport = exportEpubFromChapterStates(
          epubBook,
          chapterStates,
          scene,
          options,
          "target"
        );
      }
      return cachedTargetExport.blob;
    },
    get bilingualBlob() {
      if (!cachedBilingualExport) {
        cachedBilingualExport = exportEpubFromChapterStates(
          epubBook,
          chapterStates,
          scene,
          options,
          "bilingual"
        );
      }
      return cachedBilingualExport.blob;
    },
    get targetFilesMap() {
      if (!cachedTargetExport) {
        cachedTargetExport = exportEpubFromChapterStates(
          epubBook,
          chapterStates,
          scene,
          options,
          "target"
        );
      }
      return cachedTargetExport.filesMap;
    },
    get bilingualFilesMap() {
      if (!cachedBilingualExport) {
        cachedBilingualExport = exportEpubFromChapterStates(
          epubBook,
          chapterStates,
          scene,
          options,
          "bilingual"
        );
      }
      return cachedBilingualExport.filesMap;
    },
    chapterResults,
    chapterErrors,
    chapterStates,
    totalParagraphsCount: progress.totalParagraphsCount,
  };
}

/**
 * 基于当前章节翻译状态与阅读排版样式导出完整的 EPUB 电子书
 * 支持全书未翻译（纯调整字体/样式）、部分章节翻译或全书翻译完成三种场景
 * @param {Object} epubBook parseEpubBook 解析出的图书对象
 * @param {Object} chapterStates 章节状态字典（包含 bilingualXhtml / targetXhtml）
 * @param {Object} scene 翻译场景配置（包含 toLang 等）
 * @param {Object} options 导出选项（textStyleCode, fontFamily, fontCss 等）
 * @param {string} mode "bilingual" 双语对照 | "target" 仅译文
 * @returns {{ blob: Blob, filename: string, hasAnyTranslated: boolean }}
 */
export async function collectEpubTitles(
  book,
  load,
  mode,
  signal,
  loadPart = load
) {
  const titles = new Map();
  const navPath = book.navItemHref;
  const nav = navPath && (await load(navPath));
  if (nav) {
    for (const [key, title] of extractTitleMapFromChapterStates(
      { ...book, spineItems: [] },
      { [navPath]: { ...nav, status: "done" } },
      mode
    ))
      titles.set(key, title);
  }
  const tocByPath = new Map();
  for (const item of book.tocItems || []) {
    if (!tocByPath.has(item.fullPath)) tocByPath.set(item.fullPath, []);
    tocByPath.get(item.fullPath).push(item);
  }
  for (const spine of book.spineItems) {
    if (signal?.aborted) throw new DOMException("已取消", "AbortError");
    const state = await load(spine.fullPath);
    if (!state) continue;
    const collect = (body) => {
      for (const [key, title] of extractTitleMapFromChapterStates(
        { spineItems: [spine], tocItems: tocByPath.get(spine.fullPath) || [] },
        {
          [spine.fullPath]: {
            ...(body === undefined
              ? state
              : { targetHtml: body, bilingualHtml: body }),
            status: "done",
          },
        },
        mode
      ))
        if (!titles.has(key)) titles.set(key, title);
    };
    if (state.parts) {
      for await (const part of storedEpubParts(
        state.parts,
        loadPart,
        mode,
        signal
      )) {
        if (part.suffix === undefined) collect(epubPartMarkup(part));
      }
    } else collect();
  }
  return titles;
}

export function exportEpubFromChapterStates(
  epubBook,
  chapterStates = {},
  scene = {},
  options = {},
  mode = "bilingual"
) {
  if (!epubBook || !epubBook.filesMap) {
    throw new Error("缺少有效的 EPUB 图书数据");
  }

  const spineItems = epubBook.spineItems || [];
  const filesMap = { ...epubBook.filesMap, ...(options?.extraFilesMap || {}) };
  const opfPath = epubBook.opfPath;
  const opfDir = epubBook.opfDir || "";

  // 1. 判断是否有任何章节被完整翻译（必须为 done 状态且目标语言匹配，防止未完成草稿或旧语言译文被误判）
  const hasAnyTranslated = spineItems.some((item) => {
    const state = chapterStates[item.fullPath];
    const isLangMatch =
      !state?.targetLang || !scene?.toLang || state.targetLang === scene.toLang;
    const isDone = state?.status === "done" && isLangMatch;
    const content =
      mode === "target"
        ? state?.targetXhtml || state?.targetHtml
        : state?.bilingualXhtml || state?.bilingualHtml;
    return isDone && Boolean(content);
  });

  // 2. 组装各章节内容（仅已完整翻译完成且目标语言匹配的章节应用翻译结果，未完成、失败或非当前目标语言章节保持原文件字节）
  for (const spineItem of spineItems) {
    const state = chapterStates[spineItem.fullPath];
    const isLangMatch =
      !state?.targetLang || !scene?.toLang || state.targetLang === scene.toLang;
    const isDone = state?.status === "done" && isLangMatch;
    const targetContent = state?.targetXhtml || state?.targetHtml;
    const bilingualContent = state?.bilingualXhtml || state?.bilingualHtml;

    if (isDone && mode === "target" && targetContent) {
      filesMap[spineItem.fullPath] = fflate.strToU8(targetContent);
    } else if (isDone && mode === "bilingual" && bilingualContent) {
      filesMap[spineItem.fullPath] = fflate.strToU8(bilingualContent);
    } else {
      // 保持原始章节字节不变
      filesMap[spineItem.fullPath] = epubBook.filesMap[spineItem.fullPath];
    }
  }

  // 3. 构建并注入样式（译文样式 + 用户设置的正文字体）
  let customCss = DEFAULT_EPUB_BILINGUAL_CSS;

  // 注入正文字体样式规则
  if (options.fontCss) {
    customCss += `\n${options.fontCss}\n`;
  } else if (options.fontFamily === "serif") {
    customCss += `\nbody, p, div {\n  font-family: SimSun, "Songti SC", STSong, "Source Han Serif CN", Georgia, serif;\n}\n`;
  } else if (options.fontFamily === "kaiti") {
    customCss += `\nbody, p, div {\n  font-family: KaiTi, "Kaiti SC", STKaiti, BiauKai, serif;\n}\n`;
  }

  // 注入译文样式规则
  if (options.textStyleCode) {
    customCss += `\n.kt-bilingual-target {\n  ${options.textStyleCode}\n}\n`;
  }

  const cssRelativePath = "styles/kiss-translator-epub.css";
  const cssFullPath = opfDir ? `${opfDir}${cssRelativePath}` : cssRelativePath;
  filesMap[cssFullPath] = fflate.strToU8(customCss);

  // 为每个章节的 head 注入样式表 link，并在 body 底部注入 KISS Translator 注明与链接
  const exportLang =
    options?.lang ||
    (hasAnyTranslated
      ? scene?.toLang
      : options?.uiLang || scene?.uiLang || "zh");
  for (const spineItem of spineItems) {
    const originalXhtml = fflate.strFromU8(filesMap[spineItem.fullPath]);
    const relCss = getRelativePath(spineItem.fullPath, cssFullPath);
    const injected = injectFooterIntoXhtml(
      injectCssIntoXhtml(originalXhtml, relCss),
      exportLang
    );
    filesMap[spineItem.fullPath] = fflate.strToU8(injected);
  }

  // 4. 更新 OPF 元数据
  const containerPath = "META-INF/container.xml";
  if (filesMap[containerPath]) {
    filesMap[containerPath] = fflate.strToU8(
      updateEpubContainerPaths(
        fflate.strFromU8(filesMap[containerPath]),
        (path) => Object.hasOwn(filesMap, path)
      )
    );
  }
  if (opfPath && filesMap[opfPath]) {
    const rawOpf = fflate.strFromU8(filesMap[opfPath]);
    let titleSuffix = "";
    let toLang = undefined;

    if (hasAnyTranslated) {
      titleSuffix = mode === "target" ? " [译]" : " [双语对照]";
      toLang =
        scene?.toLang || options?.toLang || options?.targetLang || "zh-CN";
    }

    const updatedOpf = updateOpfDocument(rawOpf, {
      toLang,
      titleSuffix,
      cssHref: cssRelativePath,
    });
    filesMap[opfPath] = fflate.strToU8(updatedOpf);
  }

  // 5. 同步改写目录文件 (EPUB 3 NAV XHTML 与 EPUB 2 NCX XML)
  const titleMap = extractTitleMapFromChapterStates(
    epubBook,
    chapterStates,
    mode
  );

  // 5.1 更新 EPUB 3 导航文档 (navItemHref)
  if (epubBook.navItemHref && filesMap[epubBook.navItemHref]) {
    const navState = chapterStates[epubBook.navItemHref];
    const isLangMatch =
      !navState?.targetLang ||
      !scene?.toLang ||
      navState.targetLang === scene.toLang;
    const isDone = navState?.status === "done" && isLangMatch;
    const navContent =
      mode === "target"
        ? navState?.targetXhtml || navState?.targetHtml
        : navState?.bilingualXhtml || navState?.bilingualHtml;

    if (isDone && navContent) {
      filesMap[epubBook.navItemHref] = fflate.strToU8(navContent);
    } else if (titleMap.size > 0) {
      try {
        const rawNav = fflate.strFromU8(filesMap[epubBook.navItemHref]);
        const navDir = epubBook.navItemHref.includes("/")
          ? epubBook.navItemHref.slice(
              0,
              epubBook.navItemHref.lastIndexOf("/") + 1
            )
          : "";
        const updatedNav = updateNavDocument(rawNav, titleMap, navDir);
        filesMap[epubBook.navItemHref] = fflate.strToU8(updatedNav);
      } catch (err) {
        logger.child("file-translate").warn("更新 NAV 目录失败:", err);
      }
    }

    // 确保未在 spine 中的导航文档也获得样式表注入和页脚注明
    if (!spineItems.some((s) => s.fullPath === epubBook.navItemHref)) {
      const relCss = getRelativePath(epubBook.navItemHref, cssFullPath);
      const navXhtml = fflate.strFromU8(filesMap[epubBook.navItemHref]);
      filesMap[epubBook.navItemHref] = fflate.strToU8(
        injectCssIntoXhtml(navXhtml, relCss)
      );
    }
  }

  // 5.2 更新 EPUB 2 NCX 目录 (ncxItemHref)
  if (epubBook.ncxItemHref && filesMap[epubBook.ncxItemHref]) {
    const ncxState = chapterStates[epubBook.ncxItemHref];
    const isLangMatch =
      !ncxState?.targetLang ||
      !scene?.toLang ||
      ncxState.targetLang === scene.toLang;
    const isDone = ncxState?.status === "done" && isLangMatch;
    const ncxContent =
      mode === "target"
        ? ncxState?.targetXhtml || ncxState?.targetHtml
        : ncxState?.bilingualXhtml || ncxState?.bilingualHtml;

    if (isDone && ncxContent) {
      filesMap[epubBook.ncxItemHref] = fflate.strToU8(ncxContent);
    } else if (titleMap.size > 0) {
      try {
        const rawNcx = fflate.strFromU8(
          epubBook.filesMap?.[epubBook.ncxItemHref] ||
            filesMap[epubBook.ncxItemHref]
        );
        const ncxDir = epubBook.ncxItemHref.includes("/")
          ? epubBook.ncxItemHref.slice(
              0,
              epubBook.ncxItemHref.lastIndexOf("/") + 1
            )
          : "";
        const updatedNcx = updateNcxDocument(rawNcx, titleMap, ncxDir);
        filesMap[epubBook.ncxItemHref] = fflate.strToU8(updatedNcx);
      } catch (err) {
        logger.child("file-translate").warn("更新 NCX 目录失败:", err);
      }
    }
  }

  // 6. 生成二进制 Blob 与智能文件名
  const uint8Array = packEpubUint8Array(filesMap);
  const blob = new Blob([uint8Array], { type: "application/epub+zip" });
  const baseName =
    epubBook.title ||
    (options.fallbackBaseName ? options.fallbackBaseName : "book");

  const targetLang =
    scene?.toLang || options?.targetLang || options?.toLang || "zh";
  const targetLangSuffix = targetLang.toLowerCase().split("-")[0] || "zh";

  let filename;
  if (!hasAnyTranslated) {
    filename = `${baseName}.custom.epub`;
  } else if (mode === "target") {
    filename = `${baseName}.${targetLangSuffix}.epub`;
  } else {
    filename = `${baseName}.bilingual.epub`;
  }

  return {
    blob,
    uint8Array,
    filename,
    hasAnyTranslated,
    filesMap,
  };
}

export {
  parseEpubBook,
  packEpub,
  packEpubUint8Array,
  DEFAULT_EPUB_BILINGUAL_CSS,
  getEpubFooterHtml,
  EPUB_FOOTER_HTML,
  EPUB_FOOTER_LINK,
  injectFooterIntoXhtml,
};
export { openFileTranslatePage } from "./navigation";
