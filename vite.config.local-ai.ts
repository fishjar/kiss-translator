import { defineConfig, type Plugin } from "vite";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { patchOpencvCsp } from "./src/localAi/patchOpencvCsp";
import { paddleBuild, paddleEntry } from "./src/localAi/paddleBuild";

// 剥离 @wllama/wllama 内置的 jsDelivr CDN 兼容运行时地址，确保 MV3 扩展包中完全不存在远程 JS/WASM URL
function stripWllamaCdnCompat(): Plugin {
  return {
    name: "kiss-strip-wllama-cdn-compat",
    transform(code, id) {
      if (!id.replace(/\\/g, "/").includes("@wllama/wllama/")) return null;
      if (!code.includes("cdn.jsdelivr.net")) return null;
      const next = code
        .replace(
          /var WasmCompatFromCDN\s*=\s*\{[\s\S]*?\};/,
          "var WasmCompatFromCDN = null;"
        )
        .replace(/this\.setCompat\("default"\);/g, "this.setCompat(null);");
      if (next.includes("cdn.jsdelivr.net")) {
        throw new Error(
          `stripWllamaCdnCompat: unexpected cdn.jsdelivr.net reference left in ${id}`
        );
      }
      return { code: next, map: null };
    },
  };
}

// 剥离 @huggingface/transformers 内置的 ONNX Runtime jsDelivr CDN 回退，确保 MV3 扩展包仅从本地加载 WASM/MJS
function stripTransformersCdnFallback(): Plugin {
  return {
    name: "kiss-strip-transformers-cdn-fallback",
    transform(code, id) {
      if (!id.replace(/\\/g, "/").includes("@huggingface/transformers/"))
        return null;
      if (!code.includes("cdn.jsdelivr.net")) return null;
      const next = code.replace(
        /if\s*\(\s*(?:\/\/[^\n]*\n\s*)?!\(typeof ServiceWorkerGlobalScope[\s\S]*?!ONNX_ENV\.wasm\.wasmPaths\s*\)\s*\{[\s\S]*?const wasmPathPrefix\s*=\s*`https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{ONNX_ENV\.versions\.web\}\/dist\/`;[\s\S]*?ONNX_ENV\.wasm\.wasmPaths\s*=\s*[\s\S]*?;\s*\}/,
        ""
      );
      if (next.includes("cdn.jsdelivr.net")) {
        throw new Error(
          `stripTransformersCdnFallback: unexpected cdn.jsdelivr.net reference left in ${id}`
        );
      }
      return { code: next, map: null };
    },
  };
}

export default defineConfig({
  publicDir: resolve(__dirname, "src/localAi/assets"),
  resolve: {
    alias: [{ find: /^onnxruntime-web$/, replacement: "onnxruntime-web/webgpu" }],
  },
  plugins: [
    paddleBuild(),
    patchOpencvCsp(),
    stripWllamaCdnCompat(),
    stripTransformersCdnFallback(),
    {
      name: "kiss-module-report",
      writeBundle(options, bundle) {
        const modules = Object.values(bundle)
          .filter((item) => item.type === "chunk")
          .map((item) => ({
            file: item.fileName,
            imports: item.imports,
            dynamicImports: item.dynamicImports,
            modules: Object.entries(item.modules).map(([id, info]) => ({
              id,
              bytes: info.renderedLength,
            })),
          }));
        mkdirSync(options.dir!, { recursive: true });
        writeFileSync(
          resolve(options.dir!, ".modules.json"),
          JSON.stringify(modules, null, 2)
        );
      },
    },
  ],
  worker: {
    format: "es",
    rollupOptions: {
      output: {
        entryFileNames: "local-ai/[name]-[hash].js",
        chunkFileNames: "local-ai/[name]-[hash].js",
        assetFileNames: "local-ai/[name]-[hash][extname]",
      },
    },
  },
  build: {
    commonjsOptions: { include: [/node_modules/, /paddleocr-0\.4\.2[\\/]clipper\.cjs$/] },
    outDir: resolve(__dirname, ".local-ai-build"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 15000,
    rollupOptions: {
      input: {
        offscreen: resolve(__dirname, "src/localAi/offscreen.ts"),
        "ocr-worker": paddleEntry,
        ...Object.fromEntries(
          ["asr", "jev", "llm", "llm-onnx", "tts", "doc"].map((name) => [
            `${name}-worker`,
            resolve(__dirname, `src/localAi/workers/${name}-worker.ts`),
          ])
        ),
      },
      output: {
        format: "es",
        entryFileNames: (chunk) =>
          chunk.name === "offscreen" ? "offscreen.js" : "local-ai/[name].js",
        chunkFileNames: "local-ai/[name]-[hash].js",
        assetFileNames: "local-ai/[name]-[hash][extname]",
      },
    },
  },
});
