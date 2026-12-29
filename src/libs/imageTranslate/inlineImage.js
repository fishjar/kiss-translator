import {
  MSG_IMAGE_TRANSLATE_CANCEL,
  MSG_IMAGE_TRANSLATE_EXECUTE,
} from "../../config/msg";
import { DEFAULT_IMAGE_TRANSLATE_SETTING } from "../../config/setting";
import { hasCompleteCoordinates } from "../../fileTranslation/recognition";
import { sendBgMsg } from "../msg";
import { blobToDataUrl, readImageAsBlob } from "./imageReader";
import { automaticLayoutRegions } from "./layoutSelection";
import { synthesizeTranslatedImage } from "./synthesize";

// 用 CSS 替换显示内容，保留 src、srcset、picture、链接及原图的读取路径。
// 恢复时只撤销仍由我们控制的属性，不能覆盖网站后续的样式更新。
function displayImage(image, url, width) {
  const { style } = image;
  const undo = [];
  const set = (name, value) => {
    const previous = style.getPropertyValue(name);
    const priority = style.getPropertyPriority(name);
    style.setProperty(name, value, "important");
    const applied = style.getPropertyValue(name);
    undo.push(() => {
      if (
        style.getPropertyValue(name) === applied &&
        style.getPropertyPriority(name) === "important"
      )
        style.setProperty(name, previous, priority);
    });
  };
  // 识别用的 PNG 可能已等比缩小。指定像素密度，避免无显式宽度的大图缩小。
  const density = width / image.naturalWidth;
  const content = `url("${url}")`;
  set("content", density < 1 ? `image-set(${content} ${density}x)` : content);
  // X 等站点使用透明 img 接收事件，实际显示的是下层的背景图。
  const computed = getComputedStyle(image);
  if (
    computed.opacity === "0" &&
    computed.getPropertyValue("--kt-image-hover").trim() === "1"
  )
    set("opacity", "1");
  return () => undo.forEach((restore) => restore());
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

// 每张图独立持有任务与译图。鼠标移走不丢结果，节点复用或移除时释放资源。
export class InlineImages {
  #entries = new Map();
  #onChange;

  constructor(onChange) {
    this.#onChange = onChange;
  }

  get(image) {
    return this.#entries.get(image);
  }

  clear(image) {
    const entry = this.get(image);
    if (!entry) return;
    this.#entries.delete(image);
    image.removeEventListener("load", entry.check);
    image.removeEventListener("error", entry.check);
    entry.observer.disconnect();
    if (entry.taskId)
      sendBgMsg(MSG_IMAGE_TRANSLATE_CANCEL, { taskId: entry.taskId })?.catch(
        () => {}
      );
    entry.restore?.();
    if (entry.url) URL.revokeObjectURL(entry.url);
    this.#onChange(image);
  }

  clearAll({ pendingOnly = false } = {}) {
    for (const [image, entry] of this.#entries)
      if (!pendingOnly || entry.status === "loading") this.clear(image);
  }

  prune() {
    for (const image of this.#entries.keys())
      if (!image.isConnected) this.clear(image);
  }

  async translate(image, scene, regions, i18n) {
    const src = image.currentSrc || image.src;
    const entry = { status: "loading" };
    const current = () => {
      if (this.get(image) !== entry) return false;
      if (
        image.isConnected &&
        src === (image.currentSrc || image.src) &&
        image.complete &&
        image.naturalWidth
      )
        return true;
      this.clear(image);
      return false;
    };
    this.#entries.set(image, entry);
    entry.check = current;
    // 响应式图片切换 currentSrc 不一定会修改 img 属性。
    image.addEventListener("load", current);
    image.addEventListener("error", current);
    entry.observer = new MutationObserver(current);
    entry.observer.observe(image, {
      attributes: true,
      attributeFilter: ["src", "srcset", "sizes"],
    });
    this.#onChange(image);
    const failed = i18n("image_process_failed", "图片处理失败，请重试");
    try {
      if (regions?.every((r) => r.enabled === false))
        throw new Error(
          i18n("image_select_at_least_one_region", "请至少选择一个区域进行翻译")
        );
      const { blob, width } = await readImageAsBlob(image);
      if (!current()) return;
      const dataUrl = await blobToDataUrl(blob);
      if (!current()) return;
      // 普通 HTTP 网页上可能没有 randomUUID。
      entry.taskId =
        crypto.randomUUID?.() ||
        crypto.getRandomValues(new Uint32Array(4)).join("-");
      const response = await sendBgMsg(MSG_IMAGE_TRANSLATE_EXECUTE, {
        taskId: entry.taskId,
        action: "inline",
        dataUrl,
        scene: scene || DEFAULT_IMAGE_TRANSLATE_SETTING,
        // 未经用户修改的自动线框不应触发逐框二次识别。
        selectedRegions: automaticLayoutRegions.has(regions)
          ? undefined
          : regions,
      });
      entry.taskId = null;
      if (!current()) return;
      if (!response?.success || !response.result)
        throw new Error(response?.error || failed);
      const { items = [], recognitionErrors } = response.result;
      if (!items.length)
        throw new Error(
          recognitionErrors?.[0]?.error ||
            i18n("image_no_text_found", "未在图片中识别到文本")
        );
      if (!hasCompleteCoordinates(items, "original"))
        throw new Error(
          i18n(
            "image_inline_no_coordinates",
            "原位翻译需要带文字坐标的 OCR，请在菜单中切换识别服务。"
          )
        );
      const rows = [];
      const preservePolygons = excludedPolygons(regions);
      for (const { original, translation, poly, error } of items) {
        if (!original?.trim()) continue;
        if (error || !translation?.trim()) preservePolygons.push(poly);
        else rows.push({ source: original, target: translation, poly });
      }
      if (!rows.length)
        throw new Error(items.find((item) => item.error)?.error || failed);
      const translated = await synthesizeTranslatedImage(blob, rows, {
        preservePolygons,
      });
      if (!current()) return;
      if (!translated) throw new Error(failed);
      entry.url = URL.createObjectURL(translated);
      // 先解码再替换，避免显示空白或破图。
      const preview = new Image();
      preview.src = entry.url;
      await preview.decode();
      if (!current()) return;
      entry.restore = displayImage(image, entry.url, width);
      entry.status = "translated";
      if (recognitionErrors?.length || rows.length < items.length)
        entry.error = i18n(
          "image_inline_partial",
          "部分文字无法翻译，已保留原文。"
        );
      this.#onChange(image);
    } catch (error) {
      if (!current()) return;
      entry.taskId = null;
      if (entry.url) URL.revokeObjectURL(entry.url);
      entry.url = null;
      entry.status = "error";
      entry.error = error?.message || failed;
      this.#onChange(image);
    }
  }
}
