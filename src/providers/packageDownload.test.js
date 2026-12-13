import { TextDecoder, TextEncoder } from "util";
import { downloadProviderPackage } from "./package";

const target = "https://example.invalid/plugin.json";

beforeAll(() => {
  global.TextDecoder = TextDecoder;
  global.TextEncoder = TextEncoder;
});
const never = () => new Promise(() => {});
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
function response(read) {
  const reader = {
    read: jest.fn(read),
    cancel: jest.fn(async () => {}),
    releaseLock: jest.fn(),
  };
  return { reader, response: { ok: true, body: { getReader: () => reader } } };
}
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("download deadline covers headers even if a transport ignores abort", async () => {
  const fetchImpl = jest.fn(never);
  const result = downloadProviderPackage(target, fetchImpl, { timeoutMs: 50 });
  await Promise.all([
    expect(result).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" }),
    Promise.resolve().then(() => jest.advanceTimersByTime(50)),
  ]);
  expect(fetchImpl.mock.calls[0][1]).toMatchObject({
    credentials: "omit",
    redirect: "error",
  });
  expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true);
  expect(jest.getTimerCount()).toBe(0);
});

test("cancel a stalled body and release the reader without waiting for its transport", async () => {
  const transport = response(never);
  const controller = new AbortController();
  const result = downloadProviderPackage(
    target,
    async () => transport.response,
    { signal: controller.signal }
  );
  await Promise.all([
    expect(result).rejects.toMatchObject({ code: "REQUEST_CANCELLED" }),
    (async () => {
      await flush();
      expect(transport.reader.read).toHaveBeenCalledTimes(1);
      controller.abort();
    })(),
  ]);
  expect(transport.reader.cancel).toHaveBeenCalledTimes(1);
  expect(transport.reader.releaseLock).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test("already cancelled downloads never send a request; body size limit releases the reader", async () => {
  const controller = new AbortController();
  controller.abort();
  const fetchImpl = jest.fn();
  await expect(
    downloadProviderPackage(target, fetchImpl, { signal: controller.signal })
  ).rejects.toMatchObject({ code: "REQUEST_CANCELLED" });
  expect(fetchImpl).not.toHaveBeenCalled();
  const transport = response(async () => ({
    value: new Uint8Array(5 * 1024 * 1024 + 1),
    done: false,
  }));
  await expect(
    downloadProviderPackage(target, async () => transport.response)
  ).rejects.toMatchObject({ code: "PACKAGE_TOO_LARGE" });
  expect(transport.reader.releaseLock).toHaveBeenCalledTimes(1);
});

test("successful download still validates the package and preserves its source index", async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      apiVersion: 3,
      id: "download-test",
      name: "test",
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
                  },
                },
              },
            },
          },
          capabilities: { chat: { handler: "chat" } },
        },
      ],
    })
  );
  let sent = false;
  const transport = response(async () =>
    sent ? { done: true } : ((sent = true), { done: false, value: bytes })
  );
  const pack = await downloadProviderPackage(
    target,
    async () => transport.response
  );
  expect(pack.manifest.id).toBe("download-test");
  expect(pack.source).toEqual({ kind: "json", url: target });
  expect(transport.reader.releaseLock).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

function createSyntheticManifestBytes() {
  return new TextEncoder().encode(
    JSON.stringify({
      apiVersion: 3,
      id: "release-asset-demo",
      name: "Release Asset Demo",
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
                  },
                },
              },
            },
          },
          capabilities: { chat: { handler: "chat" } },
        },
      ],
    })
  );
}

test("GitHub release download URLs follow trusted asset redirects while preserving source URL", async () => {
  const bytes = createSyntheticManifestBytes();
  const urls = [
    "https://github.com/fishjar/kiss-translator-plugins/releases/download/deepseek-v1.0.0/deepseek-1.0.0.json",
    "https://github.com/fishjar/kiss-translator-plugins-openai-demo/releases/latest/download/openai-compatible-demo-2.0.0.json",
  ];
  for (const releaseUrl of urls) {
    let sent = false;
    const transport = response(async () =>
      sent ? { done: true } : ((sent = true), { done: false, value: bytes })
    );
    const fetchImpl = jest.fn(async () => ({
      ...transport.response,
      redirected: true,
      url: "https://release-assets.githubusercontent.com/github-production-release-asset/12345/demo.json",
    }));
    const pack = await downloadProviderPackage(releaseUrl, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      releaseUrl,
      expect.objectContaining({
        credentials: "omit",
        redirect: "follow",
      })
    );
    expect(pack.manifest.id).toBe("release-asset-demo");
    expect(pack.source).toEqual({ kind: "json", url: releaseUrl });
  }
});

test("GitHub release download URLs reject untrusted or non-HTTPS redirect destinations", async () => {
  const releaseUrl =
    "https://github.com/fishjar/kiss-translator-plugins/releases/download/demo-v1.0.0/demo-1.0.0.json";
  const badResponses = [
    {
      ok: true,
      redirected: true,
      url: "https://example.invalid/demo.json",
    },
    {
      ok: true,
      redirected: true,
      url: "http://release-assets.githubusercontent.com/demo.json",
    },
    {
      ok: true,
      redirected: true,
      url: "https://user:pass@release-assets.githubusercontent.com/demo.json",
    },
    {
      ok: true,
      redirected: true,
      url: "",
    },
  ];
  for (const badResponse of badResponses) {
    await expect(
      downloadProviderPackage(releaseUrl, async () => badResponse)
    ).rejects.toMatchObject({ code: "INVALID_URL" });
  }
});
