import { readImageAsBlob } from "./imageReader";

// 后台坐标对应实际发送的图片。大图可能被缩小，跨域回退读取的像素尺寸也
// 可能与 naturalWidth 不同。悬停工具栏和面板交接时共用尺寸，不缓存图片数据。
const layoutSources = new WeakMap();

// 轮播和响应式图片可能原地换源，既没有新的 mouseover，也不一定改动 img 属性。
// 只监听正在操作的节点。异步结果和点击也同步校验，避免早于 load 或观察器回调。
export function watchImageSource(image, onChange) {
  const src = image.currentSrc || image.src;
  const isCurrent = () =>
    src === (image.currentSrc || image.src) &&
    image.complete &&
    !!image.naturalWidth;
  const check = () => {
    if (!isCurrent()) onChange();
  };
  const observer = new MutationObserver(check);
  observer.observe(image, {
    attributes: true,
    attributeFilter: ["src", "srcset", "sizes"],
  });
  image.addEventListener("load", check);
  image.addEventListener("error", check);
  return {
    isCurrent,
    disconnect() {
      observer.disconnect();
      image.removeEventListener("load", check);
      image.removeEventListener("error", check);
    },
  };
}

// 手动分析没有返回区域时保持可重试，不能把空响应当作用户主动取消了全部选区。
export function manualLayoutRegions(response, i18n) {
  if (!response?.success) {
    throw new Error(
      response?.error || i18n("image_process_failed", "分析布局失败，请重试")
    );
  }
  const regions = response.result?.layout?.regions;
  if (!Array.isArray(regions) || !regions.length) {
    throw new Error(i18n("image_no_text_found", "未在图片中识别到文本"));
  }
  return regions.map((r, i) => ({ ...r, order: r.order ?? i, enabled: true }));
}

export async function readLayoutBlob(image) {
  const src = image.currentSrc || image.src;
  const { blob, width, height } = await readImageAsBlob(image);
  if (width && height && src === (image.currentSrc || image.src))
    layoutSources.set(image, {
      src,
      size: { naturalWidth: width, naturalHeight: height },
    });
  return blob;
}

export function layoutDimensions(image) {
  const source = layoutSources.get(image);
  if (source && source.src === (image.currentSrc || image.src))
    return source.size;
  return {
    naturalWidth: image.naturalWidth,
    naturalHeight: image.naturalHeight,
  };
}

// The overlay shares these arrays locally. Keep their source out of request payloads.
export const automaticLayoutRegions = new WeakMap();

export function isStaleAutomaticLayout(regions, recognitionService) {
  const source = automaticLayoutRegions.get(regions);
  return Boolean(
    source &&
      (source.apiSlug !== recognitionService?.apiSlug ||
        source.capability !== recognitionService?.capability)
  );
}

function excludedPolygons(regions) {
  return (regions || [])
    .filter((r) => r.enabled === false)
    .map((r) => {
      if (r.polygon || r.poly) return r.polygon || r.poly;
      if (!r.bbox) return null;
      const [l, t, right, b] = r.bbox;
      return [
        [l, t],
        [right, t],
        [right, b],
        [l, b],
      ];
    })
    .filter((poly) => poly?.length >= 3);
}

// 网页与截图采用相同的覆盖规则，取消的分区和翻译失败的行保留原像素。
export function imageDrawingRows(items, regions) {
  const rows = [];
  let partial = false;
  const preservePolygons = excludedPolygons(regions);
  for (const { original, translation, poly, error } of items) {
    if (!original?.trim()) continue;
    if (error || !translation?.trim()) {
      partial = true;
      preservePolygons.push(poly);
    } else rows.push({ source: original, target: translation, poly });
  }
  return { rows, preservePolygons, partial };
}
