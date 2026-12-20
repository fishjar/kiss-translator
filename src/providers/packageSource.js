import { downloadProviderPackage } from "./package";
import { providerError } from "./capabilities";

const RAW_GITHUB = "https://raw.githubusercontent.com";
const GITHUB_API = "https://api.github.com/repos";
const MAX_GITHUB_METADATA_BYTES = 1024 * 1024;

// 使用统一的截止时间与响应体上限读取 GitHub JSON 元数据，防止响应头返回后正文挂起
async function fetchGithubJson(url, fetchImpl, signal, timeoutPromise) {
  let reader;
  try {
    const response = await Promise.race([
      fetchImpl(url, {
        credentials: "omit",
        redirect: "error",
        signal,
        headers: { Accept: "application/vnd.github+json" },
      }),
      timeoutPromise,
    ]);
    if (!response.ok)
      throw providerError(
        "HTTP_ERROR",
        `GitHub metadata request failed: ${response.status}`
      );
    reader = response.body?.getReader?.();
    if (!reader) {
      return await Promise.race([response.json(), timeoutPromise]);
    }
    let size = 0;
    const chunks = [];
    for (;;) {
      const { value, done } = await Promise.race([
        reader.read(),
        timeoutPromise,
      ]);
      if (done) break;
      size += value.byteLength;
      if (size > MAX_GITHUB_METADATA_BYTES)
        throw providerError(
          "RESOURCE_BUDGET_EXCEEDED",
          "GitHub metadata exceeds 1 MiB."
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
    void reader?.cancel?.().catch(() => {});
    reader?.releaseLock?.();
  }
}

export function parsePackageSource(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw providerError("INVALID_URL", "请输入 GitHub 项目或 HTTPS JSON 地址");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw providerError("INVALID_URL", "安装地址必须为不含凭据的 HTTPS 地址");
  if (
    url.hostname === "github.com" &&
    /^\/[^/]+\/[^/]+\/?$/.test(url.pathname)
  ) {
    if (url.search)
      throw providerError("INVALID_URL", "GitHub 项目地址不能指定分支或参数");
    const [owner, repository] = url.pathname.split("/").filter(Boolean);
    const repo = repository.replace(/\.git$/, "");
    if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo))
      throw providerError("INVALID_URL", "无效 GitHub 项目地址");
    return { kind: "github", repoUrl: `https://github.com/${owner}/${repo}` };
  }
  if (url.hostname === "github.com" && /\/(tree|blob)\//.test(url.pathname))
    throw providerError(
      "INVALID_URL",
      "请输入 GitHub 项目根地址或单文件 Raw JSON 地址"
    );
  return { kind: "json", url: url.href };
}

/**
 * 下载声明式单文件 JSON 插件。
 * GitHub 仓库地址通过元数据 API 解析默认分支不可变 commit SHA，
 * 再拉取该提交下的纯 JSON 声明文件，确保跨设备恢复按原版本还原且不下载 ZIP 归档。
 */
export async function downloadProviderSource(
  input,
  fetchImpl = globalThis.fetch,
  { signal, timeoutMs = 60000, restore = false } = {}
) {
  const source = typeof input === "string" ? parsePackageSource(input) : input;
  if (!source || !["github", "json"].includes(source.kind))
    throw providerError("INVALID_URL", "请重新导入单文件声明式 JSON 插件");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw providerError("INVALID_TIMEOUT", "Invalid download timeout");

  if (source.kind === "json") {
    return downloadProviderPackage(source.url, fetchImpl, {
      signal,
      timeoutMs,
      archiveSha256: source.archiveSha256,
    });
  }

  const canonical = parsePackageSource(source.repoUrl);
  if (canonical.kind !== "github")
    throw providerError("INVALID_URL", "无效 GitHub 项目地址");
  const path = new URL(canonical.repoUrl).pathname;

  if (signal?.aborted)
    throw providerError("REQUEST_CANCELLED", "插件安装已取消");

  const deadline = Date.now() + timeoutMs;
  let commitSha = restore ? source.commitSha : undefined;

  if (!restore) {
    const controller = new AbortController();
    let timer;
    let onAbort;
    let abortError;
    const guardPromise = new Promise((_, reject) => {
      const failWith = (error) => {
        if (!abortError) abortError = error;
        // 先拒绝 guardPromise 再中止 controller，避免底层 transport 在 abort 监听中同步 reject 抢先赢得 Promise.race
        reject(abortError);
        controller.abort(abortError);
      };
      timer = setTimeout(() => {
        failWith(providerError("REQUEST_TIMEOUT", "插件下载超时"));
      }, timeoutMs);
      onAbort = () => {
        failWith(providerError("REQUEST_CANCELLED", "插件安装已取消"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    // 防止在元数据请求早于超时/取消结束时产生未处理拒绝
    guardPromise.catch(() => {});

    try {
      const repo = await fetchGithubJson(
        `${GITHUB_API}${path}`,
        fetchImpl,
        controller.signal,
        guardPromise
      );
      if (repo?.private || !repo?.default_branch)
        throw providerError("INVALID_PACKAGE", "仅支持有默认分支的公开仓库");
      const branch = await fetchGithubJson(
        `${GITHUB_API}${path}/branches/${encodeURIComponent(repo.default_branch)}`,
        fetchImpl,
        controller.signal,
        guardPromise
      );
      commitSha = branch?.commit?.sha;
    } catch (error) {
      if (abortError) throw abortError;
      throw error;
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  if (!/^[0-9a-f]{40}$/.test(commitSha || ""))
    throw providerError("INVALID_PACKAGE", "缺少有效的 GitHub 提交 SHA");

  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) throw providerError("REQUEST_TIMEOUT", "插件下载超时");

  const pack = await downloadProviderPackage(
    `${RAW_GITHUB}${path}/${commitSha}/manifest.json`,
    fetchImpl,
    { signal, timeoutMs: remainingMs }
  );
  return { ...pack, source: { ...canonical, commitSha } };
}

export function checkPackageReplacement(previous, incoming) {
  if (previous.manifest.id !== incoming.manifest.id)
    throw providerError("INVALID_PACKAGE", "更新包的插件 ID 不一致");
  const old = previous.manifest.version.split(".").map(Number);
  const next = incoming.manifest.version.split(".").map(Number);
  const diff =
    next.map((value, index) => value - (old[index] || 0)).find(Boolean) || 0;
  if (diff < 0)
    throw providerError(
      "INVALID_PACKAGE",
      "不能降级插件版本，请先提高 Manifest 版本"
    );
  if (diff === 0) {
    if (
      previous.integrity &&
      incoming.integrity &&
      previous.integrity !== incoming.integrity
    )
      throw providerError(
        "INVALID_PACKAGE",
        "不能覆盖同版本内容，请先提高 Manifest 版本"
      );
    return false;
  }
  return true;
}
