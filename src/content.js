import { isHtmlDocument } from "./libs/htmlDocument";
import { isSteamInternalDocument } from "./libs/steamClient";

// SVG/XML 等非 HTML 文档以及 Steam 客户端内部壳/弹窗直接跳过，
// 避免在下拉栏、托盘菜单、好友窗口等 CEF 窗口中求值 React 与挂载悬浮球
// 使用 require 延迟求值依赖（静态 import 会被提升，无法被条件判断拦截）
if (isHtmlDocument(document) && !isSteamInternalDocument(document, window)) {
  // 标记全局运行上下文为 "content"，辅助 getContext() 判断运行宿主
  globalThis.__KISS_CONTEXT__ = "content";

  // 启动通用翻译器前端业务逻辑
  require("./common").run();
}
