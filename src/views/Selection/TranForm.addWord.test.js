/* eslint-disable testing-library/no-container, testing-library/no-unnecessary-act */
import { act } from "react";
import { createRoot } from "react-dom/client";
import TranForm from "./TranForm";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../hooks/I18n", () => ({
  useI18n: () => (key, fallback) => fallback || key,
}));

jest.mock("../../hooks/Setting", () => ({
  useSetting: () => ({ setting: {} }),
}));

jest.mock("../../libs/detect", () => ({
  tryDetectLang: jest.fn(async () => "en"),
}));

// 截断 AiDictCont -> FavBtn -> FavWords -> Storage -> sync -> fetch -> stream(@streamparser/json ESM) 依赖链
jest.mock(
  "../../components/TranslationPanel/DictionaryPanels",
  () => () => null
);
jest.mock("./TranCont", () => () => null);
jest.mock("./AudioBtn", () => ({
  BrowserTtsBtn: () => null,
}));
jest.mock("./CopyBtn", () => () => null);

function renderTranForm(props = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const defaultProps = {
    text: "library",
    setText: jest.fn(),
    apiSlugs: [],
    fromLang: "en",
    toLang: "zh-CN",
    toLang2: "-",
    transApis: [],
    simpleStyle: true,
    langDetector: "-",
    enDict: "Bing",
    enSug: "-",
    aiDictApiSlug: "-",
  };
  act(() => {
    root.render(<TranForm {...defaultProps} {...props} />);
  });
  return { container, root };
}

describe("TranForm kiss-add-word event payload", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  test("normalizes valid phrases and attaches examples and source when selectionSource matches", () => {
    const events = [];
    const listener = (event) => events.push(event.detail);
    document.addEventListener("kiss-add-word", listener);
    const { root } = renderTranForm({
      text: "  give   up  ",
      selectionSource: {
        text: "  give   up  ",
        sentence: "Never give up.",
        url: "https://example.com",
      },
    });
    try {
      expect(events).toEqual([
        {
          word: "give up",
          examples: [{ eng: "Never give up.", chs: "" }],
          source: {
            sentence: "Never give up.",
            url: "https://example.com",
          },
        },
      ]);
    } finally {
      document.removeEventListener("kiss-add-word", listener);
      act(() => root.unmount());
    }
  });

  test("omits examples when selectionSource sentence is blank while keeping source", () => {
    const events = [];
    const listener = (event) => events.push(event.detail);
    document.addEventListener("kiss-add-word", listener);
    const { root } = renderTranForm({
      text: "library",
      selectionSource: {
        text: "library",
        sentence: "   ",
        url: "https://example.com",
      },
    });
    try {
      expect(events).toEqual([
        {
          word: "library",
          source: {
            sentence: "",
            url: "https://example.com",
          },
        },
      ]);
    } finally {
      document.removeEventListener("kiss-add-word", listener);
      act(() => root.unmount());
    }
  });

  test("emits only word when selectionSource is absent and skips invalid inputs", () => {
    const events = [];
    const listener = (event) => events.push(event.detail);
    document.addEventListener("kiss-add-word", listener);
    const valid = renderTranForm({ text: "library" });
    const invalid1 = renderTranForm({ text: "chapter 12" });
    const invalid2 = renderTranForm({ text: "This is a sentence." });
    try {
      expect(events).toEqual([{ word: "library" }]);
    } finally {
      document.removeEventListener("kiss-add-word", listener);
      act(() => valid.root.unmount());
      act(() => invalid1.root.unmount());
      act(() => invalid2.root.unmount());
    }
  });
});
