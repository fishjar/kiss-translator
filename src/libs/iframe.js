/**
 * 判定当前脚本是否运行在 Iframe 嵌套子页面中。
 */
export const isIframe = window.self !== window.top;

/**
 * 从当前页面向所有页面内的 iframe 子元素广播 HTML5 postMessage 消息。
 * REVIEW: 安全警告！
 * postMessage 的 targetOrigin 参数使用了通配符星号 "*"，这意味着如果子 iframe
 * 重定向至非受信任的第三方域，发送的数据可能会被泄露。建议在有安全合规要求的场景中，
 * 将 "*" 替换为具体的受信任域名。
 * @param {string} action 指令动作名称
 * @param {Object} args 指令参数
 */
export const sendIframeMsg = (action, args) => {
  // 遍历 window.frames 而非 document.querySelectorAll("iframe")，
  // 以便穿透 open/closed Shadow DOM（如 foliate-js 阅读器）并兼容 <frame>。
  const frames = window.frames;
  for (let i = 0; i < frames.length; i += 1) {
    try {
      frames[i]?.postMessage({ action, args }, "*");
    } catch (_error) {
      // 忽略已卸载或受限的子 frame，避免阻塞其余子 frame 接收广播。
    }
  }
};

/**
 * 从当前 iframe 子页面向父 window 窗口发送 postMessage 消息。
 * REVIEW: 同上，此处 targetOrigin 为 "*"，存在信息越权截获风险。
 * @param {string} action 指令动作名称
 * @param {Object} args 指令参数
 */
export const sendParentMsg = (action, args) => {
  window.parent.postMessage({ action, args }, "*");
};

/**
 * 从当前 iframe 子页面向顶层 window 窗口发送 postMessage 消息。
 * 键盘事件只会到达获得焦点的文档；子页面借此把页面级动作交给顶层页面，
 * 再由顶层页面沿 sendIframeMsg 逐层下发，嵌套 iframe 也能保持同步。
 * REVIEW: 同上，此处 targetOrigin 为 "*"。只发送固定的动作名，不携带页面数据。
 * @param {string} action 指令动作名称
 * @param {Object} args 指令参数
 */
export const sendTopMsg = (action, args) => {
  window.top.postMessage({ action, args }, "*");
};
