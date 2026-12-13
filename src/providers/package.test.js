import { parseProviderJson } from "./package";
import { packageServiceCatalog } from "./packageCatalog";

function declarativeDoc(changes = {}) {
  return {
    apiVersion: 3,
    id: "example-pack",
    name: "example",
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
        name: "Chat",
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
                  model: "demo",
                  auth: { type: "bearer", secret: { $secret: "apiKey" } },
                },
              },
            },
          },
        },
        capabilities: { chat: { handler: "chat" } },
      },
    ],
    ...changes,
  };
}

test("parseProviderJson validates optional free tiers and declarative rules", () => {
  for (const value of [
    "free",
    "quota-limited",
    "some-models",
    "time-limited",
  ]) {
    expect(
      parseProviderJson(declarativeDoc({ freeTier: value })).manifest.freeTier
    ).toBe(value);
  }
  for (const value of [true, "constructor", 1, null, []]) {
    expect(() =>
      parseProviderJson(declarativeDoc({ freeTier: value }))
    ).toThrow();
  }
  const parsed = parseProviderJson(declarativeDoc());
  expect(parsed.implementations.chat.format).toBe("protocol");
  expect(parsed.manifest.services[0].implementation.rules).toBeUndefined();
  expect(packageServiceCatalog(parsed.manifest)).toHaveLength(1);
});

test("parseProviderJson refuses script, native, and missing inline rules", () => {
  expect(() =>
    parseProviderJson(
      declarativeDoc({
        services: [
          {
            id: "chat",
            implementation: { kind: "script", entry: "chat.js" },
            capabilities: { chat: { handler: "chat" } },
          },
        ],
      })
    )
  ).toThrow("declarative");
  expect(() =>
    parseProviderJson(
      declarativeDoc({
        services: [
          {
            id: "native",
            implementation: { kind: "native", entry: "chat" },
            capabilities: { chat: { handler: "chat" } },
          },
        ],
      })
    )
  ).toThrow("declarative");
  expect(() =>
    parseProviderJson(
      declarativeDoc({
        services: [
          {
            id: "missing-rules",
            implementation: { kind: "declarative" },
            capabilities: { chat: { handler: "chat" } },
          },
        ],
      })
    )
  ).toThrow("declarative");
});
