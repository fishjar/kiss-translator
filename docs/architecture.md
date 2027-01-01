# KISS Translator 核心系统架构

本文档面向深入参与开发的工程师与 AI 编程助手，梳理 `fishjar/kiss-translator` 的多端运行拓扑、六大核心子系统职责边界与关键源码入口。

> 本地环境搭建、构建与测试命令请参阅 [DEVELOPER.md](DEVELOPER.md)；模块级协议细则请参阅 [prompt-template-contract.md](contracts/prompt-template-contract.md) 与 [image-parse-results.md](contracts/image-parse-results.md)。

---

## 1. 多端运行拓扑

本项目共用核心 React UI 与翻译调度逻辑，通过 `REACT_APP_CLIENT` 与 [config-overrides.js](../config-overrides.js) 编译为扩展、油猴脚本和 Web 三类运行形态。下图以扩展为主，各平台的后台入口见下表。

```mermaid
flowchart LR
    subgraph Page["网页进程（Untrusted Page World）"]
        DOM["页面 DOM / Shadow DOM"]
        InjSub["injector-subtitle.js<br/>（YouTube 字幕拦截）"]
        InjShadow["injector-shadowroot.js<br/>（ShadowRoot 监听）"]
    end

    subgraph Content["扩展内容脚本（Isolated World）"]
        CS["content.js<br/>网页翻译 / 划词 / 悬停 / 规则编辑器"]
        FB["fileBridge.js<br/>文件页安全桥接"]
    end

    subgraph ExtPages["扩展页面"]
        Popup["popup.js"]
        Options["options.js"]
    end
    FileUI["Web 文件翻译页<br/>fileTranslate.js"]

    subgraph BG["扩展后台"]
        Router["background.js<br/>Chrome / Edge · MV3 Service Worker<br/>Firefox 标准版 · MV2 后台页<br/>Firefox Lite / Thunderbird · MV2 后台脚本"]
    end

    subgraph LocalAI["端侧 AI（仅 Chrome / Edge / Firefox 标准版）"]
        OS["src/localAi/offscreen.ts<br/>Chromium · Offscreen Document<br/>Firefox · 与 background.js 共用后台页"]
        Workers["Dedicated Web Workers<br/>LLM / VLM / OCR / ASR / TTS / Doc / JEV"]
    end

    DOM <--> CS
    InjSub <--> CS
    InjShadow <--> CS
    CS <--> Router
    FileUI <--> FB
    FB <--> Router
    Popup <--> Router
    Options <--> Router
    Router <--> OS
    OS <--> Workers
```

### 运行形态边界对比

| 形态 | 主入口 | 网络与权限机制 | 能力范围 |
| :--- | :--- | :--- | :--- |
| **浏览器扩展（Chrome/Edge/Firefox/Thunderbird）** | `src/background.js`、`src/content.js`、`src/popup.js`、`src/options.js` | 通过 `webextension-polyfill` 调用扩展 API，后台形态见下表 | 后台负责消息路由、网络代理与缓存。接口插件、文件翻译与 Local AI 等能力因平台和版本而异 |
| **油猴脚本（桌面 / iOS Safari）** | `src/userscript.js` + `src/libs/gm.js` | `GM_xmlhttpRequest`（受脚本管理器跨域弹窗约束） | 核心网页翻译、划词与规则同步；不含 Local AI、接口插件与文件翻译 |
| **Web / 首页与在线设置页** | `src/index.js`、`src/homepage/`、`src/fileTranslate.js` | 浏览器标准 `fetch` | 项目首页、油猴在线设置页与文件翻译前端（需配合扩展桥接或云端服务） |

### 扩展后台对照

排查后台重启或资源驻留时，先核对[构建脚本](../src/scripts/build-task.mjs)输出的 `build/<目标>/manifest.json`。例如，Firefox Lite 的后台入口以 `build/firefox-lite/manifest.json` 为准。

| 平台 | Manifest 来源 | 最终后台入口 | 构建差异 |
| :--- | :--- | :--- | :--- |
| Chromium（Chrome / Edge，含 Lite） | [manifest.json](../public/manifest.json) | MV3 模块型 Service Worker，`background.service_worker` 为 `background.js` | Edge 复制对应的 Chrome 构建。Lite 保留 Service Worker，不打包 Local AI |
| Firefox 标准版 | [manifest.firefox.json](../public/manifest.firefox.json) | MV2 后台页，`background.page` 为 `local-ai-background.html` | 构建生成该页面，同时加载 `offscreen.js` 和 `background.js` |
| Firefox Lite | [manifest.firefox.json](../public/manifest.firefox.json) | MV2 后台脚本，`background.scripts` 为 `["background.js"]` | `--lite` 用脚本列表替换后台页，不打包 Local AI |
| Thunderbird | [manifest.thunderbird.json](../public/manifest.thunderbird.json) | MV2 后台脚本，`background.scripts` 为 `["background.js"]` | 直接使用平台清单中的脚本列表，不打包 Local AI |

---

## 2. 统一服务与插件宿主架构

所有云端服务、内置模型、外部接口插件与端侧 Local AI 通过 `src/providers/` 统一抽象为**按能力（Capability）注册与调用**的运行时：

```mermaid
flowchart TD
    Scene["业务场景<br/>网页 / 词典 / 字幕 / 视觉 / 摘要"]
    Invoke["src/providers/sceneInvocation.js<br/>场景参数组装与提示词解析"]
    Registry["src/providers/registry.js & capabilities.js<br/>服务发现与能力匹配"]

    Scene --> Invoke --> Registry

    Registry --> Builtin["内置服务插件<br/>src/builtin-plugins/"]
    Registry --> External["外部声明式插件<br/>src/providers/declarative.js<br/>src/providers/protocols/"]
    Registry --> Local["端侧 Local AI<br/>src/libs/localAiBackground.js"]

    External --> NetGuard["网络白名单与本机授权<br/>src/providers/packageNetwork.js<br/>src/providers/originRules.js"]
```

- **核心模块与职责**：
  - `src/providers/registry.js` / `capabilities.js` / `sceneInvocation.js`：统一注册表、能力声明（翻译、词典、字幕断句、视觉解析、ASR、TTS 等）与场景调用入口。
  - `src/providers/defaultPrompts.js` / `sdk/template.js`：提示词占位符展开与空模板回退（契约见 [prompt-template-contract.md](contracts/prompt-template-contract.md)）。
  - `src/providers/packageStore.js` / `packageNetwork.js` / `declarative.js`：外部纯声明式单文件 `manifest.json` 插件安装与规则执行（`http` / `protocol` + 内置固定协议驱动，零外部可执行脚本）；网络请求受插件声明的域名白名单限制，授权状态仅存本机。
  - `src/builtin-plugins/`：内置云端服务（OpenAI、Gemini、Claude、DeepSeek、Google、Microsoft、DeepL、Ollama、Qwen-MT 等）的标准适配器。
  - **仓库边界**：官方外部插件源码与目录索引维护在独立仓库 `fishjar/kiss-translator-plugins`，本仓库仅维护宿主运行时、SDK 与通用测试样例。

---

## 3. 端侧 Local AI 推理架构

Local AI 采用 **Vite 独立构建 + Offscreen Document + 专用 Web Workers** 架构，避免将庞大的 ONNX/WASM/WebGPU 运行时耦合进 CRA 主打包流程：

```mermaid
flowchart LR
    Host["Webpack 宿主<br/>src/libs/localAiBackground.js<br/>src/localAi/runtime/runtimeManager.webpack.js"]
    Offscreen["Offscreen Document<br/>src/localAi/offscreen.ts"]
    Pool["调度与运行时池<br/>src/localAi/runtime/runtimePool.ts<br/>src/localAi/runtime/taskScheduler.ts"]

    subgraph Workers["专用推理 Workers（Vite 产物 .local-ai-build/）"]
        W1["llm-worker.ts / llm-onnx-worker.ts"]
        W2["asr-worker.ts / tts-worker.ts"]
        W3["doc-worker.ts / jev-worker.ts"]
    end

    Storage["本地存储与缓存<br/>OPFS（模型权重） / IndexedDB（推理缓存）"]

    Host <-->|"Extension RPC"| Offscreen
    Offscreen --> Pool
    Pool --> W1
    Pool --> W2
    Pool --> W3
    W1 & W2 & W3 <--> Storage
```

- **双构建衔接**：`config-overrides.js` 将 `runtimeManager` 别名映射至 `src/localAi/runtime/runtimeManager.webpack.js`，实际推理产物由 `vite.config.local-ai.ts` 构建到 `.local-ai-build/`，并通过 `src/scripts/local-ai-cache.mjs` 做增量缓存。
- **关键源码入口**：
  - 模型管理：扩展 UI 通过 `src/localAi/core/modelManager.ts` 的 `sharedModelManager` 发送 RPC。推理端的 `RuntimeManager` 直接从 `core/localModelManager.ts` 加载本地实现，避免反向引入 `runtimeHostAdapter.ts`。
  - 模型目录与下载存储：`src/localAi/core/catalog.ts`、`downloadManager.ts`、`opfs.ts`
  - 硬件后端与内存调度：`src/localAi/core/deviceManager.ts`、`backendScheduler.ts`、`modelMemory.ts`
  - 推理结果缓存：`src/localAi/core/inferenceCache.ts`（缓存文本与结构化结果，不缓存二进制音视频/图片）

---

## 4. 文件与视觉翻译流水线

文件翻译模块支持 TXT、Markdown、PDF、EPUB 及图片（PNG/JPEG/WebP），将**前端解析/渲染**与**后台凭证/服务调用**严格隔离：

```mermaid
flowchart LR
    UI["src/views/FileTranslate/<br/>src/fileTranslate.js"]
    Bridge["src/fileBridge.js<br/>隔离桥接（不透传凭证）"]
    BG["src/background.js<br/>读取已保存场景配置与服务调用"]

    UI <--> Bridge <--> BG

    subgraph Parsers["格式解析与导出引擎"]
        TXT["src/fileTranslation/textSections.js"]
        PDF["src/libs/pdf/<br/>pdfParser / structure / formula / nativeTables"]
        EPUB["src/libs/epub/<br/>epubParser / epubStreamExport / epubPacker"]
        IMG["src/fileTranslation/imageParsing.js<br/>src/libs/imageTranslate/"]
    end

    UI --> Parsers
```

- **核心设计要点**：
  - `src/fileBridge.js` 与 `src/fileTranslation/protocol.js` 定义桥接协议：前端页面只声明任务类型与内容，不接触 API Key；由后台按当前保存的场景配置执行服务调用。
  - **视觉解析统一协议**：文件图片、网页图片、截图与 PDF 文字区域共享结构化视觉结果校验与译文复用逻辑（详见 [image-parse-results.md](contracts/image-parse-results.md)）。
  - **大文件与流式导出**：`src/fileTranslation/resultCache.js` 与 `src/libs/epub/epubStreamExport.js` 支持分阶段缓存与流式打包导出，避免大文档内存溢出。

---

## 5. YouTube 双语字幕与 ASR 流水线

YouTube 字幕模块横跨页面上下文与扩展隔离环境，支持原生字幕抓取、AI 语义断句以及可选的端侧/云端 ASR 语音转写：

- **字幕获取**：`src/injector-subtitle.js`（Firefox 辅以 `src/subtitleBootstrap.js`）在页面上下文拦截字幕轨道数据，交由 `src/subtitle/YouTubeCaptionProvider.js` 与 `src/subtitle/youtubeAcquisition.js` 解析（含 VTT 与 SABR 协议处理）。
- **原生字幕开关**：没有可用的 ASR 服务时，初始关闭的 CC 会阻止自动翻译，用户手动关闭 CC 会立即停止翻译。若未检测到用户操作，只有同一视频的同一按钮持续关闭一秒才停止翻译，避免字幕轨初始化时短暂关闭 CC 造成误停。
- **合并与断句**：`src/subtitle/sentenceBreaker.js` 执行基础启发式合并，`src/subtitle/youtubeAiSegmentation.js` 与 `subtitleBoundaryProtocol.js` 负责 AI 语义断句与上下文衔接。
- **可选 ASR 管线**：`src/subtitle/asr/` 负责音频分片拉取（`sabrProtocol.js`、`aacDecoder.js`、`pcmPipeline.js`）、重采样（`resample.js`）、分片转写（`transcribeChunk.js`）与缓存恢复。
- **渲染与交互**：`src/subtitle/BilingualSubtitleManager.js`、`youtubePlayerUi.js`、`YouTubeSubtitleList.js` 与 `wordHover.js` 负责双语字幕叠加、字幕列表、悬停查词与生词收藏。

---

## 6. 存储、规则引擎与多端同步

- **网页翻译与规则引擎**：
  - `src/libs/translatorManager.js` / `translator.js` / `domManager.js`：负责 DOM 扫描、批量聚合队列（`batchQueue.js`）、视口交叉观察与富文本/Shadow DOM 渲染。
  - `src/libs/rules.js` & `src/libs/subRules.js`：实现三层规则覆盖优先级 **个人规则 > 订阅规则 > 全局规则**。
  - 弹窗「保存到本站」与规则编辑器新建规则均将 HTTP(S) 站点保存为 `://example.com/` 或 `://*.example.com/`。这类只指定主机的规则按网址的主机名和端口匹配，也可用 `://localhost:3000/` 限定端口。
  - `src/libs/ruleEditor*.js`：可视化元素选择器，所有编辑在草稿态完成，保存后才落盘并触发同步。
- **存储协调与多端同步**：
  - `src/libs/storage.js` / `storageCoordination.js` / `storageSyncController.js`：统一封装扩展存储与状态一致性协调。
  - `src/libs/syncScope.js` 管理本机同步范围。自动同步和「立即同步」共用选择，默认包含设置、规则和生词本，术语表需主动勾选。取消勾选后保留本地和云端数据。
  - `src/libs/sync.js` 和 `src/libs/syncCrypto.js` 负责通过 KISS-Worker、WebDAV 或 GitHub Gist 分类别加密同步。每类独立记录时间戳，首次同步优先采用已有云端数据，后续按修改时间整类覆盖。
  - 修改口令时提升云端文件的 `updateAt`，并在加密封装中用可选的 `contentUpdatedAt` 保留原始内容修改时间。覆盖已有文件前先验证当前口令，其他设备换用新口令后仍按内容修改时间处理离线编辑。
- **诊断与隐私保护**：
  - `src/libs/diagnostics/`：统一日志采集与导出，`privacy.js` 负责对敏感凭据与令牌进行脱敏处理。
