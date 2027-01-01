// 普通 HTTP 页面可能没有 randomUUID。进度回传与取消只需要唯一的任务标识。
export function createImageTaskId() {
  return (
    crypto.randomUUID?.() ||
    crypto.getRandomValues(new Uint32Array(4)).join("-")
  );
}
