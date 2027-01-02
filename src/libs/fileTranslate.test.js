/* eslint-disable testing-library/render-result-naming-convention */
import {
  translateFileText,
  translateTxt,
  generateStandaloneHtml,
  escapeHtmlText,
  splitMarkdownBlocks,
  translateMarkdown,
  maskCodeAndMathBlocks,
  unmaskCodeAndMathBlocks,
  renderInlineHtml,
  synthesizeTranslatedImage,
  layoutImageText,
} from "./fileTranslate";
import { apiTranslate } from "../apis";
import { renderTranslatedCanvas } from "./imageTranslate/synthesize";

jest.mock("../fileTranslation/client", () =>
  jest.requireActual("./fileTranslationService")
);
jest.mock("../apis", () => ({ apiTranslate: jest.fn() }));
jest.mock("webextension-polyfill", () => ({}));

test("image synthesis restores excluded polygons after drawing neighboring translated text", async () => {
  const originalBitmap = globalThis.createImageBitmap;
  const image = { width: 100, height: 100, close: jest.fn() };
  globalThis.createImageBitmap = jest.fn(async () => image);
  const operations = [];
  const context = {
    drawImage: jest.fn((source) => operations.push(["draw", source])),
    canvas: image,
    putImageData: jest.fn(() => operations.push(["mask"])),
    fillText: jest.fn(() => operations.push(["text"])),
    clearRect: jest.fn(),
    getImageData: (x, y, width, height) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4).fill(255),
    }),
    measureText: () => ({ width: 10 }),
    save: jest.fn(),
    beginPath: jest.fn(),
    moveTo: jest.fn(),
    lineTo: jest.fn(),
    closePath: jest.fn(),
    clip: jest.fn(() => operations.push(["clip"])),
    restore: jest.fn(),
  };
  const createElement = document.createElement.bind(document);
  const canvases = [];
  const create = jest
    .spyOn(document, "createElement")
    .mockImplementation((tag) => {
      const element = createElement(tag);
      if (tag === "canvas") {
        canvases.push(element);
        element.getContext = () => context;
        element.toBlob = (callback) =>
          callback(new Blob(["png"], { type: "image/png" }));
      }
      return element;
    });
  const poly = [
    [10, 10],
    [30, 10],
    [30, 30],
    [10, 30],
  ];
  const excluded = [
    [25, 10],
    [40, 10],
    [40, 30],
    [25, 30],
  ];
  // 识别失败的行与禁用分区有交集，两者的顶点顺序相反。
  const failed = Object.freeze([
    [20, 15],
    [20, 25],
    [30, 25],
    [30, 15],
  ]);
  try {
    const result = await synthesizeTranslatedImage(
      new Blob(["image"]),
      [{ source: "selected", target: "translated", poly }],
      {
        preservePolygons: [excluded, failed],
      }
    );
    expect(result.type).toBe("image/png");
    expect(canvases).toHaveLength(1);
    expect(operations.map(([operation]) => operation)).toEqual([
      "draw",
      "mask",
      "text",
      "clip",
      "draw",
    ]);
    expect(context.moveTo.mock.calls).toEqual([
      [25, 10],
      [20, 15],
    ]);
    expect(context.lineTo.mock.calls).toEqual([
      [40, 10],
      [40, 30],
      [25, 30],
      [30, 15],
      [30, 25],
      [20, 25],
    ]);
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 100, 100);
    expect(context.drawImage).toHaveBeenLastCalledWith(image, 0, 0, 100, 100);
    expect(canvases[0].width).toBe(0);
    expect(context.restore).toHaveBeenCalledTimes(1);
    expect(image.close).toHaveBeenCalledTimes(1);
  } finally {
    create.mockRestore();
    globalThis.createImageBitmap = originalBitmap;
  }
});

test("returns no preview and releases the canvas when no OCR box can be drawn", async () => {
  const originalBitmap = globalThis.createImageBitmap;
  const image = { width: 100, height: 80, close: jest.fn() };
  globalThis.createImageBitmap = jest.fn(async () => image);
  const context = { drawImage: jest.fn(), getImageData: jest.fn() };
  const getContext = jest
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(context);
  try {
    const preview = await renderTranslatedCanvas(new Blob(["image"]), [
      {
        target: "outside",
        poly: [
          [120, 10],
          [150, 10],
          [150, 40],
          [120, 40],
        ],
      },
      {
        target: "too small",
        poly: [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
      },
    ]);
    expect(preview).toBeNull();
    expect(context.getImageData).not.toHaveBeenCalled();
    expect(getContext.mock.instances[0].width).toBe(0);
    expect(image.close).toHaveBeenCalledTimes(1);
  } finally {
    getContext.mockRestore();
    globalThis.createImageBitmap = originalBitmap;
  }
});

test.each(["putImageData", "fillText"])(
  "cancelling after the first %s skips remaining work and frees the canvas",
  async (stage) => {
    const originalBitmap = globalThis.createImageBitmap;
    const image = { width: 100, height: 80, close: jest.fn() };
    globalThis.createImageBitmap = jest.fn(async () => image);
    const controller = new AbortController();
    let elapsed = 0;
    const clock = jest
      .spyOn(performance, "now")
      .mockImplementation(() => elapsed);
    const context = {
      canvas: image,
      drawImage: jest.fn(),
      getImageData: (x, y, width, height) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4).fill(255),
      }),
      putImageData: jest.fn(),
      measureText: () => ({ width: 10 }),
      fillText: jest.fn(),
    };
    // 模拟一次耗时绘制，取消消息需等主线程让出后才能执行。
    context[stage].mockImplementationOnce(() => {
      elapsed = 50;
      setTimeout(() => controller.abort(), 0);
    });
    const getContext = jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(context);
    const row = {
      target: "text",
      poly: [
        [1, 1],
        [90, 1],
        [90, 30],
        [1, 30],
      ],
    };
    try {
      const preview = await renderTranslatedCanvas(
        new Blob(["image"]),
        [row, row],
        {
          signal: controller.signal,
        }
      );
      expect(preview).toBeNull();
      expect(controller.signal.aborted).toBe(true);
      expect(context[stage]).toHaveBeenCalledTimes(1);
      expect(getContext.mock.instances[0].width).toBe(0);
      expect(image.close).toHaveBeenCalledTimes(1);
    } finally {
      getContext.mockRestore();
      clock.mockRestore();
      globalThis.createImageBitmap = originalBitmap;
    }
  }
);

describe("layoutImageText", () => {
  // Monospace stand-in: every character is half the font size wide.
  const measure = (text, fontSize) => text.length * fontSize * 0.5;

  test("wraps a paragraph on spaces at a larger font than a single squeezed line", () => {
    const text =
      "The meeting has been moved to next Monday, so please update your calendars accordingly.";
    const boxW = 300;
    const boxH = 160;
    const layout = layoutImageText(text, boxW, boxH, measure);

    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines.join(" ")).toBe(text);
    layout.lines.forEach((line) =>
      expect(measure(line, layout.fontSize)).toBeLessThanOrEqual(boxW)
    );
    expect(layout.lines.length * layout.fontSize * 1.2).toBeLessThanOrEqual(
      boxH
    );
    // One squeezed line would need fontSize <= boxW / (0.5 * text.length) ≈ 6.9px.
    expect(layout.fontSize).toBeGreaterThan(boxW / (0.5 * text.length));
  });

  test("breaks CJK text between characters and keeps hard line breaks", () => {
    const layout = layoutImageText(
      "会议已更改为下周一请更新日历\n谢谢",
      100,
      200,
      measure
    );

    expect(layout.lines.length).toBeGreaterThan(2);
    expect(layout.lines.at(-1)).toBe("谢谢");
    expect(layout.lines.slice(0, -1).join("")).toBe(
      "会议已更改为下周一请更新日历"
    );
    layout.lines.forEach((line) =>
      expect(measure(line, layout.fontSize)).toBeLessThanOrEqual(100)
    );
  });

  const OPENERS = "「『（【〔〈《｛〝“‘([{";
  const CLOSERS = "、。，．！？：；）」』】〕〉》｝〟”’.,!?:;)]}";
  const expectKinsoku = (text, boxW, boxH = 400) => {
    const layout = layoutImageText(text, boxW, boxH, measure);
    expect(layout.lines.join("").replace(/\s/g, "")).toBe(
      text.replace(/\s/g, "")
    );
    layout.lines.forEach((line) => {
      expect(CLOSERS).not.toContain([...line][0]);
      expect(OPENERS).not.toContain([...line].at(-1));
    });
  };

  test("never starts a line with closing punctuation or ends one with an opening bracket", () => {
    for (let boxW = 40; boxW <= 200; boxW += 5)
      expectKinsoku(
        "自分は「年上」の女です。正直、若い子を想定してませんか？はい、そうです。",
        boxW
      );
  });

  test("keeps curly quotes attached to the quoted CJK text", () => {
    for (let boxW = 40; boxW <= 120; boxW += 5)
      expectKinsoku("他说“你好”然后走了，‘再见’。", boxW);
  });

  test("keeps full-width brackets attached to Latin words and digits", () => {
    for (let boxW = 40; boxW <= 200; boxW += 5)
      expectKinsoku("【Notice】（123）と（Hello world）です", boxW);
  });

  test("keeps punctuation attached when a word is split to fit the box", () => {
    for (let boxW = 30; boxW <= 80; boxW += 5)
      expectKinsoku("【Internationalization】", boxW, 600);
  });

  test("prefers a smaller font over splitting words that fit on their own", () => {
    expect(layoutImageText("I don’t know", 40, 200, measure).lines).toEqual([
      "I",
      "don’t",
      "know",
    ]);
  });

  test("collapses blank lines between paragraphs into a single line break", () => {
    expect(
      layoutImageText("第一段\n\n第二段", 100, 150, measure).lines
    ).toEqual(["第一段", "第二段"]);
  });

  test("keeps a short line-box translation on one line at the line-height font", () => {
    expect(layoutImageText("Observation", 300, 40, measure)).toEqual({
      fontSize: Math.round(40 * 0.72),
      lines: ["Observation"],
    });
  });

  test("preserves title hierarchy at double resolution without enlarging narrow screenshots", () => {
    const size = (height, edge) =>
      layoutImageText("标题", 800, height, measure, edge).fontSize;
    expect(size(150, 1280)).toBe(size(75, 640) * 2);
    expect(size(140, 1280)).toBeGreaterThan(size(96, 1280));
    expect(size(140, 360)).toBe(64);
    expect(size(1000, 8000)).toBe(256);
  });

  test("splits a word wider than the box instead of overflowing it", () => {
    const layout = layoutImageText("Internationalization", 60, 200, measure);

    expect(layout.lines.join("")).toBe("Internationalization");
    layout.lines.forEach((line) =>
      expect(measure(line, layout.fontSize)).toBeLessThanOrEqual(60)
    );
  });

  test("returns null when nothing fits at the minimum font size", () => {
    expect(
      layoutImageText("Too long for this tiny box", 20, 8, measure)
    ).toBeNull();
  });
});

const setting = {
  transApis: [
    {
      apiSlug: "primary",
      apiType: "Microsoft",
      apiName: "Primary",
      sourceType: "network",
      enabledCapabilities: ["translate"],
    },
    {
      apiSlug: "backup",
      apiType: "Microsoft",
      apiName: "Backup",
      sourceType: "network",
      enabledCapabilities: ["translate"],
    },
  ],
  prompts: [],
  subtitleSetting: {},
};
const scene = {
  apiSlug: "primary",
  apiSlugs: ["backup"],
  fromLang: "auto",
  toLang: "zh-CN",
};

beforeEach(() => apiTranslate.mockReset());

test("preserves TXT line endings, blank lines and order with the selected service", async () => {
  apiTranslate.mockImplementation(async ({ text, apiSetting }) => {
    return { trText: `译:${text}` };
  });
  const result = await translateTxt("first\r\n\r\nsecond\n", scene, setting);
  expect(result.text).toBe("译:first\r\n\r\n译:second\n");
  expect(result.comparisons).toEqual([
    { source: "first", target: "译:first" },
    { source: "second", target: "译:second" },
  ]);
  expect(
    apiTranslate.mock.calls.map(([args]) => args.apiSetting.apiSlug)
  ).toEqual(["primary", "primary"]);
});

test("cancellation suppresses outstanding line results", async () => {
  const abort = new AbortController();
  apiTranslate.mockImplementation(async () => ({ trText: "translated" }));
  await expect(
    translateTxt("one\ntwo", scene, setting, abort.signal, () => abort.abort())
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(apiTranslate).toHaveBeenCalledTimes(2);
});

test("a failed selected local service never calls the leftover network fallback", async () => {
  apiTranslate.mockImplementation(async ({ apiSetting }) => {
    if (apiSetting.sourceType === "local") throw new Error("device lost");
    return { trText: "network output" };
  });
  const localScene = { ...scene, apiSlug: "local", apiSlugs: ["backup"] };
  const localSetting = {
    ...setting,
    transApis: [
      {
        apiSlug: "local",
        apiType: "LocalAI",
        sourceType: "local",
        modelRef: "hy-mt2-1.8b",
        enabledCapabilities: ["translate"],
      },
      ...setting.transApis,
    ],
  };
  const local = {
    installedModels: new Set(["hy-mt2-1.8b"]),
    translate: jest.fn().mockRejectedValue(new Error("device lost")),
  };
  await expect(
    translateFileText("source", localScene, localSetting, undefined, local)
  ).rejects.toThrow("device lost");
  expect(local.translate).not.toHaveBeenCalled();
  expect(apiTranslate).toHaveBeenCalledTimes(1);
  expect(apiTranslate.mock.calls[0][0]).toMatchObject({
    apiSetting: {
      modelRef: "hy-mt2-1.8b",
      apiType: "LocalAI",
      nobatchUserPrompt: expect.any(String),
    },
  });
});

describe("Markdown file translation", () => {
  const {
    maskInlineElements,
    unmaskInlineElements,
    maskCodeAndMathBlocks,
    unmaskCodeAndMathBlocks,
    splitMarkdownBlocks,
    renderMarkdownBlocksToHtml,
    translateMarkdown,
  } = require("./fileTranslate");

  test("restores masked code and math blocks containing $$ literally", () => {
    const md = "Intro\n\n$$\nE=mc^2\n$$\n\n```sh\necho $$\n```\n";
    const { masked, masks } = maskCodeAndMathBlocks(md);
    expect(masked).not.toContain("$$");
    expect(unmaskCodeAndMathBlocks(masked, masks)).toBe(md);
  });

  test("restores masked inline code containing $$ and $' literally", () => {
    const raw = "Run `kill -9 $$` and `$'x` now";
    const { masked, masks } = maskInlineElements(raw);
    expect(masked).not.toContain("$");
    expect(unmaskInlineElements(masked, masks)).toBe(raw);
  });

  test("masks and unmasks inline code, math, and links preserving URLs", () => {
    const raw =
      "Use `npm install` and $x = y^2$ with [Guide](https://example.com) and ![Logo](https://img.png)";
    const { masked, masks } = maskInlineElements(raw);
    expect(masked).not.toContain("`npm install`");
    expect(masked).not.toContain("$x = y^2$");
    expect(masked).not.toContain("https://example.com");
    expect(masked).toContain("[Guide]");
    expect(masks.length).toBe(4);

    const simulatedTranslated = masked
      .replace("Use", "使用")
      .replace("Guide", "指南")
      .replace("with", "配合");
    const restored = unmaskInlineElements(simulatedTranslated, masks);
    expect(restored).toBe(
      "使用 `npm install` and $x = y^2$ 配合 [指南](https://example.com) and ![Logo](https://img.png)"
    );
  });

  test("keeps both addresses of an image inside a link", () => {
    const badge =
      "[![Build](https://ci.example/badge.svg)](https://ci.example)";
    const titled =
      '[![npm](https://img.example/npm.svg "npm")](https://npm.example "Package")';
    const twoImages =
      "[![a](https://img.example/a.png) ![b](https://img.example/b.png)](https://example.com)";
    for (const raw of [
      badge,
      titled,
      twoImages,
      `${badge} ${titled}\n${badge} and [Docs](https://docs.example)`,
    ]) {
      const { masked, masks } = maskInlineElements(raw);
      expect(masked).not.toContain("https://");
      expect(unmaskInlineElements(masked, masks)).toBe(raw);
    }
    expect(maskInlineElements(badge).masked).toBe(
      "[![Build](__KTIMGURL_0__)](__KTURL_1__)"
    );
  });

  test("restores placeholders nested inside an HTML comment or a link address", () => {
    for (const raw of [
      "<!-- generated by `make docs`, see [Guide](https://example.com) -->",
      "[a](https://example.com/$foo) [b](https://example.com/$bar)",
    ]) {
      const { masked, masks } = maskInlineElements(raw);
      expect(masked).not.toContain("https://example.com");
      expect(unmaskInlineElements(masked, masks)).toBe(raw);
    }
  });

  test("repairs links and images when the service changes their punctuation", () => {
    const raw =
      '[![Build](https://ci.example/badge.svg)](https://ci.example) Read the [guide](https://docs.example "Docs")! ![Logo](https://img.example/a.png)';
    const { masked, masks } = maskInlineElements(raw);
    const fullWidth = masked.replaceAll("](", "] （").replaceAll(")", "）");
    const spaced = masked.replaceAll("![", "! [");
    expect(unmaskInlineElements(fullWidth, masks)).toBe(raw);
    expect(unmaskInlineElements(spaced, masks)).toBe(raw);
  });

  test("keeps an exclamation mark before a linked image and brackets in the text", () => {
    for (const raw of [
      "Thanks! [![Star](https://img.example/star.svg)](https://example.com)",
      "点击[这里]（说明）查看 [文档](https://example.com)（英文）",
    ]) {
      const { masked, masks } = maskInlineElements(raw);
      expect(unmaskInlineElements(masked, masks)).toBe(raw);
    }
  });

  test("translates a paragraph with badges without touching their addresses", async () => {
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: text
        .replace("Build", "构建")
        .replace("Fast parser", "快速解析器"),
    }));
    const { translateMarkdown } = require("./fileTranslate");
    const md =
      "[![Build](https://ci.example/badge.svg)](https://ci.example)\nFast parser";
    const result = await translateMarkdown(md, scene, setting);

    expect(apiTranslate.mock.calls[0][0].text).not.toContain("https://");
    expect(result.translatedMd).toBe(
      "[![构建](https://ci.example/badge.svg)](https://ci.example)\n快速解析器"
    );
    expect(result.translatedHtml).toMatch(
      /<a href="https:\/\/ci\.example"[^>]*><img src="https:\/\/ci\.example\/badge\.svg" alt="构建"/
    );
    expect(result.translatedHtml).not.toContain("__KT");
  });

  test("splits markdown into blocks and protects code fences and math blocks", () => {
    const md = `# Title\n\n\`\`\`javascript\nconsole.log("hello");\n\`\`\`\n\n$$E=mc^2$$\n\n- List item 1\n- List item 2\n\n> Quote block`;
    const blocks = splitMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "blank",
      "code",
      "blank",
      "math",
      "blank",
      "list_item",
      "list_item",
      "blank",
      "blockquote",
    ]);
    const codeBlock = blocks.find((b) => b.type === "code");
    expect(codeBlock.translatable).toBe(false);
    expect(codeBlock.raw).toContain('console.log("hello");');
  });

  test.each([
    [
      "a fence in a quote",
      "> Run it\n> ```js\n> run('a');\n>\n> run('b');\n> ```\n> Done",
      ["Run it", "Done"],
      "run('a');\n\nrun('b');",
    ],
    [
      "a fence in a nested quote",
      "> > Run it\n> > ~~~\n> > run();\n> > ~~~\n> > Done",
      ["Run it", "Done"],
      "run();",
    ],
    [
      "a fence that ends with its quote",
      "> ```\n> run();\n\nDone",
      ["Done"],
      "run();",
    ],
    [
      "code on one line",
      "> ```run()``` starts it\n> Done",
      ["```run()``` starts it", "Done"],
      undefined,
    ],
  ])("translates only the text around %s", async (_name, md, texts, code) => {
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: `译:${text}`,
    }));
    const { translateMarkdown } = require("./fileTranslate");
    const result = await translateMarkdown(md, scene, setting);

    expect(
      result.comparisons.map(({ source }) => source.replace(/^> /, ""))
    ).toEqual(texts);
    expect(result.translatedMd.replaceAll("译:", "")).toBe(md);
    const shown = new DOMParser()
      .parseFromString(result.translatedHtml, "text/html")
      .querySelector("pre code");
    expect(shown?.textContent).toBe(code);
  });

  test("translates markdown preserving code blocks and generating bilingual and target versions", async () => {
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: `中:${text}`,
    }));
    const md = `# Introduction\n\nThis is a paragraph with \`code\`.\n\n\`\`\`python\nprint(1)\n\`\`\`\n\n- First point`;
    const result = await translateMarkdown(md, scene, setting);

    // 纯译文 Markdown：代码块原样保留，文本被翻译，行内代码被保护还原
    expect(result.translatedMd).toContain("# 中:Introduction");
    expect(result.translatedMd).toContain(
      "中:This is a paragraph with `code`."
    );
    expect(result.translatedMd).toContain("```python\nprint(1)\n```");
    expect(result.translatedMd).toContain("- 中:First point");

    // 双语对照 Markdown：包含原文和译文
    expect(result.bilingualMd).toContain("# Introduction");
    expect(result.bilingualMd).toContain("# 中:Introduction");
    expect(result.bilingualMd).toContain("This is a paragraph with `code`.");
    expect(result.bilingualMd).toContain("中:This is a paragraph with `code`.");

    // HTML 渲染包含预期结构
    expect(result.translatedHtml).toContain('<h1 class="kt-md-heading"');
    expect(result.translatedHtml).toContain("中:Introduction</h1>");
    expect(result.bilingualHtml).toContain('class="kt-md-bilingual-block"');
    expect(result.bilingualHtml).toContain('class="kt-md-source"');
    expect(result.bilingualHtml).toContain('class="kt-md-target');
  });

  test("translates markdown table cells and preserves table alignments", async () => {
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: `译:${text}`,
    }));
    const tableMd = `| Name | Age |\n| :--- | ---: |\n| Alice | 20 |\n| Bob | 25 |`;
    const { translateMarkdown } = require("./fileTranslate");
    const result = await translateMarkdown(tableMd, scene, setting);

    expect(result.translatedMd).toContain("| 译:Name | 译:Age |");
    expect(result.translatedMd).toContain("| :--- | ---: |");
    expect(result.translatedMd).toContain("| 译:Alice | 译:20 |");
    expect(result.translatedHtml).toContain("<table");
    expect(result.translatedHtml).toContain("译:Alice");
  });

  test.each([
    [
      "no outer pipes",
      "Name | Age\n--- | ---\nAlice | 20\nBob |",
      "| 译:Name | 译:Age |\n--- | ---\n| 译:Alice | 译:20 |\n| 译:Bob |",
      ["Name", "Age", "Alice", "20", "Bob"],
    ],
    [
      "no closing pipes",
      "| Name | Age\n| --- | ---\n| Alice | 20",
      "| 译:Name | 译:Age |\n| --- | ---\n| 译:Alice | 译:20 |",
      ["Name", "Age", "Alice", "20"],
    ],
    [
      "empty first and last cells",
      "| | Age | |\n|---|---|---|\n| Alice | 20 | |",
      "|  | 译:Age |  |\n|---|---|---|\n| 译:Alice | 译:20 |  |",
      ["Age", "Alice", "20"],
    ],
    [
      "escaped pipes",
      "| Type | Meaning |\n|---|---|\n| `a \\| b` | one \\| other |",
      "| 译:Type | 译:Meaning |\n|---|---|\n| 译:`a \\| b` | 译:one \\| other |",
      ["Type", "Meaning", "`a | b`", "one | other"],
    ],
  ])("keeps every cell of a table with %s", async (_name, md, out, cells) => {
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: `译:${text}`,
    }));
    const { translateMarkdown } = require("./fileTranslate");
    const result = await translateMarkdown(md, scene, setting);

    expect(result.translatedMd).toBe(out);
    expect(result.comparisons.map(({ source }) => source)).toEqual(cells);
    const table = new DOMParser()
      .parseFromString(result.translatedHtml, "text/html")
      .querySelector("table");
    const shown = [...table.querySelectorAll("th, td")]
      .map((cell) => cell.textContent)
      .filter(Boolean);
    expect(shown).toEqual(cells.map((cell) => `译:${cell.replace(/`/g, "")}`));
  });

  test.each([
    ["a tear-off line", `${"- ".repeat(28)}cut here`, ["list_item"]],
    ["blanks to fill in", `Name:\n${"_ ".repeat(28)}(print)`, ["paragraph"]],
    [
      "an Org mode table",
      `| Name | Age |\n|${"-".repeat(28)}+-----|\n| Alice | 20 |`,
      ["paragraph"],
    ],
    ["a dashed table row", `| a |\n| ${"-".repeat(28)} none |`, ["paragraph"]],
  ])("splits markdown with %s without freezing", (_name, md, types) => {
    const start = performance.now();
    const blocks = splitMarkdownBlocks(md);
    expect(performance.now() - start).toBeLessThan(500);
    expect(blocks.map((b) => b.type)).toEqual(types);
  });

  test.each(["---", "***", "_ _ _", " - - - ", "*  *  *  *"])(
    "keeps %j as a horizontal rule",
    (line) => {
      expect(splitMarkdownBlocks(line)[0].type).toBe("hr");
    }
  );

  test.each([
    "| --- | :---: |",
    "--- | ---",
    " |:--|--:| ",
    "|---|",
    "| - | - |",
  ])("keeps %j as a table delimiter row", (delimiter) => {
    const blocks = splitMarkdownBlocks(`| a | b |\n${delimiter}\n| 1 | 2 |`);
    expect(blocks.map((b) => b.type)).toEqual(["table"]);
  });

  test("markdown translation abort signal cancels gracefully", async () => {
    const abort = new AbortController();
    apiTranslate.mockImplementation(async () => ({ trText: "ok" }));
    const { translateMarkdown } = require("./fileTranslate");
    await expect(
      translateMarkdown(
        "# H1\n\n# H2\n\n# H3",
        scene,
        setting,
        abort.signal,
        () => abort.abort()
      )
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  test("keeps results blank before translation starts and only completed blocks are rendered on screen", () => {
    const md = "# Heading 1\n\nParagraph text\n\n> Blockquote";
    const blocks = splitMarkdownBlocks(md);

    // 未开始翻译时：没有任何块完成翻译，译文与双语模式均保持完全空白
    expect(renderMarkdownBlocksToHtml(blocks, { mode: "target" })).toBe("");
    expect(renderMarkdownBlocksToHtml(blocks, { mode: "bilingual" })).toBe("");

    // 原文模式（左栏）正常渲染完整原文
    expect(renderMarkdownBlocksToHtml(blocks, { mode: "source" })).toContain(
      "Heading 1"
    );

    // 模拟仅第一块（标题）完成翻译
    blocks[0].targetText = "标题 1";
    const partialTargetHtml = renderMarkdownBlocksToHtml(blocks, {
      mode: "target",
    });
    // 已完成的标题上屏
    expect(partialTargetHtml).toContain("标题 1");
    // 未完成翻译的段落与引用绝不上屏
    expect(partialTargetHtml).not.toContain("Paragraph text");
    expect(partialTargetHtml).not.toContain("Blockquote");

    // 双语模式下同样仅上屏已完成的段落
    const partialBilingualHtml = renderMarkdownBlocksToHtml(blocks, {
      mode: "bilingual",
    });
    expect(partialBilingualHtml).toContain("Heading 1");
    expect(partialBilingualHtml).toContain("标题 1");
    expect(partialBilingualHtml).not.toContain("Paragraph text");
  });

  test("concurrently schedules multiple markdown blocks to enable batching and streams blocks snapshot", async () => {
    let maxConcurrentCalls = 0;
    let currentConcurrentCalls = 0;
    const progressBlocksList = [];

    apiTranslate.mockImplementation(async ({ text }) => {
      currentConcurrentCalls++;
      if (currentConcurrentCalls > maxConcurrentCalls) {
        maxConcurrentCalls = currentConcurrentCalls;
      }
      // 模拟微延迟，以检测是否有并发调用重叠进入
      await new Promise((resolve) => setTimeout(resolve, 10));
      currentConcurrentCalls--;
      return { trText: `译:${text}` };
    });

    const md = "# H1\n\n# H2\n\n# H3\n\n# H4\n\n# H5";
    const result = await translateMarkdown(
      md,
      scene,
      setting,
      undefined,
      (done, total, item, currentBlocks) => {
        progressBlocksList.push({
          done,
          total,
          hasBlocks: Boolean(currentBlocks),
        });
      }
    );

    // 验证并发调度：多个块同时进入翻译（maxConcurrentCalls > 1），触发 BatchQueue 打包
    expect(maxConcurrentCalls).toBeGreaterThan(1);
    expect(result.translatedMd).toContain("# 译:H1");
    expect(result.translatedMd).toContain("# 译:H5");

    // 验证流式回传参数正确带回了 blocks 快照
    expect(progressBlocksList.length).toBe(5);
    expect(progressBlocksList.every((p) => p.hasBlocks)).toBe(true);
  });

  test("leaves quote, heading and list lines without text unchanged", async () => {
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: `T:${text}`,
    }));
    const md = "> one\n>\n> two\n\n## \n\n- ";
    const result = await translateMarkdown(md, scene, setting);

    expect(result.translatedMd).toBe("> T:one\n>\n> T:two\n\n## \n\n- ");
    expect(result.bilingualMd).toBe(
      "> one\n> T:one\n>\n> two\n> T:two\n\n## \n\n- "
    );
    for (const html of [result.sourceHtml, result.translatedHtml]) {
      expect(html).not.toMatch(/>(&gt;|## |- )</);
    }
  });

  test("generateStandaloneHtml produces valid HTML with style and body content", () => {
    const { generateStandaloneHtml } = require("./fileTranslate");
    const html = generateStandaloneHtml("<p>Hello</p>", "Doc Title");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<title>Doc Title</title>");
    expect(html).toContain("<p>Hello</p>");
    expect(html).toContain("kt-md-source");
  });

  test("translateEntireTxt translates the full txt file in a single request", async () => {
    const { translateEntireTxt } = require("./fileTranslate");
    apiTranslate.mockResolvedValueOnce({ trText: "整篇译文内容" });
    const result = await translateEntireTxt("Full source text", scene, setting);
    expect(result.text).toBe("整篇译文内容");
    expect(result.isEntire).toBe(true);
    expect(apiTranslate).toHaveBeenCalledTimes(1);
  });

  test("translateEntireMarkdown masks code blocks and translates entire markdown", async () => {
    const { translateEntireMarkdown } = require("./fileTranslate");
    apiTranslate.mockImplementation(async ({ text }) => {
      expect(text).toContain("__KTCODEBLOCK_");
      expect(text).not.toContain("console.log('secret')");
      return { trText: text.replace("Hello", "你好") };
    });

    const md = "Hello world\n\n```js\nconsole.log('secret');\n```";
    const result = await translateEntireMarkdown(md, scene, setting);
    expect(result.isEntire).toBe(true);
    expect(result.translatedMd).toContain("你好 world");
    expect(result.translatedMd).toContain("console.log('secret');");
  });

  test("exportEpubFromChapterStates 支持部分章节翻译后导出真实双语 EPUB（兼容 bilingualHtml/targetHtml）", () => {
    const fflate = require("fflate");
    const { exportEpubFromChapterStates } = require("./fileTranslate");

    const mockBook = {
      title: "短篇小说选集",
      opfPath: "OEBPS/content.opf",
      opfDir: "OEBPS/",
      spineItems: [
        {
          id: "ch1",
          href: "ch1.xhtml",
          fullPath: "OEBPS/ch1.xhtml",
          title: "Chapter 1",
        },
        {
          id: "ch2",
          href: "ch2.xhtml",
          fullPath: "OEBPS/ch2.xhtml",
          title: "Chapter 2",
        },
      ],
      filesMap: {
        "OEBPS/content.opf": fflate.strToU8(
          `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>短篇小说选集</dc:title></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/><itemref idref="ch2"/></spine></package>`
        ),
        "OEBPS/ch1.xhtml": fflate.strToU8(
          `<html><body><p>Source chapter 1</p></body></html>`
        ),
        "OEBPS/ch2.xhtml": fflate.strToU8(
          `<html><body><p>Source chapter 2</p></body></html>`
        ),
      },
    };

    // 模拟用户只试译了 ch1，且仅存在 bilingualHtml 字段
    const chapterStates = {
      "OEBPS/ch1.xhtml": {
        status: "done",
        sourceHtml: `<html><body><p>Source chapter 1</p></body></html>`,
        bilingualHtml: `<html><body><p>Source chapter 1</p><p class="kt-bilingual-target">第一章双语译文</p></body></html>`,
      },
    };

    const { uint8Array, filename, hasAnyTranslated } =
      exportEpubFromChapterStates(
        mockBook,
        chapterStates,
        { toLang: "zh-CN" },
        {},
        "bilingual"
      );

    expect(hasAnyTranslated).toBe(true);
    expect(filename).toContain(".bilingual.epub");

    // 解压验证导出的双语 EPUB
    const unzipped = fflate.unzipSync(uint8Array);
    const ch1Content = fflate.strFromU8(unzipped["OEBPS/ch1.xhtml"]);
    const ch2Content = fflate.strFromU8(unzipped["OEBPS/ch2.xhtml"]);

    // ch1 包含双语对照
    expect(ch1Content).toContain("第一章双语译文");
    expect(ch1Content).toContain("Source chapter 1");

    // ch2 保留未翻译原文
    expect(ch2Content).toContain("Source chapter 2");
    expect(ch2Content).not.toContain("第一章双语译文");
  });

  test("escapeHtmlText 与 generateStandaloneHtml 对包含恶意脚本的 title 严格转义，杜绝闭合标签注入（第三轮修复问题 1）", () => {
    const maliciousTitle = '</title><script>alert("xss")</script><title>';
    const escaped = escapeHtmlText(maliciousTitle);
    expect(escaped).not.toContain("<script>");
    expect(escaped).toContain("&lt;script&gt;");

    const html = generateStandaloneHtml("<p>Hello World</p>", maliciousTitle);
    // 验证导出的完整 HTML 中绝不存在未经转义的真实 <script> 标签
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).toContain(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"
    );
  });

  test("generateStandaloneHtml 支持自定义 lang 参数并在 html 标签中正确声明（第五轮问题 3）", () => {
    const { generateStandaloneHtml } = require("./fileTranslate");
    const enHtml = generateStandaloneHtml("<p>Hello</p>", "Title", "", "en");
    expect(enHtml).toContain('<html lang="en">');

    const jaHtml = generateStandaloneHtml(
      "<p>こんにちは</p>",
      "Title",
      "",
      "ja"
    );
    expect(jaHtml).toContain('<html lang="ja">');
  });

  test("exportEpubFromChapterStates 纯译文导出按实际目标语言生成文件名后缀（第五轮问题 3）", () => {
    const fflate = require("fflate");
    const { exportEpubFromChapterStates } = require("./fileTranslate");
    const mockBook = {
      title: "Novel",
      opfPath: "content.opf",
      spineItems: [{ id: "c1", href: "c1.xhtml", fullPath: "c1.xhtml" }],
      filesMap: {
        "content.opf": fflate.strToU8(
          `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`
        ),
        "c1.xhtml": fflate.strToU8("<html><body><p>Hello</p></body></html>"),
      },
    };
    const chapterStates = {
      "c1.xhtml": {
        status: "done",
        targetHtml: "<html><body><p>Hola</p></body></html>",
      },
    };

    // 导出目标语言为西班牙语 es
    const esExport = exportEpubFromChapterStates(
      mockBook,
      chapterStates,
      { toLang: "es" },
      {},
      "target"
    );
    expect(esExport.filename).toBe("Novel.es.epub");

    // 导出目标语言为日语 ja
    const jaExport = exportEpubFromChapterStates(
      mockBook,
      chapterStates,
      { toLang: "ja" },
      {},
      "target"
    );
    expect(jaExport.filename).toBe("Novel.ja.epub");
  });

  test("translateEpubBook 返回惰性打包 getter，避免收尾时无谓的全书重复打包（第五轮问题 4）", async () => {
    const fflate = require("fflate");
    const { translateEpubBook } = require("./fileTranslate");
    const mockBook = {
      title: "LazyBook",
      opfPath: "content.opf",
      spineItems: [{ id: "c1", href: "c1.xhtml", fullPath: "c1.xhtml" }],
      filesMap: {
        "content.opf": fflate.strToU8(
          `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`
        ),
        "c1.xhtml": fflate.strToU8(
          "<html><body><p>Sentence 1</p></body></html>"
        ),
      },
    };

    apiTranslate.mockResolvedValue({ trText: "第一句" });

    const result = await translateEpubBook(
      mockBook,
      scene,
      setting,
      new AbortController().signal
    );

    expect(result.chapterResults).toBeDefined();
    // 验证 getter 存在且惰性生效
    expect(
      typeof Object.getOwnPropertyDescriptor(result, "bilingualBlob").get
    ).toBe("function");
    expect(result.bilingualBlob).toBeInstanceOf(Blob);
    expect(result.targetBlob).toBeInstanceOf(Blob);
  });

  test("exportEpubFromChapterStates 严格隔离不同目标语言的章节译文（第七轮问题 1）", () => {
    const fflate = require("fflate");
    const { exportEpubFromChapterStates } = require("./fileTranslate");
    const rawXhtml = "<html><body><p>Original Text</p></body></html>";
    const mockBook = {
      title: "LangIsolateBook",
      opfPath: "content.opf",
      spineItems: [{ id: "c1", href: "c1.xhtml", fullPath: "c1.xhtml" }],
      filesMap: {
        "content.opf": fflate.strToU8(
          `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`
        ),
        "c1.xhtml": fflate.strToU8(rawXhtml),
      },
    };

    // 假设该章节此前被翻译为英文 (targetLang: 'en')
    const chapterStates = {
      "c1.xhtml": {
        status: "done",
        targetLang: "en",
        bilingualHtml: "<p>Original Text</p><p>English Trans</p>",
        targetHtml: "<p>English Trans</p>",
        bilingualXhtml: "<p>Original Text</p><p>English Trans</p>",
        targetXhtml: "<p>English Trans</p>",
      },
    };

    // 当前用户选择导出目标语言为日语 'ja'
    const jaExport = exportEpubFromChapterStates(
      mockBook,
      chapterStates,
      { toLang: "ja" },
      {},
      "bilingual"
    );

    // 1. 因为 targetLang ('en') 与当前场景 toLang ('ja') 不匹配，hasAnyTranslated 为 false
    expect(jaExport.hasAnyTranslated).toBe(false);

    // 2. 解包导出的 EPUB，验证 c1.xhtml 中绝不包含旧英文译文，保持原始正文
    const unzipped = fflate.unzipSync(jaExport.uint8Array);
    const c1Content = fflate.strFromU8(unzipped["c1.xhtml"]);
    expect(c1Content).not.toContain("English Trans");
    expect(c1Content).toContain("Original Text");
  });

  test("translateEpubBook 翻译全书时保持 epubBook.filesMap 只读，改写后的 NCX 仅保存在导出结果中（第九轮缺陷修复）", async () => {
    const fflate = require("fflate");
    const { translateEpubBook } = require("./fileTranslate");
    const originalNcxStr = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>Chapter 1 Original</text></navLabel>
      <content src="c1.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;
    const originalNcxBytes = fflate.strToU8(originalNcxStr);

    const mockBook = {
      title: "NcxReadOnlyBook",
      opfPath: "content.opf",
      ncxItemHref: "toc.ncx",
      spineItems: [{ id: "c1", href: "c1.xhtml", fullPath: "c1.xhtml" }],
      tocItems: [
        {
          id: "c1",
          title: "Chapter 1 Original",
          href: "c1.xhtml",
          fullPath: "c1.xhtml",
          hash: "",
        },
      ],
      filesMap: {
        "content.opf": fflate.strToU8(
          `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`
        ),
        "c1.xhtml": fflate.strToU8(
          "<html><body><h1>Chapter 1 Heading</h1><p>Sentence 1</p></body></html>"
        ),
        "toc.ncx": new Uint8Array(originalNcxBytes),
      },
    };

    apiTranslate.mockImplementation(({ text }) => {
      if (text.includes("Chapter 1 Heading"))
        return Promise.resolve({ trText: "第一章 标题" });
      if (text.includes("Sentence 1"))
        return Promise.resolve({ trText: "第一句" });
      return Promise.resolve({ trText: `译:${text}` });
    });

    const result = await translateEpubBook(
      mockBook,
      { ...scene, toLang: "zh-CN" },
      setting,
      new AbortController().signal
    );

    // 1. 验证 mockBook.filesMap['toc.ncx'] 严格保持不变，未被就地修改
    expect(fflate.strFromU8(mockBook.filesMap["toc.ncx"])).toBe(originalNcxStr);

    // 2. 验证导出的 EPUB 中包含翻译后的 NCX 目录条目
    const targetExport = result.targetFilesMap;
    const exportedNcxStr = fflate.strFromU8(targetExport["toc.ncx"]);
    expect(exportedNcxStr).toContain("第一章 标题");
    expect(exportedNcxStr).not.toContain("Chapter 1 Original");

    // 3. 再次翻译同一本书（例如切换目标语言为日语 ja），验证其读取的仍是原始 NCX 英文原文作为输入
    apiTranslate.mockImplementation(({ text }) => {
      return Promise.resolve({ trText: `JA:${text}` });
    });

    await translateEpubBook(
      mockBook,
      { ...scene, toLang: "ja" },
      setting,
      new AbortController().signal
    );

    // 确认第二次翻译时，原始输入 mockBook.filesMap['toc.ncx'] 依然是原初英文
    expect(fflate.strFromU8(mockBook.filesMap["toc.ncx"])).toBe(originalNcxStr);
  });
});

describe("renderInlineHtml", () => {
  test("preserves emphasis and math syntax inside inline code and math spans", () => {
    expect(
      renderInlineHtml(
        "Call `my_var_name` and `__init__` with `a*b*c` and `$1+$2`"
      )
    ).toBe(
      'Call <code class="kt-md-inline-code">my_var_name</code> and <code class="kt-md-inline-code">__init__</code> with <code class="kt-md-inline-code">a*b*c</code> and <code class="kt-md-inline-code">$1+$2</code>'
    );
    expect(renderInlineHtml("Sum $a_i + b_j$ here")).toBe(
      'Sum <span class="kt-md-math">a_i + b_j</span> here'
    );
  });

  test("preserves underscores in link href and image src while formatting link labels", () => {
    expect(
      renderInlineHtml(
        "[**bold** and `foo_bar`](https://example.com/foo_bar_baz)"
      )
    ).toBe(
      '<a href="https://example.com/foo_bar_baz" target="_blank" rel="noopener noreferrer"><strong>bold</strong> and <code class="kt-md-inline-code">foo_bar</code></a>'
    );
    expect(renderInlineHtml("![my_pic](https://example.com/img_1_2.png)")).toBe(
      '<img src="https://example.com/img_1_2.png" alt="my_pic" style="max-width:100%; border-radius:4px;" />'
    );
  });

  test("escapes quotes in attributes and ignores unsafe link schemes", () => {
    const imgHtml = renderInlineHtml(
      '![a"b](https://example.com/x"onerror="1)'
    );
    expect(imgHtml).toContain('alt="a&quot;b"');
    expect(imgHtml).toContain(
      'src="https://example.com/x&quot;onerror=&quot;1"'
    );
    const jsLink = renderInlineHtml("[click](javascript:alert(1))");
    expect(jsLink).not.toContain("<a ");
    expect(jsLink).toContain("click");
    const ctrlJsLink = renderInlineHtml("[click](\x01javascript:alert(1))");
    expect(ctrlJsLink).not.toContain("<a ");
    expect(ctrlJsLink).toContain("click");
    const dataImg = renderInlineHtml(
      "![dot](data:image/png;base64,iVBORw0KGgo=)"
    );
    expect(dataImg).toBe(
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="dot" style="max-width:100%; border-radius:4px;" />'
    );
  });

  test("restores raw text for code or math inside image alt and link URLs", () => {
    expect(renderInlineHtml("![use `foo`](https://example.com/a.png)")).toBe(
      '<img src="https://example.com/a.png" alt="use `foo`" style="max-width:100%; border-radius:4px;" />'
    );
    expect(renderInlineHtml("[doc](https://example.com/$a/$b)")).toBe(
      '<a href="https://example.com/$a/$b" target="_blank" rel="noopener noreferrer">doc</a>'
    );
  });

  test("renders multiple links on one line without corrupting target=_blank", () => {
    expect(
      renderInlineHtml(
        "[first](https://example.com/a) and [second](https://example.com/b)"
      )
    ).toBe(
      '<a href="https://example.com/a" target="_blank" rel="noopener noreferrer">first</a> and <a href="https://example.com/b" target="_blank" rel="noopener noreferrer">second</a>'
    );
  });

  test("keeps separate links when their URLs contain dollar signs", () => {
    expect(
      renderInlineHtml(
        "[a](https://example.com/$foo) [b](https://example.com/$bar)"
      )
    ).toBe(
      '<a href="https://example.com/$foo" target="_blank" rel="noopener noreferrer">a</a> <a href="https://example.com/$bar" target="_blank" rel="noopener noreferrer">b</a>'
    );
    expect(
      renderInlineHtml(
        "[price $5](https://example.com/a) [price $10](https://example.com/b)"
      )
    ).toBe(
      '<a href="https://example.com/a" target="_blank" rel="noopener noreferrer">price $5</a> <a href="https://example.com/b" target="_blank" rel="noopener noreferrer">price $10</a>'
    );
  });

  test("restores backtick code spans inside inline math without leaking placeholders", () => {
    expect(renderInlineHtml("$x + `foo`$")).toBe(
      '<span class="kt-md-math">x + `foo`</span>'
    );
  });
});

describe("Markdown front matter", () => {
  test.each([
    ["---", "title: My Post\ntags:\n  - travel", "yaml"],
    ["---", "# meta\n标题: 你好", "yaml"],
    ["+++", 'title = "My Post"\n[params]', "toml"],
    ["---", '\n"full title": My Post', "yaml"],
    ["+++", '\n"my key" = "v"', "toml"],
  ])("keeps %s front matter verbatim", (fence, body, lang) => {
    const raw = `${fence}\n${body}\n${fence}`;
    const [first, ...rest] = splitMarkdownBlocks(`${raw}\n\nHello`);
    expect(first).toMatchObject({
      type: "code",
      raw,
      codeLang: lang,
      translatable: false,
    });
    expect(rest.filter((b) => b.translatable).map((b) => b.text)).toEqual([
      "Hello",
    ]);
  });

  test.each([
    "---\n\nThis is plain prose.\n\n---",
    "---\n[Home](/) | [Docs](/d)\n---",
    "---\ntitle: never closed",
    "Intro\n\n---\nnote: text\n---",
  ])("does not treat %j as front matter", (md) => {
    expect(splitMarkdownBlocks(md).some((b) => b.type === "code")).toBe(false);
  });

  const post = "---\ntitle: My Post\n---\n\nHello";

  test("detects front matter with CRLF line endings", () => {
    const [first] = splitMarkdownBlocks(post.replace(/\n/g, "\r\n"));
    expect(first).toMatchObject({ type: "code", codeLang: "yaml" });
  });

  test("keeps it verbatim when the entire document is translated", () => {
    const { masked, masks } = maskCodeAndMathBlocks(post);
    expect(masked).not.toContain("title");
    expect(unmaskCodeAndMathBlocks(masked, masks)).toBe(post);
  });

  test("skips detection for later sections of a large file", async () => {
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: `T:${text}`,
    }));
    const result = await translateMarkdown(
      "---\nWarning: back up first.\n---",
      scene,
      setting,
      undefined,
      undefined,
      { continuation: true }
    );
    expect(result.translatedMd).toContain("T:Warning");
  });
});
