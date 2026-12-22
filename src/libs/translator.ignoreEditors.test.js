const originalClient = process.env.REACT_APP_CLIENT;
process.env.REACT_APP_CLIENT = "web";
afterAll(() => {
  if (originalClient === undefined) delete process.env.REACT_APP_CLIENT;
  else process.env.REACT_APP_CLIENT = originalClient;
});

jest.mock("../apis", () => ({
  apiMicrosoftDict: jest.fn(),
  apiTranslate: jest.fn(),
  apiYoudaoDict: jest.fn(),
}));
jest.mock("./msg", () => ({
  sendBgMsg: jest.fn(),
}));
jest.mock("./detect", () => ({
  tryDetectLang: jest.fn(async () => "en"),
}));
jest.mock("@streamparser/json", () => ({ JSONParser: jest.fn() }));
jest.mock("./terminologyStorage", () => ({
  loadTerminologySnapshot: jest.fn(async () => []),
}));
jest.mock("./sync", () => ({ trySyncRules: jest.fn() }));
jest.mock("./subRules", () => ({ loadOrFetchSubRules: jest.fn() }));

const { apiTranslate } = require("../apis");
const { DEFAULT_API_SETTING } = require("../config");
const { Translator } = require("./translator");

const flushAsync = async () => {
  jest.runOnlyPendingTimers();
  for (let frame = 0; frame < 3; frame++) {
    for (let i = 0; i < 8; i++) await Promise.resolve();
    jest.advanceTimersByTime(16);
  }
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe("Translator built-in editor ignore selectors", () => {
  let originalObserver;
  let originalSheet;
  let originalQueueMicrotask;
  let translator;

  beforeEach(() => {
    jest.useFakeTimers();
    originalQueueMicrotask = global.queueMicrotask;
    // Match browser observer delivery before the self-mutation guard expires.
    global.queueMicrotask = (callback) => Promise.resolve().then(callback);
    originalObserver = global.IntersectionObserver;
    global.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback;
      }
      observe(target) {
        this.callback([{ target, isIntersecting: true }]);
      }
      unobserve() {}
      disconnect() {}
    };
    originalSheet = global.CSSStyleSheet;
    global.CSSStyleSheet = class {
      replaceSync() {}
    };
    apiTranslate.mockImplementation(async ({ text }) => ({
      trText: `ZH:${text}`,
      isSame: false,
    }));
  });

  afterEach(() => {
    translator?.stop();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    global.IntersectionObserver = originalObserver;
    global.CSSStyleSheet = originalSheet;
    global.queueMicrotask = originalQueueMicrotask;
    document.body.innerHTML = "";
    jest.clearAllMocks();
  });

  test("skips code editors and editable containers while translating surrounding prose", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="desc">Write a function to compute covariance.</p>
        <div class="monaco-editor" id="monaco"><div class="view-line">import numpy as np</div></div>
        <div class="cm-editor" id="cm6"><div class="cm-line">def solve(): return 1</div></div>
        <div class="ace_editor" id="ace"><div class="ace_line">print("hi")</div></div>
        <div class="CodeMirror" id="cm5"><div>x = 1 + 2</div></div>
        <div contenteditable="" id="editable-empty">editable snippet</div>
        <div contenteditable="plaintext-only" id="editable-plain">plain snippet</div>
        <div contenteditable="TRUE" id="editable-upper">upper true snippet</div>
        <div contenteditable="PlainText-Only" id="editable-mixed">mixed plain snippet</div>
      </main>
    `;

    translator = new Translator({
      rule: {
        transOpen: "true",
        rootsSelector: "#root",
        fromLang: "en",
        toLang: "zh-CN",
        autoScan: "true",
      },
      setting: {
        preInit: false,
        transApis: [{ ...DEFAULT_API_SETTING, apiSlug: "Microsoft" }],
        mouseHoverSetting: { useMouseHover: false },
        touchModes: [],
        transInterval: 0,
        rootMargin: 0,
      },
    });
    await flushAsync();

    const desc = document.getElementById("desc");
    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(apiTranslate.mock.calls[0][0].text).toBe(
      "Write a function to compute covariance."
    );
    expect(
      desc.querySelector(`.${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
    for (const id of [
      "monaco",
      "cm6",
      "ace",
      "cm5",
      "editable-empty",
      "editable-plain",
      "editable-upper",
      "editable-mixed",
    ]) {
      expect(
        document
          .getElementById(id)
          .querySelector(`.${Translator.KISS_CLASS.warpper}`)
      ).toBeNull();
    }
  });
});
