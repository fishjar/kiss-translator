// Shared, read-only traversal. The runtime attaches observers in `visit`;
// the editor only collects nodes. Neither traversal creates translation DOM.

// Not page prose. Kept even when the built-in ignore list is omitted
// (manual selectors, scan-all, and plain-text mode).
export const NON_CONTENT_SELECTOR =
  "script, style, noscript, template, textarea, iframe";

// 维基百科的读屏公式副本被裁剪并绝对定位，计算样式虽为 block，却不占正文布局。
export const MATH_ACCESSIBILITY_COPY_CLASS = "mwe-math-mathml-a11y";

// Only used when the DOM implementation supplies no computed display value.
export const BLOCK_LAYOUT_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "CANVAS",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "NOSCRIPT",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TFOOT",
  "UL",
  "VIDEO",
]);

// Layout and content policy are independent: an ignored inline node is not a
// paragraph boundary, and an atomic inline box does not expose internal blocks.
export function getNodeLayout(node) {
  if (node?.nodeType === 11) return "contents";
  if (node?.nodeType !== 1) return "inline";
  if (node.classList.contains(MATH_ACCESSIBILITY_COPY_CLASS)) return "hidden";
  const win = node.ownerDocument?.defaultView || window;
  const display = win.getComputedStyle(node).display;
  if (display === "none") return "hidden";
  if (display === "contents") return "contents";
  if (!display)
    return BLOCK_LAYOUT_TAGS.has(node.tagName.toUpperCase())
      ? "block"
      : "inline";
  if (display === "inline" || display === "inline flow") return "inline";
  if (
    display.startsWith("inline") ||
    display.startsWith("ruby") ||
    display === "math"
  )
    return "atomic";
  return "block";
}

// Inline flow and display:contents can contain real block boundaries. Walk
// either kind of wrapper, stopping at kept/ignored content and atomic boxes.
export function hasBlockLayout(
  node,
  isForcedBlock,
  isPreservedInline,
  readLayout = getNodeLayout,
  blockCache = null
) {
  const canCache = Boolean(blockCache && node && typeof node === "object");
  if (canCache && blockCache.has(node)) return blockCache.get(node);
  const stack = [node];
  const visited = canCache ? [] : null;
  let block;
  while (stack.length) {
    const current = stack.pop();
    if (canCache && current && typeof current === "object") {
      if (blockCache.has(current)) {
        if (blockCache.get(current)) {
          block = current;
          break;
        }
        continue;
      }
      visited.push(current);
    }
    const layout = isForcedBlock?.(current) ? "block" : readLayout(current);
    if (layout === "hidden" || layout === "atomic") continue;
    if (layout === "block") {
      if (!canCache) return true;
      block = current;
      break;
    }
    const children = current.children;
    if (!children?.length || isPreservedInline?.(current)) continue;
    for (const child of children) stack.push(child);
  }
  if (block) {
    // 只有命中节点到本次查询根之间的祖先包含该块，已访问的旁支不能标为 true。
    for (let ancestor = block; ancestor; ancestor = ancestor.parentNode) {
      blockCache.set(ancestor, true);
      if (ancestor === node) break;
    }
    return true;
  }
  if (visited) {
    for (const item of visited) blockCache.set(item, false);
  }
  return false;
}

// Visible text and sentence splitting must agree on which inline content to skip.
export function getInlineContentRole(
  element,
  {
    readLayout = getNodeLayout,
    ignoreSelector,
    kissIgnoreSelector,
    isKeptInline,
  }
) {
  if (readLayout(element) === "hidden" || element.matches(NON_CONTENT_SELECTOR))
    return "skip";

  // The combined ignore selector includes KISS UI. Only configurable ignores
  // can be overridden by a keep rule, so defer the keep check until here.
  const ignored = element.matches(ignoreSelector);
  if (ignored && element.matches(kissIgnoreSelector)) return "skip";
  if (isKeptInline(element)) return "keep";
  return ignored ? "skip" : "translate";
}

export function isInNonContent(node) {
  const element = node?.nodeType === 3 ? node.parentElement : node;
  return Boolean(element?.closest?.(NON_CONTENT_SELECTOR));
}

export function isInlineHidden(node) {
  if (node?.nodeType !== 1) return false;
  if (node.classList.contains(MATH_ACCESSIBILITY_COPY_CLASS)) return true;
  const win = node.ownerDocument?.defaultView || window;
  return win.getComputedStyle(node).display === "none";
}

export function isInInlineHidden(node, readLayout) {
  let current = node?.nodeType === 3 ? node.parentNode : node;
  while (current) {
    if (readLayout ? readLayout(current) === "hidden" : isInlineHidden(current))
      return true;
    current = current.parentNode || current.host;
  }
  return false;
}

// CSS white-space / white-space-collapse 中保留换行且保留普通空格的取值
const PRESERVE_ALL_WHITE_SPACE = new Set([
  "pre",
  "pre-wrap",
  "break-spaces",
  "preserve",
]);

// CSS white-space / white-space-collapse 中仅保留换行但折叠普通空格的取值
const PRESERVE_BREAKS_WHITE_SPACE = new Set(["pre-line", "preserve-breaks"]);

// 获取元素的 shadowRoot（支持 Firefox / Chrome 扩展 API 的 closed 模式）
export function getOpenOrClosedShadowRoot(element) {
  if (!element || element.nodeType !== 1) return null;
  if (element.openOrClosedShadowRoot) {
    return element.openOrClosedShadowRoot;
  }
  if (
    typeof globalThis !== "undefined" &&
    globalThis.chrome?.dom?.openOrClosedShadowRoot &&
    element instanceof HTMLElement
  ) {
    try {
      return globalThis.chrome.dom.openOrClosedShadowRoot(element);
    } catch {
      return element.shadowRoot || null;
    }
  }
  return element.shadowRoot || null;
}

// 查找节点在 Shadow DOM 中实际分配到的 <slot>（兼容 open 与 closed 模式）
function findAssignedSlot(node) {
  if (!node) return null;
  if (node.assignedSlot) return node.assignedSlot;
  const host = node.parentElement;
  if (!host) return null;
  const shadowRoot = getOpenOrClosedShadowRoot(host);
  if (!shadowRoot) return null;
  const slots = shadowRoot.querySelectorAll?.("slot");
  if (!slots?.length) return null;
  for (const slot of slots) {
    if (
      typeof slot.assignedNodes === "function" &&
      slot.assignedNodes().includes(node)
    ) {
      return slot;
    }
  }
  return null;
}

// 获取节点在扁平渲染树（flat tree）中的父元素：
// 文本或元素被分配到 Shadow DOM <slot>（含 closed 模式）时，样式继承来自实际插槽而非宿主元素。
function getFlatTreeParentElement(node) {
  if (!node) return null;
  const slot = findAssignedSlot(node);
  if (slot) return slot;
  if (node.parentElement) return node.parentElement;
  const host = node.parentNode?.host;
  return host?.nodeType === 1 ? host : null;
}

function resolveWhiteSpaceModeFromValue(value) {
  const normalized = (value || "").trim().toLowerCase();
  if (!normalized) return "";
  const tokens = normalized.split(/\s+/);
  if (tokens.some((token) => PRESERVE_ALL_WHITE_SPACE.has(token))) {
    return "preserve";
  }
  if (tokens.some((token) => PRESERVE_BREAKS_WHITE_SPACE.has(token))) {
    return "preserve-breaks";
  }
  return "collapse";
}

/**
 * 获取元素在页面渲染时的空白折叠模式：
 * - "preserve"：保留换行与普通空格（pre / pre-wrap / break-spaces）；
 * - "preserve-breaks"：保留换行但折叠普通空格（pre-line）；
 * - "collapse"：折叠换行与普通空格（normal / nowrap）。
 * @param {Element|null} el
 * @returns {"preserve" | "preserve-breaks" | "collapse"}
 */
function getWhiteSpaceCollapseMode(el) {
  let current = el;
  while (current && current.nodeType === 1) {
    const win = current.ownerDocument?.defaultView || window;
    const style = win?.getComputedStyle?.(current);
    if (style) {
      const collapseMode = resolveWhiteSpaceModeFromValue(
        style.whiteSpaceCollapse ||
          style.getPropertyValue?.("white-space-collapse")
      );
      if (collapseMode) {
        return collapseMode;
      }

      const whiteSpaceMode = resolveWhiteSpaceModeFromValue(style.whiteSpace);
      if (whiteSpaceMode) {
        return whiteSpaceMode;
      }
    }

    // 计算样式为空时（如测试环境缺少 UA 默认样式表或未做 CSS 继承），
    // 先按原生保留换行标签兜底，再沿 flat tree 向上查找祖先元素样式。
    if (
      ["PRE", "TEXTAREA", "XMP", "PLAINTEXT"].includes(
        current.tagName?.toUpperCase()
      )
    ) {
      return "preserve";
    }
    current = getFlatTreeParentElement(current);
  }

  return "collapse";
}

/**
 * 判断元素在页面渲染时是否保留文本节点内的原始换行符。
 * @param {Element|null} el
 * @returns {boolean}
 */
export function preservesRenderedNewlines(el) {
  return getWhiteSpaceCollapseMode(el) !== "collapse";
}

function getCachedWhiteSpaceMode(container, cache) {
  if (!container) return "collapse";
  if (cache?.has(container)) {
    return cache.get(container);
  }
  const mode = getWhiteSpaceCollapseMode(container);
  cache?.set(container, mode);
  return mode;
}

/**
 * 按页面实际渲染效果规范化文本节点中的换行符：
 * - preserve（pre / pre-wrap / break-spaces）：保留 \n 与 \r\n，剥离不会换行的孤立 \r；
 * - preserve-breaks（pre-line）：保留 \n 与 \r\n，将孤立 \r 按可折叠空白折叠为空格；
 * - collapse（normal / nowrap）：将源码换行及相邻缩进空白折叠为单个空格（不破坏 &nbsp;）。
 * @param {Text} textNode
 * @param {Map<Element, string>} [cache]
 * @returns {string}
 */
export function normalizeRenderedTextNode(textNode, cache) {
  const text = textNode?.textContent || "";
  if (!/[\r\n]/.test(text)) return text;

  const container = getFlatTreeParentElement(textNode);
  const mode = getCachedWhiteSpaceMode(container, cache);

  if (mode === "preserve") {
    return text.replace(/\r\n/g, "\n").replace(/\r/g, "");
  }
  if (mode === "preserve-breaks") {
    return text.replace(/\r\n/g, "\n").replace(/[ \t\f]*\r+[ \t\f]*/g, " ");
  }
  return text.replace(/[ \t\f]*[\r\n][ \t\f\r\n]*/g, " ");
}

// Read the live source before translation-only mode moves it into a backup.
export function getInlineVisibleText(node, shouldSkipElement) {
  if (!node || isInInlineHidden(node)) return "";
  const parts = [];
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    if (isInlineHidden(current)) continue;
    if (current.nodeType === 1 && shouldSkipElement?.(current)) continue;
    if (current.nodeType === 3) parts.push(current.textContent);
    else {
      const children = current.childNodes;
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }
  return parts.join("");
}

// 构造纯文本翻译请求（如悬停气泡）使用的可见文本：
// 按页面实际渲染效果折叠非保留换行，同时将显式 <br> 保留为换行符。
export function getRenderedVisibleText(node, shouldSkipElement) {
  if (!node || isInInlineHidden(node)) return "";
  const parts = [];
  const stack = [node];
  const newlinePreserveCache = new Map();
  let afterBr = false;

  while (stack.length) {
    const current = stack.pop();
    if (isInlineHidden(current)) continue;
    if (current.nodeType === 1 && current.tagName?.toUpperCase() === "BR") {
      parts.push("\n");
      afterBr = true;
      continue;
    }
    if (current.nodeType === 1 && shouldSkipElement?.(current)) continue;
    if (current.nodeType === 3) {
      let text = normalizeRenderedTextNode(current, newlinePreserveCache);
      // 显式 <br> 后紧跟的前导普通空格在 collapse / preserve-breaks（如 normal / pre-line）下会被浏览器折叠；
      // 仅在 preserve（如 pre / pre-wrap / break-spaces）下保留可见缩进。
      if (afterBr && text.startsWith(" ")) {
        const container = getFlatTreeParentElement(current);
        if (
          getCachedWhiteSpaceMode(container, newlinePreserveCache) !==
          "preserve"
        ) {
          text = text.replace(/^ +/, "");
        }
      }
      if (text) {
        parts.push(text);
        afterBr = false;
      }
    } else {
      const children = current.childNodes;
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }
  return parts.join("");
}

export function cloneWithoutInlineHidden(node, onClone) {
  if (!node) return node;
  const clone = node.cloneNode(true);
  const stack = [[node, clone]];
  while (stack.length) {
    const [source, target] = stack.pop();
    if (source !== node && isInlineHidden(source)) {
      target.remove();
      continue;
    }
    onClone?.(source, target);
    Array.from(source.childNodes).forEach((child, index) => {
      const copy = target.childNodes[index];
      stack.push([child, copy]);
    });
  }
  return clone;
}

export function getPreservedInlineAncestor(node, isPreservedInline) {
  if (!isPreservedInline) return null;
  let preserved = null;
  for (let current = node; current; current = current.parentElement) {
    if (current.nodeType === 1 && isPreservedInline(current))
      preserved = current;
  }
  return preserved;
}

export function visitTranslationTargets(root, options, visit) {
  const {
    autoScan,
    selector,
    ignoreSelector,
    isBlock,
    hasText,
    wrapperClass,
    isLinkBoundary,
    isPreservedInline,
    getLayout = getNodeLayout,
  } = options;
  const isHidden = (node) => getLayout(node) === "hidden";
  if (
    !root ||
    ![1, 11].includes(root.nodeType) ||
    isInInlineHidden(root, getLayout) ||
    root.closest?.(ignoreSelector) ||
    getPreservedInlineAncestor(root, isPreservedInline)
  )
    return;
  if (autoScan === "false") {
    if (!selector?.trim()) return;
    if (root.matches?.(selector) || isLinkBoundary?.(root)) visit(root);
    root.querySelectorAll(selector).forEach((node) => {
      if (
        !isInInlineHidden(node, getLayout) &&
        !node.closest(ignoreSelector) &&
        !getPreservedInlineAncestor(node, isPreservedInline)
      )
        visit(node);
    });
    return;
  }
  // An explicit stack also tolerates deeply nested dynamic pages.
  const stack = [root];
  const children = [];
  while (stack.length) {
    const node = stack.pop();
    if (
      isHidden(node) ||
      node.matches?.(ignoreSelector) ||
      isPreservedInline?.(node)
    )
      continue;
    const text = hasText(node);
    // Snapshot before visit can mutate the live DOM. With direct text, only
    // block children need separate visits. Inline content stays in this unit.
    children.length = 0;
    for (
      let child = node.firstElementChild;
      child;
      child = child.nextElementSibling
    ) {
      if (!isHidden(child) && (!text || isBlock(child))) children.push(child);
    }
    const linkBoundary = isLinkBoundary?.(node);
    if (
      !linkBoundary &&
      !text &&
      children.length === 1 &&
      !isPreservedInline?.(children[0]) &&
      !children[0].classList.contains(wrapperClass)
    ) {
      stack.push(children[0]);
      continue;
    }
    const block = text ? children.length > 0 : children.some(isBlock);
    if (linkBoundary || text || !block) visit(node);
    if (block) {
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
  }
}
