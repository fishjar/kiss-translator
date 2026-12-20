import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const defaultOutput = path.join(
  rootDir,
  "src/homepage/privacyContent.generated.json"
);

/**
 * 将 Markdown 原文渲染为 HTML，并移除文档顶部用于 GitHub 互相跳转的语言切换行。
 */
async function renderMarkdown(markdown) {
  const cleaned = markdown
    .replace(/^\[(简体中文|English)\]\(PRIVACY(?:\.zh-CN)?\.md\)\s*$/gm, "")
    .trim();
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeStringify)
    .process(cleaned);
  return String(file);
}

/**
 * 由仓库根目录 PRIVACY.md 与 PRIVACY.zh-CN.md 同源生成供 homepage 共用模块渲染的 JSON 数据。
 */
export async function generatePrivacyContent(outputPath = defaultOutput) {
  const enMd = fs.readFileSync(path.join(rootDir, "PRIVACY.md"), "utf8");
  const zhMd = fs.readFileSync(path.join(rootDir, "PRIVACY.zh-CN.md"), "utf8");
  const [en, zh] = await Promise.all([
    renderMarkdown(enMd),
    renderMarkdown(zhMd),
  ]);
  const payload = JSON.stringify({ en, zh }, null, 2) + "\n";
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, payload, "utf8");
  return outputPath;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const target = process.argv[2] ? path.resolve(process.argv[2]) : defaultOutput;
  generatePrivacyContent(target)
    .then((out) => console.log(`Generated ${out}`))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
