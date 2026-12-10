import { ensureOffscreenDocument } from "./offscreenDocument";

let active = 0;
const PROVIDER_HOST_IDLE_MS = 10_000;
let openingProviderDocument;
let closingProviderDocument;
let idleCloseTimer;

export function acquireProviderHost(onRelease) {
  active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active--;
    onRelease?.();
  };
}

export function providerHostBusy() {
  return active > 0;
}

function scheduleIdleClose() {
  if (
    providerHostBusy() ||
    openingProviderDocument ||
    closingProviderDocument ||
    idleCloseTimer !== undefined
  )
    return;
  idleCloseTimer = setTimeout(() => {
    idleCloseTimer = undefined;
    closingProviderDocument = Promise.resolve()
      .then(() => {
        if (!providerHostBusy())
          return globalThis.chrome.offscreen.closeDocument();
      })
      .catch(() => {
        // 文档可能已被浏览器关闭，下次请求仍会检查并按需创建。
      })
      .finally(() => {
        closingProviderDocument = undefined;
      });
  }, PROVIDER_HOST_IDLE_MS);
}

export function acquireExternalProviderHost() {
  if (!globalThis.chrome?.offscreen?.createDocument) return null;
  if (process.env.REACT_APP_NO_LOCAL_AI === "true") {
    // Lite 的 offscreen 文档只处理接口插件，服务工作线程无法创建专用 Worker。
    clearTimeout(idleCloseTimer);
    idleCloseTimer = undefined;
    const release = acquireProviderHost(scheduleIdleClose);
    // 已发出的关闭无法撤销。等关闭结束后再检查宿主，以免新调用连接到旧文档。
    openingProviderDocument ||= Promise.resolve(closingProviderDocument)
      .then(() =>
        ensureOffscreenDocument(
          "provider-host.html",
          "Run interface plugins in isolated workers"
        )
      )
      .finally(() => {
        openingProviderDocument = undefined;
        scheduleIdleClose();
      });
    return {
      release,
      ready: openingProviderDocument,
    };
  }
  const { localAiHost } = require("../libs/localAiBackground");
  return {
    release: acquireProviderHost(),
    ready: localAiHost({ action: "ensure" }),
  };
}
