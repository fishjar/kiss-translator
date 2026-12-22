import { Blob as NodeBlob } from "buffer";
import { parseProviderJson } from "./package";
import { createServiceInstance } from "./instances";
import { importExecutionResources } from "./resources";
import { createAssetStore } from "./transport";
import { availableServiceIds } from "./lifecycle";

const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString(
  "base64"
);
const dictBase64 = Buffer.from('{"hello":"你好"}').toString("base64");

function doc(changes = {}) {
  return {
    apiVersion: 3,
    id: "resources-test",
    version: "1.0.0",
    name: "Test",
    icon: { data: pngBase64, mimeType: "image/png" },
    resources: {
      dictionary: { data: dictBase64, mimeType: "application/json" },
    },
    services: [
      {
        id: "lookup",
        name: "Lookup",
        implementation: {
          kind: "declarative",
          rules: {
            format: "http",
            handlers: {
              lookup: {
                request: {
                  url: "https://example.invalid",
                  body: { dict: { $ref: "resources.dictionary" } },
                },
                response: {
                  kind: "json",
                  map: { text: { $ref: "response.text" } },
                },
              },
            },
          },
        },
        capabilities: { dictionary: { handler: "lookup" } },
      },
    ],
    ...changes,
  };
}

test("execution resources are independent snapshots; optional icons stay local", async () => {
  const oldBlob = global.Blob;
  global.Blob = NodeBlob;
  try {
    const pack = parseProviderJson(doc());
    const instance = createServiceInstance(
      pack.manifest,
      "lookup",
      pack.implementations.lookup,
      {},
      "old-id",
      pack.resources
    );
    expect(instance.provider.icon).toBeUndefined();
    expect(instance.provider.resources.dictionary).toEqual(
      pack.resources.dictionary
    );
    pack.resources.dictionary.data = btoa("changed");
    const assets = createAssetStore();
    const refs = importExecutionResources(instance.provider.resources, assets);
    expect(await assets.get(refs.dictionary).text()).toBe('{"hello":"你好"}');
    expect(pack.icon.mimeType).toBe("image/png");
  } finally {
    global.Blob = oldBlob;
  }
});

test("package rejects active icons, wrong signatures and oversized execution resources", () => {
  expect(() =>
    parseProviderJson(
      doc({
        icon: {
          data: Buffer.from("<svg/>").toString("base64"),
          mimeType: "image/svg+xml",
        },
      })
    )
  ).toThrow("Icon");
  expect(() =>
    parseProviderJson(
      doc({
        icon: {
          data: Buffer.from("not PNG").toString("base64"),
          mimeType: "image/png",
        },
      })
    )
  ).toThrow("Icon");
  expect(() =>
    parseProviderJson(
      doc({
        resources: {
          dictionary: {
            data: Buffer.alloc(256 * 1024 + 1).toString("base64"),
            mimeType: "application/json",
          },
        },
      })
    )
  ).toThrow("Execution resources");
  expect(() =>
    importExecutionResources(
      { data: { mimeType: "x", data: "a".repeat(400000) } },
      createAssetStore()
    )
  ).toThrow("snapshot");
});

test("disable detection understands serialized storage without cancelling ordinary config changes", () => {
  const setting = {
    transApis: [
      { apiSlug: "active", pluginConfig: { model: "new" } },
      { apiSlug: "disabled", isDisabled: true },
    ],
  };
  expect([...availableServiceIds(JSON.stringify(setting))]).toEqual(["active"]);
  expect([...availableServiceIds(undefined)]).toEqual([]);
  expect(availableServiceIds("malformed")).toBeNull();
});
