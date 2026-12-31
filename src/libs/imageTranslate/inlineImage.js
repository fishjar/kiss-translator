import {
  MSG_IMAGE_TRANSLATE_CANCEL,
  MSG_IMAGE_TRANSLATE_EXECUTE,
} from "../../config/msg";
import { DEFAULT_IMAGE_TRANSLATE_SETTING } from "../../config/setting";
import { hasCompleteCoordinates } from "../../fileTranslation/recognition";
import { sendBgMsg } from "../msg";
import { blobToDataUrl, readImageAsBlob } from "./imageReader";
import { automaticLayoutRegions, imageDrawingRows } from "./layoutSelection";
import { canvasLayer } from "./canvasLayer";
import { renderTranslatedCanvas } from "./synthesize";

// 静态 td/th/table 会成为图片的 offsetParent，却不是绝对定位覆层的包含块。
// 先在布局坐标中累加到共同的定位祖先，避免把外层缩放或图片自身的变换算两次。
function alignLayer(image, layer, set) {
  let left = image.offsetLeft;
  let top = image.offsetTop;
  const container = layer.offsetParent;
  const parent = image.offsetParent;
  for (
    let node = parent;
    node && node !== container;
    node = node.offsetParent
  ) {
    left += node.offsetLeft + node.clientLeft;
    top += node.offsetTop + node.clientTop;
  }
  set("left", left + "px");
  set("top", top + "px");
  if (parent !== container) {
    // offset* 是整数，折叠边框在不同浏览器中的取整也不同。两边已应用
    // 相同的变换，此时只用实际矩形的差值校准剩余偏移。
    const source = image.getBoundingClientRect();
    const target = layer.getBoundingClientRect();
    set("left", left + (source.left - target.left) + "px");
    set("top", top + (source.top - target.top) + "px");
  }
  return container;
}

// 直接把合成画布放在同一个定位上下文中。原图仍负责布局、响应式选源和
// 点击/悬停，绘制不依赖 Gecko 不支持的 img content 替换，也不加载 blob: URL。
function displayImage(image, canvas) {
  const opacity = image.style.opacity;
  const priority = image.style.getPropertyPriority("opacity");
  const originalOpacity = getComputedStyle(image).opacity;
  const layer = canvasLayer(canvas);
  layer.className = "kt-inline-image notranslate";
  const set = (key, value) => {
    if (layer.style.getPropertyValue(key) !== value)
      layer.style.setProperty(key, value, "important");
  };
  set("overflow", "hidden");
  set("opacity", Number(originalOpacity) === 0 ? "1" : originalOpacity);
  const syncTransform = (style) => {
    for (const key of [
      "transform",
      "transform-origin",
      "transform-box",
      "translate",
      "rotate",
      "scale",
    ])
      set(key, style.getPropertyValue(key));
  };
  let container;
  const place = () => {
    const style = getComputedStyle(image);
    set("display", image.getClientRects().length ? "block" : "none");
    set("position", style.position === "fixed" ? "fixed" : "absolute");
    // 复用图框、裁切和变换，避免 cover、圆角或缩放时错位。
    for (const key of [
      "width",
      "height",
      "box-sizing",
      "object-fit",
      "object-position",
      "padding",
      "border-width",
      "border-style",
      "border-color",
      "border-radius",
      "box-shadow",
      "background-color",
      "clip-path",
      "filter",
      "z-index",
      "visibility",
    ])
      set(key, style.getPropertyValue(key));
    syncTransform(style);
    container = alignLayer(image, layer, set);
  };
  // :hover、祖先选择器和动画可以只改变变换矩阵，既不改 img 属性也不触发
  // ResizeObserver。只在图片可见期间逐帧同步，静止时不写样式。
  let frame = null;
  const follow = () => {
    if (!image.isConnected || layer.parentNode !== image.parentNode) {
      frame = null;
      return;
    }
    if (layer.offsetParent !== container) place();
    else syncTransform(getComputedStyle(image));
    frame = requestAnimationFrame(follow);
  };
  const track = (visible) => {
    // disconnect 后已经排队的可见性回调不能重启已恢复的译图。
    if (visible && frame === null && layer.isConnected)
      frame = requestAnimationFrame(follow);
    if (!visible && frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };
  const visibility =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) =>
          track(entries[entries.length - 1].isIntersecting)
        )
      : null;
  const observer =
    typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
  const restore = () => {
    visibility?.disconnect();
    track(false);
    observer?.disconnect();
    layer.remove();
    canvas.width = canvas.height = 0;
    // 不覆盖网站在翻译期间自行修改的样式。
    if (
      image.style.opacity === "0" &&
      image.style.getPropertyPriority("opacity") === "important"
    )
      image.style.setProperty("opacity", opacity, priority);
  };
  try {
    image.after(layer);
    place();
    observer?.observe(image);
    if (image.parentElement) observer?.observe(image.parentElement);
    visibility?.observe(image);
    track(true);
    image.style.setProperty("opacity", "0", "important");
    return { layer, place, restore };
  } catch (error) {
    restore();
    throw error;
  }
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
    this.#onChange(image);
  }

  clearAll({ pendingOnly = false } = {}) {
    for (const [image, entry] of this.#entries)
      if (!pendingOnly || entry.status === "loading") this.clear(image);
  }

  prune() {
    for (const [image, entry] of this.#entries) {
      if (
        !image.isConnected ||
        (entry.layer && entry.layer.parentNode !== image.parentNode)
      )
        this.clear(image);
      else entry.place?.();
    }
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
    entry.observer = new MutationObserver(() => {
      if (current()) entry.place?.();
    });
    entry.observer.observe(image, {
      attributes: true,
      attributeFilter: ["src", "srcset", "sizes", "style", "class"],
    });
    this.#onChange(image);
    const failed = i18n("image_process_failed", "图片处理失败，请重试");
    try {
      if (regions?.every((r) => r.enabled === false))
        throw new Error(
          i18n("image_select_at_least_one_region", "请至少选择一个区域进行翻译")
        );
      const { blob } = await readImageAsBlob(image);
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
      const { rows, preservePolygons, partial } = imageDrawingRows(
        items,
        regions
      );
      if (!rows.length)
        throw new Error(items.find((item) => item.error)?.error || failed);
      const translated = await renderTranslatedCanvas(blob, rows, {
        preservePolygons,
      });
      if (!current()) {
        if (translated) translated.width = translated.height = 0;
        return;
      }
      if (!translated) throw new Error(failed);
      Object.assign(entry, displayImage(image, translated));
      entry.status = "translated";
      if (recognitionErrors?.length || partial)
        entry.error = i18n(
          "image_inline_partial",
          "部分文字无法翻译，已保留原文。"
        );
      this.#onChange(image);
    } catch (error) {
      if (!current()) return;
      entry.taskId = null;
      entry.status = "error";
      entry.error = error?.message || failed;
      this.#onChange(image);
    }
  }
}
