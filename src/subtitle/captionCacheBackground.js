import {
  CACHE_NAME,
  URL_CACHE_CONTEXT,
  URL_CACHE_SUBTITLE,
} from "../config/index";
import { CaptionCacheStore, captionCacheLimit } from "./captionCacheStore";
import { youtubeVideoId } from "./youtubeCaptionSource";

async function clearSubtitleHttpCaches() {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter(
          (req) =>
            req.url.startsWith(URL_CACHE_SUBTITLE) ||
            req.url.startsWith(URL_CACHE_CONTEXT)
        )
        .map((req) => cache.delete(req))
    );
  } catch {
    // CacheStorage 不可用时忽略，避免影响主缓存清理
  }
}

export function captionCacheBackend(
  browser,
  getLimit,
  store = new CaptionCacheStore()
) {
  browser.storage.onChanged?.addListener((changes, area) => {
    if (
      area === "local" &&
      Object.keys(changes).some((key) => /setting/i.test(key))
    )
      void getLimit()
        .then(captionCacheLimit)
        .then((limit) => (limit === 0 ? store.clear() : store.stats(limit)))
        .catch(() => {});
  });
  return async ({ action, videoId, entry, generation } = {}, sender) => {
    const root = browser.runtime.getURL("/");
    const options =
      sender?.id === browser.runtime.id &&
      sender.url?.startsWith(root) &&
      new URL(sender.url).pathname === "/options.html";
    if (!options) {
      const source = new URL(sender?.url || "about:blank");
      // 桌面版与手机版 YouTube 共用字幕缓存（同一视频同一字幕轨）。
      const youtubeOrigins = [
        "https://www.youtube.com",
        "https://m.youtube.com",
      ];
      if (
        sender?.id !== browser.runtime.id ||
        sender.frameId !== 0 ||
        !youtubeOrigins.includes(source.origin)
      )
        throw new Error("CACHE_FORBIDDEN");
      if (!["lookup", "put"].includes(action))
        throw new Error("CACHE_FORBIDDEN");
      const id = videoId || entry?.videoId;
      const tab = await browser.tabs.get(sender.tab.id);
      if (
        !/^[\w-]{11}$/.test(id || "") ||
        !youtubeOrigins.includes(new URL(tab.url).origin) ||
        youtubeVideoId(tab.url) !== id
      )
        throw new Error("STALE_VIDEO");
    }
    const limit = captionCacheLimit(await getLimit());
    if (action === "lookup") return store.lookup(videoId, limit);
    if (action === "put") return store.put(entry, generation, limit);
    if (action === "clear") {
      await store.clear();
      await clearSubtitleHttpCaches();
      return true;
    }
    if (action === "stats") return store.stats(limit);
    throw new Error("INVALID_CACHE_ACTION");
  };
}
