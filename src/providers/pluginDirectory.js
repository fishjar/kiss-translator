import { downloadProviderPackage } from "./package";
import { providerError } from "./capabilities";
import { capabilityLabelKeys } from "./capabilityLabels";
import { isFreeTier } from "./freeTier";
import { validateCapabilities } from "./instances";

import { assertPluginCompatibility } from "./compatibility";

export const OFFICIAL_REPOSITORY =
  "https://github.com/fishjar/kiss-translator-plugins";
const RAW_GITHUB = "https://raw.githubusercontent.com/";
export const OFFICIAL_BASE = `${RAW_GITHUB}fishjar/kiss-translator-plugins/dist/`;
export const COMMUNITY_PAGE_SIZE = 10;
const COMMUNITY_RESULT_LIMIT = 1000;
const PREFIX = "kiss-plugin-directory-v1:";
const REFRESH_INTERVAL = 60000;
const COMMUNITY_TTL = 3600000;
const inflight = new Map();

export function pluginDirectoryCacheKey(kind, page = 1) {
  return kind === "official" ? kind : `community:stars:${page}`;
}

export function readDirectoryCache(key) {
  try {
    const cached = JSON.parse(localStorage.getItem(PREFIX + key));
    return cached && Number.isFinite(cached.time) ? cached : null;
  } catch {
    return null;
  }
}

function writeDirectoryCache(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* Storage is optional. */
  }
}

// Bound both metadata headers and body; never retain credentials or HTML responses.
export async function fetchDirectoryJson(
  url,
  fetchImpl = globalThis.fetch,
  { revalidate = false, maxBytes = 1024 * 1024 } = {}
) {
  const controller = new AbortController();
  let reader;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        providerError("REQUEST_TIMEOUT", "Plugin directory request timed out.")
      );
    }, 15000);
  });
  try {
    const response = await Promise.race([
      fetchImpl(url, {
        credentials: "omit",
        redirect: "error",
        ...(revalidate && { cache: "no-cache" }),
        signal: controller.signal,
        headers: { Accept: "application/json" },
      }),
      timeout,
    ]);
    if (!response.ok) {
      const error = providerError(
        "HTTP_ERROR",
        `Plugin directory request failed: ${response.status}`
      );
      if ([403, 429].includes(response.status)) {
        const retry = response.headers?.get("retry-after");
        const reset = Number(response.headers?.get("x-ratelimit-reset")) * 1000;
        error.retryAt = Math.max(
          Date.now() + 60000,
          retry
            ? (Number.isFinite(Number(retry))
                ? Date.now() + Number(retry) * 1000
                : Date.parse(retry)) || 0
            : 0,
          Number.isFinite(reset) ? reset : 0
        );
      }
      throw error;
    }
    reader = response.body?.getReader();
    if (!reader)
      throw providerError("INVALID_RESPONSE", "Directory stream unavailable.");
    let size = 0;
    const chunks = [];
    for (;;) {
      const { value, done } = await Promise.race([reader.read(), timeout]);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes)
        throw providerError(
          "RESOURCE_BUDGET_EXCEEDED",
          `Plugin directory exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB.`
        );
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally {
    clearTimeout(timer);
    controller.abort();
    void reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
}

export function validateOfficialDirectory(data) {
  if (
    data?.schemaVersion !== 2 ||
    !Array.isArray(data.plugins) ||
    data.plugins.length > 500
  )
    throw providerError(
      "INVALID_PACKAGE",
      "Unsupported official plugin directory."
    );
  const ids = new Set();
  const plugins = data.plugins.map((entry) => {
    if (
      !entry ||
      !/^[a-z][a-z0-9-]{1,100}$/.test(entry.id) ||
      ids.has(entry.id) ||
      !/^\d+\.\d+\.\d+$/.test(entry.version) ||
      !Number.isSafeInteger(entry.apiVersion) ||
      entry.apiVersion < 1 ||
      typeof entry.name !== "string" ||
      (entry.freeTier !== undefined && !isFreeTier(entry.freeTier)) ||
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      entry.downloadUrl !==
        `${OFFICIAL_BASE}${entry.id}/${entry.version}.json` ||
      !Array.isArray(entry.capabilities) ||
      !entry.capabilities.every((value) => typeof value === "string")
    )
      throw providerError(
        "INVALID_PACKAGE",
        "Invalid official plugin directory entry."
      );
    if (entry.kind !== undefined && typeof entry.kind !== "string")
      throw providerError("INVALID_PACKAGE", "Invalid plugin kind.");
    ids.add(entry.id);
    const { iconUrl, ...plugin } = entry;
    if (Object.hasOwn(entry, "iconUrl")) {
      const iconBase = `${OFFICIAL_BASE}${entry.id}/${entry.version}.icon.`;
      if (
        !["png", "jpg", "jpeg", "webp"].some(
          (ext) => iconUrl === iconBase + ext
        )
      )
        return plugin;
    }
    return entry;
  });
  return { ...data, plugins };
}

function isRepositoryName(name) {
  return (
    typeof name === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/.test(name) &&
    ![".", ".."].includes(name.split("/")[1])
  );
}

export function validateCommunityDirectory(data) {
  if (!Array.isArray(data?.items) || !Number.isFinite(data.total_count))
    throw providerError(
      "INVALID_RESPONSE",
      "Invalid GitHub repository search response."
    );
  const seen = new Set();
  const items = data.items
    .slice(0, COMMUNITY_PAGE_SIZE)
    .filter((repo) => {
      if (
        !isRepositoryName(repo?.full_name) ||
        repo.html_url !== `https://github.com/${repo.full_name}` ||
        repo.html_url.toLowerCase() === OFFICIAL_REPOSITORY.toLowerCase() ||
        repo.fork ||
        repo.archived ||
        seen.has(repo.full_name.toLowerCase())
      )
        return false;
      seen.add(repo.full_name.toLowerCase());
      return true;
    })
    .map((repo) => ({
      full_name: repo.full_name,
      html_url: repo.html_url,
      description: typeof repo.description === "string" ? repo.description : "",
    }));
  return {
    items,
    total_count: Math.min(data.total_count, COMMUNITY_RESULT_LIMIT),
    incomplete_results: !!data.incomplete_results,
  };
}

function directoryTranslations(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, text]) => typeof text === "string" && text.trim()
    )
  );
}

export function communityPluginIconUrl(fullName, icon) {
  if (
    icon &&
    typeof icon === "object" &&
    ["image/png", "image/jpeg", "image/webp"].includes(icon.mimeType) &&
    typeof icon.data === "string" &&
    icon.data.length > 0 &&
    icon.data.length <= 400000 &&
    /^[A-Za-z0-9+/=\s]+$/.test(icon.data)
  ) {
    return `data:${icon.mimeType};base64,${icon.data.replace(/\s+/g, "")}`;
  }
  if (
    !isRepositoryName(fullName) ||
    typeof icon !== "string" ||
    !/\.(?:png|jpe?g|webp)$/i.test(icon) ||
    /[\\:\p{Cc}]/u.test(icon)
  )
    return;
  const parts = icon.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return;
  try {
    return `${RAW_GITHUB}${fullName}/HEAD/${parts.map(encodeURIComponent).join("/")}`;
  } catch {
    // An invalid Unicode path should not hide the rest of the plugin metadata.
    return;
  }
}

function communityPluginSummary(data, capabilities) {
  if (
    typeof data?.name !== "string" ||
    !data.name.trim() ||
    typeof data.version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(data.version) ||
    !Array.isArray(capabilities)
  )
    return null;
  return {
    ...(typeof data.id === "string" &&
      /^[a-z][a-z0-9-]{1,100}$/.test(data.id) && { id: data.id }),
    ...(Number.isSafeInteger(data.apiVersion) &&
      data.apiVersion >= 1 && { apiVersion: data.apiVersion }),
    name: data.name,
    version: data.version,
    description: typeof data.description === "string" ? data.description : "",
    nameI18n: directoryTranslations(data.nameI18n),
    descriptionI18n: directoryTranslations(data.descriptionI18n),
    ...((typeof data.icon === "string" ||
      (data.icon &&
        typeof data.icon === "object" &&
        typeof data.icon.data === "string" &&
        typeof data.icon.mimeType === "string")) && { icon: data.icon }),
    ...(isFreeTier(data.freeTier) && { freeTier: data.freeTier }),
    capabilities: [
      ...new Set(
        capabilities.filter(
          (name) =>
            typeof name === "string" && Object.hasOwn(capabilityLabelKeys, name)
        )
      ),
    ],
  };
}

function summarizeCommunityManifest(manifest) {
  if (
    typeof manifest?.id !== "string" ||
    !/^[a-z][a-z0-9-]{1,100}$/.test(manifest.id) ||
    !Number.isSafeInteger(manifest.apiVersion) ||
    manifest.apiVersion < 1 ||
    !Array.isArray(manifest.services) ||
    !manifest.services.length ||
    !manifest.services.every(
      (service) =>
        service?.implementation?.kind === "declarative" &&
        service.implementation.rules &&
        typeof service.implementation.rules === "object"
    )
  )
    return null;
  const capabilities = manifest.services.flatMap((service) => {
    validateCapabilities(service?.capabilities, { external: true });
    return Object.keys(service.capabilities);
  });
  return communityPluginSummary(manifest, capabilities);
}

export async function loadCommunityPluginMetadata(
  fullName,
  { force = false, fetchImpl } = {}
) {
  if (!isRepositoryName(fullName)) return null;
  // 升级摘要缓存键版本，确保缓存中包含 id 与 apiVersion 以支持已安装外部插件版本比对
  const key = `community:manifest:v3:${fullName.toLowerCase()}`;
  const cached = readDirectoryCache(key);
  const ttl = force || cached?.data === null ? REFRESH_INTERVAL : COMMUNITY_TTL;
  if (cached && Date.now() - cached.time < ttl) {
    if (cached.data === null) return null;
    const summary = communityPluginSummary(
      cached.data,
      cached.data?.capabilities
    );
    if (summary) return summary;
  }
  if (inflight.has(key)) return inflight.get(key);
  const request = (async () => {
    const url = `${RAW_GITHUB}${fullName}/HEAD/manifest.json`;
    // 社区单文件声明式 manifest.json 内联规则与图标，体积上限与安装器 MAX_PACKAGE (2 MiB) 保持一致
    const data = await fetchDirectoryJson(url, fetchImpl, {
      revalidate: force,
      maxBytes: 2 * 1024 * 1024,
    })
      .then(summarizeCommunityManifest)
      .catch(() => null);
    writeDirectoryCache(key, { data, time: Date.now() });
    return data;
  })();
  inflight.set(key, request);
  try {
    return await request;
  } finally {
    inflight.delete(key);
  }
}

export async function loadPluginDirectory(
  kind,
  { page = 1, force = false, fetchImpl } = {}
) {
  if (
    !["official", "community"].includes(kind) ||
    !Number.isInteger(page) ||
    page < 1 ||
    page >
      (kind === "community" ? COMMUNITY_RESULT_LIMIT / COMMUNITY_PAGE_SIZE : 50)
  )
    throw new Error("Invalid directory request");
  const key = pluginDirectoryCacheKey(kind, page);
  const cached = readDirectoryCache(key);
  const ttl = kind === "official" || force ? REFRESH_INTERVAL : COMMUNITY_TTL;
  if (cached?.data && Date.now() - cached.time < ttl) {
    try {
      return kind === "official"
        ? validateOfficialDirectory(cached.data)
        : validateCommunityDirectory(cached.data);
    } catch {
      /* Ignore an invalid local cache and fetch a fresh directory. */
    }
  }
  const cooldown = readDirectoryCache(kind + ":cooldown");
  if (cooldown?.until > Date.now())
    throw providerError(
      "HTTP_ERROR",
      "GitHub requests are rate limited. Retry later."
    );
  if (
    force &&
    Date.now() - (readDirectoryCache(kind + ":refresh")?.time || 0) <
      REFRESH_INTERVAL
  )
    throw providerError("HTTP_ERROR", "Please wait before refreshing again.");
  if (inflight.has(key)) return inflight.get(key);
  const request = (async () => {
    const refreshTime = Date.now();
    if (force) writeDirectoryCache(kind + ":refresh", { time: refreshTime });
    try {
      const url =
        kind === "official"
          ? `${OFFICIAL_BASE}catalog-v2.json`
          : `https://api.github.com/search/repositories?q=${encodeURIComponent("topic:kiss-translator-plugin archived:false fork:false")}&sort=stars&order=desc&per_page=${COMMUNITY_PAGE_SIZE}&page=${page}`;
      const data = await fetchDirectoryJson(url, fetchImpl);
      const validated =
        kind === "official"
          ? validateOfficialDirectory(data)
          : validateCommunityDirectory(data);
      writeDirectoryCache(key, { data: validated, time: Date.now() });
      return validated;
    } catch (error) {
      if (Number.isFinite(error.retryAt) && error.retryAt > Date.now()) {
        writeDirectoryCache(kind + ":cooldown", {
          time: Date.now(),
          until: error.retryAt,
        });
      } else if (
        force &&
        readDirectoryCache(kind + ":refresh")?.time === refreshTime
      ) {
        try {
          localStorage.removeItem(PREFIX + kind + ":refresh");
        } catch {
          /* Storage is optional. */
        }
      }
      throw error;
    }
  })();
  inflight.set(key, request);
  try {
    return await request;
  } finally {
    inflight.delete(key);
  }
}

export async function downloadOfficialPlugin(entry, signal, fetchImpl) {
  validateOfficialDirectory({ schemaVersion: 2, plugins: [entry] });
  assertPluginCompatibility(entry);
  const pack = await downloadProviderPackage(entry.downloadUrl, fetchImpl, {
    signal,
    archiveSha256: entry.sha256,
  });
  if (pack.manifest.id !== entry.id || pack.manifest.version !== entry.version)
    throw providerError(
      "INVALID_PACKAGE",
      "Official plugin ID or version mismatch."
    );
  return pack;
}

export function newerPluginVersion(candidate, current) {
  if (
    ![candidate, current].every(
      (value) => typeof value === "string" && /^\d+(\.\d+)*$/.test(value)
    )
  )
    return false;
  const a = candidate.split(".").map(Number),
    b = current.split(".").map(Number);
  if (![...a, ...b].every(Number.isSafeInteger)) return false;
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const diff = (a[index] || 0) - (b[index] || 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}
