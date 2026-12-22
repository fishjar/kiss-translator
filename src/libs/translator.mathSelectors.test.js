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

describe("Translator default math selectors", () => {
  let originalObserver;
  let originalSheet;
  let originalQueueMicrotask;
  let originalGetComputedStyle;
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
    originalGetComputedStyle = window.getComputedStyle;
    window.getComputedStyle = (el) => {
      const style = originalGetComputedStyle(el);
      const cls = el.classList;
      let display = style.display;
      if (cls?.contains("katex-display")) display = "block";
      else if (cls?.contains("katex")) display = "inline-block";
      else if (cls?.contains("vlist-r")) display = "table-row";
      else if (el.tagName === "LI" || el.tagName === "MAIN") display = "block";
      return {
        ...style,
        display,
        getPropertyValue: (prop) =>
          prop === "display" ? display : style.getPropertyValue(prop),
      };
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
    window.getComputedStyle = originalGetComputedStyle;
    document.body.innerHTML = "";
    jest.clearAllMocks();
  });

  test("keeps inline KaTeX formulas intact inside a single sentence and skips display KaTeX", async () => {
    document.body.innerHTML = `
      <main id="root">
        <li id="item">With <span class="katex"><span class="katex-html"><span class="vlist-r">x</span></span></span> the mean of feature <span class="katex"><span class="katex-html"><span class="vlist-r">i</span></span></span>, divide by <span class="katex"><span class="katex-html"><span class="vlist-r">N - 1</span></span></span>.</li>
        <span class="katex-display" id="disp"><span class="katex">y = ax + b</span></span>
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

    const item = document.getElementById("item");
    const disp = document.getElementById("disp");
    expect(apiTranslate).toHaveBeenCalledTimes(1);
    const sentText = apiTranslate.mock.calls[0][0].text;
    expect(sentText).toContain("With");
    expect(sentText).toContain("divide by");
    expect(sentText).not.toContain("vlist-r");
    expect(sentText).not.toContain("N - 1");
    expect(
      item.querySelector(
        `.${Translator.KISS_CLASS.warpper} .${Translator.KISS_CLASS.inner} .katex`
      )
    ).not.toBeNull();
    expect(disp.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
  });
});
