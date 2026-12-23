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
const { loadTerminologySnapshot } = require("./terminologyStorage");
const { DEFAULT_API_SETTING } = require("../config");
const { Translator } = require("./translator");
const { normalizeSelectionRect } = require("./areaSelectGeometry");

const makeRect = (left, top, width, height) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  width,
  height,
});

const flushAsync = async () => {
  jest.runOnlyPendingTimers();
  for (let frame = 0; frame < 3; frame++) {
    for (let i = 0; i < 8; i++) await Promise.resolve();
    jest.advanceTimersByTime(16);
  }
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe("Translator partial area selection", () => {
  let originalObserver;
  let originalSheet;
  let originalQueueMicrotask;
  let translator;
  let unobservedNodes;

  beforeEach(() => {
    jest.useFakeTimers();
    unobservedNodes = [];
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
      unobserve(target) {
        unobservedNodes.push(target);
      }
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

  const createInstance = (rule = {}) => {
    translator = new Translator({
      rule: {
        transOpen: "false",
        rootsSelector: "#root",
        fromLang: "en",
        toLang: "zh-CN",
        autoScan: "true",
        ...rule,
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
    return translator;
  };

  test("translates only the boxed DOM region in bilingual mode and restores cleanly", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="p1">First untouched paragraph</p>
        <p id="p2">Second selected paragraph</p>
        <p id="p3">Third untouched paragraph</p>
      </main>
    `;
    const p1 = document.getElementById("p1");
    const p2 = document.getElementById("p2");
    const p3 = document.getElementById("p3");
    p1.getBoundingClientRect = () => makeRect(20, 40, 400, 40);
    p2.getBoundingClientRect = () => makeRect(20, 140, 400, 40);
    p3.getBoundingClientRect = () => makeRect(20, 240, 400, 40);

    createInstance();
    const sel = normalizeSelectionRect(10, 120, 450, 190, {
      width: 1000,
      height: 800,
    });
    const hits = translator.collectTargetsInRect(sel);

    expect(hits).toEqual([p2]);
    expect(translator.getRegionSelectionStats(hits)).toEqual({
      total: 1,
      translated: 0,
      untranslated: 1,
    });

    await translator.translateRegionNodes(hits);
    await flushAsync();

    expect(p1.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
    expect(p3.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
    expect(p2.textContent).toContain("Second selected paragraph");
    expect(p2.textContent).toContain("ZH:Second selected paragraph");
    expect(translator.rule.transOpen).toBe("false");
    expect(translator.getRegionSelectionStats(hits)).toEqual({
      total: 1,
      translated: 1,
      untranslated: 0,
    });

    // Style & transOnly updates sync partially translated nodes too.
    translator.updateRule({ transOnly: "true" });
    await flushAsync();
    expect(p2.textContent).toBe("ZH:Second selected paragraph");
    expect(
      p2.querySelector(`template.${Translator.KISS_CLASS.backup}`)?.content
        .textContent
    ).toBe("Second selected paragraph");

    translator.updateRule({ transOnly: "false" });
    await flushAsync();
    expect(p2.textContent).toContain("Second selected paragraph");
    expect(p2.textContent).toContain("ZH:Second selected paragraph");

    // Restore only the boxed node.
    const restored = translator.restoreRegionNodes(hits);
    expect(restored).toEqual({ total: 1, restored: 1 });
    expect(p2.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
    expect(p2.textContent).toContain("Second selected paragraph");
  });

  test("falls back to smart scanning inside user-boxed regions when autoScan is false", async () => {
    document.body.innerHTML = `
      <main id="root">
        <h1 id="title">Heading</h1>
        <p id="body">Unlisted paragraph inside box</p>
      </main>
    `;
    const title = document.getElementById("title");
    const body = document.getElementById("body");
    title.getBoundingClientRect = () => makeRect(20, 20, 300, 40);
    body.getBoundingClientRect = () => makeRect(20, 120, 300, 40);

    createInstance({ autoScan: "false", selector: "h1" });
    const hits = translator.collectTargetsInRect(
      normalizeSelectionRect(10, 100, 400, 180, { width: 1000, height: 800 })
    );
    expect(hits).toEqual([body]);

    await translator.translateRegionNodes(hits);
    await flushAsync();

    expect(title.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
    expect(body.textContent).toContain("ZH:Unlisted paragraph inside box");
  });

  test("loads terminology tables before translating a selected region", async () => {
    loadTerminologySnapshot.mockResolvedValueOnce([
      {
        id: "t1",
        entries: [{ source: "PixPin", target: "贴图工具" }],
      },
    ]);
    document.body.innerHTML = `<main id="root"><p id="p">PixPin region</p></main>`;
    const p = document.getElementById("p");
    p.getBoundingClientRect = () => makeRect(20, 40, 300, 40);

    createInstance({ termsList: ["t1"] });
    const hits = translator.collectTargetsInRect(
      normalizeSelectionRect(10, 20, 350, 100, { width: 1000, height: 800 })
    );
    await translator.translateRegionNodes(hits);
    await flushAsync();

    expect(loadTerminologySnapshot).toHaveBeenCalledTimes(1);
    expect(p.querySelector(`.${Translator.KISS_CLASS.warpper}`)).not.toBeNull();
  });

  test("full-page enable still starts when triggered while region terminology is loading", async () => {
    let resolveTables;
    loadTerminologySnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTables = resolve;
        })
    );
    document.body.innerHTML = `
      <main id="root">
        <p id="p1">Selected region text</p>
        <p id="p2">Outside region text</p>
      </main>
    `;
    const p1 = document.getElementById("p1");
    const p2 = document.getElementById("p2");
    p1.getBoundingClientRect = () => makeRect(20, 40, 300, 40);
    p2.getBoundingClientRect = () => makeRect(20, 140, 300, 40);

    createInstance({ termsList: ["t1"] });
    const hits = translator.collectTargetsInRect(
      normalizeSelectionRect(10, 20, 350, 90, { width: 1000, height: 800 })
    );
    const regionTask = translator.translateRegionNodes(hits);
    const enableTask = translator.enable();

    expect(loadTerminologySnapshot).toHaveBeenCalledTimes(1);
    resolveTables([{ id: "t1", entries: [] }]);

    await Promise.all([regionTask, enableTask]);
    await flushAsync();

    expect(translator.rule.transOpen).toBe("true");
    expect(p1.textContent).toContain("ZH:Selected region text");
    expect(p2.textContent).toContain("ZH:Outside region text");
  });

  test("aborts pending region translation if runId changes while terminology loads", async () => {
    let resolveTables;
    loadTerminologySnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTables = resolve;
        })
    );
    document.body.innerHTML = `<main id="root"><p id="p">Pending region</p></main>`;
    const p = document.getElementById("p");
    p.getBoundingClientRect = () => makeRect(20, 40, 300, 40);

    createInstance({ termsList: ["t1"] });
    const regionTask = translator.translateRegionNodes([p]);
    translator.disable();
    resolveTables([{ id: "t1", entries: [] }]);

    const result = await regionTask;
    await flushAsync();

    expect(result).toEqual({ total: 1, translated: 0 });
    expect(p.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
  });

  test("unobserves restored nodes when full-page translation is off and prunes detached nodes", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="p1">Detached soon</p>
        <p id="p2">Kept paragraph</p>
      </main>
    `;
    const p1 = document.getElementById("p1");
    const p2 = document.getElementById("p2");
    p1.getBoundingClientRect = () => makeRect(20, 40, 300, 40);
    p2.getBoundingClientRect = () => makeRect(20, 140, 300, 40);

    createInstance();
    await translator.translateRegionNodes([p1, p2]);
    await flushAsync();

    p1.remove();
    const restored = translator.restoreRegionNodes([p2]);
    expect(restored).toEqual({ total: 1, restored: 1 });
    expect(unobservedNodes).toContain(p1);
    expect(unobservedNodes).toContain(p2);
  });
});
