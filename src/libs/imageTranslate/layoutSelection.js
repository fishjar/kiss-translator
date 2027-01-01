import { readImageAsBlob } from "./imageReader";

// 后台坐标对应实际发送的图片。大图可能被缩小，跨域回退读取的像素尺寸也
// 可能与 naturalWidth 不同。悬停工具栏和面板交接时共用尺寸，不缓存图片数据。
const layoutSources = new WeakMap();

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
