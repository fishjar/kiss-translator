import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  inspectBundle,
  checkBudget,
  measureContentScript,
  sha256,
} from "./bundle-audit.mjs";
import { fingerprint, ensureLocalAi } from "./local-ai-cache.mjs";
import { preparePaddleAssets, extractOpenCv, OPENCV_WASM_SHA256 } from "./paddle-assets.mjs";

test("pinned OCR sources preserve WASM bytes and reject unrecognized binary data", async () => {
  const root = await fixture();
  try {
    const result = await preparePaddleAssets(root);
    assert.equal(result.wasmSha256, OPENCV_WASM_SHA256);
    assert.equal(sha256(await fs.readFile(path.join(root, "opencv.wasm"))), OPENCV_WASM_SHA256);
    const cv = await fs.readFile(path.join(root, "opencv.js"), "utf8");
    assert.ok(!cv.includes("AGFzbQ"));
    const ort = await fs.readFile(path.join(root, "src/runtime/ort.ts"), "utf8");
    assert.ok(ort.includes('import("onnxruntime-web")'));
    const ocr = await fs.readFile(path.join(root, "src/pipelines/ocr/core.ts"), "utf8");
    assert.ok(ocr.includes("const detModel = await createDetModel("));
    assert.ok(ocr.includes("const recModel = await createRecModel("));
    assert.ok(ocr.includes("await detModel.dispose()"));
    assert.ok(!ocr.includes("const [detModel, recModel] = await Promise.all("));
    assert.throws(() => extractOpenCv('"data:application/octet-stream;base64,AGFzbQ=="'), /fingerprint/);
    await fs.writeFile(path.join(root, "package.json"), '{"version":"0.4.3"}');
    await assert.rejects(preparePaddleAssets(path.join(root, "output"), root), /0.4.2/);
  } finally { await fs.rm(root, { recursive: true }); }
});

async function fixture() {
  await fs.mkdir("tmp", { recursive: true });
  return fs.mkdtemp(path.resolve("tmp/bundle-test-"));
}

test("audit catches missing imports, workers, weights and duplicate binaries", async () => {
  const root = await fixture();
  try {
    await fs.writeFile(
      path.join(root, "offscreen.js"),
      'import "./missing.js"; new Worker(new URL("./absent.js", import.meta.url));'
    );
    await fs.writeFile(path.join(root, "model.onnx"), "weight");
    await fs.writeFile(path.join(root, "one.wasm"), Buffer.alloc(65536));
    await fs.copyFile(path.join(root, "one.wasm"), path.join(root, "two.wasm"));
    const report = await inspectBundle(root, { runtime: true });
    assert.equal(report.errors.length, 4);
    assert.ok(report.errors.some((e) => e.includes("absent.js")));
  } finally {
    await fs.rm(root, { recursive: true });
  }
});

test("audit catches dormant remote CDN script/WASM references in bundle", async () => {
  const root = await fixture();
  try {
    await fs.writeFile(
      path.join(root, "offscreen.js"),
      'const fallback = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/";'
    );
    const report = await inspectBundle(root, { runtime: true });
    assert.equal(report.errors.length, 1);
    assert.match(
      report.errors[0],
      /Remote CDN reference in bundle: offscreen\.js -> https:\/\/cdn\.jsdelivr\.net\//
    );
  } finally {
    await fs.rm(root, { recursive: true });
  }
});

test("audit resolves relative resources and counts all initial page scripts", async () => {
  const root = await fixture();
  try {
    await fs.mkdir(path.join(root, "local-ai"));
    await fs.writeFile(
      path.join(root, "popup.html"),
      '<script src="/shared.js"></script><script src="/popup.js"></script>'
    );
    await fs.writeFile(path.join(root, "shared.js"), "12345");
    await fs.writeFile(path.join(root, "popup.js"), "123");
    await fs.writeFile(
      path.join(root, "local-ai/worker.js"),
      'import "../shared.js";'
    );
    const report = await inspectBundle(root);
    assert.deepEqual(report.errors, []);
    assert.equal(report.pages["popup.html"].initialScriptBytes, 8);
  } finally {
    await fs.rm(root, { recursive: true });
  }
});

function contentFixture() {
  const files = Object.entries({
    "content.js": 10,
    "shared.js": 5,
    "content.css": 100,
    "lazy.js": 3,
    "other.mjs": 2,
    "popup.js": 50,
    "file-bridge.js": 20,
  }).map(([name, bytes]) => ({ name, bytes }));
  const initial = ["content.js", "shared.js", "shared.js", "content.css"];
  const stats = {
    target: "chrome",
    mode: "production",
    assets: files.map(({ name, bytes }) => ({ name, size: bytes })),
    entrypoints: {
      content: { assets: initial.map((name) => ({ name })) },
    },
    chunks: [
      { runtime: ["content"], initial: true, files: ["content.js"] },
      { runtime: ["content", "popup"], initial: true, files: ["shared.js"] },
      { runtime: ["content"], initial: false, files: ["lazy.js", "shared.js"] },
      // Initial for popup, loaded on demand by content.
      { runtime: ["popup", "content"], initial: true, files: ["other.mjs"] },
      { runtime: ["popup"], initial: true, files: ["popup.js"] },
      { runtime: ["file-bridge"], initial: true, files: ["file-bridge.js"] },
    ],
  };
  return { report: { files, dependencies: { react: "18.2.0" } }, stats };
}

test("content bytes count each emitted script once and separate lazy chunks", () => {
  const { report, stats } = contentFixture();
  assert.deepEqual(measureContentScript(report, stats), {
    target: "chrome",
    mode: "production",
    initialScripts: ["content.js", "shared.js"],
    initialScriptBytes: 15,
    lazyScripts: ["lazy.js", "other.mjs"],
    lazyScriptBytes: 5,
  });
});

test("content deltas report growth, no change and savings without a size limit", () => {
  const { report, stats } = contentFixture();
  for (const previous of [1, 15, 20]) {
    const baseline = {
      dependencies: report.dependencies,
      contentScript: {
        target: "chrome",
        mode: "production",
        initialScriptBytes: previous,
      },
    };
    const result = measureContentScript(report, stats, baseline);
    assert.equal(result.initialScriptBytesDelta, 15 - previous);
  }
});

test("incompatible baselines preserve the current measurement without a delta", () => {
  const { report, stats } = contentFixture();
  const content = measureContentScript(report, stats);
  const baseline = {
    dependencies: report.dependencies,
    contentScript: content,
  };
  for (const incompatible of [
    {},
    { ...baseline, contentScript: { ...content, target: "chrome-lite" } },
    { ...baseline, contentScript: { ...content, mode: "development" } },
    { ...baseline, dependencies: { react: "18.3.0" } },
  ]) {
    const result = measureContentScript(report, stats, incompatible);
    assert.equal(result.initialScriptBytes, 15);
    assert.equal(result.initialScriptBytesDelta, undefined);
    assert.ok(result.comparisonSkipped);
  }
});

test("missing or stale content stats cannot silently produce a partial size", () => {
  const { report, stats } = contentFixture();
  assert.match(
    measureContentScript(report, undefined).unavailable,
    /build:chrome/
  );
  report.files.find((file) => file.name === "shared.js").bytes++;
  assert.match(measureContentScript(report, stats).unavailable, /shared\.js/);
});

test("budget uses the larger of one percent and 256 KiB", () => {
  assert.doesNotThrow(() =>
    checkBudget({ bytes: 110, zipBytes: 110 }, { bytes: 100, zipBytes: 100 })
  );
  assert.throws(() =>
    checkBudget(
      { bytes: 200000000, zipBytes: 100 },
      { bytes: 100000000, zipBytes: 100 }
    )
  );
});

test("content fingerprints, verified cache hits, corrupt cache repair and failed build isolation", async () => {
  const root = await fixture();
  const previous = process.cwd();
  try {
    for (const dir of [
      "src/localAi",
      "src/providers",
      "src/config",
      "src/libs",
      "src/scripts",
      "node_modules/vite",
      "node_modules/typescript",
      "node_modules/onnxruntime-web",
      "node_modules/@paddleocr/paddleocr-js",
    ])
      await fs.mkdir(path.join(root, dir), { recursive: true });
    for (const file of [
      "package.json",
      "pnpm-lock.yaml",
      "vite.config.local-ai.ts",
      "src/localAi/test.ts",
      "src/scripts/build.mjs",
    ])
      await fs.writeFile(path.join(root, file), "aaaa");
    for (const name of [
      "vite",
      "typescript",
      "onnxruntime-web",
      "@paddleocr/paddleocr-js",
    ])
      await fs.writeFile(
        path.join(root, "node_modules", name, "package.json"),
        '{"version":"1.0.0"}'
      );
    const before = await fingerprint(root);
    const file = path.join(root, "src/localAi/test.ts");
    const stat = await fs.stat(file);
    await fs.writeFile(file, "bbbb");
    await fs.utimes(file, stat.atime, stat.mtime);
    assert.notEqual(await fingerprint(root), before);
    const beforeProvider = await fingerprint(root);
    await fs.writeFile(path.join(root, "src/providers/host.js"), "provider-change");
    assert.notEqual(await fingerprint(root), beforeProvider);
    const afterSource = await fingerprint(root);
    await fs.writeFile(path.join(root, "pnpm-lock.yaml"), "bbbb");
    assert.notEqual(await fingerprint(root), afterSource);
    process.chdir(root);
    let count = 0;
    const build = async (stage) => {
      count++;
      await fs.writeFile(path.join(stage, "offscreen.js"), "export {}; ");
    };
    await ensureLocalAi({ build });
    await ensureLocalAi({ build });
    assert.equal(count, 1);
    await fs.writeFile(".local-ai-build/offscreen.js", "broken");
    await ensureLocalAi({ build });
    assert.equal(count, 2);
    await assert.rejects(
      ensureLocalAi({
        force: true,
        build: async () => {
          throw new Error("build failed");
        },
      })
    );
    assert.equal(
      await fs.readFile(".local-ai-build/offscreen.js", "utf8"),
      "export {}; "
    );
    assert.equal((await fs.readdir("tmp")).length, 0);
  } finally {
    process.chdir(previous);
    await fs.rm(root, { recursive: true });
  }
});
