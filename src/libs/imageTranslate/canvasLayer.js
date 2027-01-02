// 截图可能包含其他站点的 iframe。把像素留在封闭的 Shadow DOM 内，
// 同时隔离宿主页面对 canvas 的全局样式。事件仍由下面的图片或选区处理。
export function canvasLayer(canvas) {
  const host = document.createElement("span");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText =
    "all:initial!important;display:block!important;width:100%!important;height:100%!important;pointer-events:none!important;";
  canvas.style.cssText =
    "display:block;width:100%;height:100%;object-fit:inherit;object-position:inherit;";
  host.attachShadow({ mode: "closed" }).appendChild(canvas);
  return host;
}
