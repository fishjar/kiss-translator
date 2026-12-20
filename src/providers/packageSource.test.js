import { TextDecoder, TextEncoder } from "util";
import {
  downloadProviderSource,
  parsePackageSource,
  checkPackageReplacement,
} from "./packageSource";
import { parseProviderJson } from "./package";

beforeAll(() => {
  global.TextDecoder = TextDecoder;
  global.TextEncoder = TextEncoder;
});

const declarativeManifest = {
  apiVersion: 3,
  id: "source-example",
  name: "Source Example",
  version: "1.0.0",
  permissions: {
    network: ["https://api.example.com"],
    endpointFields: ["baseUrl"],
  },
  sharedSettings: [
    {
      key: "baseUrl",
      label: "Base URL",
      type: "text",
      defaultValue: "https://api.example.com/v1",
    },
    { key: "apiKey", label: "API Key", type: "password", isSecret: true },
  ],
  services: [
    {
      id: "chat",
      implementation: {
        kind: "declarative",
        rules: {
          format: "protocol",
          handlers: {
            chat: {
              protocol: "openai-chat-completions",
              task: "chat",
              request: {
                baseUrl: { $ref: "config.baseUrl" },
                model: "demo-model",
                auth: { type: "bearer", secret: { $secret: "apiKey" } },
              },
            },
          },
        },
      },
      capabilities: { chat: { handler: "chat" } },
    },
  ],
};

function response(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let sent = false;
  return {
    ok: true,
    body: {
      getReader: () => ({
        read: async () =>
          sent
            ? { done: true }
            : ((sent = true), { done: false, value: bytes }),
        cancel: async () => {},
        releaseLock() {},
      }),
    },
  };
}

const COMMIT_SHA = "0123456789abcdef0123456789abcdef01234567";

test("GitHub repository pins commit SHA and downloads immutable raw manifest.json without codeload ZIP", async () => {
  const fetchImpl = jest.fn(async (url) => {
    if (url === "https://api.github.com/repos/owner/repository") {
      return {
        ok: true,
        json: async () => ({ private: false, default_branch: "main" }),
      };
    }
    if (url === "https://api.github.com/repos/owner/repository/branches/main") {
      return {
        ok: true,
        json: async () => ({ commit: { sha: COMMIT_SHA } }),
      };
    }
    return response(declarativeManifest);
  });
  const pack = await downloadProviderSource(
    "https://github.com/owner/repository.git/",
    fetchImpl
  );
  expect(pack.source).toEqual({
    kind: "github",
    repoUrl: "https://github.com/owner/repository",
    commitSha: COMMIT_SHA,
  });
  expect(pack.implementations.chat.format).toBe("protocol");
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
    "https://api.github.com/repos/owner/repository",
    "https://api.github.com/repos/owner/repository/branches/main",
    `https://raw.githubusercontent.com/owner/repository/${COMMIT_SHA}/manifest.json`,
  ]);
  expect(fetchImpl.mock.calls[2][1]).toMatchObject({
    credentials: "omit",
    redirect: "error",
  });

  // 跨设备恢复模式应直接复用已固定的 commitSha，不再查询 GitHub 分支 API
  const restoreFetch = jest.fn(async () => response(declarativeManifest));
  const restored = await downloadProviderSource(pack.source, restoreFetch, {
    restore: true,
  });
  expect(restored.source).toEqual(pack.source);
  expect(restoreFetch.mock.calls.map(([url]) => url)).toEqual([
    `https://raw.githubusercontent.com/owner/repository/${COMMIT_SHA}/manifest.json`,
  ]);
});

test("HTTPS JSON address retains json source and rejects script services", async () => {
  const pack = await downloadProviderSource(
    "https://example.invalid/plugin.json",
    async () => response(declarativeManifest)
  );
  expect(pack.source).toEqual({
    kind: "json",
    url: "https://example.invalid/plugin.json",
  });
  expect(() =>
    parseProviderJson({
      ...declarativeManifest,
      services: [
        {
          id: "chat",
          implementation: { kind: "script", entry: "chat.js" },
          capabilities: { chat: { handler: "chat" } },
        },
      ],
    })
  ).toThrow("declarative");
});

test("parsePackageSource rejects non-https, credentials, and github tree/blob links", () => {
  expect(() => parsePackageSource("http://example.com/a.json")).toThrow();
  expect(() => parsePackageSource("https://u:p@example.com/a.json")).toThrow();
  expect(() =>
    parsePackageSource("https://github.com/owner/repo/blob/main/manifest.json")
  ).toThrow();
  expect(parsePackageSource("https://example.com/a.json")).toEqual({
    kind: "json",
    url: "https://example.com/a.json",
  });
});

test("checkPackageReplacement enforces matching ID and non-decreasing version", () => {
  const prev = { ...parseProviderJson(declarativeManifest), integrity: "h1" };
  const same = { ...parseProviderJson(declarativeManifest), integrity: "h1" };
  const changed = {
    ...parseProviderJson(declarativeManifest),
    integrity: "h2",
  };
  const next = {
    ...parseProviderJson({ ...declarativeManifest, version: "1.1.0" }),
    integrity: "h2",
  };
  const older = parseProviderJson({ ...declarativeManifest, version: "0.9.0" });
  expect(checkPackageReplacement(prev, same)).toBe(false);
  expect(checkPackageReplacement(prev, next)).toBe(true);
  expect(() => checkPackageReplacement(prev, changed)).toThrow();
  expect(() => checkPackageReplacement(prev, older)).toThrow();
});

test("GitHub install timeout covers stalled metadata response body", async () => {
  const fetchImpl = jest.fn(async () => ({
    ok: true,
    body: {
      getReader: () => ({
        read: () => new Promise(() => {}),
        cancel: async () => {},
        releaseLock() {},
      }),
    },
  }));
  await expect(
    downloadProviderSource("https://github.com/owner/repository", fetchImpl, {
      timeoutMs: 15,
    })
  ).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
});

test("GitHub metadata timeout and cancel preserve provider error codes when transport rejects synchronously on abort", async () => {
  const abortingFetch = jest.fn(
    (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        const rejectAbort = () =>
          reject(new DOMException("The operation was aborted.", "AbortError"));
        if (signal?.aborted) {
          rejectAbort();
          return;
        }
        signal?.addEventListener("abort", rejectAbort, { once: true });
      })
  );

  await expect(
    downloadProviderSource(
      "https://github.com/owner/repository",
      abortingFetch,
      {
        timeoutMs: 15,
      }
    )
  ).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });

  const externalController = new AbortController();
  const pending = downloadProviderSource(
    "https://github.com/owner/repository",
    abortingFetch,
    { signal: externalController.signal, timeoutMs: 5000 }
  );
  externalController.abort();
  await expect(pending).rejects.toMatchObject({ code: "REQUEST_CANCELLED" });
});

test("GitHub install shares single deadline across metadata and raw manifest download", async () => {
  const observedTimeouts = [];
  const fetchImpl = jest.fn(async (url, { signal }) => {
    if (url === "https://api.github.com/repos/owner/repository") {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return {
        ok: true,
        json: async () => ({ private: false, default_branch: "main" }),
      };
    }
    if (url === "https://api.github.com/repos/owner/repository/branches/main") {
      return {
        ok: true,
        json: async () => ({ commit: { sha: COMMIT_SHA } }),
      };
    }
    // raw manifest 阶段如果挂起，应在剩余 deadline 内超时，而非重新获得完整 timeoutMs
    const startedAt = Date.now();
    return await new Promise((_resolve, reject) => {
      signal?.addEventListener(
        "abort",
        () => {
          observedTimeouts.push(Date.now() - startedAt);
          reject(new DOMException("The operation was aborted.", "AbortError"));
        },
        { once: true }
      );
    });
  });

  await expect(
    downloadProviderSource("https://github.com/owner/repository", fetchImpl, {
      timeoutMs: 60,
    })
  ).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
  expect(observedTimeouts).toHaveLength(1);
  // 元数据已消耗 >=25ms，raw 下载阶段剩余预算应显著小于完整 timeoutMs
  expect(observedTimeouts[0]).toBeLessThan(60);
});
