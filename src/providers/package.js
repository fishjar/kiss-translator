import { providerError } from "./capabilities";
import { isFreeTier } from "./freeTier";
import { validateDefaultPrompts } from "./defaultPrompts";
import { validateDeclarativeRules } from "./declarativeRules";
import {
  mergeSettingFields,
  validateCapabilities,
  validateModels,
  validatePermissions,
  validateFieldCapabilities,
} from "./instances";
import { assertPluginCompatibility } from "./compatibility";

// 单文件声明式插件体积上限（2 MiB）
const MAX_PACKAGE = 2 * 1024 * 1024;
const MAX_ICON_BYTES = 256 * 1024;
const MAX_RESOURCE_FILE = 256 * 1024;
const MAX_RESOURCES_TOTAL = 1024 * 1024;

// GitHub Release 资产下载会返回 302 跳转至以下受信任主机；
// 浏览器 Fetch 规范下 redirect: "manual" 返回 opaqueredirect 且无法读取 Location，
// 因此仅对 GitHub Release 下载链接启用 follow 并在响应后校验最终落点域名。
const GITHUB_RELEASE_ASSET_HOSTS = new Set([
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
]);

function isGithubReleaseDownloadUrl(url) {
  return (
    url.protocol === "https:" &&
    url.hostname === "github.com" &&
    /^\/[\w.-]+\/[\w.-]+\/releases\/(?:latest\/download\/[^/]+|download\/[^/]+(?:\/[^/]+)+)$/.test(
      url.pathname
    )
  );
}

function assertGithubReleaseRedirectTarget(response) {
  if (!response?.url && !response?.redirected) return;
  let resolved;
  try {
    resolved = new URL(response.url);
  } catch {
    throw providerError(
      "INVALID_URL",
      "Unexpected redirect destination for plugin package."
    );
  }
  if (
    resolved.protocol !== "https:" ||
    resolved.username ||
    resolved.password ||
    !GITHUB_RELEASE_ASSET_HOSTS.has(resolved.hostname)
  ) {
    throw providerError(
      "INVALID_URL",
      "Unexpected redirect destination for plugin package."
    );
  }
}

function decodeBase64Bytes(base64) {
  if (typeof base64 !== "string" || !base64.trim()) return null;
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function validateInlineIcon(icon) {
  if (icon === undefined || typeof icon === "string") return undefined;
  if (
    !icon ||
    typeof icon !== "object" ||
    !["image/png", "image/jpeg", "image/webp"].includes(icon.mimeType)
  ) {
    throw providerError(
      "INVALID_MANIFEST",
      "Icon must be a PNG, JPEG or WebP under 256 KiB."
    );
  }
  const bytes = decodeBase64Bytes(icon.data);
  if (!bytes || bytes.length > MAX_ICON_BYTES) {
    throw providerError(
      "INVALID_MANIFEST",
      "Icon must be a PNG, JPEG or WebP under 256 KiB."
    );
  }
  const mimeType = icon.mimeType;
  const signature =
    mimeType === "image/png"
      ? bytes.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10"
      : mimeType === "image/jpeg"
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : mimeType === "image/webp"
          ? new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" &&
            new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
          : false;
  if (!signature) {
    throw providerError(
      "INVALID_MANIFEST",
      "Icon must be a PNG, JPEG or WebP under 256 KiB."
    );
  }
  return { data: icon.data, mimeType };
}

function validateInlineResources(rawResources) {
  if (rawResources === undefined) return {};
  if (
    !rawResources ||
    typeof rawResources !== "object" ||
    Array.isArray(rawResources)
  ) {
    throw providerError("INVALID_MANIFEST", "Invalid package resource.");
  }
  const entries = Object.entries(rawResources);
  if (entries.length > 8) {
    throw providerError("INVALID_MANIFEST", "Invalid package resource.");
  }
  const resources = {};
  let totalBytes = 0;
  for (const [id, resource] of entries) {
    if (
      !/^[A-Za-z_$][\w$]*$/.test(id) ||
      ["__proto__", "constructor", "prototype"].includes(id) ||
      !resource ||
      typeof resource !== "object" ||
      typeof resource.mimeType !== "string"
    ) {
      throw providerError("INVALID_MANIFEST", "Invalid package resource.");
    }
    const bytes = decodeBase64Bytes(resource.data);
    if (!bytes) {
      throw providerError("INVALID_MANIFEST", "Invalid package resource.");
    }
    if (
      bytes.byteLength > MAX_RESOURCE_FILE ||
      (totalBytes += bytes.byteLength) > MAX_RESOURCES_TOTAL
    ) {
      throw providerError(
        "PACKAGE_TOO_LARGE",
        "Execution resources exceed 256 KiB per file or 1 MiB total."
      );
    }
    resources[id] = { data: resource.data, mimeType: resource.mimeType };
  }
  return resources;
}

/**
 * 解析单文件声明式插件 manifest.json。
 * 所有服务必须为 kind === "declarative" 且内联 rules；禁止任何可执行脚本。
 */
export function parseProviderJson(input) {
  let raw;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      throw providerError("INVALID_MANIFEST", "Invalid plugin JSON.");
    }
  } else if (input instanceof Uint8Array) {
    if (input.byteLength > MAX_PACKAGE)
      throw providerError("PACKAGE_TOO_LARGE", "Plugin package exceeds 2 MiB.");
    try {
      raw = JSON.parse(new TextDecoder().decode(input));
    } catch {
      throw providerError("INVALID_MANIFEST", "Invalid plugin JSON.");
    }
  } else {
    raw = input;
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw providerError("INVALID_MANIFEST", "Unsupported or invalid manifest.");
  }
  if (
    Object.hasOwn(raw, "manifestVersion") ||
    Object.hasOwn(raw, "rulesVersion") ||
    !/^[a-z][a-z0-9-]{1,100}$/.test(raw.id) ||
    !/^\d+\.\d+\.\d+$/.test(raw.version) ||
    (raw.freeTier !== undefined && !isFreeTier(raw.freeTier)) ||
    !Array.isArray(raw.services) ||
    !raw.services.length
  ) {
    throw providerError("INVALID_MANIFEST", "Unsupported or invalid manifest.");
  }
  assertPluginCompatibility(raw);

  const icon = validateInlineIcon(raw.icon);
  const resources = validateInlineResources(raw.resources);
  const ids = new Set();
  const implementations = {};
  const sanitizedServices = [];

  for (const service of raw.services) {
    try {
      if (
        !/^[A-Za-z][\w-]{0,100}$/.test(service?.id) ||
        ["__proto__", "constructor", "prototype"].includes(service.id) ||
        ids.has(service.id) ||
        service.implementation?.kind !== "declarative" ||
        !service.implementation?.rules ||
        typeof service.implementation.rules !== "object" ||
        Array.isArray(service.implementation.rules)
      ) {
        throw providerError(
          "INVALID_MANIFEST",
          "Only declarative services with inline rules are supported."
        );
      }
      ids.add(service.id);
      validateCapabilities(service.capabilities, { external: true });
      validateDefaultPrompts(service);
      const mergedFields = mergeSettingFields(
        raw.sharedSettings,
        service.settings
      );
      validateFieldCapabilities(service, mergedFields, raw.permissions);
      validateModels(service, mergedFields);
      validatePermissions(raw.permissions, mergedFields);
      validateDeclarativeRules(
        service.implementation.rules,
        service.capabilities,
        mergedFields,
        "INVALID_MANIFEST"
      );
      implementations[service.id] = service.implementation.rules;
      // manifest 中剥离大体积 inline rules，保持与 packageStore 原有结构一致
      const { rules: _rules, ...implMeta } = service.implementation;
      sanitizedServices.push({
        ...service,
        implementation: implMeta,
      });
    } catch (error) {
      error.message = `Service ${service?.id || "?"}: ${error.message}`;
      throw error;
    }
  }

  const { resources: _rawRes, icon: _rawIcon, ...manifestRest } = raw;
  // 单文件 JSON 插件不包含本地文件系统，不再保留无法加载的相对路径字符串 icon
  const manifest = {
    ...manifestRest,
    services: sanitizedServices,
  };
  return {
    manifest,
    implementations,
    ...(Object.keys(resources).length && { resources }),
    ...(icon && { icon }),
  };
}

export async function readProviderFile(file, signal) {
  if (file.size > MAX_PACKAGE)
    throw providerError("PACKAGE_TOO_LARGE", "Plugin package exceeds 2 MiB.");
  if (signal?.aborted)
    throw providerError("REQUEST_CANCELLED", "插件安装已取消");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (signal?.aborted)
    throw providerError("REQUEST_CANCELLED", "插件安装已取消");
  return { ...parseProviderJson(bytes), source: { kind: "file" } };
}

export async function downloadProviderPackage(
  url,
  fetchImpl = globalThis.fetch,
  { signal, timeoutMs = 60000, archiveSha256 } = {}
) {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password)
    throw providerError(
      "INVALID_URL",
      "Use an HTTPS package URL without credentials."
    );
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw providerError("INVALID_TIMEOUT", "Invalid download timeout.");
  const controller = new AbortController();
  let abortReason;
  const cancel = () => {
    abortReason = providerError(
      "REQUEST_CANCELLED",
      "Plugin download cancelled."
    );
    controller.abort(abortReason);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  const timer = setTimeout(() => {
    abortReason = providerError(
      "REQUEST_TIMEOUT",
      "Plugin download timed out."
    );
    controller.abort(abortReason);
  }, timeoutMs);
  let reader;
  let rejectAbort;
  const aborted = new Promise((_, reject) => {
    rejectAbort = reject;
  });
  aborted.catch(() => {});
  const onAbort = () => rejectAbort(abortReason);
  controller.signal.addEventListener("abort", onAbort, { once: true });
  if (controller.signal.aborted) onAbort();
  const allowGithubReleaseRedirect = isGithubReleaseDownloadUrl(target);
  try {
    if (controller.signal.aborted) throw abortReason;
    const response = await Promise.race([
      fetchImpl(target.href, {
        credentials: "omit",
        redirect: allowGithubReleaseRedirect ? "follow" : "error",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      }),
      aborted,
    ]);
    if (allowGithubReleaseRedirect) {
      assertGithubReleaseRedirectTarget(response);
    }
    if (!response.ok)
      throw providerError(
        "HTTP_ERROR",
        `Plugin download failed: ${response.status}`
      );
    reader = response.body?.getReader();
    if (!reader)
      throw providerError("INVALID_PACKAGE", "Download stream unavailable.");
    const chunks = [];
    let length = 0;
    while (true) {
      const { value, done } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      length += value.byteLength;
      if (length > MAX_PACKAGE)
        throw providerError(
          "PACKAGE_TOO_LARGE",
          "Plugin package exceeds 2 MiB."
        );
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (archiveSha256) {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const hash = Array.from(new Uint8Array(digest), (value) =>
        value.toString(16).padStart(2, "0")
      ).join("");
      if (hash !== archiveSha256)
        throw providerError("INVALID_PACKAGE", "Plugin JSON SHA-256 mismatch.");
    }
    return {
      ...parseProviderJson(bytes),
      source: {
        kind: "json",
        url: target.href,
        ...(archiveSha256 && { archiveSha256 }),
      },
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    controller.signal.removeEventListener("abort", onAbort);
    if (reader) {
      reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
