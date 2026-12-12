/**
 * @file audioPlayer.js
 * @description 基于 Web Audio API（AudioContext + decodeAudioData）的音频播放工具。
 * 直接在内存中解码 ArrayBuffer，不通过 <audio> 加载 blob:/data: URL，
 * 从而彻底绕过 GitHub 等站点的严格 CSP media-src / connect-src 拦截；
 * 在不支持 AudioContext 或解码失败时自动降级到 HTMLAudioElement。
 */

/**
 * 将 data: URL 在纯内存中解码为 ArrayBuffer（不调用 fetch，避免触发 connect-src CSP）。
 *
 * @param {string} dataUrl - data: 协议字符串（支持 base64 与 URL 编码）
 * @returns {ArrayBuffer}
 */
export function dataUrlToArrayBuffer(dataUrl) {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Invalid data URL");
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const binary = header.includes(";base64")
    ? atob(body.replace(/\s+/g, ""))
    : decodeURIComponent(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function blobToArrayBuffer(blob) {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  // 兼容缺少 Blob.prototype.arrayBuffer 的旧环境或 jsdom
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () =>
      reject(reader.error || new Error("Failed to read audio blob"));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * 将支持的音频源统一转换为 ArrayBuffer。
 *
 * @param {Blob|ArrayBuffer|ArrayBufferView|string} source - 音频源
 * @returns {Promise<ArrayBuffer>}
 */
export async function sourceToArrayBuffer(source) {
  if (source instanceof ArrayBuffer) {
    return source;
  }
  if (ArrayBuffer.isView(source)) {
    return source.buffer.slice(
      source.byteOffset,
      source.byteOffset + source.byteLength
    );
  }
  if (typeof source === "string") {
    if (source.startsWith("data:")) {
      return dataUrlToArrayBuffer(source);
    }
    throw new Error("Unsupported audio source string");
  }
  if (
    source &&
    ((typeof Blob !== "undefined" && source instanceof Blob) ||
      typeof source.arrayBuffer === "function")
  ) {
    return blobToArrayBuffer(source);
  }
  throw new Error("Unsupported audio source");
}

function getAudioContextCtor() {
  return globalThis.AudioContext || globalThis.webkitAudioContext || null;
}

/**
 * 创建 Web Audio 上下文。供调用方在用户点击的同步调用栈内提前创建，
 * 以确保在异步网络请求返回后仍满足浏览器的自动播放用户激活策略。
 *
 * @returns {AudioContext|null}
 */
export function createWebAudioContext() {
  const AudioContextCtor = getAudioContextCtor();
  if (!AudioContextCtor) return null;
  try {
    return new AudioContextCtor();
  } catch {
    // 浏览器达到 AudioContext 上限或音频硬件不可用时，视为 Web Audio 不可用并交由降级路径处理
    return null;
  }
}

/**
 * 安全关闭 AudioContext，忽略已关闭或重复关闭异常。
 *
 * @param {AudioContext|null|undefined} ctx
 */
export function closeAudioContext(ctx) {
  if (!ctx || ctx.state === "closed" || typeof ctx.close !== "function") {
    return;
  }
  try {
    const res = ctx.close();
    if (res && typeof res.catch === "function") {
      res.catch(() => {});
    }
  } catch {
    // 忽略重复关闭导致的异常
  }
}

/**
 * 创建单份音频资源的播放会话。
 * 优先走 Web Audio API 内存解码播放；若环境不支持或解码失败，自动降级到 HTMLAudioElement。
 *
 * @param {Blob|ArrayBuffer|ArrayBufferView|string} source - 音频数据
 * @param {Object} [options]
 * @param {AudioContext|null} [options.audioContext] - 预先解锁的 AudioContext（生命周期交由会话托管）
 * @param {Function} [options.onEnded] - 自然播放结束回调
 * @param {Function} [options.onError] - 异步媒体错误回调
 * @returns {{ play: () => Promise<void>, pause: () => void, stop: () => void, dispose: () => void }}
 */
export function createAudioSession(
  source,
  { audioContext = null, onEnded, onError } = {}
) {
  let disposed = false;
  let playing = false;
  // 播放请求代际令牌：pause / stop / dispose / 新 play 都会递增，使在途异步解码或 resume 失效
  let playToken = 0;
  let ctx = audioContext;
  let decodedBuffer = null;
  let sourceNode = null;
  let startedAt = 0;
  let pausedOffset = 0;
  let fallbackAudio = null;
  let fallbackObjectUrl = null;
  let useFallback = false;

  const stopSourceNode = () => {
    const node = sourceNode;
    sourceNode = null;
    if (!node) return;
    // 主动停止前先移除 onended，防止 stop() 异步触发自然结束回调
    node.onended = null;
    try {
      node.stop();
    } catch {
      // 节点可能尚未启动或已结束
    }
    try {
      node.disconnect();
    } catch {
      // 忽略已断开节点的异常
    }
  };

  const ensureFallbackAudio = () => {
    if (fallbackAudio) return fallbackAudio;
    let url;
    if (typeof source === "string") {
      url = source;
    } else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
      fallbackObjectUrl = URL.createObjectURL(new Blob([source]));
      url = fallbackObjectUrl;
    } else {
      fallbackObjectUrl = URL.createObjectURL(source);
      url = fallbackObjectUrl;
    }
    const audio = new Audio(url);
    audio.onended = () => {
      if (disposed) return;
      playing = false;
      onEnded?.();
    };
    audio.onerror = () => {
      if (disposed) return;
      playing = false;
      onError?.(audio.error || new Error("Audio playback failed"));
    };
    fallbackAudio = audio;
    return audio;
  };

  const playWithFallback = async (token) => {
    const audio = ensureFallbackAudio();
    if (disposed || token !== playToken) return;
    playing = true;
    try {
      await audio.play();
      if (disposed || token !== playToken) {
        // 失效请求不得干扰已启动的新播放；仅在当前处于非播放态时兜底确保暂停
        if (!playing) {
          audio.pause();
        }
        return;
      }
    } catch (err) {
      // 暂停/停止/重播导致旧 play() 被浏览器中断拒绝时直接忽略，避免污染新状态或误报错误
      if (disposed || token !== playToken) return;
      playing = false;
      throw err;
    }
  };

  const playWithWebAudio = async (token) => {
    if (!ctx) {
      ctx = createWebAudioContext();
    }
    if (!ctx) return false;

    if (!decodedBuffer) {
      const rawBuffer = await sourceToArrayBuffer(source);
      if (disposed || token !== playToken) return true;
      // 传入 slice(0) 防止 decodeAudioData detach 原始缓冲区
      const buffer = await ctx.decodeAudioData(rawBuffer.slice(0));
      if (disposed) return true;
      decodedBuffer = buffer;
      if (token !== playToken) return true;
    }

    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      await ctx.resume();
      if (disposed || token !== playToken) return true;
    }

    stopSourceNode();
    const node = ctx.createBufferSource();
    node.buffer = decodedBuffer;
    node.connect(ctx.destination);

    const offset =
      pausedOffset > 0 && pausedOffset < decodedBuffer.duration
        ? pausedOffset
        : 0;
    pausedOffset = offset;
    startedAt = ctx.currentTime - offset;
    sourceNode = node;
    playing = true;

    node.onended = () => {
      if (disposed || sourceNode !== node) return;
      sourceNode = null;
      playing = false;
      pausedOffset = 0;
      onEnded?.();
    };

    node.start(0, offset);
    return true;
  };

  const play = async () => {
    if (disposed) return;
    const token = ++playToken;
    if (useFallback) {
      await playWithFallback(token);
      return;
    }

    let handled = false;
    try {
      handled = await playWithWebAudio(token);
    } catch {
      if (disposed || token !== playToken) return;
      // Web Audio 解码或启动失败时释放上下文并降级至 HTMLAudioElement
      closeAudioContext(ctx);
      ctx = null;
      decodedBuffer = null;
      useFallback = true;
      await playWithFallback(token);
      return;
    }

    if (!handled && !disposed && token === playToken) {
      useFallback = true;
      await playWithFallback(token);
    }
  };

  const pause = () => {
    if (disposed) return;
    // 无论当前是否已进入 playing 态，都先递增令牌以取消在途的解码或 resume
    playToken += 1;
    if (!playing) return;
    if (useFallback) {
      fallbackAudio?.pause();
      playing = false;
      return;
    }
    if (ctx && sourceNode) {
      pausedOffset = Math.max(0, ctx.currentTime - startedAt);
      stopSourceNode();
      playing = false;
    }
  };

  const stop = () => {
    if (disposed) return;
    playToken += 1;
    playing = false;
    pausedOffset = 0;
    stopSourceNode();
    if (fallbackAudio) {
      fallbackAudio.pause();
      try {
        fallbackAudio.currentTime = 0;
      } catch {
        // 忽略尚未加载元数据时的 currentTime 设置异常
      }
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    playToken += 1;
    playing = false;
    pausedOffset = 0;
    stopSourceNode();
    decodedBuffer = null;
    closeAudioContext(ctx);
    ctx = null;
    if (fallbackAudio) {
      fallbackAudio.onended = null;
      fallbackAudio.onerror = null;
      fallbackAudio.pause();
      fallbackAudio.removeAttribute?.("src");
      fallbackAudio = null;
    }
    if (fallbackObjectUrl) {
      URL.revokeObjectURL(fallbackObjectUrl);
      fallbackObjectUrl = null;
    }
  };

  return {
    play,
    pause,
    stop,
    dispose,
  };
}
