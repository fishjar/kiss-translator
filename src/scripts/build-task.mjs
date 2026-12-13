import { argv, quote, $, ProcessOutput, fs, path, chalk } from "zx";
import { ensureLocalAi } from "./local-ai-cache.mjs";
import { copySubtitleSamplesToWeb } from "./subtitle-samples.mjs";
import { generatePrivacyContent } from "./gen-privacy-html.mjs";

// 在 Windows 上使用 cmd.exe，避免 zx 默认使用 WSL bash 导致 node not found
if (process.platform === "win32") {
  $.shell = "cmd.exe";
  $.prefix = "";
  $.quote = quote;
}

// 用法: zx src/scripts/build-task.mjs --target=chrome
const target = argv.target;

if (!target) {
  console.error(
    chalk.red("Error: Please specify a target, e.g., --target=chrome")
  );
  process.exit(1);
}

const buildRoot = "build";
const lite = argv.lite === true;
if (lite && !["chrome", "edge", "firefox"].includes(target)) {
  throw new Error("--lite is supported for Chrome, Edge and Firefox.");
}
const suffix = lite ? "-lite" : "";
const targetDir = path.join(buildRoot, target + suffix);

// 辅助：获取构建目录下的文件路径
const inDest = (file) => path.join(targetDir, file);

console.log(chalk.blue(`\n🚀 Starting build task for: ${chalk.bold(target)}`));

try {
  // 1. 【清理】 清空当前目标的构建目录
  await fs.remove(targetDir);

  // 2. 【构建】 区分普通构建和特殊构建（如 Edge）
  if (target === "edge") {
    // Edge 特殊逻辑：直接复制 Chrome 构建结果
    const chromeDir = path.join(buildRoot, "chrome" + suffix);
    if (!(await fs.pathExists(chromeDir))) {
      throw new Error(
        `Chrome build not found! Run pnpm build:chrome${lite ? " --lite" : ""} first.`
      );
    }
    await fs.copy(chromeDir, targetDir);
    console.log(chalk.green("✅ Copied Chrome build to Edge."));
  } else {
    // 标准 React 构建流程
    const clientEnv =
      target === "web"
        ? "userscript"
        : target === "homepage"
          ? "web"
          : target === "edge-dev"
            ? "chrome"
            : target;

    process.env.BUILD_PATH = `./${targetDir}`;
    process.env.REACT_APP_CLIENT = clientEnv;
    process.env.REACT_APP_LITE = lite ? "true" : "false";
    process.env.REACT_APP_WEB_APP = target === "homepage" ? "homepage" : "";
    process.env.REACT_APP_FILE_BRIDGE_DEV =
      target === "edge-dev" ? "true" : "false";
    process.env.FORCE_COLOR = "1";
    process.env.NODE_OPTIONS = [
      process.env.NODE_OPTIONS,
      "--disable-warning=DEP0176",
    ]
      .filter(Boolean)
      .join(" ");

    if (target === "homepage") {
      await generatePrivacyContent();
    }

    console.log(chalk.gray(`Running react-app-rewired build...`));
    await $({ stdio: "inherit" })`react-app-rewired build`;
  }

  // 3. 【后处理】 文件清理与移动
  console.log(chalk.gray(`Running post-build cleanups...`));

  // -----------------------------------------------------------------------
  // 场景 A: Chrome, Edge, Safari (标准扩展)
  // -----------------------------------------------------------------------
  if (["chrome", "edge", "edge-dev", "safari"].includes(target)) {
    // 1. 清理 HTML
    await fs.remove(inDest("content.html"));
    await fs.remove(inDest("file-translate.html"));

    // 2. 清理多余的 Firefox/Thunderbird manifest
    await fs.remove(inDest("manifest.firefox.json"));
    await fs.remove(inDest("manifest.thunderbird.json"));

    if (target === "safari") {
      const manifestPath = inDest("manifest.json");
      const manifest = await fs.readJson(manifestPath);
      manifest.optional_permissions = (
        manifest.optional_permissions || []
      ).filter((permission) => permission !== "clipboardRead");
      if (manifest.optional_permissions.length === 0) {
        delete manifest.optional_permissions;
      }
      await fs.writeJson(manifestPath, manifest, { spaces: 2 });
    }
  }

  // -----------------------------------------------------------------------
  // 场景 B: Firefox, Thunderbird (需要替换 Manifest)
  // -----------------------------------------------------------------------
  if (["firefox", "thunderbird"].includes(target)) {
    await fs.remove(inDest("content.html"));
    await fs.remove(inDest("file-translate.html"));

    const specificManifest = inDest(`manifest.${target}.json`);
    const finalManifest = inDest("manifest.json");

    if (await fs.pathExists(specificManifest)) {
      await fs.move(specificManifest, finalManifest, { overwrite: true });
    }

    // 清理所有残留的 manifest.*.json
    const files = await fs.readdir(targetDir);
    for (const f of files) {
      if (f.startsWith("manifest.") && f !== "manifest.json") {
        await fs.remove(inDest(f));
      }
    }
  }

  // -----------------------------------------------------------------------
  // 场景 C: Web (Userscript)
  // -----------------------------------------------------------------------
  if (target === "web") {
    // 1. Web 版不需要任何 manifest 文件
    const filesInDir = await fs.readdir(targetDir);
    for (const f of filesInDir) {
      if (f.startsWith("manifest") && f.endsWith(".json")) {
        await fs.remove(inDest(f));
      }
    }

    // 2. 将生成的普通 userscript 复制到 userscript 汇总目录
    const userscriptDir = path.join(buildRoot, "userscript");
    await fs.ensureDir(userscriptDir);

    for (const f of filesInDir) {
      // 重新遍历，因为上面可能删除了文件
      if (f.endsWith(".user.js")) {
        await fs.copy(inDest(f), path.join(userscriptDir, f));
      }
    }

    // 油猴分发副本（userscript.zip）没有扩展商店的许可页兜底：随包携带
    // 图标许可文本，保证 Lucide ISC / Feather MIT 声明在分发件内可达。
    const licenseSource = inDest("icons-license.txt");
    if (!(await fs.pathExists(licenseSource))) {
      throw new Error(
        "icons-license.txt is missing from the build output; the userscript.zip distribution must carry the Lucide ISC / Feather MIT license text."
      );
    }
    await fs.copy(licenseSource, path.join(userscriptDir, "icons-license.txt"));

    // 字幕测试样本只随 GitHub Pages Web 产物发布，不进入任何插件压缩包。
    await copySubtitleSamplesToWeb(targetDir);

    const { version } = await fs.readJson("package.json");
    await fs.writeFile(inDest("version.txt"), version);
    // 保留旧油猴的更新检查地址，两个文件使用同一发布版本。
    await fs.writeFile(inDest("userscript-version.txt"), version);
    console.log(
      chalk.green(`Version file generated: ${inDest("version.txt")}`)
    );
  }

  if (!lite && ["chrome", "edge-dev", "firefox"].includes(target)) {
    const runtimeDir = await ensureLocalAi({
      force:
        Boolean(argv["rebuild-local-ai"]) ||
        Boolean(process.env.REBUILD_LOCAL_AI),
    });

    for (const entry of await fs.readdir(runtimeDir)) {
      if (entry.startsWith(".")) continue;
      await fs.copy(path.join(runtimeDir, entry), inDest(entry), {
        overwrite: true,
      });
    }
    const runtimeHtml =
      '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="/offscreen.js"></script></body></html>';
    await fs.writeFile(inDest("offscreen.html"), runtimeHtml);
    if (target === "firefox") {
      await fs.writeFile(
        inDest("local-ai-background.html"),
        runtimeHtml.replace(
          "</body>",
          '<script src="/background.js"></script></body>'
        )
      );
    }
  }

  if (["chrome", "edge-dev", "firefox"].includes(target)) {
    const manifest = await fs.readJson(inDest("manifest.json"));
    if (lite) {
      if (target === "firefox") {
        manifest.background = { scripts: ["background.js"] };
      }
      for (const locale of await fs.readdir(inDest("_locales"))) {
        const messagesPath = inDest(
          path.join("_locales", locale, "messages.json")
        );
        const messages = await fs.readJson(messagesPath);
        messages.app_name.message += " Lite";
        await fs.writeJson(messagesPath, messages, { spaces: 2 });
      }
    }
    const pages = process.env.REACT_APP_FILE_TRANSLATE_URL
      ? [process.env.REACT_APP_FILE_TRANSLATE_URL]
      : await fs.readJson("src/config/fileTranslationSites.json");
    const matches = pages.map((url) => {
      const page = new URL(url);
      return `${page.origin}${page.pathname}*`;
    });
    // Firefox 的匹配模式不支持端口，带端口的模式永远不会命中；
    // 端口限制仍由 isFileBridgePage 在脚本内校验。
    const localPort = target === "firefox" ? "" : ":3000";
    matches.push(
      `http://localhost${localPort}/file-translate.html*`,
      `http://127.0.0.1${localPort}/file-translate.html*`
    );
    manifest.content_scripts.push({
      js: ["file-bridge.js"],
      matches,
      all_frames: false,
      run_at: "document_start",
    });
    await fs.writeJson(inDest("manifest.json"), manifest, { spaces: 2 });
  }

  if (target === "homepage") {
    for (const name of [
      "manifest.json",
      "manifest.firefox.json",
      "manifest.thunderbird.json",
      "content.html",
      "_locales",
      "api",
    ])
      await fs.remove(inDest(name));
    await fs.copy(inDest("index.html"), inDest("privacy.html"));
  }
  if (target === "web") {
    await $({
      stdio: "inherit",
    })`node src/scripts/build-task.mjs --target=homepage`;
    const homepageDir = path.join(buildRoot, "homepage");
    for (const name of [
      "index.html",
      "file-translate.html",
      "privacy.html",
      "404.html",
      "robots.txt",
      "sitemap.xml",
      "assets",
      "images",
    ]) {
      if (await fs.pathExists(path.join(homepageDir, name)))
        await fs.copy(path.join(homepageDir, name), inDest(name));
    }
    for (const name of ["main.js", "content.html"])
      await fs.remove(inDest(name));
    const manifest = await fs.readJson(inDest("asset-manifest.json"));
    const homepageManifest = await fs.readJson(
      path.join(homepageDir, "asset-manifest.json")
    );
    await fs.writeJson(
      inDest("asset-manifest.json"),
      {
        ...manifest,
        files: { ...manifest.files, ...homepageManifest.files },
        entrypoints: homepageManifest.entrypoints,
      },
      { spaces: 2 }
    );
  }

  console.log(
    chalk.green(`✅ Build task for [${target}] completed successfully!`)
  );
} catch (err) {
  console.error(chalk.red(`\n❌ Build failed for ${target}:`));
  if (!(err instanceof ProcessOutput)) {
    console.error(err);
  }
  process.exit(1);
}
