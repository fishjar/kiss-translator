import { installProviderHost } from "./providers/host";
import { invokeInstance } from "./providers/runtime";

// 插件沿用受限的专用 Worker。这里不加载本地 AI 宿主。
installProviderHost(globalThis.chrome.runtime, invokeInstance);
