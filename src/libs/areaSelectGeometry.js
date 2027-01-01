/**
 * @file areaSelectGeometry.js
 * @description 区域框选翻译的纯几何与 DOM 命中判定辅助函数（矩形归一化、视觉文本区域碰撞检测、悬停探测与操作条定位）。
 */

const DEFAULT_VIEWPORT = () => ({
  width: typeof window !== "undefined" ? window.innerWidth : 0,
  height: typeof window !== "undefined" ? window.innerHeight : 0,
});

const toRectBounds = (rect) => ({
  left: rect.left ?? rect.x ?? 0,
  top: rect.top ?? rect.y ?? 0,
  right: rect.right ?? (rect.x ?? 0) + (rect.width ?? rect.w ?? 0),
  bottom: rect.bottom ?? (rect.y ?? 0) + (rect.height ?? rect.h ?? 0),
  width: rect.width ?? rect.w ?? 0,
  height: rect.height ?? rect.h ?? 0,
});

/**
 * 将起止视口坐标归一化为限制在当前视口内的矩形描述。
 */
export function normalizeSelectionRect(
  startX,
  startY,
  endX,
  endY,
  viewport = DEFAULT_VIEWPORT()
) {
  const maxW = Math.max(0, viewport?.width ?? 0);
  const maxH = Math.max(0, viewport?.height ?? 0);
  const clampX = (v) => Math.max(0, Math.min(maxW, v));
  const clampY = (v) => Math.max(0, Math.min(maxH, v));

  const x1 = clampX(startX);
  const y1 = clampY(startY);
  const x2 = clampX(endX);
  const y2 = clampY(endY);

  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const right = Math.max(x1, x2);
  const bottom = Math.max(y1, y2);
  const w = right - left;
  const h = bottom - top;

  return {
    x: left,
    y: top,
    w,
    h,
    left,
    top,
    right,
    bottom,
  };
}

/**
 * 将已有矩形限制在当前视口范围内。
 */
export function clampSelectionRect(rect, viewport = DEFAULT_VIEWPORT()) {
  if (!rect) return null;
  const maxW = Math.max(0, viewport?.width ?? 0);
  const maxH = Math.max(0, viewport?.height ?? 0);
  const w = Math.max(0, Math.min(maxW, rect.w ?? rect.width ?? 0));
  const h = Math.max(0, Math.min(maxH, rect.h ?? rect.height ?? 0));
  const x = Math.max(0, Math.min(maxW - w, rect.x ?? rect.left ?? 0));
  const y = Math.max(0, Math.min(maxH - h, rect.y ?? rect.top ?? 0));
  return {
    x,
    y,
    w,
    h,
    left: x,
    top: y,
    right: x + w,
    bottom: y + h,
  };
}

/**
 * 判断两个矩形在横纵方向上是否均重叠至少 minOverlapPx 像素。
 */
export function rectsOverlap(rectA, rectB, minOverlapPx = 1) {
  if (!rectA || !rectB) return false;
  const a = toRectBounds(rectA);
  const b = toRectBounds(rectB);
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) {
    return false;
  }
  const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlapX >= minOverlapPx && overlapY >= minOverlapPx;
}

const isVisuallyHiddenElement = (element) => {
  if (!element || element.nodeType !== 1) return false;
  const win = element.ownerDocument?.defaultView || globalThis.window;
  const style = win?.getComputedStyle?.(element);
  if (!style) return false;
  return style.display === "none" || style.visibility === "hidden";
};

const collectElementRects = (element) => {
  const clientRects = Array.from(element.getClientRects?.() || []).filter(
    (r) => r.width > 0 && r.height > 0
  );
  if (clientRects.length > 0) return clientRects;
  const box = element.getBoundingClientRect?.();
  if (box && box.width > 0 && box.height > 0) return [box];
  return [];
};

/**
 * 收集待翻译单元自身的可见文本与译文包装矩形（跳过独立的子块级单元）。
 * 这样可以避免混合容器因空白外框或遥远子块而被误命中。
 */
export function collectNodeVisualRects(
  node,
  { isChildBlock, wrapperClass, originalClass } = {}
) {
  if (!node || node.nodeType !== 1 || isVisuallyHiddenElement(node)) {
    return [];
  }

  const doc = node.ownerDocument || document;
  const rects = [];
  const stack = [];
  const children = Array.from(node.childNodes || []);
  for (let i = children.length - 1; i >= 0; i--) {
    stack.push(children[i]);
  }

  while (stack.length) {
    const current = stack.pop();
    if (!current) continue;

    if (current.nodeType === 3) {
      if (!/\S/.test(current.nodeValue || "")) continue;
      if (typeof doc.createRange === "function") {
        try {
          const range = doc.createRange();
          range.selectNodeContents(current);
          const textRects = Array.from(range.getClientRects?.() || []).filter(
            (r) => r.width > 0 && r.height > 0
          );
          if (textRects.length > 0) {
            rects.push(...textRects);
          }
        } catch {
          // 某些测试环境可能未实现 Range.getClientRects，统一走元素盒模型兜底。
        }
      }
      continue;
    }

    if (current.nodeType !== 1 || isVisuallyHiddenElement(current)) continue;

    if (
      (wrapperClass && current.classList?.contains(wrapperClass)) ||
      (originalClass && current.classList?.contains(originalClass))
    ) {
      rects.push(...collectElementRects(current));
      continue;
    }

    if (isChildBlock?.(current)) {
      continue;
    }

    const nested = Array.from(current.childNodes || []);
    for (let i = nested.length - 1; i >= 0; i--) {
      stack.push(nested[i]);
    }
  }

  if (rects.length > 0) {
    return rects;
  }

  const fallbackBox = node.getBoundingClientRect?.();
  if (fallbackBox && fallbackBox.width > 0 && fallbackBox.height > 0) {
    return [fallbackBox];
  }
  return [];
}

/**
 * 判断候选节点是否与用户框选的视口矩形相交。
 */
export function doesNodeIntersectSelection(node, selectionRect, options = {}) {
  if (!selectionRect || selectionRect.w <= 0 || selectionRect.h <= 0) {
    return false;
  }
  const minOverlapPx = options.minOverlapPx ?? 2;
  const rects = collectNodeVisualRects(node, options);
  return rects.some((rect) => rectsOverlap(rect, selectionRect, minOverlapPx));
}

/**
 * 在鼠标悬停阶段探测并收敛到最合适的高亮块/段落元素。
 */
export function pickHoverElement(
  x,
  y,
  { picker, candidateSet, fallbackTarget = null, viewport = DEFAULT_VIEWPORT() }
) {
  if (!picker) return null;
  const candidates = picker.elementsAtPoint(x, y, fallbackTarget) || [];
  if (!candidates.length) return null;

  if (candidateSet) {
    for (const hit of candidates) {
      let current = hit;
      while (
        current &&
        current !== document.body &&
        current !== document.documentElement
      ) {
        if (candidateSet.has(current)) {
          const box = current.getBoundingClientRect?.();
          if (box && box.width > 0 && box.height > 0) {
            return current;
          }
        }
        current = current.parentElement;
      }
    }
  }

  const maxW = Math.max(1, viewport?.width ?? 1);
  const maxH = Math.max(1, viewport?.height ?? 1);
  for (const el of candidates) {
    const box = el.getBoundingClientRect?.();
    if (!box || box.width < 8 || box.height < 8) continue;
    // 避开几乎铺满整屏的外层布局容器，否则悬停体验退化为全屏选中。
    if (box.width >= maxW * 0.96 && box.height >= maxH * 0.96) continue;
    return el;
  }

  return candidates[0] || null;
}

/**
 * 计算选区浮动工具条的安全停靠位置（优先选区下方，次选上方，极端铺满时贴内底边）。
 */
export function computeToolbarPosition(
  rect,
  toolbarSize = { width: 280, height: 40 },
  viewport = DEFAULT_VIEWPORT(),
  margin = 8
) {
  const vw = Math.max(0, viewport?.width ?? 0);
  const vh = Math.max(0, viewport?.height ?? 0);
  const tw = toolbarSize.width ?? 280;
  const th = toolbarSize.height ?? 40;
  const gap = 8;

  const maxLeft = Math.max(margin, vw - tw - margin);
  const left = Math.max(margin, Math.min(rect.right - tw, maxLeft));

  let top = rect.bottom + gap;
  if (top + th > vh - margin) {
    const aboveTop = rect.top - th - gap;
    if (aboveTop >= margin) {
      top = aboveTop;
    } else {
      top = Math.max(
        margin,
        Math.min(rect.bottom - th - gap, vh - th - margin)
      );
    }
  }

  return { left, top };
}
