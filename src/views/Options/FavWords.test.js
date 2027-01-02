/* eslint-disable testing-library/no-container, testing-library/no-unnecessary-act */
import { act } from "react";
import { createRoot } from "react-dom/client";
import FavWords from "./FavWords";
import { useFavWords } from "../../hooks/FavWords";
import { useSetting } from "../../hooks/Setting";
import { useConfirm } from "../../hooks/Confirm";
import { PROMPT_MODE_FOLLOW_API } from "../../config";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let mockImport;
let mockDownloads = {};

jest.mock("../../hooks/I18n", () => ({
  useI18n: () => (key, fallback) => fallback || key,
}));

jest.mock("../../hooks/FavWords", () => ({
  useFavWords: jest.fn(),
}));

jest.mock("../../hooks/Setting", () => ({
  useSetting: jest.fn(),
}));

jest.mock("../../hooks/Confirm", () => ({
  useConfirm: jest.fn(),
}));

jest.mock("../Selection/DictHandler", () => ({
  dictHandlers: {
    Bing: {
      apiFn: jest.fn(),
      reWord: () => "",
      toText: () => [],
    },
  },
}));

jest.mock("../Selection/DictCont", () => {
  const React = require("react");
  return function MockDictionary() {
    return React.createElement("div", null, "dictionary");
  };
});

jest.mock("../Selection/AiDictCont", () => {
  const React = require("react");
  return function MockAiDictionary() {
    return React.createElement("div", null, "ai dictionary");
  };
});

jest.mock("../Selection/SugCont", () => () => null);
jest.mock("../Selection/Zdic", () => () => null);

jest.mock("./DownloadButton", () => {
  const React = require("react");
  return function MockDownloadButton({ text, handleData }) {
    mockDownloads[text] = handleData;
    return React.createElement("button", { type: "button" }, text);
  };
});

jest.mock("./UploadButton", () => {
  const React = require("react");
  return function MockUploadButton({ text, handleImport }) {
    mockImport = handleImport;
    return React.createElement("button", { type: "button" }, text);
  };
});

test.each(["import", "clear"])(
  "keeps %s pending until persistence finishes and reports failure",
  async (action) => {
    let reject;
    const write = new Promise((_, onReject) => {
      reject = onReject;
    });
    const mergeWords = jest.fn(() => write);
    const clearWords = jest.fn(() => write);
    useFavWords.mockReturnValue({
      favList: [],
      wordList: [],
      mergeWords,
      clearWords,
    });
    useSetting.mockReturnValue({
      setting: {
        transApis: [],
        prompts: [],
        subtitleSetting: {},
        tranboxSetting: {},
      },
    });
    useConfirm.mockReturnValue(jest.fn().mockResolvedValue(true));
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => root.render(<FavWords />));
    const clearButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "clear_all"
    );
    let imported;
    await act(async () => {
      if (action === "import") imported = mockImport("first\nsecond");
      else clearButton.click();
    });
    expect(clearButton.disabled).toBe(true);
    if (action === "import")
      expect(mergeWords).toHaveBeenCalledWith(["first", "second"]);
    else expect(clearWords).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new Error("storage unavailable"));
      await imported;
    });
    expect(clearButton.disabled).toBe(false);
    expect(container.textContent).toContain("error_got_some_wrong");
    act(() => root.unmount());
  }
);

test.each([false, true])(
  "keeps every dictionary tab linked to a persistent panel (userOnly=%s)",
  (userOnly) => {
    useFavWords.mockReturnValue({
      favList: [["library", { definition: "n. collection" }]],
      wordList: ["library"],
      mergeWords: jest.fn(),
      clearWords: jest.fn(),
    });
    useSetting.mockReturnValue({
      setting: {
        transApis: [
          {
            apiSlug: "openai",
            apiName: "OpenAI",
            apiType: "OpenAI",
            dictPrompt: userOnly ? "" : "Define the word",
            dictUserPrompt: userOnly ? "{{text}}" : "",
          },
        ],
        prompts: [],
        subtitleSetting: {},
        tranboxSetting: {
          enDict: "Bing",
          enSug: "-",
          aiDictApiSlug: "openai",
          aiDictPromptSlug: PROMPT_MODE_FOLLOW_API,
          fromLang: "en",
          toLang: "zh-CN",
        },
      },
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<FavWords />));
    act(() => container.querySelector(".MuiAccordionSummary-root").click());

    const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
    expect(tabs).toHaveLength(2);
    const panels = tabs.map((tab) =>
      document.getElementById(tab.getAttribute("aria-controls"))
    );
    expect(panels.every(Boolean)).toBe(true);
    expect(panels[0].getAttribute("aria-labelledby")).toBe(tabs[0].id);
    expect(panels[1].getAttribute("aria-labelledby")).toBe(tabs[1].id);
    expect(panels[0].hidden).toBe(false);
    expect(panels[1].hidden).toBe(true);

    act(() => tabs[1].click());
    expect(panels[0].hidden).toBe(true);
    expect(panels[1].hidden).toBe(false);

    act(() => root.unmount());
    container.remove();
  }
);

test("shows saved source details, keeps unsafe URLs unlinked, and supports old entries", () => {
  useFavWords.mockReturnValue({
    favList: [
      [
        "library",
        {
          source: {
            sentence: "The library is open.",
            url: "https://example.com/article",
          },
        },
      ],
      [
        "unsafe",
        {
          source: {
            sentence: "Avoid this link.",
            url: "javascript:alert(1)",
          },
        },
      ],
      ["legacy", { definition: "old entry" }],
    ],
    wordList: ["library", "unsafe", "legacy"],
    mergeWords: jest.fn(),
    clearWords: jest.fn(),
  });
  useSetting.mockReturnValue({
    setting: {
      transApis: [],
      prompts: [],
      subtitleSetting: {},
      tranboxSetting: { enDict: "-", enSug: "-", aiDictApiSlug: "-" },
    },
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<FavWords />));

  const summaries = container.querySelectorAll(".MuiAccordionSummary-root");
  summaries.forEach((summary) => act(() => summary.click()));

  expect(container.textContent).toContain("The library is open.");
  expect(
    container.querySelector('a[href="https://example.com/article"]')
  ).not.toBeNull();
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(container.textContent).toContain("javascript:alert(1)");
  expect(container.textContent).toContain("legacy");

  act(() => root.unmount());
  container.remove();
});

test("displays saved examples and supports importing phrases", async () => {
  const mergeWords = jest.fn().mockResolvedValue(undefined);
  useFavWords.mockReturnValue({
    favList: [
      [
        "give up",
        {
          definition: "v. 放弃",
          examples: [
            {
              eng: "Never give up on your dreams.",
              chs: "永远不要放弃你的梦想。",
            },
          ],
          source: {
            sentence: "Never give up on your dreams.",
            url: "https://www.youtube.com/watch?v=abc&t=15s",
          },
        },
      ],
    ],
    wordList: ["give up"],
    mergeWords,
    clearWords: jest.fn(),
  });
  useSetting.mockReturnValue({
    setting: {
      transApis: [],
      prompts: [],
      subtitleSetting: {},
      tranboxSetting: { enDict: "Bing", enSug: "-", aiDictApiSlug: "-" },
    },
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<FavWords />));

  act(() => container.querySelector(".MuiAccordionSummary-root").click());

  expect(container.textContent).toContain("give up");
  expect(container.textContent).toContain("Never give up on your dreams.");
  expect(container.textContent).toContain("永远不要放弃你的梦想。");
  expect(container.textContent).toContain("dictionary");

  await act(async () => {
    await mockImport('"look up",def\ngive up\ninvalid123');
  });
  expect(mergeWords).toHaveBeenCalledWith(["look up", "give up"]);

  mergeWords.mockClear();
  await act(async () => {
    await mockImport(
      '\uFEFF"give up"\r\n"look up","v. 查阅"\r\n  "take   off"  \r\ninvalid123\r\n'
    );
  });
  expect(mergeWords).toHaveBeenCalledWith(["give up", "look up", "take off"]);

  act(() => root.unmount());
  container.remove();
});

test("round-trips multilingual favorited words and phrases through CSV export and re-import", async () => {
  mockDownloads = {};
  const mergeWords = jest.fn().mockResolvedValue(undefined);
  const favEntries = [
    [
      "give up",
      {
        phonetic: "ɡɪv ʌp",
        definition: 'v. "abandon",\nstop trying',
        examples: [
          {
            eng: "Never give up, keep going.",
            chs: "永不放弃，继续前进。",
          },
        ],
        source: {
          sentence: "Never give up, keep going.",
          url: "https://www.youtube.com/watch?v=abc&t=15s",
        },
        timestamp: 15000,
      },
    ],
    [
      "buenos días",
      {
        definition: "interj. 早上好",
        examples: [{ eng: "¡Buenos días a todos!", chs: "大家早上好！" }],
        source: {
          sentence: "¡Buenos días a todos!",
          url: "https://www.youtube.com/watch?v=es1&t=5s",
        },
      },
    ],
    [
      "s'il vous plaît",
      {
        definition: "phr. 请",
        examples: [{ eng: "Un café, s'il vous plaît.", chs: "请来一杯咖啡。" }],
      },
    ],
    [
      "добрый день",
      {
        definition: "phr. 你好",
        examples: [{ eng: "Добрый день, друзья.", chs: "朋友们好。" }],
      },
    ],
    [
      "café",
      {
        definition: "n. 咖啡",
        examples: [{ eng: "Un café, s'il vous plaît.", chs: "请来一杯咖啡。" }],
      },
    ],
    [
      "مَرْحَبًا بِكُمْ",
      {
        definition: "phr. 欢迎光临",
      },
    ],
  ];

  useFavWords.mockReturnValue({
    favList: favEntries,
    wordList: favEntries.map(([word]) => word),
    mergeWords,
    clearWords: jest.fn(),
  });
  useSetting.mockReturnValue({
    setting: {
      transApis: [],
      prompts: [],
      subtitleSetting: {},
      tranboxSetting: { enDict: "Bing", enSug: "-", aiDictApiSlug: "-" },
    },
  });

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<FavWords />));

  const exportedCsv = await mockDownloads["export (CSV)"]();
  expect(exportedCsv.startsWith("\uFEFF")).toBe(true);
  expect(exportedCsv).toContain("Word,Phonetic,Definition,");
  expect(exportedCsv).toContain('"buenos días"');
  expect(exportedCsv).toContain('"добрый день"');

  await act(async () => {
    await mockImport(exportedCsv);
  });

  // 完整保留全部多语种单词与短语，不误导入 CSV 表头 "Word" 或多行释义折行文本
  expect(mergeWords).toHaveBeenCalledWith([
    "give up",
    "buenos días",
    "s'il vous plaît",
    "добрый день",
    "café",
    "مَرْحَبًا بِكُمْ",
  ]);

  // 混入非法行时应过滤无效条目；单列纯文本中的 "Word" 仍允许导入
  mergeWords.mockClear();
  await act(async () => {
    await mockImport(
      'Word\r\n"buenos di\u0301as",def\r\n你好 世界\r\ninvalid123\r\none two three four five six seven eight nine\r\n'
    );
  });
  expect(mergeWords).toHaveBeenCalledWith(["Word", "buenos di\u0301as"]);

  act(() => root.unmount());
  container.remove();
});

test("skips sidebar CSV video title rows and handles TSV, unclosed quotes, affixes, and joiners", async () => {
  const mergeWords = jest.fn().mockResolvedValue(undefined);
  useFavWords.mockReturnValue({
    favList: [],
    wordList: [],
    mergeWords,
    clearWords: jest.fn(),
  });
  useSetting.mockReturnValue({
    setting: {
      transApis: [],
      prompts: [],
      subtitleSetting: {},
      tranboxSetting: {},
    },
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<FavWords />));

  const runImport = async (data) => {
    mergeWords.mockClear();
    await act(async () => {
      await mockImport(data);
    });
    return mergeWords.mock.calls[0]?.[0];
  };

  const makeSidebarCsv = (titleLine) =>
    [
      `\uFEFF${titleLine},,,,,,,`,
      `"https://www.youtube.com/watch?v=x",,,,,,,`,
      `,,,,,,,,`,
      "Word,Phonetic,Definition,Example1,Translation1,Example2,Translation2,Video Link",
      `"give up","","","","","","",""`,
    ].join("\n");

  expect(await runImport(makeSidebarCsv('"Never Gonna Give You Up"'))).toEqual([
    "give up",
  ]);
  expect(await runImport(makeSidebarCsv('"Despacito"'))).toEqual(["give up"]);
  expect(await runImport(makeSidebarCsv('"""A"", ""B"""'))).toEqual([
    "give up",
  ]);

  expect(await runImport("apple\tpomme\ngive up\trenoncer")).toEqual([
    "apple",
    "give up",
  ]);
  expect(await runImport('"apple\nbanana\ncherry\ngive up')).toEqual([
    "banana",
    "cherry",
    "give up",
  ]);
  expect(await runImport("pre-\n-ing\n-\n---")).toEqual(["pre-", "-ing"]);
  expect(
    await runImport("می\u200cخواهم بروم\nक्\u200dया है\ncol·legi nou")
  ).toEqual(["می\u200cخواهم بروم", "क्\u200dया है", "col·legi nou"]);

  act(() => root.unmount());
  container.remove();
});
