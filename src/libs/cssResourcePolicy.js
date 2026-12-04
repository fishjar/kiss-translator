// 译文自定义样式资源能力闸：用户提供的译文 CSS 只做排版与装饰，不得引用或
// 触发任何资源加载（图片、字体文件、外部样式表）。判定交给浏览器 CSSOM：
// 解析后的声明值含 url( 即为资源；var() 在图像槽不可静态判定，按宿主可注入
// URL 处理；梯度/颜色函数内的 var() 只是颜色候选，放行。输出只用原文重组，
// 不把 CSSOM 归一后的 cssText 写回样式表。

// 扫描结构预算：花括号块嵌套超限即 fail-closed；函数/方括号由浏览器消化，不计。
const MAX_STRUCTURAL_DEPTH = 32;
// CSS 空白不含 NBSP：url(\u00a0) 的 NBSP 属 URL 内容，不能当空白透传。
const CSS_WS_RE = /[ \t\r\n\f]/;

// 字符串整体跳过；未闭合按到文末处理，分号不再被误当作语句边界。
function skipString(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === "\\") {
      // 字符串行续接：反斜杠 + CRLF 是一个转义单元，不能把 LF 当 bad-string。
      if (text[i + 1] === "\r" && text[i + 2] === "\n") {
        i += 3;
        continue;
      }
      i = skipEscape(text, i);
      continue;
    }
    if (text[i] === quote) return i + 1;
    // 未转义换行是 bad-string 截断点；从换行处恢复扫描，避免吞掉后续声明。
    if (text[i] === "\n" || text[i] === "\r" || text[i] === "\f") return i;
    i += 1;
  }
  return i;
}

function skipComment(text, start) {
  const end = text.indexOf("*/", start + 2);
  return end === -1 ? text.length : end + 2;
}

// 跳过一条 CSS 转义：`\ `、`\;`、`\62 ` 都按一个转义单元处理，避免把
// 十六进制终止空白误当裸 url 内的非法空白。
function skipEscape(text, start) {
  let i = start + 1;
  if (i >= text.length) return i;
  if (/[0-9a-fA-F]/.test(text[i])) {
    let count = 0;
    while (i < text.length && count < 6 && /[0-9a-fA-F]/.test(text[i])) {
      i += 1;
      count += 1;
    }
    if (text[i] === "\r" && text[i + 1] === "\n") return i + 2;
    if (text[i] && CSS_WS_RE.test(text[i])) return i + 1;
    return i;
  }
  return i + 1;
}

// 自定义属性的值块（--x: { a; b }）属于同一条声明，不能当成规则块切开。
// 判定不做长度截断：固定窗口会把超长属性名的冒号挡在窗外，值块被误当
// 规则块切开递归。从 start 起前向扫描——跳空白与注释后消费属性名直到
// 真实冒号（是）或终止符/文末（否）；转义单元（含被转义的冒号）按
// skipEscape 原样跳过，不作名字内容。属性名解码后判 `--` 前缀，转义
// 拼写与字面拼写同等识别。
function startsCustomDeclaration(text, start) {
  let i = start;
  for (;;) {
    while (i < text.length && CSS_WS_RE.test(text[i])) i += 1;
    if (text[i] === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) return false;
      i = end + 2;
      continue;
    }
    break;
  }
  const nameStart = i;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i = skipEscape(text, i);
      continue;
    }
    if (ch === ":") {
      // 属性名解码后判 `--` 前缀：转义拼写（\2d\2d）与字面拼写同等识别。
      // 仅决定语句切分，不改写输出拼写——输出由原文切片重组。
      return decodeCssEscapes(text.slice(nameStart, i)).startsWith("--");
    }
    if (ch === ";" || ch === "{" || ch === "}") return false;
    i += 1;
  }
  return false;
}

// 成对花括号扫描：顺带记录结构深度，超预算的语句整条 fail-closed。
function matchingBrace(text, openIdx) {
  let depth = 0;
  let overBudget = false;
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (ch === "\\") {
      i = skipEscape(text, i);
      continue;
    }
    if (/^url\(/i.test(text.slice(i, i + 4))) {
      const end = skipUrlToken(text, i);
      if (end > i) {
        i = end;
        continue;
      }
    }
    if (ch === "{") {
      depth += 1;
      if (depth > MAX_STRUCTURAL_DEPTH) overBudget = true;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return { close: i, overBudget };
    }
    i += 1;
  }
  return { close: -1, overBudget };
}

// 纯顶层语句切分：只在字符串/注释/括号之外的分号与完整 {...} 块处切。
// text 含原始分隔符（或整块原文），调用方原样拼回；closed=false 时绝不补 '}'。
export function splitTopLevelStatements(css) {
  if (typeof css !== "string") return [];
  const parts = [];
  let start = 0;
  let i = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let statementOverBudget = false;
  // 同起点记忆化：块内嵌套 { 在 start 前进前逐个触发全量属性名重扫，
  // 长属性名 x 多块呈二次成本；start 前进即失效
  let customCacheStart = -1;
  let customCacheResult = false;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "\\") {
      i = skipEscape(css, i);
      continue;
    }
    if (/^url\(/i.test(css.slice(i, i + 4))) {
      const end = skipUrlToken(css, i);
      if (end > i) {
        i = end;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      i = skipString(css, i);
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      i = skipComment(css, i);
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }
    if (ch === "{" && parenDepth === 0 && bracketDepth === 0) {
      // 自定义属性的值块属于同一条声明，块内分号不切句。
      if (start !== customCacheStart) {
        customCacheStart = start;
        customCacheResult = startsCustomDeclaration(css, start);
      }
      if (customCacheResult) {
        const { close, overBudget } = matchingBrace(css, i);
        if (overBudget) statementOverBudget = true;
        if (close === -1) {
          parts.push({
            text: css.slice(start),
            kind: "block",
            closed: false,
            overBudget: statementOverBudget,
          });
          return parts;
        }
        i = close + 1;
        continue;
      }
      const { close, overBudget } = matchingBrace(css, i);
      if (close === -1) {
        parts.push({
          text: css.slice(start),
          kind: "block",
          closed: false,
          overBudget: overBudget || statementOverBudget,
        });
        return parts;
      }
      const end = close + 1 + (css[close + 1] === ";" ? 1 : 0);
      parts.push({
        text: css.slice(start, end),
        kind: "block",
        closed: true,
        overBudget: overBudget || statementOverBudget,
      });
      i = end;
      start = i;
      statementOverBudget = false;
      continue;
    }
    if ((ch === ";" || ch === "}") && parenDepth === 0 && bracketDepth === 0) {
      // 顶层孤立 '}' 也是语句边界：它后面的 @import 必须能重新从语句起点识别。
      parts.push({
        text: css.slice(start, i + 1),
        kind: "decl",
        closed: true,
        overBudget: statementOverBudget,
      });
      i += 1;
      start = i;
      statementOverBudget = false;
      continue;
    }
    i += 1;
  }
  if (start < css.length) {
    parts.push({
      text: css.slice(start),
      kind: "decl",
      closed: true,
      overBudget: statementOverBudget,
    });
  }
  return parts;
}

// 可载图像的声明属性：宿主自定义属性经 var() 注入时同样按图像槽处理。
const IMAGE_SLOT_PROPS = new Set([
  "background",
  "background-image",
  "border-image",
  "border-image-source",
  "list-style",
  "list-style-image",
  "content",
  "src",
  "symbols",
  "cursor",
  "filter",
  "backdrop-filter",
  "-webkit-backdrop-filter",
  "-webkit-box-reflect",
  "-webkit-border-image",
  "mask",
  "mask-image",
  "mask-border",
  "mask-border-source",
  "mask-box-image",
  "mask-box-image-source",
  "-webkit-mask",
  "-webkit-mask-image",
  "-webkit-mask-box-image",
  "-webkit-mask-box-image-source",
  "shape-outside",
  "clip-path",
  "offset-path",
]);

// 梯度/颜色函数里的 var 只是颜色候选，不是宿主注入的 URL。数值/几何类滤镜
// 与裁剪函数的 var 同理只产出数值/几何，不承载资源，一并列为安全包裹函数。
const SAFE_VAR_FNS = new Set([
  "linear-gradient",
  "radial-gradient",
  "conic-gradient",
  "repeating-linear-gradient",
  "repeating-radial-gradient",
  "repeating-conic-gradient",
  "-webkit-linear-gradient",
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "hwb",
  "lab",
  "lch",
  "oklab",
  "oklch",
  "color",
  "color-mix",
  "light-dark",
  "blur",
  "brightness",
  "contrast",
  "grayscale",
  "hue-rotate",
  "invert",
  "opacity",
  "saturate",
  "sepia",
  "drop-shadow",
  "inset",
  "circle",
  "ellipse",
  "polygon",
  "path",
  "rect",
  "xywh",
]);
// 数学函数只产出数值、不承载资源，也不作为 var 的安全终点：判 var 是否安全
// 时先向上穿透连续数学帧，再看其外层是否为安全函数。
const MATH_VAR_FNS = new Set(["calc", "min", "max", "clamp"]);

// 同一图像槽的简写/longhand 归一族：CSSOM 可能报 longhand，原文报简写。
const LABEL_FAMILY = new Map([
  ["background-image", "background"],
  ["border-image-source", "border-image"],
  ["list-style-image", "list-style"],
  ["mask-image", "mask"],
  ["-webkit-mask-image", "-webkit-mask"],
  ["mask-border-source", "mask-border"],
  ["mask-box-image-source", "mask-box-image"],
  ["-webkit-mask-box-image-source", "-webkit-mask-box-image"],
]);

function familyOf(label) {
  const key = String(label).toLowerCase();
  return LABEL_FAMILY.get(key) || key;
}

function dedupeLabels(labels) {
  const groups = new Map();
  for (const label of labels) {
    const family = familyOf(label);
    if (!groups.has(family)) groups.set(family, []);
    groups.get(family).push(label);
  }
  const out = [];
  for (const [family, group] of groups) {
    out.push(group.includes(family) ? family : group[0]);
  }
  return out;
}

function stripComments(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === '"' || text[i] === "'") {
      const end = skipString(text, i);
      out += text.slice(i, end);
      i = end;
    } else if (text[i] === "/" && text[i + 1] === "*") {
      out += " ";
      i = skipComment(text, i);
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

function stripQuoted(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === '"' || text[i] === "'") {
      out += " ";
      i = skipString(text, i);
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

// 裸值里的 CSS 转义还原，供无 replaceSync 的测试环境做等价判定；
// 真浏览器仍以 CSSOM 归一后的值为准。
function decodeCssEscapes(value) {
  return value.replace(
    /\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|\\([\s\S])/g,
    (_, hex, char) => {
      if (!hex) return char;
      const cp = parseInt(hex, 16);
      return cp === 0 || cp > 0x10ffff ? "\uFFFD" : String.fromCodePoint(cp);
    }
  );
}

// 保守检出：注释分隔的 `url/**/(x)` 仍按资源拦截；浏览器词法是否把它当
// function token 另有结论，这里取 fail-closed 方向，不把它表述成词法事实。
function stripCommentsTight(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === '"' || text[i] === "'") {
      const end = skipString(text, i);
      out += text.slice(i, end);
      i = end;
    } else if (text[i] === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

// url token 实参段判定（`(` 下标由调用方传入）：带引号者按字符串闭合，
// 裸串遇 CSS 空白后仍有 token、嵌套括号或引号即坏。定位变体供转义
// 拼写函数名路径复用（调用方已按原始词法定位函数名后的 `(`）。
function inspectUrlArgs(text, parenIndex) {
  let i = parenIndex + 1;
  while (i < text.length && CSS_WS_RE.test(text[i])) i += 1;
  const closeAfterJunk = (from) => {
    let j = from;
    while (j < text.length && text[j] !== ")") {
      if (text[j] === "\\") {
        j = skipEscape(text, j);
      } else {
        j += 1;
      }
    }
    return {
      end: j < text.length ? j + 1 : text.length,
      bad: true,
      argStart: from,
      argEnd: j,
    };
  };
  if (text[i] === '"' || text[i] === "'") {
    const argStart = i + 1;
    const end = skipString(text, i);
    if (end === i || text[end - 1] !== text[i]) {
      return closeAfterJunk(i);
    }
    const argEnd = end - 1;
    i = end;
    while (i < text.length && CSS_WS_RE.test(text[i])) i += 1;
    while (text[i] === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      while (i < text.length && CSS_WS_RE.test(text[i])) i += 1;
    }
    return text[i] === ")"
      ? { end: i + 1, bad: false, argStart, argEnd, quoted: true }
      : closeAfterJunk(i);
  }
  const argStart = i;
  let sawWs = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i = skipEscape(text, i);
      continue;
    }
    if (ch === ")") {
      return { end: i + 1, bad: false, argStart, argEnd: i };
    }
    if (ch === "(" || ch === '"' || ch === "'") {
      return closeAfterJunk(i);
    }
    if (CSS_WS_RE.test(ch)) {
      sawWs = true;
      i += 1;
      continue;
    }
    if (sawWs) return closeAfterJunk(i);
    i += 1;
  }
  return { end: text.length, bad: true, argStart, argEnd: text.length };
}

// url token 的原文边界与 bad-url 形态一次扫清：
// 带引号者按字符串闭合，裸串遇 CSS 空白后仍有 token、嵌套括号或引号即坏。
function inspectUrlToken(text, start) {
  if (!/^url\(/i.test(text.slice(start, start + 4))) return null;
  return inspectUrlArgs(text, start + 3);
}

function skipUrlToken(text, start) {
  return inspectUrlToken(text, start)?.end ?? -1;
}

function isUrlTokenAt(text, index) {
  if (!/^url\(/i.test(text.slice(index, index + 4))) return false;
  const prev = text[index - 1];
  return !prev || !/[\w#-]/.test(prev);
}

function hasNonWsCss(text) {
  for (const ch of text) {
    if (!CSS_WS_RE.test(ch)) return true;
  }
  return false;
}

// bad-url 由浏览器作废整条声明；字符串字面量里的 url( 不参与扫描。
// bad-url 必须在解码前判：`url(a\ b.png)` 的转义空格是合法 URL 内容。
// 字面与转义函数名的 bad 态共用 forEachUrlToken。
function hasBadUrl(value) {
  let bad = false;
  forEachUrlToken(String(value ?? ""), (info) => {
    if (info.bad) {
      bad = true;
      return false;
    }
    return true;
  });
  return bad;
}

// 原始词法提取标识符 token（含转义单元）：只消费不解码，解码由调用方
// 对整个 token 做一次（判函数名），避免逐字符解码破坏字符串边界。
function scanIdentToken(text, start) {
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i = skipEscape(text, i);
      continue;
    }
    if (/[\w\u0080-\uffff-]/.test(ch)) {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

// 按原始词法遍历文本中的 url 函数调用（字面拼写或转义函数名），对每个
// 调用以 inspectUrlArgs 的结果回调 visit；visit 返回 false 即终止遍历。
// 函数名解码后等于 url 且后随 `(` 才算调用；前界守卫排除 hash token（#url）
// 与复合 ident 内的 url，字符串/注释整段跳过。字面与转义两条路径共用本
// 扫描，有效资源、畸形 URL、无资源三态由 visit 按同一 info 区分。
function forEachUrlToken(text, visit) {
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (isUrlTokenAt(text, i)) {
      const info = inspectUrlToken(text, i);
      if (visit(info, text) === false) return;
      i = info.end;
      continue;
    }
    if (/[\w\u0080-\uffff-]/.test(ch) || ch === "\\") {
      const tokenEnd = scanIdentToken(text, i);
      const prev = text[i - 1];
      if (
        (!prev || !/[\w\u0080-\uffff#-]/.test(prev)) &&
        text[tokenEnd] === "(" &&
        decodeCssEscapes(text.slice(i, tokenEnd)).toLowerCase() === "url"
      ) {
        const info = inspectUrlArgs(text, tokenEnd);
        if (visit(info, text) === false) return;
        i = info.end;
        continue;
      }
      i = tokenEnd;
      continue;
    }
    i += 1;
  }
}

// url 实参是否非空：带引号/裸串口径一致，供字面与转义两条路径复用。
function urlArgsHaveArgument(info, text) {
  return info.quoted
    ? info.argEnd > info.argStart
    : hasNonWsCss(text.slice(info.argStart, info.argEnd));
}

function scanResourceUrl(text) {
  let found = false;
  forEachUrlToken(text, (info) => {
    if (!info.bad && urlArgsHaveArgument(info, text)) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

// 只有非空实参的 url() 才指向资源；空 url() 保留交浏览器判非法。
// 先按原词法扫描（保护 url 内的 `/*` 与转义空格；转义拼写的函数名在
// 原词法内按 token 提取解码判定），最后对注释分隔的 `url/**/(x)` 做
// 保守回退。不再做整段无边界解码重扫：全量解码破坏字符串边界，把
// 转义引号后的无关文本误判成资源（误报→过度中和）。
function hasResourceUrl(value) {
  const raw = String(value ?? "");
  if (scanResourceUrl(raw)) return true;
  const tight = stripCommentsTight(raw);
  return tight !== raw && scanResourceUrl(tight);
}

// 值内每个 var() 的最近包裹函数：图像槽且不在梯度/颜色函数内即危险。
export function isVarInImageSlot(prop, value) {
  const decodedProp = decodeCssEscapes(String(prop)).toLowerCase();
  if (!IMAGE_SLOT_PROPS.has(decodedProp)) return false;
  const text = stripQuoted(stripComments(String(value)));
  const stack = [];
  let i = 0;
  while (i < text.length) {
    if (text.slice(i, i + 4).toLowerCase() === "var(") {
      // 直接父函数为数学函数时向上穿透到首个非数学祖先再判：数学帧只产出
      // 数值，其外层颜色/渐变/滤镜/裁剪函数才是 var 的真实语境；穿透到底
      // 无数学外安全帧（如 calc(var(--x)) 裸于图像槽）保守判危险
      let parentIdx = stack.length - 1;
      while (
        parentIdx >= 0 &&
        MATH_VAR_FNS.has(String(stack[parentIdx]).toLowerCase())
      ) {
        parentIdx -= 1;
      }
      const parent = parentIdx >= 0 ? stack[parentIdx] : undefined;
      if (!parent || !SAFE_VAR_FNS.has(parent.toLowerCase())) return true;
      let depth = 1;
      i += 4;
      while (i < text.length && depth > 0) {
        if (text[i] === "(") depth += 1;
        else if (text[i] === ")") depth -= 1;
        i += 1;
      }
      continue;
    }
    if (text[i] === "(") {
      let j = i - 1;
      while (j >= 0 && /[\w-]/.test(text[j])) j -= 1;
      stack.push(text.slice(j + 1, i));
    } else if (text[i] === ")") {
      stack.pop();
    }
    i += 1;
  }
  return false;
}

// 剥注释且字符串感知的 image-set( 调用定位：注释中的名字不计；命中后
// 取配对括号的实参跨度（未闭合时到文末的保守兜底）。多图层值可含多个
// image-set 调用（如 image-set(red) 1x, image-set("b.png") 2x）：返回
// 全部调用跨度供调用方逐一判定——首个无引号调用即返回会漏检后续调用。
// 无任何调用返回空数组。
function findImageSetArgSpans(text) {
  const spans = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (/[\w\u0080-\uffff-]/.test(ch) || ch === "\\") {
      const tokenEnd = scanIdentToken(text, i);
      const prev = text[i - 1];
      if (
        (!prev || !/[\w\u0080-\uffff#-]/.test(prev)) &&
        text[tokenEnd] === "(" &&
        /^(?:-webkit-)?image-set$/.test(
          decodeCssEscapes(text.slice(i, tokenEnd)).toLowerCase()
        )
      ) {
        let depth = 1;
        let j = tokenEnd + 1;
        while (j < text.length && depth > 0) {
          const c = text[j];
          if (c === '"' || c === "'") {
            j = skipString(text, j);
            continue;
          }
          // 注释与字符串同为 token 边界：注释内的 ) 不参与配对，否则跨度
          // 被截断、其后引号实参漏检泄漏
          if (c === "/" && text[j + 1] === "*") {
            j = skipComment(text, j);
            continue;
          }
          if (c === "(") depth += 1;
          else if (c === ")") depth -= 1;
          j += 1;
        }
        if (depth !== 0) {
          // 未闭合：其后的值保守视作该调用实参，停止扫描
          spans.push({ start: tokenEnd + 1, end: text.length });
          return spans;
        }
        spans.push({ start: tokenEnd + 1, end: j - 1 });
        i = j;
        continue;
      }
      i = tokenEnd;
      continue;
    }
    i += 1;
  }
  return spans;
}

// image-set() 实参跨度内的图片候选判定：逐 token 扫描——注释、独立 type()
// 描述符（含其括号内的 MIME 串）不计入，只有非空引号串才算候选；转义拼写的
// 字符串由 skipString 按整串消费后同样识别，避免把值形如 "type(icon)" 的真实
// 文件名误当 type() 描述符剥除而漏检。
function imageSetQuotedCandidate(text) {
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(text, i);
      if (end - i >= 3) return true;
      i = end;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (/[\w\u0080-\uffff-]/.test(ch) || ch === "\\") {
      const tokenEnd = scanIdentToken(text, i);
      const prev = text[i - 1];
      if (
        (!prev || !/[\w\u0080-\uffff#-]/.test(prev)) &&
        text[tokenEnd] === "(" &&
        decodeCssEscapes(text.slice(i, tokenEnd)).toLowerCase() === "type"
      ) {
        let depth = 1;
        let j = tokenEnd + 1;
        while (j < text.length && depth > 0) {
          if (text[j] === '"' || text[j] === "'") {
            j = skipString(text, j);
            continue;
          }
          if (text[j] === "/" && text[j + 1] === "*") {
            j = skipComment(text, j);
            continue;
          }
          if (text[j] === "(") depth += 1;
          else if (text[j] === ")") depth -= 1;
          j += 1;
        }
        i = j;
        continue;
      }
      i = tokenEnd;
      continue;
    }
    i += 1;
  }
  return false;
}

// 原文可判定的字面资源：url token 与图像槽内的 image-set 引号候选。
function hasLiteralResourceValue(prop, value) {
  const raw = String(value ?? "");
  if (hasResourceUrl(raw)) return true;
  // 无 replaceSync 的环境里裸串 image-set 未被浏览器补成 url()；
  // 仍按资源位处理。检测与候选提取统一同一份词法：真实 image-set(
  // 调用（注释中的名字不计）的配对实参跨度内，剥 type() 描述符后做
  // 引号候选判定——值内无关引号串不再被当资源候选；跨度不存在即
  // 非资源。转义后的 type() 描述符字符串不算资源。
  if (IMAGE_SLOT_PROPS.has(decodeCssEscapes(String(prop)).toLowerCase())) {
    for (const span of findImageSetArgSpans(raw)) {
      if (imageSetQuotedCandidate(raw.slice(span.start, span.end))) return true;
    }
  }
  return false;
}

// 整值恰为一个 var()（可带 !important）：只是颜色候选，不承载图像位。
function bareVarOnly(value) {
  const text = stripComments(String(value)).trim();
  const suffix = importantSuffix(text);
  const core = (
    suffix ? text.slice(0, text.length - suffix.length) : text
  ).trim();
  if (!/^var\(/i.test(core)) return false;
  let depth = 0;
  for (let i = 3; i < core.length; i += 1) {
    const ch = core[i];
    if (ch === "\\") {
      i = skipEscape(core, i) - 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipString(core, i) - 1;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return core.slice(i + 1).trim() === "";
    }
  }
  return false;
}

// background 简写里的裸 var() 只承担颜色分量：改写为 background-color 后，
// 宿主把变量覆盖成 url() 时该声明在计算值阶段失效，不产生资源请求；值内
// 出现字面资源（含 var 回退里的 url）时不再视为颜色候选。
function isColorOnlyBackgroundVar(prop, value) {
  const raw = String(value ?? "");
  if (decodeCssEscapes(String(prop)).toLowerCase() !== "background") {
    return false;
  }
  if (!bareVarOnly(raw)) return false;
  return !hasLiteralResourceValue("background", raw);
}

function valueHasResource(prop, value) {
  const raw = String(value ?? "");
  if (isColorOnlyBackgroundVar(prop, raw)) return false;
  if (hasLiteralResourceValue(prop, raw)) return true;
  if (isVarInImageSlot(prop, decodeCssEscapes(stripQuoted(raw)))) return true;
  return false;
}

// 遍历 CSSOM 规则树（或其等价测试桩），返回去重后的被拒声明标签。
export function classifyRuleTree(rules) {
  const labels = [];
  const seen = new Set();
  const add = (label) => {
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  };
  const walk = (list) => {
    for (const rule of list || []) {
      if (!rule) continue;
      const style = rule.style;
      if (style) {
        const length = style.length || 0;
        for (let i = 0; i < length; i += 1) {
          const prop =
            typeof style[i] === "string" ? style[i] : style.item?.(i);
          if (!prop) continue;
          const value = style.getPropertyValue?.(prop) ?? "";
          if (valueHasResource(prop, value)) add(prop);
        }
      }
      if (rule.cssRules) walk(rule.cssRules);
    }
  };
  walk(rules);
  return labels;
}

// @import 由构造式样式表丢弃，必须从原文语句登记标签，整条剔除。
function isImportStatement(text) {
  let cleaned = stripComments(text);
  // CDO/CDC 可连续出现任意枚；逐轮剥离到稳定，不能只剥一枚。
  for (;;) {
    const next = cleaned.replace(/^[\s\uFEFF]*(?:<!--|-->)?[\s\uFEFF]*/, "");
    if (next === cleaned) break;
    cleaned = next;
  }
  return /^@import\b/i.test(decodeCssEscapes(cleaned));
}

// 声明片段包成 :root{}；块/at-rule 本身就是完整规则，按原文解析。
// 优先 constructable stylesheet（不抓取 @import）；无该 API 的测试环境由原文兜底。
function parseStatement(part, scratch) {
  if (!part.closed) return null;
  const trimmed = part.text.trim();
  if (!trimmed) return null;
  const source =
    part.kind === "block" || trimmed.startsWith("@")
      ? trimmed
      : `:root{${trimmed}}`;
  const Sheet = globalThis.CSSStyleSheet;
  if (
    typeof Sheet !== "function" ||
    typeof Sheet.prototype?.replaceSync !== "function"
  ) {
    // jsdom 的 cssom 无 replaceSync；不造 style 元素假装有 CSSOM——其与
    // 真实 CSSOM 的解析差异会造成假绿。测试环境由原文兜底判定，真实
    // 归一行为以浏览器侧为准。
    return null;
  }
  // 构造与解析分腿捕获：new CSSStyleSheet() 抛错属环境无构造式样式表能力
  // （受限沙箱/非 HTML 文档），返回 null 降级原文兜底扫描，不得清空整份合法
  // 样式；replaceSync() 抛错属 CSS 解析级失败，维持 error:true 的 fail-closed。
  if (!scratch.sheet) {
    try {
      scratch.sheet = new Sheet();
    } catch {
      return null;
    }
  }
  try {
    // 同一次 sanitize/find 复用一张 scratch sheet，避免逐语句建表。
    scratch.sheet.replaceSync(source);
    return { rules: scratch.sheet.cssRules, error: false };
  } catch {
    scratch.sheet = null;
    return { rules: null, error: true };
  }
}

function findTopLevelColon(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      i = skipEscape(text, i) - 1;
      continue;
    }
    if (/^url\(/i.test(text.slice(i, i + 4))) {
      const end = skipUrlToken(text, i);
      if (end > i) {
        i = end - 1;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      i = skipString(text, i) - 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i) - 1;
      continue;
    }
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === ":" && depth === 0) return i;
  }
  return -1;
}

function declarationProp(segment, colon) {
  // 属性名可能用 CSS 转义拼写（backg\72 ound-image）；判定用解码名，输出仍用原文。
  // 两端只裁五种 CSS 空白；NBSP（U+00A0）属 ident 字符，不得剥离。
  const rawProp = stripComments(segment.slice(0, colon));
  const decoded = decodeCssEscapes(
    rawProp.replace(/^[ \t\r\n\f]+/, "").replace(/[ \t\r\n\f]+$/, "")
  );
  // 属性名整形：孤立 `]` 等结构残留前缀会让标签带垃圾前缀污染保存闸
  // 提示——整体不匹配合法属性名形态时提取尾段合法属性 token。标准
  // 属性含 -webkit- 类前导连字；自定义属性以 -- 起始。无法整形出合法
  // token 时维持解码名返回：本函数只影响标签与命中登记，不改语句
  // 切分与 sanitize 输出文本。
  if (/^--[\w\u0080-\uffff-]+$/.test(decoded)) return decoded;
  if (/^-?[A-Za-z_\u0080-\uffff][\w\u0080-\uffff-]*$/.test(decoded)) {
    return decoded;
  }
  const tail =
    /(?:^|[^\w\u0080-\uffff-])(-?[A-Za-z_\u0080-\uffff][\w\u0080-\uffff-]*|--[\w\u0080-\uffff-]+)$/.exec(
      decoded
    );
  return tail ? tail[1] : decoded;
}

function importantSuffix(value) {
  // token 级识别：从最后一个顶层 `!` 起，跳过空白与注释段后须是解码等于
  // important 的 ident token，且其后只剩空白/注释到结尾。注释是 token 分隔
  // 符、不影响 !important 识别；转义拼写（\69 mportant 的 hex 终止空白
  // 形态）由 ident token 整体消费后解码命中——浏览器按 CSS Syntax 解码后
  // 同样视作 !important。返回值保留 `!` 起的原文拼写。
  const text = String(value);
  const skipWsAndComments = (pos) => {
    for (;;) {
      while (pos < text.length && CSS_WS_RE.test(text[pos])) pos += 1;
      if (text[pos] === "/" && text[pos + 1] === "*") {
        pos = skipComment(text, pos);
        continue;
      }
      return pos;
    }
  };
  let lastBang = -1;
  let i = 0;
  let depth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (ch === "\\") {
      i = skipEscape(text, i);
      continue;
    }
    // url token 是单个 token：整体跳过其内容（含裸 url 内未配对的括号），
    // 否则 url 内的 `(` 会抬高深度、令其后的顶层 !important 识别丢失。
    if (isUrlTokenAt(text, i)) {
      const urlEnd = skipUrlToken(text, i);
      if (urlEnd > i) {
        i = urlEnd;
        continue;
      }
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "!" && depth === 0) {
      lastBang = i;
    }
    i += 1;
  }
  if (lastBang === -1) return "";
  const identStart = skipWsAndComments(lastBang + 1);
  const identEnd = scanIdentToken(text, identStart);
  if (
    identEnd === identStart ||
    decodeCssEscapes(text.slice(identStart, identEnd)).toLowerCase() !==
      "important"
  ) {
    return "";
  }
  if (skipWsAndComments(identEnd) !== text.length) return "";
  return text.slice(lastBang).trim();
}

// 单条声明的处置：bad-url 整条剔除；真资源置 none；其余保留。
function classifyValue(prop, value) {
  if (hasBadUrl(value) && !/\bimage-set\s*\(/i.test(stripComments(value))) {
    return "drop";
  }
  if (valueHasResource(prop, value)) return "resource";
  return null;
}

function addRawLabel(segment, labels, hitProps) {
  let text = segment;
  let colon = findTopLevelColon(text);
  if (colon === -1) {
    // 方括号剥壳回退（仅标签登记，不改写输出、不改语句切分）：片段头
    // 剥出一对成对包裹的 `[...]` 且剥壳剩余文本存在顶层冒号时按剥壳
    // 文本补登记——findTopLevelColon 把冒号吞进方括号深度（
    // `[background:url(x)]` 整段被跳过判），标签缺口让资源声明静默
    // 漏登。剥壳后属性名合法性由 declarationProp 的整形口径把关。
    const bracketed = /^\s*\[([\s\S]*)\]\s*$/.exec(segment);
    if (!bracketed) return;
    const innerColon = findTopLevelColon(bracketed[1]);
    if (innerColon === -1) return;
    text = bracketed[1];
    colon = innerColon;
  }
  const prop = declarationProp(text, colon);
  if (!prop) return;
  const kind = classifyValue(prop, text.slice(colon + 1));
  if (!kind) return;
  hitProps.add(prop);
  // bad-url 也上报标签：保存闸必须提示，不能静默剔除。
  labels.add(prop);
}

// CSSOM 丢弃的畸形声明与未解析转义仍由原文兜底登记，避免 jsdom/旧浏览器
// 的解析差异把资源声明误判为干净；不改写原文，只提供标签。
function collectRawLabels(text, labels, hitProps) {
  let start = 0;
  let i = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  // 同起点记忆化：与 splitTopLevelStatements 同口径，块内嵌套 { 逐个触发
  // 的全量属性名重扫收敛为每起点一次
  let customCacheStart = -1;
  let customCacheResult = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i = skipEscape(text, i);
      continue;
    }
    if (/^url\(/i.test(text.slice(i, i + 4))) {
      const end = skipUrlToken(text, i);
      if (end > i) {
        i = end;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }
    if (ch === "{" && parenDepth === 0 && bracketDepth === 0) {
      const { close } = matchingBrace(text, i);
      if (start !== customCacheStart) {
        customCacheStart = start;
        customCacheResult = startsCustomDeclaration(text, start);
      }
      if (customCacheResult) {
        addRawLabel(
          text.slice(start, close === -1 ? text.length : close + 1),
          labels,
          hitProps
        );
        if (close === -1) return;
        i = close + 1;
        while (text[i] === ";") i += 1;
        start = i;
        continue;
      }
      if (close === -1) {
        collectRawLabels(text.slice(i + 1), labels, hitProps);
        return;
      }
      collectRawLabels(text.slice(i + 1, close), labels, hitProps);
      i = close + 1;
      while (text[i] === ";") i += 1;
      start = i;
      continue;
    }
    if (ch === ";" && parenDepth === 0 && bracketDepth === 0) {
      addRawLabel(text.slice(start, i), labels, hitProps);
      i += 1;
      start = i;
      continue;
    }
    i += 1;
  }
  if (start < text.length) {
    addRawLabel(text.slice(start), labels, hitProps);
  }
}

function classifyStatement(part, scratch) {
  if (isImportStatement(part.text)) {
    return { labels: ["@import"], hitProps: new Set(), parseError: false };
  }
  const labels = new Set();
  const hitProps = new Set();
  const parsed = parseStatement(part, scratch);
  if (parsed?.rules) {
    for (const label of classifyRuleTree(parsed.rules)) labels.add(label);
  }
  collectRawLabels(part.text, labels, hitProps);
  return {
    labels: dedupeLabels([...labels]),
    hitProps,
    parseError: !!parsed?.error,
  };
}

// 属性名在原文里的跨度（跳过两端空白与注释），供按原文位置替换属性名——
// 转义拼写的属性名长度与解码名不同，只能按跨度切，不能按长度算。
function declarationPropSpan(text, colon) {
  let start = 0;
  for (;;) {
    while (start < colon && CSS_WS_RE.test(text[start])) start += 1;
    if (text[start] === "/" && text[start + 1] === "*") {
      start = skipComment(text, start);
      continue;
    }
    break;
  }
  // 从 start 正向定位属性名结束：空白跳过、注释 token 整体跳过、转义单元整体
  // 跳过，`end` 始终停在最后一个真实属性名字符之后。不再从冒号反向
  // lastIndexOf("/*") 回扫注释起点——注释体内含 `/*`（如 `/* a /* b */`）时
  // 回扫定位到内层 `/*`，把属性名跨度切进注释体，改写属性名后截断注释、破坏
  // 闭合并吞掉后续声明。内部注释形（`back/*c*/ground`）须整体保留为属性名跨度。
  let end = start;
  let i = start;
  while (i < colon) {
    const ch = text[i];
    if (CSS_WS_RE.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (ch === "\\") {
      i = skipEscape(text, i);
      end = i;
      continue;
    }
    i += 1;
    end = i;
  }
  return { start, end };
}

// 以「声明实例」为粒度：CSSOM 只给属性名时，仅兜底中和该属性的首个实例，
// 同属性兄弟声明不再连坐。
function neutralizeSegment(segment, fallbackFamilies, remaining) {
  const colon = findTopLevelColon(segment);
  if (colon === -1) return segment;
  const prop = declarationProp(segment, colon);
  const family = familyOf(prop);
  const value = segment.slice(colon + 1);
  const kind = classifyValue(prop, value);
  const suffix = importantSuffix(value);
  const replacement = suffix ? ` none ${suffix}` : " none";
  if (kind === "drop") {
    remaining.delete(family);
    return "";
  }
  if (kind === "resource") {
    remaining.delete(family);
    return `${segment.slice(0, colon + 1)}${replacement}`;
  }
  // 纯色变量：只换属性名（保留原文空白、注释与 !important），值原样透传；
  // remaining 不动——CSSOM 兜底标签若仍指向同族，后续同族声明照旧受闸。
  if (isColorOnlyBackgroundVar(prop, value)) {
    const { start, end } = declarationPropSpan(segment, colon);
    return `${segment.slice(0, start)}background-color${segment.slice(end)}`;
  }
  if (fallbackFamilies.has(family) && remaining.has(family)) {
    remaining.delete(family);
    return `${segment.slice(0, colon + 1)}${replacement}`;
  }
  return segment;
}

// 自定义属性块被重写为 none 后，块后若紧跟声明级 `!important`（可夹空白/注释），
// 返回自块尾起的原文跨度以归位本声明（逐字保留其间空白与注释）；若其后是另一条
// 声明或无 `!important`，返回 null，交由补边界路径处理，绝不吞后续声明。转义 `!`
// 形态不归位（保持现状，非泄漏）。
function trailingImportant(text, pos) {
  let i = pos;
  for (;;) {
    while (i < text.length && CSS_WS_RE.test(text[i])) i += 1;
    if (text[i] === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    break;
  }
  if (text[i] !== "!") return null;
  i += 1;
  for (;;) {
    while (i < text.length && CSS_WS_RE.test(text[i])) i += 1;
    if (text[i] === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    break;
  }
  const identStart = i;
  const identEnd = scanIdentToken(text, identStart);
  if (identEnd <= identStart) return null;
  if (
    decodeCssEscapes(text.slice(identStart, identEnd)).toLowerCase() !==
    "important"
  ) {
    return null;
  }
  i = identEnd;
  for (;;) {
    while (i < text.length && CSS_WS_RE.test(text[i])) i += 1;
    if (text[i] === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    break;
  }
  if (i < text.length && text[i] !== ";") return null;
  return { text: text.slice(pos, identEnd), end: identEnd };
}

// 只改命中声明的值，原文其余部分（含注释、空白、括号、未闭合块）逐字保留。
function neutralizeStatement(text, fallbackFamilies, remaining) {
  let out = "";
  let start = 0;
  let i = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  // 同起点记忆化：与 splitTopLevelStatements 同口径，块内嵌套 { 逐个触发
  // 的全量属性名重扫收敛为每起点一次
  let customCacheStart = -1;
  let customCacheResult = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i = skipEscape(text, i);
      continue;
    }
    if (/^url\(/i.test(text.slice(i, i + 4))) {
      const end = skipUrlToken(text, i);
      if (end > i) {
        i = end;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipComment(text, i);
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }
    if (ch === "{" && parenDepth === 0 && bracketDepth === 0) {
      const { close } = matchingBrace(text, i);
      if (start !== customCacheStart) {
        customCacheStart = start;
        customCacheResult = startsCustomDeclaration(text, start);
      }
      if (customCacheResult) {
        const rewritten = neutralizeSegment(
          text.slice(start, close === -1 ? text.length : close + 1),
          fallbackFamilies,
          remaining
        );
        out += rewritten;
        if (close === -1) return out;
        i = close + 1;
        // 重写过的自定义属性块后处理：紧随声明级 `!important` 归位并入本声明
        // （逐字保留 close 与 !important 之间的原文空白/注释），否则补声明边界；
        // 未重写的干净值按原文透传、切分语义不变，块后跟其它声明时不吞。紧邻
        // 分号由下方逐分号补齐承担。
        if (rewritten && rewritten !== text.slice(start, close + 1)) {
          const tail = trailingImportant(text, i);
          if (tail) {
            out += tail.text;
            i = tail.end;
          } else {
            let probe = i;
            for (;;) {
              while (probe < text.length && CSS_WS_RE.test(text[probe])) {
                probe += 1;
              }
              if (text[probe] === "/" && text[probe + 1] === "*") {
                probe = skipComment(text, probe);
                continue;
              }
              break;
            }
            if (probe < text.length && text[probe] !== ";") {
              out += ";";
            }
          }
        }
        while (text[i] === ";") {
          if (rewritten) out += ";";
          i += 1;
        }
        start = i;
        continue;
      }
      out += text.slice(start, i + 1);
      if (close === -1) {
        return (
          out +
          neutralizeStatement(text.slice(i + 1), fallbackFamilies, remaining)
        );
      }
      out += `${neutralizeStatement(
        text.slice(i + 1, close),
        fallbackFamilies,
        remaining
      )}}`;
      i = close + 1;
      while (text[i] === ";") {
        out += ";";
        i += 1;
      }
      start = i;
      continue;
    }
    if (ch === ";" && parenDepth === 0 && bracketDepth === 0) {
      const segment = text.slice(start, i);
      const rewritten = neutralizeSegment(segment, fallbackFamilies, remaining);
      // 空语句保留分隔符；被 drop 的非空声明才省略分隔符。
      if (rewritten || segment.trim() === "") out += `${rewritten};`;
      i += 1;
      start = i;
      continue;
    }
    i += 1;
  }
  return (
    out + neutralizeSegment(text.slice(start), fallbackFamilies, remaining)
  );
}

export const RESOURCE_SCAN_BUDGET_EXCEEDED = "__DEPTH_EXCEEDED__";
export const RESOURCE_SCAN_PARSE_FAILED = "__PARSE_FAILED__";

export function sanitizeCssResources(css) {
  if (typeof css !== "string" || css === "") return css;
  const parts = splitTopLevelStatements(css);
  if (parts.some((part) => part.overBudget)) return "";
  const scratch = { sheet: null };
  let out = "";
  for (const part of parts) {
    const { labels, hitProps, parseError } = classifyStatement(part, scratch);
    if (parseError) return "";
    if (labels.includes("@import")) continue;
    // 原文已命中的属性族不再走 CSSOM 兜底，避免干净同属性声明被连坐。
    const rawFamilies = new Set([...hitProps].map(familyOf));
    const fallbackFamilies = new Set(
      labels.filter((label) => !rawFamilies.has(familyOf(label))).map(familyOf)
    );
    out += neutralizeStatement(
      part.text,
      fallbackFamilies,
      new Set(fallbackFamilies)
    );
  }
  return out;
}

export function findResourceReferences(css, recurseDepth = 0) {
  void recurseDepth;
  if (typeof css !== "string" || css === "") return [];
  const parts = splitTopLevelStatements(css);
  if (parts.some((part) => part.overBudget)) {
    return [RESOURCE_SCAN_BUDGET_EXCEEDED];
  }
  const scratch = { sheet: null };
  const labels = [];
  const seen = new Set();
  for (const part of parts) {
    const { labels: partLabels, parseError } = classifyStatement(part, scratch);
    if (parseError) return [RESOURCE_SCAN_PARSE_FAILED];
    for (const label of partLabels) {
      if (!seen.has(label)) {
        seen.add(label);
        labels.push(label);
      }
    }
  }
  return labels;
}
