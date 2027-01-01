// The DOM fixtures exercise the web injector without extension runtime mocks.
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
  tryDetectLang: jest.fn(),
}));
jest.mock("@streamparser/json", () => ({ JSONParser: jest.fn() }));
jest.mock("./terminologyStorage", () => ({
  loadTerminologySnapshot: jest.fn(async () => []),
}));
jest.mock("./sync", () => ({ trySyncRules: jest.fn() }));
jest.mock("./subRules", () => ({ loadOrFetchSubRules: jest.fn() }));

const { apiMicrosoftDict, apiTranslate, apiYoudaoDict } = require("../apis");
const { tryDetectLang } = require("./detect");
const {
  DEFAULT_API_SETTING,
  EVENT_FAVORITE_WORD_CHANGE,
  OPT_DICT_BING,
  OPT_DICT_YOUDAO,
} = require("../config");
const {
  DEFAULT_KEEP_SELECTOR,
  OPT_HIGHLIGHT_WORDS_AFTERTRANS,
  OPT_HIGHLIGHT_WORDS_BEFORETRANS,
  OPT_HIGHLIGHT_WORDS_BOTH,
  OPT_HIGHLIGHT_WORDS_DISABLE,
} = require("../config/rules");
const { Translator } = require("./translator");

const flushAsync = async () => {
  jest.runOnlyPendingTimers();
  // Drain detection/request microtasks and the insertion/rendering frames.
  for (let frame = 0; frame < 2; frame++) {
    for (let i = 0; i < 8; i++) await Promise.resolve();
    jest.advanceTimersByTime(16);
  }
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

const flushMutations = async () => {
  await Promise.resolve();
  await flushAsync();
  await flushAsync();
  await flushAsync();
};

const createdTranslators = [];

const hoverNode = async (node, x = 20, y = 20) => {
  node.dispatchEvent(
    new MouseEvent("mousemove", {
      bubbles: true,
      clientX: x,
      clientY: y,
    })
  );
  jest.advanceTimersByTime(100);
  await Promise.resolve();
  await Promise.resolve();
};

const createApiSetting = (apiSlug, isDisabled = false) => ({
  ...DEFAULT_API_SETTING,
  apiSlug,
  apiName: apiSlug,
  isDisabled,
});

function createTranslator(rule = {}, setting = {}, favWords = []) {
  const translator = new Translator({
    rule: {
      transOpen: "true",
      rootsSelector: "#root",
      fromLang: "en",
      toLang: "zh-CN",
      autoScan: "true",
      hasShadowroot: "false",
      scanAll: "false",
      transTitle: "false",
      ...rule,
    },
    setting: {
      transInterval: 0,
      rootMargin: 0,
      mouseHoverSetting: {},
      customStyles: [],
      transApis: [createApiSetting(DEFAULT_API_SETTING.apiSlug)],
      ...setting,
    },
    favWords,
  });
  createdTranslators.push(translator);
  return translator;
}

function createPlainTextTranslator(rule = {}, setting = {}) {
  const translator = createTranslator(
    {
      transOpen: "false",
      ...rule,
    },
    {
      preInit: false,
      ...setting,
    }
  );

  translator.updateRule({ isPlainText: true });
  translator.enable();

  return translator;
}

describe("Translator rule styles", () => {
  describe("manual terminology snapshots", () => {
    const table = {
      id: "hover-topic",
      name: "Topic",
      description: "",
      terms: "act,行动",
      aiTerms: "component,表组件",
      normalMatchMode: "auto",
    };
    const setup = (apiSlug = "bubble") => {
      document.body.innerHTML =
        '<main id="root"><p id="target">act component</p></main>';
      const pageApi = createApiSetting("page");
      const bubbleApi = {
        ...createApiSetting("bubble"),
        termsList: [table.id],
        aiTerms: "component,接口组件",
      };
      return createTranslator(
        {
          transOpen: "false",
          apiSlug: "page",
          aiTerms: "component,规则组件",
          ...(apiSlug === "*" && { termsList: [table.id] }),
        },
        {
          preInit: true,
          transApis: [pageApi, bubbleApi],
          mouseHoverSetting: {
            useMouseHover: true,
            displayMode: "bubble",
            apiSlug,
            mouseHoverKey: [],
            mouseHoverKey2: [],
          },
        }
      );
    };
    test.each(["bubble", "*"])(
      "loads tables with page translation disabled (%s)",
      async (apiSlug) => {
        const { loadTerminologySnapshot } = require("./terminologyStorage");
        const {
          compileTerminology,
          terminologySourceList,
          protectTerminologyText,
        } = require("./terminology");
        loadTerminologySnapshot.mockResolvedValue([table]);
        apiTranslate.mockImplementation(async (args) => {
          const resolved = compileTerminology(
            [...terminologySourceList(args.scene), args.apiSetting],
            args.terminologyTables
          );
          expect(resolved.glossary.component).toBe("规则组件");
          const protection = protectTerminologyText(
            args.text,
            resolved.normalEntries
          );
          expect(protection.text).not.toContain("act");
          expect(args.normalTermsApplied).toBe(false);
          return { trText: protection.restore(protection.text) };
        });
        setup(apiSlug);
        await hoverNode(document.getElementById("target"));
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(
          document.querySelector(".kiss-translator-hover-bubble").textContent
        ).toBe("行动 component");
      }
    );
    test.each(["stop", "service"])(
      "discards a pending hover snapshot after %s",
      async (action) => {
        const { loadTerminologySnapshot } = require("./terminologyStorage");
        let resolve;
        loadTerminologySnapshot.mockImplementationOnce(
          () =>
            new Promise((done) => {
              resolve = done;
            })
        );
        const translator = setup();
        await hoverNode(document.getElementById("target"));
        await flushAsync();
        expect(resolve).toEqual(expect.any(Function));
        if (action === "stop") translator.stop();
        else translator.updateApiSettings([createApiSetting("page")]);
        resolve([table]);
        await flushAsync();
        expect(apiTranslate).not.toHaveBeenCalled();
      }
    );
  });
  test("stop restores the original page without switching off translation", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Original article text</p></main>';
    const translator = createTranslator();
    await flushAsync();
    expect(document.querySelector(".kiss-translator-wrapper")).not.toBeNull();

    translator.stop();
    expect(document.querySelector(".kiss-translator-wrapper")).toBeNull();
    expect(translator.rule.transOpen).toBe("true");

    const replacement = createTranslator(translator.rule);
    await flushAsync();
    expect(document.querySelector(".kiss-translator-wrapper")).not.toBeNull();
    replacement.toggle();
    expect(replacement.rule.transOpen).toBe("false");
    expect(document.querySelector(".kiss-translator-wrapper")).toBeNull();
  });

  test("a stopped translator cannot start when the document finishes loading", async () => {
    document.body.innerHTML = '<main id="root"><p>New article text</p></main>';
    const readyState = jest
      .spyOn(document, "readyState", "get")
      .mockReturnValue("loading");
    try {
      const translator = createTranslator();
      translator.stop();
      document.dispatchEvent(new Event("DOMContentLoaded"));
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
      expect(translator.rule.transOpen).toBe("true");
    } finally {
      readyState.mockRestore();
    }
  });

  test("manual enable survives recreation while terminology is loading", async () => {
    const { loadTerminologySnapshot } = require("./terminologyStorage");
    const loads = [];
    loadTerminologySnapshot.mockImplementation(
      () => new Promise((resolve) => loads.push(resolve))
    );
    document.body.innerHTML = '<main id="root"><p>New article text</p></main>';
    const translator = createTranslator({
      transOpen: "false",
      termsList: ["topic"],
    });

    translator.enable();
    const snapshot = translator.rule;
    expect(snapshot.transOpen).toBe("true");
    translator.stop();
    createTranslator(snapshot);
    expect(loadTerminologySnapshot).toHaveBeenCalledTimes(2);

    loads[0]([]);
    await flushAsync();
    expect(apiTranslate).not.toHaveBeenCalled();
    loads[1]([{ id: "topic", terms: "", aiTerms: "" }]);
    await flushAsync();
    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".kiss-translator-wrapper")).not.toBeNull();
  });

  test("disabling during terminology loading keeps translation off after recreation", async () => {
    const { loadTerminologySnapshot } = require("./terminologyStorage");
    loadTerminologySnapshot.mockResolvedValue([]);
    document.body.innerHTML = '<main id="root"><p>New article text</p></main>';
    const translator = createTranslator({ termsList: ["topic"] });
    translator.disable();
    expect(translator.rule.transOpen).toBe("false");
    translator.stop();
    createTranslator(translator.rule);
    await flushAsync();
    expect(loadTerminologySnapshot).toHaveBeenCalledTimes(1);
    expect(apiTranslate).not.toHaveBeenCalled();
  });

  test.each(["toggle", "change-table"])(
    "%s during table loading ignores the canceled snapshot",
    async (action) => {
      const { loadTerminologySnapshot } = require("./terminologyStorage");
      let first, second;
      loadTerminologySnapshot
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              first = resolve;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              second = resolve;
            })
        );
      document.body.innerHTML = '<main id="root"><p>act react</p></main>';
      apiTranslate.mockImplementation(async ({ text }) => ({ trText: text }));
      const translator = createTranslator({ termsList: ["topic"] });
      await flushAsync();
      if (action === "toggle") {
        translator.disable();
        translator.enable();
      } else translator.updateRule({ termsList: ["other"] });
      expect(loadTerminologySnapshot).toHaveBeenCalledTimes(2);
      first([]);
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
      second([
        {
          id: action === "toggle" ? "topic" : "other",
          name: "Topic",
          description: "",
          terms: "act,行动",
          aiTerms: "",
          normalMatchMode: "auto",
        },
      ]);
      await flushAsync();
      expect(
        document.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
      ).toBe("行动 react");
    }
  );

  test.each(["disable", "stop", "rescan", "source", "target", "service"])(
    "cancels pending webpage requests on %s and isolates the next session",
    async (action) => {
      document.body.innerHTML =
        '<main id="root"><p>Pending article translation</p></main>';
      apiTranslate.mockImplementation(() => new Promise(() => {}));
      const translator = createTranslator(
        {},
        {
          transApis: [
            createApiSetting(DEFAULT_API_SETTING.apiSlug),
            createApiSetting("next-service"),
          ],
        }
      );
      await flushAsync();
      const oldRequest = apiTranslate.mock.calls[0][0];
      expect(oldRequest.signal).toBeDefined();
      expect(oldRequest.signal.aborted).toBe(false);

      if (action === "source") translator.updateRule({ fromLang: "auto" });
      else if (action === "target") translator.updateRule({ toLang: "ja" });
      else if (action === "service")
        translator.updateRule({ apiSlug: "next-service" });
      else translator[action]();
      expect(oldRequest.signal.aborted).toBe(true);
      if (action === "disable" || action === "stop") translator.enable();
      await flushAsync();
      const nextRequest = apiTranslate.mock.calls.at(-1)[0];
      expect(nextRequest.signal).not.toBe(oldRequest.signal);
      expect(nextRequest.signal.aborted).toBe(false);
    }
  );

  test("stopping webpage translation leaves unrelated queued requests intact", async () => {
    const { getFetchPool } = require("./pool");
    document.body.innerHTML =
      '<main id="root"><p>Article translation</p></main>';
    const translator = createTranslator();
    await flushAsync();
    const otherTask = jest.fn();
    const pending = getFetchPool(0, 1).push(otherTask);
    translator.disable();
    jest.runOnlyPendingTimers();
    await pending;
    expect(otherTask).toHaveBeenCalledTimes(1);
  });

  test("style changes preserve the active webpage request", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Pending article translation</p></main>';
    apiTranslate.mockImplementation(() => new Promise(() => {}));
    const translator = createTranslator();
    await flushAsync();
    const request = apiTranslate.mock.calls[0][0];
    translator.updateRule({ textStyle: "fuzzy" });
    expect(request.signal).toBeDefined();
    expect(request.signal.aborted).toBe(false);
    expect(apiTranslate).toHaveBeenCalledTimes(1);
  });

  test.each([
    [undefined, "under_line", ["style_none", "fuzzy", "style_none"]],
    [["fuzzy", "mine", "style_none"], "fuzzy", ["mine", "style_none", "fuzzy"]],
    [["mine"], "style_none", ["mine", "mine"]],
    [[], "under_line", ["under_line"]],
  ])(
    "cycles webpage styles in %j from %s",
    (styleCycle, textStyle, expected) => {
      const translator = createTranslator(
        { textStyle, transOpen: "false" },
        {
          ...(styleCycle && { styleCycle }),
          customStyles: [{ styleSlug: "mine", styleCode: "color: red;" }],
        }
      );
      const updateRule = jest.spyOn(translator, "updateRule");
      let currentStyle = textStyle;
      for (const nextStyle of expected) {
        updateRule.mockClear();
        translator.toggleStyle();
        expect(translator.rule.textStyle).toBe(nextStyle);
        expect(updateRule).toHaveBeenCalledTimes(
          Number(currentStyle !== nextStyle)
        );
        currentStyle = nextStyle;
      }
    }
  );

  test("late cancellation of an old language request does not replace the new translation", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Article translation</p></main>';
    const pending = [];
    apiTranslate.mockImplementation(
      () => new Promise((resolve, reject) => pending.push({ resolve, reject }))
    );
    const translator = createTranslator();
    await flushAsync();
    translator.updateRule({ fromLang: "auto" });
    await flushAsync();
    expect(pending).toHaveLength(2);
    pending[1].resolve({ trText: "Current translation", isSame: false });
    await flushAsync();
    pending[0].reject(new DOMException("Cancelled", "AbortError"));
    await flushAsync();
    expect(document.querySelector(".kiss-translator-inner").textContent).toBe(
      "Current translation"
    );
  });

  test("stopping cancels both title and body requests", async () => {
    document.title = "Pending page title";
    document.body.innerHTML =
      '<main id="root"><p>Pending article translation</p></main>';
    apiTranslate.mockImplementation(() => new Promise(() => {}));
    const translator = createTranslator({ transTitle: "true" });
    await flushAsync();
    expect(apiTranslate.mock.calls.map(([args]) => args.text)).toContain(
      "Pending page title"
    );
    translator.disable();
    expect(apiTranslate.mock.calls.every(([args]) => args.signal.aborted)).toBe(
      true
    );
  });

  test("editor preview shares targets without modifying DOM or sending requests", () => {
    document.body.innerHTML =
      '<main id="root"><article><p id="a">First article text</p><p id="b" class="excluded">Ignored paragraph text</p></article></main>';
    const translator = createTranslator(
      { transOpen: "false", ignoreSelector: ".excluded" },
      { preInit: false }
    );
    const before = document.body.innerHTML;
    expect(translator.previewRule().targets.map((node) => node.id)).toEqual([
      "a",
    ]);
    expect(document.body.innerHTML).toBe(before);
    expect(apiTranslate).not.toHaveBeenCalled();
    expect(tryDetectLang).not.toHaveBeenCalled();
  });

  test("preview skips the KISS UI ancestor lookup for a nonmatching keep selector", () => {
    document.body.innerHTML = '<main id="root"><p>Plain paragraph</p></main>';
    const translator = createTranslator(
      { transOpen: "false", keepSelector: "code" },
      { preInit: false }
    );
    const paragraph = document.querySelector("p");
    const closest = jest.spyOn(paragraph, "closest");
    try {
      expect(translator.previewRule().targets).toEqual([paragraph]);
      expect(closest).not.toHaveBeenCalledWith(Translator.KISS_IGNORE_SELECTOR);
    } finally {
      closest.mockRestore();
    }
  });

  test("translation does not force unloaded inline images to zero size", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Mod description <img id="preview" src="preview.jpg"></p></main>';
    const image = document.getElementById("preview");
    Object.defineProperties(image, {
      offsetWidth: { configurable: true, value: 0 },
      offsetHeight: { configurable: true, value: 0 },
    });
    createTranslator();
    await flushAsync();

    expect(image.style.width).toBe("");
    expect(image.style.height).toBe("");
    expect(apiTranslate).toHaveBeenCalledTimes(1);
  });

  test("changing manual targets removes old translations and discovers new targets", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="a">First article text</p><p id="b">Second article text</p></main>';
    const translator = createTranslator({ autoScan: "false", selector: "#a" });
    await flushAsync();
    await flushAsync();
    expect(
      document.querySelector("#a .kiss-translator-wrapper")
    ).not.toBeNull();
    translator.updateRule({ selector: "#b" });
    await flushAsync();
    await flushAsync();
    expect(document.querySelector("#a .kiss-translator-wrapper")).toBeNull();
    expect(
      document.querySelector("#b .kiss-translator-wrapper")
    ).not.toBeNull();
  });

  test("entering the editor invalidates pending language detection and restores the switch", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Pending original article text</p></main>';
    let finishDetect;
    tryDetectLang.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishDetect = resolve;
        })
    );
    const translator = createTranslator({ fromLang: "auto" });
    await flushAsync();
    const state = translator.beginRuleEditing();
    expect(state.enabled).toBe(true);
    finishDetect("en");
    await flushAsync();
    expect(apiTranslate).not.toHaveBeenCalled();
    expect(document.querySelector(".kiss-translator-wrapper")).toBeNull();
    translator.updateRule({ selector: ":not(*)", autoScan: "false" });
    translator.endRuleEditing(state);
    expect(translator.rule.transOpen).toBe("true");
    expect(translator.previewRule().targets).toEqual([]);
  });

  test.each([false, true])(
    "retries pending language detection across a translation toggle (enable before detection finishes: %s)",
    async (enableBeforeDetection) => {
      document.body.innerHTML =
        '<main id="root"><p>Article pending language detection</p></main>';
      let finishDetect;
      tryDetectLang.mockImplementationOnce(
        () => new Promise((resolve) => (finishDetect = resolve))
      );
      const translator = createTranslator({ fromLang: "auto" });
      await flushAsync();
      expect(finishDetect).toBeDefined();

      translator.disable();
      if (enableBeforeDetection) translator.enable();
      finishDetect("en");
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(enableBeforeDetection ? 1 : 0);
      if (!enableBeforeDetection) translator.enable();
      await flushAsync();
      await flushAsync();

      expect(tryDetectLang).toHaveBeenCalledTimes(2);
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(document.querySelector(".kiss-translator-wrapper")).not.toBeNull();
    }
  );

  test("a stale detection does not clear a newer task after rescanning", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Article with overlapping language detections</p></main>';
    const detections = [];
    tryDetectLang.mockImplementation(
      () => new Promise((resolve) => detections.push(resolve))
    );
    const translator = createTranslator({ fromLang: "auto" });
    await flushAsync();
    translator.rescan();
    await flushAsync();
    expect(detections).toHaveLength(2);

    detections[0]("en");
    await flushAsync();
    translator.updateRule({ transOnly: "true" });
    await flushAsync();
    expect(detections).toHaveLength(2);
    expect(apiTranslate).not.toHaveBeenCalled();

    detections[1]("en");
    await flushAsync();
    await flushAsync();
    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(".kiss-translator-wrapper")).toHaveLength(
      1
    );
  });

  test.each(["false", "true"])(
    "preserves injected CSS throughout editing without rerunning initialization JS (transOpen: %s)",
    async (transOpen) => {
      document.body.innerHTML =
        '<main id="root"><p>Article with site-specific styling</p></main>';
      const translator = createTranslator(
        {
          transOpen,
          injectCss: "#root { color: red; }",
          injectJs: "KT.apiDectect('rule initialization');",
        },
        { preInit: true }
      );
      await flushAsync();
      const selector = 'style[data-source="kiss-inject injectInternalCss"]';
      const style = document.querySelector(selector);
      expect(style).not.toBeNull();
      const state = translator.beginRuleEditing();
      expect(document.querySelector(selector)).toBe(style);
      expect(translator.rule.transOpen).toBe("false");

      translator.setRuleEditingPreview(true);
      await flushAsync();
      expect(translator.rule.transOpen).toBe("true");
      translator.setRuleEditingPreview(false);
      expect(translator.rule.transOpen).toBe("false");
      translator.endRuleEditing(state);
      await flushAsync();
      expect(translator.rule.transOpen).toBe(transOpen);
      expect(document.querySelector(selector)).toBe(style);
      expect(document.querySelectorAll(selector)).toHaveLength(1);
      // MV3 合规版本不再执行 injectJs，避免动态脚本注入
      expect(tryDetectLang).not.toHaveBeenCalled();

      translator.stop();
      expect(document.querySelector(selector)).toBeNull();
    }
  );

  test.each([false, true])(
    "keeps pending and subsequent DOM rescans across a translation toggle (enable before idle: %s)",
    async (enableBeforeIdle) => {
      document.body.innerHTML =
        '<main id="root"><p>Initial original article text</p></main>';
      const translator = createTranslator();
      await flushAsync();
      await flushAsync();

      const root = document.querySelector("#root");
      root.insertAdjacentHTML(
        "beforeend",
        '<p id="pending">Article added before disabling translation</p>'
      );
      await Promise.resolve();
      translator.disable();
      if (enableBeforeIdle) translator.enable();
      await flushAsync();
      await flushAsync();
      if (!enableBeforeIdle) translator.enable();
      await flushAsync();
      await flushAsync();
      expect(
        document.querySelector("#pending .kiss-translator-wrapper")
      ).not.toBeNull();

      apiTranslate.mockClear();
      root.insertAdjacentHTML(
        "beforeend",
        '<p id="later">Article added after enabling translation</p>'
      );
      await Promise.resolve();
      await flushAsync();
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalled();
      expect(
        document.querySelector("#later .kiss-translator-wrapper")
      ).not.toBeNull();
    }
  );

  test("manual preview excludes roots under ignored ancestors", () => {
    document.body.innerHTML =
      '<div class="excluded"><main id="root"><p>Ignored article text</p></main></div>';
    const translator = createTranslator(
      {
        transOpen: "false",
        autoScan: "false",
        selector: "p",
        ignoreSelector: ".excluded",
      },
      { preInit: false }
    );
    expect(translator.previewRule().targets).toEqual([]);
  });

  describe("expanded X posts", () => {
    const wrapperSelector = ".kiss-translator-wrapper";

    test.each([false, true])(
      "translates the expanded body and preserves links (wrapper removed by page: %s)",
      async (removeWrapper) => {
        const { BUILTIN_RULES } = require("../config/rules");
        document.body.innerHTML = `<main id="root"><article><div class="text-body" dir="auto" lang="en"><span id="_r_ci_-text"><span>Short version of the post.</span></span> <button type="button" lang="zh-cn">显示更多</button></div></article></main>`;
        const selector = ".text-body[dir='auto']";
        createTranslator(
          BUILTIN_RULES.find(
            (rule) => rule.pattern === "://twitter.com/, https://x.com/"
          )
        );
        await flushMutations();

        const host = document.querySelector(selector);
        const oldWrapper = host.querySelector(wrapperSelector);
        expect(oldWrapper).not.toBeNull();
        apiTranslate.mockClear();

        const fullText =
          "Short version of the post. Here are the full details.";
        const expandedContent = `<span>${fullText}</span> <span class="link-wrapper"><a href="/reference">Reference link</a></span>`;
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text.replace(fullText, "Expanded translation."),
          isSame: false,
        }));
        if (removeWrapper) {
          host.innerHTML = `<span id="_r_ci_-text">${expandedContent}</span>`;
        } else {
          host.firstElementChild.innerHTML = expandedContent;
          host.querySelector("button").remove();
        }
        expect(oldWrapper.isConnected).toBe(!removeWrapper);
        await flushMutations();

        expect(oldWrapper.isConnected).toBe(false);
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toContain(fullText);
        expect(apiTranslate.mock.calls[0][0].text).not.toContain(
          "Reference link"
        );
        expect(host.querySelectorAll(wrapperSelector)).toHaveLength(1);
        const translatedLink = host.querySelector(
          `${wrapperSelector} .link-wrapper > a`
        );
        expect(translatedLink?.textContent).toBe("Reference link");
        expect(translatedLink?.getAttribute("href")).toBe("/reference");
      }
    );
  });

  test.each([false, true])(
    "retranslates updated text in translate-all mode (wrapper removed by page: %s)",
    async (removeWrapper) => {
      document.body.innerHTML =
        '<main id="root"><p>Initial paragraph.</p></main>';
      createTranslator(
        {},
        {
          transApis: [
            {
              ...createApiSetting(DEFAULT_API_SETTING.apiSlug),
              transAllnow: true,
            },
          ],
        }
      );
      await flushMutations();

      const paragraph = document.querySelector("p");
      const wrapperSelector = ".kiss-translator-wrapper";
      const oldWrapper = paragraph.querySelector(wrapperSelector);
      expect(oldWrapper).not.toBeNull();
      apiTranslate.mockClear();

      const updatedText = "Updated paragraph.";
      if (removeWrapper) paragraph.textContent = updatedText;
      else paragraph.firstChild.nodeValue = updatedText;
      expect(oldWrapper.isConnected).toBe(!removeWrapper);
      await flushMutations();

      expect(oldWrapper.isConnected).toBe(false);
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        updatedText,
      ]);
      expect(paragraph.querySelectorAll(wrapperSelector)).toHaveLength(1);
    }
  );

  describe("DOM reorder rescans", () => {
    const wrapperSelector = `.${Translator.KISS_CLASS.warpper}`;
    beforeEach(() => {
      const style = document.createElement("style");
      style.textContent = "span, kiss-translator { display: inline; }";
      document.head.appendChild(style);
    });

    test.each(
      [{}, { autoScan: "false", selector: "p" }].flatMap((scanRule) =>
        [
          {},
          { wrapOriginal: "true" },
          { transOnly: "true" },
          { wrapOriginal: "true", transOnly: "true" },
        ].map((displayRule) => ({ ...scanRule, ...displayRule }))
      )
    )(
      "keeps existing wrappers while reordered cards and new cards are scanned (%j)",
      async (rule) => {
        document.body.innerHTML =
          '<main id="root"><article id="first"><p>First card paragraph.</p></article><article id="second"><p>Second card paragraph.</p></article></main>';
        createTranslator(rule);
        await flushMutations();
        const root = document.getElementById("root");
        const first = document.getElementById("first");
        const wrappers = [...root.querySelectorAll(wrapperSelector)];
        expect(wrappers).toHaveLength(2);
        apiTranslate.mockClear();

        for (let i = 0; i < 3; i++) {
          root.appendChild(first);
          await flushMutations();
          root.insertBefore(first, root.firstChild);
          await flushMutations();
        }
        expect([...root.querySelectorAll(wrapperSelector)]).toEqual(wrappers);
        expect(apiTranslate).not.toHaveBeenCalled();

        root.appendChild(first);
        const added = document.createElement("article");
        added.innerHTML = "<p>New card paragraph.</p>";
        root.appendChild(added);
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe("New card paragraph.");
        expect(added.querySelector(wrapperSelector)).not.toBeNull();
        expect(wrappers.every((wrapper) => wrapper.isConnected)).toBe(true);
      }
    );

    test("retains a pending response while its card is reordered", async () => {
      document.body.innerHTML =
        '<main id="root"><article><p>Pending card paragraph.</p></article><article><p>Stable card paragraph.</p></article></main>';
      let finish;
      apiTranslate.mockImplementation(({ text }) =>
        text === "Pending card paragraph."
          ? new Promise((resolve) => (finish = resolve))
          : Promise.resolve({ trText: "Stable translation", isSame: false })
      );
      createTranslator();
      await flushMutations();
      const root = document.getElementById("root");
      const card = root.firstElementChild;
      const wrapper = card.querySelector(wrapperSelector);
      root.appendChild(card);
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(2);
      expect(card.querySelector(wrapperSelector)).toBe(wrapper);
      finish({ trText: "Completed pending translation", isSame: false });
      await flushMutations();
      expect(wrapper.textContent).toContain("Completed pending translation");
    });

    test.each([
      {},
      { wrapOriginal: "true" },
      { transOnly: "true" },
      { wrapOriginal: "true", transOnly: "true" },
    ])(
      "renders a queued response after its card is reordered (%j)",
      async (rule) => {
        const frames = new Map();
        let frameId = 0;
        const requestFrame = jest
          .spyOn(window, "requestAnimationFrame")
          .mockImplementation((callback) => {
            frames.set(++frameId, callback);
            return frameId;
          });
        const cancelFrame = jest
          .spyOn(window, "cancelAnimationFrame")
          .mockImplementation((id) => frames.delete(id));
        const runFrame = async () => {
          const callbacks = [...frames.values()];
          frames.clear();
          callbacks.forEach((callback) => callback());
          for (let i = 0; i < 8; i++) await Promise.resolve();
        };

        try {
          document.body.innerHTML =
            '<main id="root"><article><p>First card paragraph.</p></article><article><p>Second card paragraph.</p></article></main>';
          const translator = createTranslator(rule);
          await flushMutations();
          await runFrame();
          expect(apiTranslate).toHaveBeenCalledTimes(2);
          expect(frames.size).toBe(1);
          const root = document.getElementById("root");
          const card = root.firstElementChild;
          const wrapper = card.querySelector(wrapperSelector);
          expect(wrapper.querySelector("svg")).not.toBeNull();

          root.appendChild(card);
          await flushMutations();
          expect(card.querySelector(wrapperSelector)).toBe(wrapper);
          await runFrame();
          await flushMutations();
          expect(wrapper.querySelector("svg")).toBeNull();
          expect(wrapper.textContent).toContain("Translated");
          expect(apiTranslate).toHaveBeenCalledTimes(2);

          translator.disable();
          expect(card.textContent).toBe("First card paragraph.");
          expect(card.querySelector(wrapperSelector)).toBeNull();
        } finally {
          createdTranslators.forEach((translator) => translator.stop());
          requestFrame.mockRestore();
          cancelFrame.mockRestore();
        }
      }
    );

    test.each(["before", "after"])(
      "invalidates source removal across observer deliveries (%s reorder)",
      async (timing) => {
        document.body.innerHTML =
          '<main id="root"><p>First phrase. <span id="removed">Second phrase.</span></p><p>Other paragraph.</p></main>';
        createTranslator();
        await flushMutations();
        const root = document.getElementById("root");
        const p = root.firstElementChild;
        const old = p.querySelector(wrapperSelector);
        const other = root.lastElementChild.querySelector(wrapperSelector);
        apiTranslate.mockClear();

        if (timing === "before") document.getElementById("removed").remove();
        else root.appendChild(p);
        await Promise.resolve();
        if (timing === "before") root.appendChild(p);
        else document.getElementById("removed").remove();
        await flushMutations();

        expect(old.isConnected).toBe(false);
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe("First phrase.");
        expect(p.querySelector(wrapperSelector)).not.toBeNull();
        expect(other.isConnected).toBe(true);
      }
    );

    test.each([false, true])(
      "keeps or replaces pending language detection after a reorder (source edited: %s)",
      async (edited) => {
        document.body.innerHTML =
          '<main id="root"><article><p>Initial card paragraph.</p></article></main>';
        const detections = [];
        tryDetectLang.mockImplementation(
          () => new Promise((resolve) => detections.push(resolve))
        );
        createTranslator({ fromLang: "auto" });
        await flushMutations();
        const root = document.getElementById("root");
        root.appendChild(root.firstElementChild);
        if (edited) {
          root.querySelector("p").firstChild.nodeValue =
            "Updated card paragraph.";
        }
        await flushMutations();
        expect(detections).toHaveLength(edited ? 2 : 1);
        detections.forEach((finish) => finish("en"));
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe(
          edited ? "Updated card paragraph." : "Initial card paragraph."
        );
        expect(root.querySelectorAll(wrapperSelector)).toHaveLength(1);
      }
    );

    test.each(["text", "replacement", "new-child", "removed-child"])(
      "invalidates a reordered card when its source changes (%s)",
      async (change) => {
        document.body.innerHTML =
          '<main id="root"><article><p>Initial card paragraph.</p><p>Removable card paragraph.</p></article><article><p>Other card paragraph.</p></article></main>';
        createTranslator();
        await flushMutations();
        const root = document.getElementById("root");
        const card = root.firstElementChild;
        const p = card.querySelector("p");
        const old = p.querySelector(wrapperSelector);
        apiTranslate.mockClear();
        root.appendChild(card);
        if (change === "text")
          p.firstChild.nodeValue = "Updated card paragraph.";
        if (change === "replacement") p.textContent = "Updated card paragraph.";
        if (change === "new-child") {
          card.insertAdjacentHTML("beforeend", "<p>New nested paragraph.</p>");
        }
        if (change === "removed-child") card.lastElementChild.remove();
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalled();
        expect(old.isConnected).toBe(false);
        expect(p.querySelector(wrapperSelector)).not.toBeNull();
        const texts = apiTranslate.mock.calls.map(([args]) => args.text);
        expect(texts).toContain(
          change === "text" || change === "replacement"
            ? "Updated card paragraph."
            : "Initial card paragraph."
        );
        expect(texts.includes("New nested paragraph.")).toBe(
          change === "new-child"
        );
        expect(texts.includes("Removable card paragraph.")).toBe(
          change !== "removed-child"
        );
      }
    );

    test.each(["before", "after"])(
      "does not let a reorder erase a queued source update (%s reorder)",
      async (timing) => {
        document.body.innerHTML =
          '<main id="root"><p>Initial paragraph.</p><p>Other paragraph.</p></main>';
        createTranslator();
        await flushMutations();
        const root = document.getElementById("root");
        const p = root.firstElementChild;
        apiTranslate.mockClear();
        if (timing === "before") p.firstChild.nodeValue = "Updated paragraph.";
        else root.appendChild(p);
        await Promise.resolve();
        if (timing === "before") root.appendChild(p);
        else p.firstChild.nodeValue = "Updated paragraph.";
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe("Updated paragraph.");
      }
    );

    test.each([
      "new",
      "clone",
      "new-then-reorder",
      "clone-then-reorder",
      "outside-root",
    ])(
      "discovers newly inserted content despite similar nodes (%s)",
      async (kind) => {
        document.body.innerHTML =
          '<aside id="outside"><p>Outside paragraph.</p></aside><main id="root"><p>Existing paragraph.</p></main>';
        createTranslator();
        await flushMutations();
        const root = document.getElementById("root");
        const old = root.querySelector(wrapperSelector);
        apiTranslate.mockClear();
        let added;
        if (kind.startsWith("clone"))
          added = root.firstElementChild.cloneNode(true);
        else if (kind === "outside-root")
          added = document.querySelector("aside p");
        else {
          added = document.createElement("p");
          added.textContent = "Existing paragraph.";
        }
        root.insertBefore(added, root.firstChild);
        if (kind.endsWith("then-reorder")) root.appendChild(added);
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(added.querySelectorAll(wrapperSelector)).toHaveLength(1);
        expect(old.isConnected).toBe(true);
      }
    );

    test("checks the UI ancestor once per mutation batch and refreshes it on the next delivery", async () => {
      document.body.innerHTML =
        '<main id="root"><section data-kiss-ui><p>Initial text</p></section></main>';
      createTranslator();
      await flushMutations();
      const paragraph = document.querySelector("p");
      const source = paragraph.firstChild;
      const closest = jest.spyOn(paragraph, "closest");
      try {
        for (let i = 0; i < 20; i++) source.nodeValue = `UI update ${i}`;
        await flushMutations();
        expect(
          closest.mock.calls.filter(
            ([selector]) => selector === Translator.KISS_IGNORE_SELECTOR
          )
        ).toHaveLength(1);
        expect(apiTranslate).not.toHaveBeenCalled();

        paragraph.parentElement.removeAttribute("data-kiss-ui");
        source.nodeValue = "Visible page update";
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledWith(
          expect.objectContaining({ text: "Visible page update" })
        );
      } finally {
        closest.mockRestore();
      }
    });

    test("rescans content edited while detached across observer deliveries", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Original paragraph.</p><p>Other paragraph.</p></main>';
      createTranslator();
      await flushMutations();
      const root = document.getElementById("root");
      const p = root.firstElementChild;
      apiTranslate.mockClear();
      p.remove();
      await Promise.resolve();
      p.firstChild.nodeValue = "Offline updated paragraph.";
      await Promise.resolve();
      root.appendChild(p);
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe(
        "Offline updated paragraph."
      );
    });

    test("invalidates a card moved between parents", async () => {
      document.body.innerHTML =
        '<main id="root"><section id="a"><article><p>Moving paragraph.</p></article></section><section id="b"><p>Existing destination paragraph.</p></section></main>';
      createTranslator();
      await flushMutations();
      const card = document.querySelector("article");
      const old = card.querySelector(wrapperSelector);
      apiTranslate.mockClear();
      document.getElementById("b").appendChild(card);
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(old.isConnected).toBe(false);
      expect(card.querySelector(wrapperSelector)).not.toBeNull();
    });

    test("retranslates reordered inline text in its new reading order", async () => {
      document.body.innerHTML =
        '<main id="root"><p><span>First phrase.</span> <span>Second phrase.</span></p></main>';
      createTranslator();
      await flushMutations();
      const p = document.querySelector("p");
      const first = p.firstChild;
      const old = p.querySelector(wrapperSelector);
      apiTranslate.mockClear();
      p.insertBefore(first, old);
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      const text = apiTranslate.mock.calls[0][0].text;
      expect(text.indexOf("Second phrase.")).toBeLessThan(
        text.indexOf("First phrase.")
      );
      expect(old.isConnected).toBe(false);
    });

    test("translates genuine text inserted immediately before a wrapper", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Initial paragraph.</p></main>';
      createTranslator();
      await flushMutations();
      const p = document.querySelector("p");
      const old = p.querySelector(wrapperSelector);
      apiTranslate.mockClear();
      p.insertBefore(document.createTextNode(" New original text."), old);
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe(
        "Initial paragraph. New original text."
      );
      expect(old.isConnected).toBe(false);
    });

    test("keeps block cards independent even when keepSelector matches them", async () => {
      document.body.innerHTML =
        '<main id="root"><article><p>Moving paragraph.</p></article><article><p>Other paragraph.</p></article></main>';
      createTranslator({ keepSelector: "article" });
      await flushMutations();
      const root = document.getElementById("root");
      const card = root.firstElementChild;
      const old = card.querySelector(wrapperSelector);
      apiTranslate.mockClear();
      root.appendChild(card);
      await flushMutations();
      expect(apiTranslate).not.toHaveBeenCalled();
      expect(old.isConnected).toBe(true);
      expect(card.querySelector(wrapperSelector)).not.toBeNull();
    });

    test("rebuilds a missing wrapper even when its card was only reordered", async () => {
      document.body.innerHTML =
        '<main id="root"><article><p>Card paragraph.</p></article><p>Other paragraph.</p></main>';
      createTranslator();
      await flushMutations();
      const root = document.getElementById("root");
      const card = root.firstElementChild;
      apiTranslate.mockClear();
      card.querySelector(wrapperSelector).remove();
      root.appendChild(card);
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(card.querySelector(wrapperSelector)).not.toBeNull();
    });
  });

  describe("layout control mutations", () => {
    const wrapperSelector = `.${Translator.KISS_CLASS.warpper}`;

    beforeEach(() => {
      const style = document.createElement("style");
      style.textContent = "span, button, kiss-translator { display: inline; }";
      document.head.appendChild(style);
    });

    test.each(
      [{}, { autoScan: "false", selector: "p" }].flatMap((scanRule) =>
        [
          {},
          { wrapOriginal: "true" },
          { transOnly: "true" },
          { wrapOriginal: "true", transOnly: "true" },
        ].map((displayRule) => ({ ...scanRule, ...displayRule }))
      )
    )(
      "keeps independent paragraphs when an inline layout control toggles (%j)",
      async (rule) => {
        document.body.innerHTML =
          '<main id="root"><div id="spoiler"><div><p>Unchanged comment paragraph.</p></div></div></main>';
        createTranslator(rule);
        await flushMutations();
        const spoiler = document.getElementById("spoiler");
        const paragraph = spoiler.querySelector("p");
        const wrapper = paragraph.querySelector(wrapperSelector);
        expect(wrapper).not.toBeNull();
        apiTranslate.mockClear();

        for (let i = 0; i < 3; i++) {
          const control = document.createElement("button");
          control.textContent = "Show More";
          spoiler.appendChild(control);
          await flushMutations();
          expect(paragraph.querySelector(wrapperSelector)).toBe(wrapper);
          control.remove();
          await flushMutations();
          expect(paragraph.querySelector(wrapperSelector)).toBe(wrapper);
        }

        expect(apiTranslate).not.toHaveBeenCalled();
      }
    );

    test.each(["true", "false"])(
      "retains a pending paragraph response when its sibling control is removed (autoScan: %s)",
      async (autoScan) => {
        document.body.innerHTML =
          '<main id="root"><div id="spoiler"><div><p>Pending comment paragraph.</p></div><button>Show More</button></div></main>';
        let finish;
        apiTranslate.mockImplementation(({ text }) =>
          text === "Pending comment paragraph."
            ? new Promise((resolve) => (finish = resolve))
            : Promise.resolve({ trText: "Control translation", isSame: false })
        );
        createTranslator({ autoScan, selector: "p", transOnly: "true" });
        await flushMutations();
        const spoiler = document.getElementById("spoiler");
        const paragraph = spoiler.querySelector("p");
        const wrapper = paragraph.querySelector(wrapperSelector);
        apiTranslate.mockClear();
        spoiler.querySelector("button").remove();
        await flushMutations();
        expect(apiTranslate).not.toHaveBeenCalled();
        expect(paragraph.querySelector(wrapperSelector)).toBe(wrapper);
        finish({ trText: "Completed comment translation", isSame: false });
        await flushMutations();
        expect(wrapper.textContent).toContain("Completed comment translation");
      }
    );

    test.each(["edit", "remove", "insert"])(
      "updates only the affected selected paragraph after a real source change (%s)",
      async (change) => {
        document.body.innerHTML =
          '<main id="root"><div id="card"><p id="target">First phrase. <span id="source">Second phrase.</span></p><p id="stable">Unchanged paragraph.</p></div></main>';
        createTranslator({ autoScan: "false", selector: "p" });
        await flushMutations();
        const paragraph = document.getElementById("target");
        const old = paragraph.querySelector(wrapperSelector);
        const stable = document
          .getElementById("stable")
          .querySelector(wrapperSelector);
        apiTranslate.mockClear();

        if (change === "edit")
          document.getElementById("source").firstChild.nodeValue =
            "Updated phrase.";
        else if (change === "remove")
          document.getElementById("source").remove();
        else
          paragraph.insertBefore(
            document.createTextNode(" Added phrase."),
            old
          );
        await flushMutations();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const text = apiTranslate.mock.calls[0][0].text;
        expect(text).toContain("First phrase.");
        if (change === "edit") expect(text).toContain("Updated phrase.");
        else if (change === "remove")
          expect(text).not.toContain("Second phrase.");
        else expect(text).toContain("Added phrase.");
        expect(old.isConnected).toBe(false);
        expect(paragraph.querySelector(wrapperSelector)).not.toBeNull();
        expect(
          document.getElementById("stable").querySelector(wrapperSelector)
        ).toBe(stable);
      }
    );

    test.each(["new", "clone", "move", "edited-reorder"])(
      "invalidates new or changed selected subtrees (%s)",
      async (change) => {
        document.body.innerHTML =
          '<main id="root"><section id="first"><article><p>Original comment.</p></article></section><section id="second"><p>Unchanged comment.</p></section></main>';
        createTranslator({ autoScan: "false", selector: "p" });
        await flushMutations();
        const first = document.getElementById("first");
        const second = document.getElementById("second");
        const card = first.querySelector("article");
        const old = card.querySelector(wrapperSelector);
        const stable = second.querySelector(wrapperSelector);
        apiTranslate.mockClear();

        let added = card;
        if (change === "new") {
          added = document.createElement("article");
          added.innerHTML = "<p>New comment.</p>";
          first.appendChild(added);
        } else if (change === "clone") {
          added = card.cloneNode(true);
          first.appendChild(added);
        } else if (change === "move") second.appendChild(card);
        else {
          first.appendChild(card);
          card.querySelector("p").firstChild.nodeValue = "Updated comment.";
        }
        await flushMutations();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe(
          change === "new"
            ? "New comment."
            : change === "edited-reorder"
              ? "Updated comment."
              : "Original comment."
        );
        expect(added.querySelectorAll(wrapperSelector)).toHaveLength(1);
        expect(second.querySelector("p").querySelector(wrapperSelector)).toBe(
          stable
        );
        expect(old.isConnected).toBe(change === "new" || change === "clone");
      }
    );

    test("translates new inline content without clearing an independent paragraph", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="container"><p>Unchanged child paragraph.</p></div></main>';
      createTranslator();
      await flushMutations();
      const container = document.getElementById("container");
      const childWrapper = container
        .querySelector("p")
        .querySelector(wrapperSelector);
      apiTranslate.mockClear();
      container.insertAdjacentHTML(
        "beforeend",
        "<span>New inline content.</span>"
      );
      await flushMutations();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "New inline content.",
      ]);
      expect(container.querySelector("p").querySelector(wrapperSelector)).toBe(
        childWrapper
      );
    });

    test.each(
      ["text", "element"].flatMap((kind) =>
        [
          {},
          { wrapOriginal: "true" },
          { transOnly: "true" },
          { wrapOriginal: "true", transOnly: "true" },
        ].map((rule) => [kind, rule])
      )
    )(
      "merges an inline translation into its parent after insertion (%s, %j)",
      async (kind, rule) => {
        document.body.innerHTML =
          '<main id="root"><p id="target"><span id="inline">Original inline phrase.</span></p><p id="stable">Unchanged paragraph.</p></main>';
        const translator = createTranslator(rule);
        await flushMutations();
        const paragraph = document.getElementById("target");
        const old = paragraph.querySelector(wrapperSelector);
        const stable = document
          .getElementById("stable")
          .querySelector(wrapperSelector);
        expect(old.parentElement.id).toBe("inline");
        apiTranslate.mockClear();

        if (kind === "text") paragraph.append(" New appended phrase.");
        else {
          paragraph.insertAdjacentHTML(
            "beforeend",
            "<span>New appended phrase.</span>"
          );
        }
        await flushMutations();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const text = apiTranslate.mock.calls[0][0].text;
        expect(text).toContain("Original inline phrase.");
        expect(text).toContain("New appended phrase.");
        expect(old.isConnected).toBe(false);
        expect(paragraph.querySelectorAll(wrapperSelector)).toHaveLength(1);
        expect(paragraph.querySelector(wrapperSelector).parentElement).toBe(
          paragraph
        );
        expect(stable.isConnected).toBe(true);

        translator.disable();
        expect(paragraph.textContent).toContain("Original inline phrase.");
        expect(paragraph.textContent).toContain("New appended phrase.");
        expect(paragraph.querySelector(wrapperSelector)).toBeNull();
      }
    );

    test("cleans merged inline translations while retaining independent descendants", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="container"><span id="inline">Original inline phrase.</span><p>Unchanged child paragraph.</p></div></main>';
      createTranslator({ transOnly: "true" });
      await flushMutations();
      const container = document.getElementById("container");
      const old = container
        .querySelector("span")
        .querySelector(wrapperSelector);
      const stable = container
        .querySelector("p")
        .querySelector(wrapperSelector);
      expect(old).not.toBeNull();
      expect(stable).not.toBeNull();
      apiTranslate.mockClear();

      container.insertBefore(
        document.createTextNode(" New parent text."),
        container.querySelector("p")
      );
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toContain(
        "Original inline phrase."
      );
      expect(old.isConnected).toBe(false);
      expect(container.querySelector("p").querySelector(wrapperSelector)).toBe(
        stable
      );
    });

    test.each(["detection", "response"])(
      "invalidates a pending inline translation when its parent takes over (%s)",
      async (pending) => {
        document.body.innerHTML =
          '<main id="root"><p id="target"><span>Original inline phrase.</span></p></main>';
        let finish;
        if (pending === "detection") {
          tryDetectLang.mockImplementationOnce(
            () => new Promise((resolve) => (finish = resolve))
          );
        } else {
          apiTranslate.mockImplementationOnce(
            () => new Promise((resolve) => (finish = resolve))
          );
        }
        const translator = createTranslator({
          fromLang: "auto",
          transOnly: "true",
        });
        await flushMutations();
        const paragraph = document.getElementById("target");
        apiTranslate.mockClear();

        paragraph.append(" New appended phrase.");
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toContain(
          "Original inline phrase."
        );
        expect(apiTranslate.mock.calls[0][0].text).toContain(
          "New appended phrase."
        );
        const wrapper = paragraph.querySelector(wrapperSelector);
        expect(wrapper.parentElement).toBe(paragraph);
        finish(
          pending === "detection"
            ? "en"
            : { trText: "Outdated inline translation", isSame: false }
        );
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(paragraph.querySelectorAll(wrapperSelector)).toHaveLength(1);
        expect(paragraph.querySelector(wrapperSelector)).toBe(wrapper);
        expect(wrapper.textContent).not.toContain(
          "Outdated inline translation"
        );

        translator.disable();
        expect(paragraph.textContent).toContain("Original inline phrase.");
        expect(paragraph.textContent).toContain("New appended phrase.");
      }
    );

    test.each(["new", "clone"])(
      "translates mixed insertions once with immediate full-page translation (%s)",
      async (kind) => {
        document.body.innerHTML =
          '<main id="root"><div id="container"><p>Existing paragraph.</p></div></main>';
        createTranslator(
          {},
          {
            transApis: [
              {
                ...createApiSetting(DEFAULT_API_SETTING.apiSlug),
                transAllnow: true,
              },
            ],
          }
        );
        await flushMutations();
        const container = document.getElementById("container");
        const paragraph = container.querySelector("p");
        const old = paragraph.querySelector(wrapperSelector);
        const added =
          kind === "clone"
            ? paragraph.cloneNode(true)
            : document.createElement("p");
        if (kind === "new") added.textContent = "New inserted paragraph.";
        apiTranslate.mockClear();

        container.append("New parent text.", added);
        await flushMutations();
        expect(
          apiTranslate.mock.calls.map(([args]) => args.text).sort()
        ).toEqual(
          [
            kind === "clone"
              ? "Existing paragraph."
              : "New inserted paragraph.",
            "New parent text.",
          ].sort()
        );
        expect(added.querySelectorAll(wrapperSelector)).toHaveLength(1);
        expect(paragraph.querySelector(wrapperSelector)).toBe(old);
      }
    );

    test("updates changed parent text without clearing independent child translations", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="container">Original parent text.<p>Unchanged child paragraph.</p></div></main>';
      createTranslator();
      await flushMutations();
      const container = document.getElementById("container");
      const childWrapper = container
        .querySelector("p")
        .querySelector(wrapperSelector);
      const parentWrapper = container.querySelector(
        `:scope > ${wrapperSelector}`
      );
      apiTranslate.mockClear();
      container.firstChild.nodeValue = "Updated parent text.";
      await flushMutations();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Updated parent text.",
      ]);
      expect(parentWrapper.isConnected).toBe(false);
      expect(container.querySelector("p").querySelector(wrapperSelector)).toBe(
        childWrapper
      );
    });

    test("still updates a genuine inline source removal beside an independent paragraph", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="container">Keep this phrase. <span id="removed">Remove this phrase.</span><p>Unchanged child paragraph.</p></div></main>';
      createTranslator();
      await flushMutations();
      const container = document.getElementById("container");
      const childWrapper = container
        .querySelector("p")
        .querySelector(wrapperSelector);
      apiTranslate.mockClear();
      document.getElementById("removed").remove();
      await flushMutations();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Keep this phrase.",
      ]);
      expect(container.querySelector("p").querySelector(wrapperSelector)).toBe(
        childWrapper
      );
    });

    test("keeps split lines and favorite highlights in an unchanged child paragraph", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="container">Original parent text.<p>Hello friends. Another sentence.</p></div></main>';
      createTranslator(
        {
          splitParagraph: "split_punctuation",
          highlightWords: OPT_HIGHLIGHT_WORDS_AFTERTRANS,
        },
        {},
        ["Hello"]
      );
      await flushMutations();
      const container = document.getElementById("container");
      const paragraph = container.querySelector("p");
      const wrappers = [...paragraph.querySelectorAll(wrapperSelector)];
      const breaks = [...paragraph.querySelectorAll(".kiss-translator-br")];
      const highlight = paragraph.querySelector(".kiss-translator-highlight");
      expect(breaks.length).toBeGreaterThan(0);
      expect(highlight).not.toBeNull();
      apiTranslate.mockClear();
      container.firstChild.nodeValue = "Updated parent text.";
      await flushMutations();
      expect([...paragraph.querySelectorAll(wrapperSelector)]).toEqual(
        wrappers
      );
      expect([...paragraph.querySelectorAll(".kiss-translator-br")]).toEqual(
        breaks
      );
      expect(paragraph.querySelector(".kiss-translator-highlight")).toBe(
        highlight
      );
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Updated parent text.",
      ]);
    });

    test("cleans cloned translations when text and elements are inserted together", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="container"><p>Existing paragraph.</p></div></main>';
      createTranslator();
      await flushMutations();
      const container = document.getElementById("container");
      const paragraph = container.querySelector("p");
      const old = paragraph.querySelector(wrapperSelector);
      const clone = paragraph.cloneNode(true);
      apiTranslate.mockClear();
      container.append("New parent text.", clone);
      await flushMutations();
      expect(paragraph.querySelector(wrapperSelector)).toBe(old);
      expect(clone.querySelectorAll(wrapperSelector)).toHaveLength(1);
      expect(apiTranslate.mock.calls.map(([args]) => args.text).sort()).toEqual(
        ["Existing paragraph.", "New parent text."]
      );
    });
  });

  test("continues detecting real text edits after source cleanup merges adjacent nodes", async () => {
    document.body.innerHTML = '<main id="root"><p id="target"></p></main>';
    const paragraph = document.getElementById("target");
    paragraph.append("Keep ", "this text.");
    createTranslator();
    await flushMutations();
    for (const text of ["First edit.", "Second edit."]) {
      apiTranslate.mockClear();
      paragraph.firstChild.nodeValue = text;
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toContain(text);
    }
  });

  describe("self-authored text mutations", () => {
    const wrapperSelector = `.${Translator.KISS_CLASS.warpper}`;

    beforeEach(() => {
      const style = document.createElement("style");
      style.textContent = "span, kiss-translator { display: inline; }";
      document.head.appendChild(style);
    });

    test.each([
      { splitParagraph: "split_punctuation" },
      { splitParagraph: "split_textlength", splitLength: 10 },
      { splitParagraph: "split_textlength", splitLength: 100 },
    ])("translates unchanged split source only once (%j)", async (rule) => {
      document.body.innerHTML =
        '<main id="root"><p>First sentence. Second sentence.</p></main>';
      createTranslator(rule);
      await flushMutations();

      const expected =
        rule.splitLength === 100
          ? ["First sentence. Second sentence."]
          : ["First sentence.", "Second sentence."];
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual(
        expected
      );
      const wrappers = [...document.querySelectorAll(wrapperSelector)];
      expect(wrappers).toHaveLength(expected.length);
      expect(
        wrappers.every((wrapper) => wrapper.textContent.includes("Translated"))
      ).toBe(true);

      apiTranslate.mockClear();
      await flushMutations();
      expect(apiTranslate).not.toHaveBeenCalled();
      expect([...document.querySelectorAll(wrapperSelector)]).toEqual(wrappers);
    });

    test.each([
      OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      OPT_HIGHLIGHT_WORDS_AFTERTRANS,
    ])("translates highlighted source only once (%s)", async (mode) => {
      const text = "A model evaluation security incident report";
      document.body.innerHTML = `<main id="root"><p>${text}</p></main>`;
      createTranslator({ highlightWords: mode }, {}, ["incident"]);
      await flushMutations();

      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        text,
      ]);
      expect(
        document.querySelector(`.${Translator.KISS_CLASS.highlight}`)
          .textContent
      ).toBe("incident");
      const wrapper = document.querySelector(wrapperSelector);
      expect(wrapper.textContent).toContain("Translated");
      apiTranslate.mockClear();
      await flushMutations();
      expect(apiTranslate).not.toHaveBeenCalled();
      expect(document.querySelector(wrapperSelector)).toBe(wrapper);
    });

    test.each(
      [OPT_HIGHLIGHT_WORDS_BEFORETRANS, OPT_HIGHLIGHT_WORDS_AFTERTRANS].flatMap(
        (mode) => [
          [mode, ["Library tools improve library research"], 2],
          [mode, ["Library", " tools improve research"], 1],
          [mode, ["Explore ", "Library", " tools improve research"], 1],
        ]
      )
    )(
      "preserves translations when favorites change (%s, source nodes: %j)",
      async (mode, sourceParts, highlightCount) => {
        document.body.innerHTML = '<main id="root"><p></p></main>';
        const p = document.querySelector("p");
        p.append(...sourceParts.map((text) => document.createTextNode(text)));
        createTranslator({ highlightWords: mode }, { minLength: 0 });
        await flushMutations();
        expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
          sourceParts.join(""),
        ]);
        const wrapper = p.querySelector(wrapperSelector);
        expect(wrapper.textContent).toContain("Translated");
        apiTranslate.mockClear();

        for (const isFavorite of [true, false]) {
          document.dispatchEvent(
            new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
              detail: { word: "library", isFavorite },
            })
          );
          await flushMutations();
          await flushMutations();

          expect(apiTranslate).not.toHaveBeenCalled();
          expect(p.querySelector(wrapperSelector)).toBe(wrapper);
          expect(wrapper.textContent).toContain("Translated");
          expect(
            p.querySelectorAll(`.${Translator.KISS_CLASS.highlight}`)
          ).toHaveLength(isFavorite ? highlightCount : 0);
        }
      }
    );

    test.each(
      [OPT_HIGHLIGHT_WORDS_BEFORETRANS, OPT_HIGHLIGHT_WORDS_AFTERTRANS].flatMap(
        (mode) => [
          [mode, "edit"],
          [mode, "remove"],
        ]
      )
    )(
      "retranslates genuine source changes after removing a favorite (%s, %s)",
      async (mode, change) => {
        document.body.innerHTML = '<main id="root"><p></p></main>';
        const p = document.querySelector("p");
        // The third source node remains outside the favorite's text merge.
        const source = document.createTextNode(" across articles");
        p.append(
          document.createTextNode("Library"),
          document.createTextNode(" tools improve research"),
          source
        );
        createTranslator({ highlightWords: mode }, { minLength: 0 });
        await flushMutations();
        const wrapper = p.querySelector(wrapperSelector);
        expect(wrapper.textContent).toContain("Translated");
        apiTranslate.mockClear();

        for (const isFavorite of [true, false]) {
          document.dispatchEvent(
            new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
              detail: { word: "library", isFavorite },
            })
          );
          await flushMutations();
        }
        expect(apiTranslate).not.toHaveBeenCalled();
        expect(p.querySelector(wrapperSelector)).toBe(wrapper);
        expect(source.parentNode).toBe(p);

        if (change === "edit") {
          source.nodeValue = " across updated articles";
        } else {
          source.remove();
        }
        await flushMutations();

        expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
          change === "edit"
            ? "Library tools improve research across updated articles"
            : "Library tools improve research",
        ]);
        expect(wrapper.isConnected).toBe(false);
        expect(p.querySelector(wrapperSelector).textContent).toContain(
          "Translated"
        );
      }
    );

    test("retranslates genuine source replacements and inline removals after splitting", async () => {
      document.body.innerHTML =
        '<main id="root"><p>First sentence. Second sentence.</p></main>';
      createTranslator({ splitParagraph: "split_punctuation" });
      await flushMutations();
      const p = document.querySelector("p");
      const oldWrappers = [...p.querySelectorAll(wrapperSelector)];
      apiTranslate.mockClear();

      p.textContent = "Updated sentence. Another sentence.";
      await flushMutations();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Updated sentence.",
        "Another sentence.",
      ]);
      expect(oldWrappers.every((wrapper) => !wrapper.isConnected)).toBe(true);

      p.insertAdjacentHTML(
        "afterbegin",
        '<span id="removed">Delete this phrase. </span>'
      );
      await flushMutations();
      const beforeRemoval = [...p.querySelectorAll(wrapperSelector)];
      apiTranslate.mockClear();
      document.getElementById("removed").remove();
      await flushMutations();

      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Updated sentence.",
        "Another sentence.",
      ]);
      expect(beforeRemoval.every((wrapper) => !wrapper.isConnected)).toBe(true);
      expect(p.querySelectorAll(wrapperSelector)).toHaveLength(2);
    });
  });

  let originalIntersectionObserver;
  let originalCSSStyleSheet;
  let originalScrollBy;
  let originalChrome;
  let originalMatchMedia;

  beforeEach(() => {
    jest.useFakeTimers();
    // Match browser observer delivery before the self-mutation guard expires.
    global.queueMicrotask = (callback) => Promise.resolve().then(callback);
    document.documentElement.innerHTML = "<head></head><body></body>";
    apiTranslate.mockResolvedValue({ trText: "Translated", isSame: false });
    apiMicrosoftDict.mockResolvedValue(null);
    apiYoudaoDict.mockResolvedValue(null);
    tryDetectLang.mockResolvedValue("en");

    originalIntersectionObserver = global.IntersectionObserver;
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

    originalCSSStyleSheet = global.CSSStyleSheet;
    global.CSSStyleSheet = class {
      replaceSync() {}
    };

    originalScrollBy = window.scrollBy;
    window.scrollBy = jest.fn();

    originalChrome = globalThis.chrome;

    // 默认模拟可悬停设备，保证按住触发测试正常运行；
    // 个别用例按查询串覆写（如纯触屏设备场景）。
    originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn((query) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
  });

  afterEach(() => {
    createdTranslators.forEach((translator) => translator.stop());
    createdTranslators.length = 0;
    delete document.elementFromPoint;
    global.IntersectionObserver = originalIntersectionObserver;
    global.CSSStyleSheet = originalCSSStyleSheet;
    window.scrollBy = originalScrollBy;
    globalThis.chrome = originalChrome;
    window.matchMedia = originalMatchMedia;
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe("inline hidden sources", () => {
    test.each([
      {},
      { autoScan: "false", selector: "p" },
      { scanAll: "true" },
      { isPlainText: true },
      { hasRichText: "true", keepSelector: "span, code" },
      { transOnly: "true" },
    ])(
      "excludes hidden descendants from detection and requests: %j",
      async (rule) => {
        document.body.innerHTML = `<main id="root"><p id="visible">Visible source <span style="display:none">SECRET</span><code>code <b style="display: none !important">SECRET</b></code></p><section style="display:none"><p>SECRET</p></section></main>`;
        const original = document.getElementById("visible");
        const translator = createTranslator({ ...rule, fromLang: "auto" });
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalled();
        expect(
          apiTranslate.mock.calls.every(
            ([args]) => !args.text.includes("SECRET")
          )
        ).toBe(true);
        expect(
          tryDetectLang.mock.calls.every(([text]) => !text.includes("SECRET"))
        ).toBe(true);
        expect(document.querySelector("section kiss-translator")).toBeNull();
        expect(
          document.querySelector("span[style] kiss-translator")
        ).toBeNull();
        translator.disable();
        expect(original.textContent).toContain("SECRET");
        expect(original.querySelector("span").style.display).toBe("none");
      }
    );

    test("rechecks targets hidden after scanning but before processing", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Hidden after scan</p></main>';
      global.IntersectionObserver = class {
        constructor(callback) {
          this.callback = callback;
        }
        observe(target) {
          target.style.display = "none";
          this.callback([{ target, isIntersecting: true }]);
        }
        unobserve() {}
        disconnect() {}
      };
      createTranslator();
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
      expect(document.querySelector("kiss-translator")).toBeNull();
    });

    test("GitHub task lists omit both drag accessibility regions", async () => {
      const { BUILTIN_RULES } = require("../config/rules");
      document.body.innerHTML = `<main id="root" class="markdown-body"><li>Visible task<div id="DndDescribedBy-0" style="display:none">SECRET instructions</div><div id="DndLiveRegion-0" style="clip-path:inset(100%)">SECRET announcement</div></li></main>`;
      createTranslator(
        BUILTIN_RULES.find((rule) => rule.pattern === "://github.com/")
      );
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe("Visible task");
    });

    test("display changes preserve existing wrappers and rescan discovers revealed content", async () => {
      document.body.innerHTML = `<main id="root"><section id="panel"><p>Visible source</p></section><p id="later" style="display:none">Revealed source</p></main>`;
      const translator = createTranslator();
      await flushAsync();
      const wrapper = document.querySelector("kiss-translator");
      const count = apiTranslate.mock.calls.length;
      document.getElementById("panel").style.display = "none";
      document.getElementById("later").style.display = "block";
      await flushMutations();
      document.getElementById("panel").style.display = "block";
      await flushMutations();
      expect(document.querySelector("kiss-translator")).toBe(wrapper);
      expect(apiTranslate).toHaveBeenCalledTimes(count);
      translator.rescan();
      await flushAsync();
      expect(
        apiTranslate.mock.calls.some(
          ([args]) => args.text === "Revealed source"
        )
      ).toBe(true);
    });

    test("rescans content revealed by removing an adjacent translation wrapper", async () => {
      document.head.innerHTML = `<style>.${Translator.KISS_CLASS.warpper} + #revealed { display: none; }</style>`;
      document.body.innerHTML =
        '<main id="root"><div id="host">Original source</div></main>';
      const host = document.getElementById("host");
      const source = host.firstChild;
      createTranslator({
        autoScan: "false",
        selector: "#host, #revealed",
        wrapOriginal: "false",
      });
      await flushMutations();

      const wrapper = host.querySelector(`.${Translator.KISS_CLASS.warpper}`);
      expect(wrapper).not.toBeNull();
      const revealed = document.createElement("p");
      revealed.id = "revealed";
      revealed.textContent = "Newly visible source";
      wrapper.after(revealed);
      expect(getComputedStyle(revealed).display).toBe("none");

      apiTranslate.mockClear();
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: "Translated",
        isSame: text === "Updated source",
      }));
      source.nodeValue = "Updated source";
      await flushMutations();

      expect(wrapper.isConnected).toBe(false);
      expect(apiTranslate).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Newly visible source" })
      );
    });

    test("plain-text preprocessing preserves hidden descendants", async () => {
      document.body.innerHTML = `<main id="root"><pre>Visible source<span style="display:none">SECRET</span></pre></main>`;
      createPlainTextTranslator();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalled();
      expect(
        apiTranslate.mock.calls.every(([args]) => !args.text.includes("SECRET"))
      ).toBe(true);
      expect(document.querySelector("pre span[style]").textContent).toBe(
        "SECRET"
      );
    });

    test("bubble requests exclude hidden descendants", async () => {
      document.body.innerHTML = `<main id="root"><p id="target">Visible source<span style="display:none">SECRET</span></p></main>`;
      createTranslator(
        { transOpen: "false", fromLang: "auto" },
        {
          preInit: true,
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKey: [],
            mouseHoverKey2: [],
            displayMode: "bubble",
          },
        }
      );
      await hoverNode(document.getElementById("target"));
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe("Visible source");
      expect(tryDetectLang.mock.calls[0][0]).toBe("Visible source");
    });
  });

  describe("rule-aware source prechecks", () => {
    test.each(["body", "bubble"])(
      "ignores populated live regions in %s detection and requests",
      async (mode) => {
        const { BUILTIN_RULES } = require("../config/rules");
        const github = BUILTIN_RULES.find(
          (rule) => rule.pattern === "://github.com/"
        );
        document.body.innerHTML =
          '<main id="root" class="markdown-body"><li id="target">Visible source<div id="DndLiveRegion-0" style="clip-path:inset(100%)">SECRET Press spacebar to reorder with a long announcement</div></li></main>';
        createTranslator(
          {
            ...github,
            fromLang: "auto",
            transOpen: mode === "body" ? "true" : "false",
          },
          {
            maxLength: 30,
            preInit: true,
            mouseHoverSetting: {
              useMouseHover: true,
              mouseHoverKey: [],
              mouseHoverKey2: [],
              displayMode: mode === "bubble" ? "bubble" : "inline",
            },
          }
        );
        await hoverNode(document.getElementById("target"));
        await flushAsync();
        expect(tryDetectLang.mock.calls[0][0]).toBe("Visible source");
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe("Visible source");
      }
    );

    test.each([
      [{ ignoreSelector: ".ignored" }, "Visible source"],
      [
        { ignoreSelector: ".ignored", keepSelector: "span" },
        "Visible source kept",
      ],
      [{ ignoreSelector: ".ignored", scanAll: "true" }, "Visible source kept"],
      [
        { ignoreSelector: ".ignored", isPlainText: true },
        "Visible source kept",
      ],
    ])(
      "preserves ignore and inline keep semantics: %j",
      async (rule, expected) => {
        document.body.innerHTML =
          '<main id="root"><p>Visible source<span class="ignored" style="display:inline"> kept<b style="display:none">SECRET</b></span><script>SECRET script</script><span data-kiss-ui>SECRET UI</span></p></main>';
        createTranslator({ ...rule, fromLang: "auto" });
        await flushAsync();
        expect(tryDetectLang.mock.calls[0][0]).toBe(expected);
        expect(apiTranslate).toHaveBeenCalled();
        expect(
          apiTranslate.mock.calls.every(
            ([args]) => !args.text.includes("SECRET")
          )
        ).toBe(true);
      }
    );

    test("retains short-source length filtering despite long ignored text", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Hi<span class="ignored">Long ignored auxiliary text</span></p></main>';
      createTranslator(
        { ignoreSelector: ".ignored", fromLang: "auto" },
        { minLength: 10 }
      );
      await flushAsync();
      expect(tryDetectLang).not.toHaveBeenCalled();
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test.each([
      ["a", "paragraph", 'style="display:none"'],
      ["p", "paragraph", 'style="display:none"'],
      ["p", "region", 'style="display:none"'],
      ["a", "paragraph", 'class="ignored"'],
      ["p", "paragraph", 'class="ignored"'],
      ["p", "region", 'class="ignored"'],
    ])(
      "does not swallow repeated right holds with only excluded text: %s/%s/%s",
      async (tag, transScope, attributes) => {
        document.body.innerHTML = `<main id="root"><section><${tag} id="target" href="#"> <span ${attributes}>Excluded paragraph with sufficient length</span></${tag}><p> <span ${attributes}>Another excluded paragraph</span></p></section></main>`;
        const target = document.getElementById("target");
        document.elementFromPoint = () => target;
        createTranslator(
          { ignoreSelector: ".ignored" },
          {
            preInit: true,
            mouseHoverSetting: {
              useMouseHover: true,
              mouseHoverKey: [],
              mouseHoverKey2: [],
              mouseHoverKeyHold: true,
              mouseHoverHoldButton: "right",
              mouseHoverHoldDelay: 300,
              mouseHoverSuppressContextMenu: true,
              mouseHoverTransMode: transScope,
            },
          }
        );
        await flushAsync();
        await hoverNode(target, 20, 20);
        for (let attempt = 0; attempt < 2; attempt++) {
          target.dispatchEvent(
            new MouseEvent("mousedown", {
              bubbles: true,
              button: 2,
              clientX: 20,
              clientY: 20,
            })
          );
          jest.advanceTimersByTime(300);
          await flushAsync();
          document.dispatchEvent(
            new MouseEvent("mouseup", { bubbles: true, button: 2 })
          );
          const menu = new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
          });
          target.dispatchEvent(menu);
          expect(menu.defaultPrevented).toBe(false);
        }
        expect(apiTranslate).not.toHaveBeenCalled();
        expect(document.querySelector("kiss-translator")).toBeNull();
      }
    );
  });

  test.each(["false", "true"])(
    "restores a translated region containing excluded-only units (transOnly=%s)",
    async (transOnly) => {
      document.body.innerHTML =
        '<main id="root"><section><p id="target">Visible source paragraph</p><p><span style="display:none">Hidden auxiliary paragraph</span></p></section></main>';
      const target = document.getElementById("target");
      document.elementFromPoint = () => target;
      createTranslator(
        { ignoreSelector: ".ignored", transOnly },
        {
          preInit: true,
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKey: [],
            mouseHoverKey2: [],
            mouseHoverKeyHold: true,
            mouseHoverHoldButton: "right",
            mouseHoverHoldDelay: 300,
            mouseHoverSuppressContextMenu: true,
            mouseHoverTransMode: "region",
          },
        }
      );
      await flushAsync();
      expect(document.querySelectorAll("kiss-translator")).toHaveLength(1);
      await hoverNode(target, 20, 20);
      target.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 2,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      await flushAsync();
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 2 })
      );
      expect(document.querySelector("kiss-translator")).toBeNull();
      expect(target.textContent).toBe("Visible source paragraph");
    }
  );

  describe("filtered area candidate lengths", () => {
    const holdAt = async (target) => {
      document.elementFromPoint = () => target;
      await hoverNode(target, 20, 20);
      target.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 2,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      await flushAsync();
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 2 })
      );
    };
    const holdSettings = (mode = "region") => ({
      minLength: 0,
      maxLength: 80,
      preInit: true,
      mouseHoverSetting: {
        useMouseHover: true,
        mouseHoverKey: [],
        mouseHoverKey2: [],
        mouseHoverKeyHold: true,
        mouseHoverHoldButton: "right",
        mouseHoverHoldDelay: 300,
        mouseHoverTransMode: mode,
      },
    });

    test.each([
      ["true", "region", "hidden"],
      ["false", "region", "hidden"],
      ["true", "area", "hidden"],
      ["false", "area", "hidden"],
      ["true", "region", "ignored"],
      ["false", "region", "ignored"],
      ["true", "area", "ignored"],
      ["false", "area", "ignored"],
    ])(
      "collects both short sources: autoScan=%s mode=%s auxiliary=%s",
      async (autoScan, mode, auxiliary) => {
        const attributes =
          auxiliary === "hidden" ? 'style="display:none"' : 'class="ignored"';
        const extra = `<span ${attributes}>${"SECRET ".repeat(40)}</span>`;
        document.body.innerHTML = `<main id="root"><section><p id="target">First visible paragraph${extra}</p><p>Second visible paragraph${extra}</p></section></main>`;
        createTranslator(
          {
            transOpen: "false",
            autoScan,
            selector: "p",
            ignoreSelector: ".ignored",
          },
          holdSettings(mode)
        );
        await holdAt(document.getElementById("target"));
        expect(
          apiTranslate.mock.calls.map(([args]) => args.text).sort()
        ).toEqual(["First visible paragraph", "Second visible paragraph"]);
      }
    );

    test("keeps the exact limit and excludes text above it", async () => {
      const exact = "A".repeat(80);
      document.body.innerHTML = `<main id="root"><section><p>${exact}<span style="display:none">${"SECRET ".repeat(40)}</span></p><p id="target">${"B".repeat(81)}</p></section></main>`;
      createTranslator(
        { transOpen: "false", autoScan: "false", selector: "p" },
        holdSettings()
      );
      await holdAt(document.getElementById("target"));
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        exact,
      ]);
    });

    test("descends into short paragraphs inside an oversized selected container", async () => {
      document.body.innerHTML = `<main id="root"><section>${"X".repeat(81)}<p id="target">First visible paragraph</p><p>Second visible paragraph</p></section></main>`;
      createTranslator(
        { transOpen: "false", autoScan: "false", selector: "section, p" },
        holdSettings()
      );
      await holdAt(document.getElementById("target"));
      expect(apiTranslate.mock.calls.map(([args]) => args.text).sort()).toEqual(
        ["First visible paragraph", "Second visible paragraph"]
      );
    });

    test("counts visible kept inline text toward the limit", async () => {
      document.body.innerHTML = `<main id="root"><section><p id="target">First source<code class="ignored">${"kept ".repeat(30)}</code></p><p>Second visible paragraph</p></section></main>`;
      createTranslator(
        {
          transOpen: "false",
          autoScan: "false",
          selector: "p",
          ignoreSelector: ".ignored",
          keepSelector: "code",
        },
        holdSettings()
      );
      await holdAt(document.getElementById("target"));
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Second visible paragraph",
      ]);
    });

    test.each(["false", "true"])(
      "freshly collects processed units for restoration (transOnly=%s)",
      async (transOnly) => {
        apiTranslate.mockResolvedValue({
          trText: "Long translated paragraph ".repeat(10),
          isSame: false,
        });
        document.body.innerHTML =
          '<main id="root"><section><p id="target">First visible paragraph</p><p>Second visible paragraph</p></section></main>';
        createTranslator({ transOnly }, holdSettings());
        await flushAsync();
        expect(document.querySelectorAll("kiss-translator")).toHaveLength(2);
        await holdAt(document.getElementById("target"));
        expect(document.querySelector("kiss-translator")).toBeNull();
        expect(document.querySelector("section").textContent).toBe(
          "First visible paragraphSecond visible paragraph"
        );
        expect(apiTranslate).toHaveBeenCalledTimes(2);
      }
    );

    test.each(["detection", "request"])(
      "freshly collects pending %s units for cancellation",
      async (stage) => {
        const resolvePending = [];
        const pending = () =>
          new Promise((resolve) => resolvePending.push(resolve));
        if (stage === "detection") tryDetectLang.mockImplementation(pending);
        else apiTranslate.mockImplementation(pending);
        const hidden = `<span style="display:none">${"SECRET ".repeat(40)}</span>`;
        document.body.innerHTML = `<main id="root"><section><p id="target">First visible paragraph${hidden}</p><p>Second visible paragraph${hidden}</p></section></main>`;
        createTranslator(
          { fromLang: stage === "detection" ? "auto" : "en" },
          holdSettings()
        );
        await flushAsync();
        expect(resolvePending).toHaveLength(2);
        await holdAt(document.getElementById("target"));
        expect(document.querySelector("kiss-translator")).toBeNull();
        resolvePending.forEach((resolve) =>
          resolve(
            stage === "detection"
              ? "en"
              : { trText: "Late translation", isSame: false }
          )
        );
        await flushAsync();
        expect(document.querySelector("kiss-translator")).toBeNull();
        expect(apiTranslate).toHaveBeenCalledTimes(
          stage === "detection" ? 0 : 2
        );
      }
    );
  });

  describe("available translation services", () => {
    test("selected service failure never requests Google2 from a leftover list", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Selected plugin service</p></main>';
      apiTranslate.mockRejectedValue(new Error("selected service failed"));
      createTranslator(
        { apiSlug: "deepseek-instance", apiSlugs: ["google2"] },
        {
          transApis: [
            createApiSetting("deepseek-instance"),
            createApiSetting("google2"),
          ],
        }
      );
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].apiSetting.apiSlug).toBe(
        "deepseek-instance"
      );
      expect(
        document.querySelector(`.${Translator.KISS_CLASS.retry}`)
      ).not.toBeNull();
    });

    test("uses the selected service despite leftover lists and rescans when its configuration changes", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Ordered scene service</p></main>';
      const legacyApi = createApiSetting("legacy");
      const sceneApi = createApiSetting("scene");
      const translator = createTranslator(
        { apiSlug: "scene", apiSlugs: ["disabled", "legacy"] },
        { transApis: [legacyApi, createApiSetting("disabled", true), sceneApi] }
      );
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          apiSetting: expect.objectContaining({ apiSlug: "scene" }),
        })
      );
      apiTranslate.mockClear();
      translator.updateApiSettings([
        legacyApi,
        createApiSetting("disabled", true),
        { ...sceneApi, url: "https://example.com/changed" },
      ]);
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledWith(
        expect.objectContaining({
          apiSetting: expect.objectContaining({
            apiSlug: "scene",
            url: "https://example.com/changed",
          }),
        })
      );
    });

    test.each(["disabled", "removed"])(
      "normalizes a %s page service before translating",
      async (apiSlug) => {
        document.body.innerHTML =
          '<main id="root"><p>Page service fallback</p></main>';
        const savedRule = { apiSlug };
        const laterApi = { ...createApiSetting("later"), sortOrder: 2 };
        const firstApi = { ...createApiSetting("first"), sortOrder: -1 };
        const tiedApi = { ...createApiSetting("tied"), sortOrder: -1 };
        const disabledApi = {
          ...createApiSetting("disabled", true),
          sortOrder: -2,
        };
        const translator = createTranslator(savedRule, {
          transApis: [disabledApi, laterApi, firstApi, tiedApi],
        });
        await flushAsync();
        await flushAsync();

        expect(translator.rule.apiSlug).toBe("first");
        expect(savedRule.apiSlug).toBe(apiSlug);
        expect(apiTranslate).toHaveBeenCalledWith(
          expect.objectContaining({
            apiSetting: expect.objectContaining({ apiSlug: "first" }),
          })
        );
      }
    );

    test("normalizes a stale putRule service and refreshes translated nodes", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Runtime service fallback</p></main>';
      const firstApi = createApiSetting("first");
      const currentApi = { ...createApiSetting("current"), sortOrder: 1 };
      const translator = createTranslator(
        { apiSlug: "current" },
        {
          transApis: [firstApi, currentApi, createApiSetting("disabled", true)],
        }
      );
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          apiSetting: expect.objectContaining({ apiSlug: "current" }),
        })
      );

      translator.updateRule({ apiSlug: "disabled" });
      await flushAsync();
      await flushAsync();
      expect(translator.rule.apiSlug).toBe("first");
      expect(apiTranslate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          apiSetting: expect.objectContaining({ apiSlug: "first" }),
        })
      );
      expect(
        document.querySelectorAll(".kiss-translator-wrapper")
      ).toHaveLength(1);

      apiTranslate.mockClear();
      translator.updateRule({ apiSlug: "removed" });
      await flushAsync();
      expect(translator.rule.apiSlug).toBe("first");
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test.each(["disabled", "removed"])(
      "switches an active page when its service is %s in live settings",
      async (change) => {
        document.body.innerHTML =
          '<main id="root"><p>Live service change</p></main>';
        const currentApi = createApiSetting("current");
        const firstApi = { ...createApiSetting("first"), sortOrder: -1 };
        const translator = createTranslator(
          { apiSlug: "current", transOnly: "true" },
          {
            transApis: [currentApi, firstApi],
            mouseHoverSetting: { useMouseHover: true },
          }
        );
        await flushAsync();
        await flushAsync();
        apiTranslate.mockClear();

        translator.updateApiSettings([
          { ...createApiSetting("later"), sortOrder: 1 },
          ...(change === "disabled"
            ? [{ ...currentApi, isDisabled: true, sortOrder: -2 }]
            : []),
          firstApi,
        ]);
        await flushAsync();
        await flushAsync();

        expect(translator.rule.apiSlug).toBe("first");
        expect(translator.rule.transOpen).toBe("true");
        expect(translator.rule.transOnly).toBe("true");
        expect(translator.setting.mouseHoverSetting.useMouseHover).toBe(true);
        expect(apiTranslate).toHaveBeenCalledWith(
          expect.objectContaining({
            apiSetting: expect.objectContaining({ apiSlug: "first" }),
          })
        );
        expect(
          document.querySelectorAll(".kiss-translator-wrapper")
        ).toHaveLength(1);
      }
    );

    test("keeps a valid selection when the service display order changes", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Service order change</p></main>';
      const currentApi = createApiSetting("current");
      const firstApi = createApiSetting("first");
      const translator = createTranslator(
        { apiSlug: "current" },
        { transApis: [currentApi, firstApi] }
      );
      await flushAsync();
      await flushAsync();
      const wrapper = document.querySelector(".kiss-translator-wrapper");
      apiTranslate.mockClear();

      translator.updateApiSettings([
        { ...firstApi, sortOrder: -1 },
        { ...currentApi, sortOrder: 1 },
      ]);
      await flushAsync();

      expect(translator.rule.apiSlug).toBe("current");
      expect(document.querySelector(".kiss-translator-wrapper")).toBe(wrapper);
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test("discards a pending response when all services stop and resumes on enable", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Pending service response</p></main>';
      let finishRequest;
      apiTranslate.mockImplementationOnce(
        () => new Promise((resolve) => (finishRequest = resolve))
      );
      const currentApi = createApiSetting("current");
      const translator = createTranslator(
        { apiSlug: "current", transOnly: "true" },
        { transApis: [currentApi] }
      );
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);

      translator.updateApiSettings([{ ...currentApi, isDisabled: true }]);
      finishRequest({ trText: "Stale translation", isSame: false });
      await flushAsync();
      await flushAsync();
      expect(document.querySelector(".kiss-translator-wrapper")).toBeNull();
      expect(document.getElementById("root").textContent).toBe(
        "Pending service response"
      );
      expect(apiTranslate).toHaveBeenCalledTimes(1);

      translator.updateApiSettings([currentApi]);
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(2);
      expect(translator.rule.apiSlug).toBe("current");
      expect(document.querySelector(".kiss-translator-wrapper")).not.toBeNull();
    });

    test("restarts pending serialization when the same service changes placeholders", async () => {
      document.body.innerHTML = '<main id="root"><p>GPTs and GPT</p></main>';
      let finishRequest;
      apiTranslate
        .mockImplementationOnce(
          () => new Promise((resolve) => (finishRequest = resolve))
        )
        .mockImplementation(({ text }) =>
          Promise.resolve({ trText: text, isSame: false })
        );
      const currentApi = {
        ...createApiSetting("current"),
        placeholder: "[[ ]]",
      };
      const translator = createTranslator(
        { apiSlug: "current", terms: "GPT;GPTs,Agents" },
        { transApis: [currentApi] }
      );
      await flushAsync();
      expect(apiTranslate.mock.calls[0][0].text).toBe("[[1]] and [[2]]");

      translator.updateApiSettings([{ ...currentApi, placeholder: "{{ }}" }]);
      await flushAsync();
      await flushAsync();
      finishRequest({ trText: "[[1]] and [[2]]", isSame: false });
      await flushAsync();

      expect(apiTranslate).toHaveBeenCalledTimes(2);
      expect(apiTranslate.mock.calls[1][0].text).toBe("{{1}} and {{2}}");
      expect(document.querySelector(".kiss-translator-inner").textContent).toBe(
        "Agents and GPT"
      );
    });

    test("retranslates the original title on fallback and restores it with no service", async () => {
      document.title = "Original title";
      document.body.innerHTML = '<main id="root"><p>Article text</p></main>';
      apiTranslate.mockImplementation(({ text, apiSetting }) =>
        Promise.resolve({
          trText: `${apiSetting.apiSlug}:${text}`,
          isSame: false,
        })
      );
      const currentApi = createApiSetting("current");
      const firstApi = createApiSetting("first");
      const translator = createTranslator(
        { apiSlug: "current", transTitle: "true" },
        { transApis: [currentApi, firstApi] }
      );
      await flushAsync();
      await flushAsync();
      expect(document.title).toBe("current:Original title");

      translator.updateApiSettings([
        { ...currentApi, isDisabled: true },
        firstApi,
      ]);
      await flushAsync();
      await flushAsync();
      expect(document.title).toBe("first:Original title");

      apiTranslate.mockClear();
      translator.updateApiSettings([]);
      await flushAsync();
      expect(document.title).toBe("Original title");
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test("does not send a stale hover request after live API changes during detection", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Delayed hover detection</p></main>';
      let finishDetection;
      tryDetectLang.mockImplementationOnce(
        () => new Promise((resolve) => (finishDetection = resolve))
      );
      const pageApi = createApiSetting("page");
      const bubbleApi = createApiSetting("bubble");
      const translator = createTranslator(
        { transOpen: "false", fromLang: "auto", apiSlug: "page" },
        {
          transApis: [pageApi, bubbleApi],
          preInit: true,
          mouseHoverSetting: {
            useMouseHover: true,
            displayMode: "bubble",
            apiSlug: "bubble",
          },
        }
      );
      await hoverNode(document.getElementById("target"));
      translator.updateApiSettings([pageApi]);
      finishDetection("en");
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
      expect(
        document.querySelector(".kiss-translator-hover-bubble")
      ).toBeNull();

      await hoverNode(document.getElementById("target"));
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledWith(
        expect.objectContaining({
          apiSetting: expect.objectContaining({ apiSlug: "page" }),
        })
      );
    });

    test("retries with the effective service after live fallback", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Retry fallback selection</p></main>';
      const currentApi = createApiSetting("current");
      const firstApi = createApiSetting("first");
      const translator = createTranslator(
        { apiSlug: "current" },
        { transApis: [currentApi, firstApi] }
      );
      await flushAsync();
      await flushAsync();
      apiTranslate.mockClear();
      apiTranslate.mockRejectedValueOnce(new Error("Fallback service error"));

      translator.updateApiSettings([
        { ...currentApi, isDisabled: true },
        firstApi,
      ]);
      await flushAsync();
      await flushAsync();
      document
        .querySelector(`.${Translator.KISS_CLASS.retry}`)
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushAsync();
      await flushAsync();

      expect(apiTranslate).toHaveBeenCalledTimes(2);
      expect(
        apiTranslate.mock.calls.map(([args]) => args.apiSetting.apiSlug)
      ).toEqual(["first", "first"]);
      expect(translator.rule.apiSlug).toBe("first");
    });

    test("does not preprocess a plain text page without enabled services", async () => {
      document.body.innerHTML =
        '<main id="root"><pre>First line\nSecond line</pre></main>';
      const original = document.body.innerHTML;
      createPlainTextTranslator({}, { transApis: [] });
      await flushAsync();
      expect(document.body.innerHTML).toBe(original);
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test.each([[[]], [[createApiSetting("disabled", true)]]])(
      "leaves the page unchanged without any enabled service",
      async (transApis) => {
        document.title = "Original page title";
        document.body.innerHTML =
          '<main id="root"><p id="target">No service available</p></main>';
        const translator = createTranslator(
          { apiSlug: "disabled", transTitle: "true" },
          {
            transApis,
            preInit: true,
            mouseHoverSetting: {
              useMouseHover: true,
              mouseHoverKey: [],
              mouseHoverKey2: [],
              displayMode: "bubble",
              apiSlug: "disabled",
            },
          }
        );
        await flushAsync();
        await hoverNode(document.getElementById("target"));
        await flushAsync();
        translator.updateRule({ apiSlug: "removed" });
        await flushAsync();

        expect(apiTranslate).not.toHaveBeenCalled();
        expect(tryDetectLang).not.toHaveBeenCalled();
        expect(document.title).toBe("Original page title");
        expect(document.querySelector(".kiss-translator-wrapper")).toBeNull();
        expect(
          document.querySelector(".kiss-translator-hover-bubble")
        ).toBeNull();
      }
    );
  });

  describe("batched translation updates", () => {
    let frames;
    let frameId;
    let requestFrame;
    let cancelFrame;
    let scrollHeight;
    let clientHeight;

    const runFrame = async () => {
      const callbacks = Array.from(frames.values());
      frames.clear();
      callbacks.forEach((callback) => callback());
      for (let i = 0; i < 8; i++) await Promise.resolve();
    };

    beforeEach(() => {
      frames = new Map();
      frameId = 0;
      requestFrame = jest
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation((callback) => {
          frames.set(++frameId, callback);
          return frameId;
        });
      cancelFrame = jest
        .spyOn(window, "cancelAnimationFrame")
        .mockImplementation((id) => frames.delete(id));
      scrollHeight = jest
        .spyOn(document.documentElement, "scrollHeight", "get")
        .mockReturnValue(4000);
      clientHeight = jest
        .spyOn(document.documentElement, "clientHeight", "get")
        .mockReturnValue(800);
      document.body.innerHTML =
        '<main id="root">' +
        Array.from(
          { length: 30 },
          (_, i) => `<p>Original paragraph ${i}</p>`
        ).join("") +
        '</main><footer id="anchor">Reading anchor</footer>';
      const anchor = document.getElementById("anchor");
      document.elementFromPoint = jest.fn(() => anchor);
      let scrollOffset = 0;
      window.scrollBy.mockImplementation((x, y) => {
        scrollOffset += y;
      });
      anchor.getBoundingClientRect = jest.fn(() => ({
        width: 100,
        height: 20,
        top:
          100 -
          scrollOffset +
          document.querySelectorAll(".kiss-translator-wrapper").length * 10,
      }));
    });

    afterEach(() => {
      createdTranslators.forEach((translator) => translator.stop());
      requestFrame.mockRestore();
      cancelFrame.mockRestore();
      scrollHeight.mockRestore();
      clientHeight.mockRestore();
    });

    test("measures once per batch and preserves the reading position across repeated toggles", async () => {
      const translator = createTranslator({
        transOnly: "true",
        wrapOriginal: "true",
      });
      await flushAsync();
      expect(frames.size).toBe(1);
      expect(
        document.querySelectorAll(".kiss-translator-wrapper")
      ).toHaveLength(0);

      for (let pass = 0; pass < 2; pass++) {
        document.elementFromPoint.mockClear();
        await runFrame();
        expect(apiTranslate).toHaveBeenCalledTimes(30 * (pass + 1));
        expect(
          document.querySelectorAll(".kiss-translator-wrapper svg")
        ).toHaveLength(30);
        expect(document.elementFromPoint).toHaveBeenCalledTimes(1);
        expect(window.scrollBy).toHaveBeenLastCalledWith(0, 300);
        await runFrame();
        expect(document.elementFromPoint).toHaveBeenCalledTimes(2);
        expect(
          document.querySelectorAll(".kiss-translator-wrapper svg")
        ).toHaveLength(0);
        const hiddenOriginals = document.querySelectorAll(
          '.kiss-translator-original[data-kiss-hidden="true"]'
        );
        expect(hiddenOriginals).toHaveLength(30);
        expect(getComputedStyle(hiddenOriginals[0]).display).toBe("none");
        translator.disable();
        expect(document.elementFromPoint).toHaveBeenCalledTimes(3);
        expect(window.scrollBy).toHaveBeenLastCalledWith(0, -300);
        expect(
          document.querySelectorAll(
            ".kiss-translator-wrapper, .kiss-translator-original"
          )
        ).toHaveLength(0);
        expect(document.querySelectorAll("#root p")).toHaveLength(30);
        expect(document.getElementById("root").textContent).toContain(
          "Original paragraph 29"
        );
        if (pass === 0) {
          translator.enable();
          await flushAsync();
        }
      }
    });

    test.each(["false", "true"])(
      "anchors once when a rescan removes multiple translations (transOnly: %s)",
      async (transOnly) => {
        createTranslator({ transOnly, wrapOriginal: "true" });
        await flushAsync();
        await runFrame();
        await runFrame();
        const paragraphs = [...document.querySelectorAll("#root p")];
        const wrapper = `.${Translator.KISS_CLASS.warpper}`;
        const stable = paragraphs[10].querySelector(wrapper);
        document.elementFromPoint.mockClear();
        window.scrollBy.mockClear();
        apiTranslate.mockClear();

        const changed = paragraphs.slice(0, 10);
        changed.forEach((p) => p.append(" Updated source."));
        await flushMutations();

        expect(document.elementFromPoint).toHaveBeenCalledTimes(1);
        expect(window.scrollBy).toHaveBeenCalledTimes(1);
        expect(window.scrollBy).toHaveBeenCalledWith(0, -100);
        expect(document.querySelectorAll(wrapper)).toHaveLength(20);
        expect(changed.map((p) => p.textContent)).toEqual(
          changed.map((_, i) => `Original paragraph ${i} Updated source.`)
        );

        await runFrame();
        await runFrame();
        expect(apiTranslate).toHaveBeenCalledTimes(10);
        expect(document.querySelectorAll(wrapper)).toHaveLength(30);
        expect(paragraphs[10].querySelector(wrapper)).toBe(stable);
        expect(
          document.getElementById("anchor").getBoundingClientRect().top
        ).toBe(100);
      }
    );

    test("removes each wrapper once when a moved subtree and its child both change", async () => {
      document.getElementById("root").innerHTML =
        "<section><article><p>Moving paragraph.</p></article></section>" +
        '<section id="to"><p>Stable paragraph.</p></section>';
      createTranslator();
      await flushAsync();
      await runFrame();
      await runFrame();
      const card = document.querySelector("article");
      const destination = document.getElementById("to");
      const wrapper = `.${Translator.KISS_CLASS.warpper}`;
      const stable = destination.querySelector(wrapper);
      const remove = jest.spyOn(card.querySelector(wrapper), "remove");
      apiTranslate.mockClear();

      destination.append(card);
      card.querySelector("p").firstChild.data = "Changed paragraph.";
      await flushMutations();
      expect(remove).toHaveBeenCalledTimes(1);
      expect(destination.querySelector(wrapper)).toBe(stable);
      await runFrame();
      await runFrame();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe("Changed paragraph.");
      expect(card.querySelectorAll(wrapper)).toHaveLength(1);
    });

    test("a second rescan discards both queued and late results from the first", async () => {
      document.getElementById("root").innerHTML =
        "<p>First original paragraph</p><p>Second original paragraph</p>";
      createTranslator();
      await flushAsync();
      await runFrame();
      await runFrame();

      let finishSlow;
      apiTranslate
        .mockResolvedValueOnce({ trText: "Queued result", isSame: false })
        .mockImplementationOnce(
          () => new Promise((resolve) => (finishSlow = resolve))
        )
        .mockResolvedValue({ trText: "Latest result", isSame: false });
      const paragraphs = [...document.querySelectorAll("#root p")];
      const edit = async (version) => {
        document.elementFromPoint.mockClear();
        paragraphs.forEach((p, i) => {
          p.firstChild.data = `Paragraph ${i} version ${version}`;
        });
        await flushMutations();
        expect(document.elementFromPoint).toHaveBeenCalledTimes(1);
        await runFrame();
      };

      await edit(1);
      expect(frames.size).toBe(1);
      await edit(2);
      finishSlow({ trText: "Late result", isSame: false });
      await flushAsync();
      await runFrame();
      expect(
        Array.from(
          document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`),
          (node) => node.textContent
        )
      ).toEqual(["Latest result", "Latest result"]);
      expect(apiTranslate).toHaveBeenCalledTimes(6);
    });

    test("cancels queued insertion and can immediately enable again", async () => {
      const translator = createTranslator({ transOnly: "true" });
      await flushAsync();
      translator.disable();
      expect(frames.size).toBe(0);
      expect(apiTranslate).not.toHaveBeenCalled();
      translator.enable();
      await flushAsync();
      await runFrame();
      await runFrame();
      expect(apiTranslate).toHaveBeenCalledTimes(30);
      expect(
        document.querySelectorAll(".kiss-translator-wrapper")
      ).toHaveLength(30);
      expect(document.getElementById("root").textContent).not.toContain(
        "Original"
      );
    });

    test("starts translation while the document is hidden", async () => {
      const hidden = jest
        .spyOn(document, "hidden", "get")
        .mockReturnValue(true);
      try {
        createTranslator();
        await flushAsync();
        expect(requestFrame).not.toHaveBeenCalled();
        expect(apiTranslate).toHaveBeenCalledTimes(30);
      } finally {
        hidden.mockRestore();
      }
    });

    test.each(["true", "false"])(
      "uses the latest original visibility when rendering was queued (transOnly: %s)",
      async (transOnly) => {
        const translator = createTranslator({ transOnly });
        await flushAsync();
        await runFrame();
        translator.toggleTransOnly();
        await runFrame();
        expect(
          document.querySelectorAll("template.kiss-translator-backup")
        ).toHaveLength(0);
        const originalVisible = document
          .getElementById("root")
          .textContent.includes("Original");
        expect(originalVisible).toBe(transOnly === "true");
        translator.disable();
        expect(document.getElementById("root").textContent).toContain(
          "Original paragraph 29"
        );
      }
    );

    test.each(["disable", "stop", "rescan"])(
      "discards queued rendering on %s",
      async (action) => {
        apiTranslate.mockResolvedValue({ trText: "Old result", isSame: false });
        const translator = createTranslator({ transOnly: "true" });
        await flushAsync();
        await runFrame();
        expect(frames.size).toBe(1);
        translator[action]();
        expect(
          document.querySelectorAll(".kiss-translator-wrapper")
        ).toHaveLength(0);
        expect(document.getElementById("root").textContent).toContain(
          "Original paragraph 0"
        );
        apiTranslate.mockResolvedValue({ trText: "New result", isSame: false });
        await flushAsync();
        await runFrame();
        await runFrame();
        expect(document.body.textContent).not.toContain("Old result");
        expect(
          document.querySelectorAll(".kiss-translator-wrapper")
        ).toHaveLength(action === "rescan" ? 30 : 0);
      }
    );

    test.each([false, true])(
      "drops late requests after disabling (re-enable: %s)",
      async (reEnable) => {
        const finish = [];
        apiTranslate.mockImplementation(
          () => new Promise((resolve) => finish.push(resolve))
        );
        const translator = createTranslator({ transOnly: "true" });
        await flushAsync();
        await runFrame();
        expect(finish).toHaveLength(30);
        translator.disable();
        apiTranslate.mockResolvedValue({ trText: "New result", isSame: false });
        if (reEnable) translator.enable();
        await flushAsync();
        await runFrame();
        finish.forEach((resolve) =>
          resolve({ trText: "Stale result", isSame: false })
        );
        await flushAsync();
        await runFrame();
        expect(document.body.textContent).not.toContain("Stale result");
        expect(
          document.querySelectorAll(".kiss-translator-wrapper")
        ).toHaveLength(reEnable ? 30 : 0);
        if (!reEnable)
          expect(document.body.textContent).toContain("Original paragraph 29");
      }
    );

    test("ignores detached targets and translates new page content", async () => {
      const translator = createTranslator({ transOnly: "true" });
      await flushAsync();
      const root = document.getElementById("root");
      root.replaceChildren();
      await runFrame();
      expect(apiTranslate).not.toHaveBeenCalled();
      root.innerHTML = "<p>New page content</p>";
      translator.rescan();
      await flushAsync();
      await runFrame();
      await runFrame();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(root.textContent.trim()).toBe("Translated");
    });

    test("anchors to a surviving parent when a nested original is hidden", async () => {
      document.getElementById("root").innerHTML =
        '<p id="reading"><span><strong>Nested original text</strong></span></p>';
      const reading = document.getElementById("reading");
      const original = reading.querySelector("strong");
      document.elementFromPoint.mockReturnValue(original);
      reading.getBoundingClientRect = jest.fn(() => ({
        width: 100,
        height: 20,
        top: reading.querySelector('[data-kiss-hidden="true"]') ? 130 : 100,
      }));
      original.getBoundingClientRect = jest.fn(() => ({
        width: 100,
        height: 20,
        top: 100,
      }));
      createTranslator({
        transOnly: "true",
        autoScan: "false",
        selector: "#reading",
      });
      await flushAsync();
      await runFrame();
      await runFrame();
      expect(original.isConnected).toBe(true);
      expect(
        reading.querySelector("span").getAttribute("data-kiss-hidden")
      ).toBe("true");
      expect(reading.getBoundingClientRect).toHaveBeenCalledTimes(2);
      expect(window.scrollBy).toHaveBeenLastCalledWith(0, 30);
    });

    test.each(["hidden", "clip"])(
      "does not scroll a document with overflow %s",
      async (overflow) => {
        document.documentElement.style.overflowY = overflow;
        createTranslator();
        await flushAsync();
        await runFrame();
        await runFrame();
        expect(
          document.querySelectorAll(".kiss-translator-wrapper")
        ).toHaveLength(30);
        expect(window.scrollBy).not.toHaveBeenCalled();
        document.documentElement.style.overflowY = "";
      }
    );
  });

  describe("touch paragraph translation", () => {
    let savedPointer;
    const tap = (node) => {
      for (const type of ["pointerdown", "pointerup"]) {
        const event = new MouseEvent(type, {
          bubbles: true,
          composed: true,
          clientX: 100,
          clientY: 100,
        });
        Object.defineProperties(event, {
          pointerType: { value: "touch" },
          pointerId: { value: 1 },
        });
        node.dispatchEvent(event);
      }
    };
    beforeEach(() => {
      savedPointer = window.PointerEvent;
      Object.defineProperty(navigator, "maxTouchPoints", {
        configurable: true,
        value: 2,
      });
      window.PointerEvent = MouseEvent;
      document.body.innerHTML =
        '<main id="root"><p id="target">Hello touch paragraph</p></main>';
    });
    afterEach(() => {
      window.PointerEvent = savedPointer;
    });

    test("keeps newly inserted paragraphs tappable after full-page translation stops", async () => {
      const translator = createTranslator();
      expect(translator.setTouchMode("tap")).toBe("tap");
      await flushMutations();
      translator.disable();
      apiTranslate.mockClear();
      const next = document.createElement("p");
      next.textContent = "Next touch paragraph";
      document.getElementById("root").append(next);
      await flushMutations();
      expect(apiTranslate).not.toHaveBeenCalled();
      tap(next);
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe("Next touch paragraph");
    });

    test.each([true, false])(
      "touch uses its service snapshot and protects terms once (independent=%s)",
      async (independent) => {
        const { loadTerminologySnapshot } = require("./terminologyStorage");
        const pageApi = { ...createApiSetting("page"), terms: "act,整页" };
        const touchApi = {
          ...createApiSetting("touch"),
          termsList: ["touch-table"],
        };
        const table = {
          id: "touch-table",
          name: "Touch",
          terms: "act,触摸",
          aiTerms: "component,表组件",
          normalMatchMode: "auto",
        };
        loadTerminologySnapshot.mockResolvedValue([table]);
        const translator = createTranslator(
          {
            transOpen: "false",
            apiSlug: "page",
            aiTerms: "component,规则组件",
            ...(!independent && { termsList: [table.id] }),
          },
          {
            preInit: false,
            transApis: [pageApi, touchApi],
            mouseHoverSetting: { apiSlug: independent ? "touch" : "*" },
          }
        );
        const node = document.getElementById("target");
        node.textContent = "act component";
        apiTranslate.mockImplementation(async (args) => {
          expect(args.text).not.toContain("act");
          expect(args.text).toContain("{1}");
          expect(args.normalTermsApplied).toBe(true);
          expect(args.glossary.component).toBe("规则组件");
          return { trText: args.text, isSame: false };
        });
        translator.setTouchMode("tap");
        tap(node);
        await flushAsync();
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(
          node.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
        ).toBe("触摸 component");
      }
    );

    test("uses the selected touch service for placeholders and newline restoration", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="target" style="white-space: pre-wrap">act <strong>First\n\nSecond</strong></p></main>';
      const page = createApiSetting("page");
      const touch = {
        ...createApiSetting("touch"),
        apiType: "Google2",
        placeholder: "[ ]",
        placetag: "a",
        placetagFormat: "attribute",
        terms: "act,触摸",
      };
      const translator = createTranslator(
        { transOpen: "false", apiSlug: "page", hasRichText: "true" },
        {
          preInit: false,
          transApis: [page, touch],
          mouseHoverSetting: { apiSlug: "touch" },
        }
      );
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text.replace(/\n/g, "<br>"),
        isSame: false,
      }));
      translator.setTouchMode("tap");
      const target = document.getElementById("target");
      tap(target);
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0]).toMatchObject({
        apiSetting: { apiSlug: "touch" },
        text: "[1] <a i=1>First\n\nSecond</a>",
      });
      const inner = target.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("触摸 First\n\nSecond");
      expect(inner.querySelector("strong").textContent).toBe("First\n\nSecond");
      expect(inner.querySelector("br")).toBeNull();
    });

    test("swipe mode picks up paragraphs observed while touch was off", async () => {
      document.getElementById("root").innerHTML =
        '<p id="kept">Kept paragraph text.</p><section><p id="removed">Removed paragraph text.</p></section>';
      const translator = createTranslator(
        { transOpen: "false" },
        { preInit: false }
      );
      translator.setTouchMode("tap");
      await flushAsync();
      translator.setTouchMode("off");
      const kept = document.getElementById("kept");
      const removed = document.getElementById("removed");
      removed.closest("section").remove();
      await flushMutations();

      // jsdom 16 does not implement touch-action; watch the style writes instead.
      const keptStyle = jest.spyOn(kept.style, "setProperty");
      const removedStyle = jest.spyOn(removed.style, "setProperty");
      translator.setTouchMode("swipe");
      expect(keptStyle).toHaveBeenCalledWith(
        "touch-action",
        "pan-y pinch-zoom",
        "important"
      );
      expect(removedStyle).not.toHaveBeenCalled();
    });

    test("concurrent touch tasks share a pending snapshot and can retry a failed load", async () => {
      const { loadTerminologySnapshot } = require("./terminologyStorage");
      let reject;
      loadTerminologySnapshot.mockImplementationOnce(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail;
          })
      );
      const translator = createTranslator(
        { transOpen: "false", termsList: ["topic"] },
        { preInit: false }
      );
      const first = document.getElementById("target");
      const second = document.createElement("p");
      second.textContent = "Second touch paragraph";
      document.getElementById("root").append(second);
      translator.setTouchMode("tap");
      tap(first);
      tap(second);
      await flushAsync();
      expect(loadTerminologySnapshot).toHaveBeenCalledTimes(1);
      reject(new Error("storage unavailable"));
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
      loadTerminologySnapshot.mockResolvedValue([]);
      tap(first);
      await flushAsync();
      await flushAsync();
      expect(loadTerminologySnapshot).toHaveBeenCalledTimes(2);
      expect(first.textContent).toContain("Translated");
    });

    test("keeps originals and inserts bilingual text below, then restores", async () => {
      const translator = createTranslator(
        {
          transOpen: "false",
          transOnly: "true",
          transOrder: "translation-first",
        },
        { preInit: false }
      );
      const node = document.getElementById("target");
      translator.setTouchMode("tap");
      tap(node);
      await flushAsync();
      await flushAsync();
      expect(node.textContent).toBe("Hello touch paragraphTranslated");
      expect(node.lastChild.style.display).toBe("block");
      tap(node);
      expect(node.textContent).toBe("Hello touch paragraph");
      expect(apiTranslate).toHaveBeenCalledTimes(1);
    });

    test("does not duplicate pending requests and drops late responses on exit", async () => {
      let finish;
      apiTranslate.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const translator = createTranslator(
        { transOpen: "false" },
        { preInit: false }
      );
      const node = document.getElementById("target");
      translator.setTouchMode("tap");
      tap(node);
      await flushAsync();
      tap(node);
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      translator.setTouchMode("off");
      finish({ trText: "Late translation", isSame: false });
      await flushAsync();
      expect(node.textContent).toBe("Hello touch paragraph");
      expect(
        node.querySelector(`.${Translator.KISS_CLASS.warpper}`)
      ).toBeNull();
    });

    test.each(["disabled", "removed"])(
      "invalidates a pending independent touch service when it is %s",
      async (change) => {
        let finishRequest;
        apiTranslate.mockImplementationOnce(
          () => new Promise((resolve) => (finishRequest = resolve))
        );
        const pageApi = createApiSetting("page");
        const touchApi = createApiSetting("touch");
        const translator = createTranslator(
          { transOpen: "false", apiSlug: "page" },
          {
            preInit: false,
            transApis: [pageApi, touchApi],
            mouseHoverSetting: { apiSlug: "touch" },
          }
        );
        const node = document.getElementById("target");
        translator.setTouchMode("tap");
        tap(node);
        await flushAsync();
        expect(apiTranslate.mock.calls[0][0].apiSetting.apiSlug).toBe("touch");

        translator.updateApiSettings([
          pageApi,
          ...(change === "disabled" ? [{ ...touchApi, isDisabled: true }] : []),
        ]);
        finishRequest({ trText: "Stale touch result", isSame: false });
        await flushAsync();
        expect(node.textContent).toBe("Hello touch paragraph");
        expect(translator.touchMode).toBe("tap");
        expect(translator.rule.apiSlug).toBe("page");

        tap(node);
        await flushAsync();
        await flushAsync();
        expect(apiTranslate.mock.calls[1][0].apiSetting.apiSlug).toBe("page");
        expect(node.textContent).toBe("Hello touch paragraphTranslated");
      }
    );

    test("cancels language detection before sending a translation request", async () => {
      let finish;
      tryDetectLang.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const translator = createTranslator(
        { transOpen: "false", fromLang: "auto" },
        { preInit: false }
      );
      translator.setTouchMode("tap");
      tap(document.getElementById("target"));
      translator.setTouchMode("swipe");
      finish("en");
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
      expect(
        document.querySelector(`.${Translator.KISS_CLASS.warpper}`)
      ).toBeNull();
    });

    test("honors blacklist and excluded paragraphs", () => {
      const blocked = createTranslator(
        { transOpen: "false" },
        { mouseHoverSetting: { blacklist: "*" } }
      );
      expect(blocked.setTouchMode("tap")).toBe("off");
      const translator = createTranslator({
        transOpen: "false",
        ignoreSelector: "#target",
      });
      translator.setTouchMode("tap");
      tap(document.getElementById("target"));
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test("translates the actual paragraph inside an accessible shadow root", async () => {
      const host = document.createElement("section");
      document.getElementById("root").appendChild(host);
      const shadow = host.attachShadow({ mode: "open" });
      Object.defineProperty(shadow, "adoptedStyleSheets", {
        configurable: true,
        writable: true,
        value: [],
      });
      shadow.innerHTML = "<p>Shadow paragraph</p>";
      const translator = createTranslator(
        { transOpen: "false", scanAll: "true" },
        { preInit: false }
      );
      translator.setTouchMode("tap");
      await flushAsync();
      tap(shadow.querySelector("p"));
      await flushAsync();
      await flushAsync();
      expect(shadow.querySelector("p").textContent).toBe(
        "Shadow paragraphTranslated"
      );
      expect(document.getElementById("target").textContent).toBe(
        "Hello touch paragraph"
      );
    });

    test("restores by tapping an ordinary child inside its own translation", async () => {
      const translator = createTranslator(
        { transOpen: "false" },
        { preInit: false }
      );
      const node = document.getElementById("target");
      translator.setTouchMode("tap");
      tap(node);
      await flushAsync();
      await flushAsync();
      tap(node.querySelector(`.${Translator.KISS_CLASS.inner}`));
      expect(node.textContent).toBe("Hello touch paragraph");
    });

    test("touch language detection remains valid when mouse hold advances its generation", async () => {
      let finish;
      tryDetectLang.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const other = document.createElement("p");
      other.textContent = "Mouse paragraph";
      document.getElementById("root").appendChild(other);
      const translator = createTranslator(
        { transOpen: "false", fromLang: "auto" },
        {
          preInit: false,
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKeyHold: true,
            mouseHoverHoldDelay: 25,
            mouseHoverTransMode: "paragraph",
          },
        }
      );
      translator.setTouchMode("tap");
      tap(document.getElementById("target"));
      await hoverNode(other, 200, 200);
      document.elementFromPoint = () => other;
      other.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 200,
          clientY: 200,
        })
      );
      jest.advanceTimersByTime(25);
      await flushAsync();
      finish("en");
      await flushAsync();
      await flushAsync();
      expect(document.getElementById("target").textContent).toContain(
        "Translated"
      );
    });

    test("does not exempt forged wrappers or interactive translation children", async () => {
      const translator = createTranslator(
        { transOpen: "false" },
        { preInit: false }
      );
      translator.setTouchMode("tap");
      const node = document.getElementById("target");
      tap(node);
      await flushAsync();
      await flushAsync();
      const inner = node.querySelector(`.${Translator.KISS_CLASS.inner}`);
      inner.innerHTML = '<a href="#">Link</a><button>Retry</button>';
      tap(inner.querySelector("a"));
      tap(inner.querySelector("button"));
      expect(
        node.querySelector(`.${Translator.KISS_CLASS.warpper}`)
      ).not.toBeNull();
      const fake = document.createElement("span");
      fake.className = `${Translator.KISS_CLASS.warpper} notranslate`;
      fake.textContent = "Fake";
      node.appendChild(fake);
      tap(fake);
      expect(node.contains(fake)).toBe(true);
    });

    test.each(["left", "right"])(
      "restores by swiping %s over translation text",
      async (direction) => {
        const translator = createTranslator(
          { transOpen: "false" },
          { preInit: false }
        );
        const node = document.getElementById("target");
        translator.setTouchMode("tap");
        tap(node);
        await flushAsync();
        await flushAsync();
        translator.setTouchMode("swipe", direction);
        expect(translator.setting.mouseHoverSetting.touchDirection).toBe(
          direction
        );
        await flushAsync();
        const inner = node.querySelector(`.${Translator.KISS_CLASS.inner}`);
        for (const [type, x] of [
          ["pointerdown", 100],
          ["pointerup", direction === "left" ? 20 : 180],
        ]) {
          const event = new MouseEvent(type, {
            bubbles: true,
            composed: true,
            clientX: x,
            clientY: 100,
          });
          Object.defineProperties(event, {
            pointerType: { value: "touch" },
            pointerId: { value: 1 },
          });
          inner.dispatchEvent(event);
        }
        expect(node.textContent).toBe("Hello touch paragraph");
      }
    );

    test("plain text preprocessing remains safe while swipe mode is active", async () => {
      document.getElementById("root").innerHTML = "<pre></pre>";
      const pre = document.querySelector("pre");
      pre.textContent = Array.from({ length: 150 }, (_, i) => `Line ${i}`).join(
        "\n"
      );
      const translator = createPlainTextTranslator({}, { minLength: 0 });
      translator.setTouchMode("swipe");
      jest.advanceTimersByTime(100);
      await Promise.resolve();
      jest.runOnlyPendingTimers();
      await Promise.resolve();
      expect(pre.querySelectorAll(":scope > span")).toHaveLength(150);
    });

    test("keeps the selected mode after rescanning", async () => {
      const translator = createTranslator({ transOpen: "false" });
      translator.setTouchMode("tap");
      translator.rescan();
      tap(document.getElementById("target"));
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
    });
  });

  test("translates between detected Chinese variants when enabled", async () => {
    document.body.innerHTML = '<main id="root"><p>繁體中文內容</p></main>';
    tryDetectLang.mockResolvedValue("zh-TW");
    apiTranslate.mockClear();

    createTranslator(
      { fromLang: "auto", toLang: "zh-CN" },
      { minLength: 0, translateVariants: true }
    );
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({
        fromLang: "zh-TW",
        toLang: "zh-CN",
        translateVariants: true,
      })
    );
  });

  test("uses the same Chinese variant rule for hover bubbles", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">繁體中文內容</p></main>';
    const target = document.getElementById("target");
    tryDetectLang.mockResolvedValue("zh-TW");
    apiTranslate.mockClear();

    createTranslator(
      { transOpen: "false", fromLang: "auto", toLang: "zh-CN" },
      {
        minLength: 0,
        translateVariants: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await hoverNode(target);
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({
        fromLang: "zh-TW",
        toLang: "zh-CN",
        translateVariants: true,
      })
    );
  });

  test("skips detected Chinese variants when variant translation is disabled", async () => {
    document.body.innerHTML = '<main id="root"><p>繁體中文內容</p></main>';
    tryDetectLang.mockResolvedValue("zh-TW");
    apiTranslate.mockClear();

    createTranslator(
      { fromLang: "auto", toLang: "zh-CN" },
      { minLength: 0, translateVariants: false }
    );
    await flushAsync();

    expect(apiTranslate).not.toHaveBeenCalled();
  });

  test("refreshes an auto-skipped node after switching to a fixed source language", async () => {
    document.body.innerHTML = '<main id="root"><p>简体中文内容</p></main>';
    tryDetectLang.mockResolvedValue("zh-CN");
    apiTranslate.mockClear();
    const translator = createTranslator(
      { fromLang: "auto", toLang: "zh-CN" },
      { minLength: 0 }
    );
    await flushAsync();
    expect(apiTranslate).not.toHaveBeenCalled();

    translator.updateRule({ fromLang: "zh-CN" });
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({ fromLang: "zh-CN", toLang: "zh-CN" })
    );
  });

  test("keeps translated text when host style is not a CSSStyleDeclaration", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello world</p></main>';
    const target = document.getElementById("target");
    Object.defineProperty(target, "style", {
      configurable: true,
      get: () => Symbol("Ch"),
    });

    createTranslator({ selectStyle: "color: red;" });
    await flushAsync();

    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
    expect(apiTranslate).toHaveBeenCalled();
    expect(inner).not.toBeNull();
    expect(inner.textContent).toBe("Translated");
    expect(inner.querySelector(`.${Translator.KISS_CLASS.retry}`)).toBeNull();
  });

  test("still appends selectStyle for normal host elements", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello world</p></main>';
    const target = document.getElementById("target");

    createTranslator({ selectStyle: "color: red;" });
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalled();
    expect(target.style.cssText).toContain("color: red");
  });

  describe("paragraph auxiliary nodes", () => {
    test("only direct non-whitespace text counts on elements and fragments", () => {
      const fragment = document.createDocumentFragment();
      const paragraph = document.createElement("p");
      paragraph.innerHTML = "  <!-- comment --><em>Nested</em> ";
      fragment.append(paragraph);
      expect(Translator.hasTextNode(paragraph)).toBe(false);
      paragraph.append("Direct");
      expect(Translator.hasTextNode(paragraph)).toBe(true);
      expect(Translator.hasTextNode(fragment)).toBe(false);
      fragment.append("Direct");
      expect(Translator.hasTextNode(fragment)).toBe(true);
    });

    test("refreshes layout snapshots between preview scans", () => {
      document.body.innerHTML =
        '<main id="root"><div id="target">Outer <span id="nested" style="display:none"><div id="block">Nested block</div></span> after.</div></main>';
      const translator = createTranslator(
        { transOpen: "false" },
        { preInit: false }
      );
      expect(translator.previewRule().targets.map((node) => node.id)).toEqual([
        "target",
      ]);
      document.querySelector("#nested").style.display = "contents";
      expect(translator.previewRule().targets.map((node) => node.id)).toEqual([
        "target",
        "block",
      ]);
      document.querySelector("#nested").style.display = "inline-flex";
      expect(translator.previewRule().targets.map((node) => node.id)).toEqual([
        "target",
      ]);
      translator.updateRule({
        keepSelector: "#nested",
        blockSelector: "[invalid",
      });
      expect(translator.previewRule().targets.map((node) => node.id)).toEqual([
        "target",
      ]);
    });

    test("adopts and restores a group spanning ignored and hidden nodes", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Before<span class="excluded">SECRET</span><unknown-box hidden>Hidden</unknown-box><script>metadata</script>after.</p></main>';
      const target = document.querySelector("#target");
      const originals = [...target.childNodes];
      target.insertAdjacentHTML(
        "beforeend",
        '<kiss-translator class="kiss-translator-wrapper notranslate"><font class="kiss-translator-inner">Existing translation</font></kiss-translator>'
      );
      const translator = createTranslator({ ignoreSelector: ".excluded" });
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
      translator.updateRule({ transOnly: "true" });
      await flushAsync();
      translator.updateRule({ transOnly: "false" });
      await flushAsync();
      translator.disable();
      expect([...target.childNodes]).toEqual(originals);
      originals.forEach((node, index) =>
        expect(target.childNodes[index]).toBe(node)
      );
    });

    test("preserves existing whitespace around skipped inline content", async () => {
      document.body.innerHTML =
        '<main id="root"><div>Before<span class="excluded">SECRET</span> <b>after.</b></div></main>';
      createTranslator({ ignoreSelector: ".excluded", hasRichText: "false" });
      await flushAsync();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Before after.",
      ]);
    });

    test.each(["true", "false"])(
      "skips ignored inline content without splitting: autoScan=%s",
      async (autoScan) => {
        document.body.innerHTML =
          '<main id="root"><div id="target">Before<span class="excluded">SECRET<div>nested secret</div></span><button>SECRET button</button>after.</div></main>';
        const translator = createTranslator({
          autoScan,
          selector: "#target",
          ignoreSelector: ".excluded, button",
          hasRichText: "false",
        });
        await flushAsync();
        expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
          "Beforeafter.",
        ]);
        translator.disable();
        expect(document.querySelector(".excluded div").textContent).toBe(
          "nested secret"
        );
      }
    );

    test.each(["true", "false"])(
      "keeps visible ignored blocks as boundaries: autoScan=%s",
      async (autoScan) => {
        document.body.innerHTML =
          '<main id="root"><div id="target">Before<div class="excluded">SECRET</div>after.</div></main>';
        createTranslator({
          autoScan,
          selector: "#target",
          ignoreSelector: ".excluded",
        });
        await flushAsync();
        expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
          "Before",
          "after.",
        ]);
      }
    );

    test.each(["span", "unknown-widget"])(
      "scans nested blocks through ordinary inline flow: %s",
      async (tag) => {
        document.body.innerHTML = `<main id="root"><div id="target">Outer before<${tag} style="display:inline">Inner before<div>Block source</div>Inner after</${tag}>Outer after</div></main>`;
        createTranslator({ hasRichText: "false" });
        await flushAsync();
        expect(
          apiTranslate.mock.calls.map(([args]) => args.text).sort()
        ).toEqual(
          [
            "Block source",
            "Inner after",
            "Inner before",
            "Outer after",
            "Outer before",
          ].sort()
        );
      }
    );

    test.each(["inline-block", "inline-flex", "inline-grid", "inline-table"])(
      "keeps custom atomic inline layout together: %s",
      async (display) => {
        document.body.innerHTML = `<main id="root"><div>Before <custom-box style="display:${display}"><div>middle</div></custom-box> after.</div></main>`;
        createTranslator({ hasRichText: "false" });
        await flushAsync();
        expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
          "Before middle after.",
        ]);
      }
    );

    test.each(
      ["inline-block", "inline-flex", "inline-grid", "inline-table"].flatMap(
        (display) =>
          ["true", "false"].map((hasRichText) => ({ display, hasRichText }))
      )
    )(
      "preserves atomic layout without splitting or leaking skipped content: %j",
      async ({ display, hasRichText }) => {
        document.body.innerHTML = `<main id="root"><div id="target">Before <div class="atomic" style="display:${display}"><div class="structure"><span>middle</span><span class="excluded">SECRET ignored</span><span hidden>SECRET hidden</span><code>kept</code><script>SECRET metadata</script></div></div> after.</div></main>`;
        apiTranslate.mockImplementation(async ({ text }) => ({ trText: text }));
        const translator = createTranslator({
          hasRichText,
          ignoreSelector: ".excluded",
          keepSelector: "code",
        });
        await flushAsync();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const request = apiTranslate.mock.calls[0][0].text;
        expect(request).toMatch(/^Before .+ after\.$/);
        expect(request).not.toMatch(/SECRET|kept/);
        const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
        expect(inner.textContent).toBe("Before middlekept after.");
        expect(inner.querySelector(".excluded, [hidden], script")).toBeNull();
        expect(inner.querySelector("code").textContent).toBe("kept");
        if (hasRichText === "true") {
          expect(
            inner.querySelector(".atomic > .structure > span").textContent
          ).toBe("middle");
          expect(
            window.getComputedStyle(inner.querySelector(".atomic")).display
          ).toBe(display);
        } else {
          expect(request).not.toMatch(/<\/?\w/);
          expect(inner.querySelector(".atomic")).toBeNull();
        }
        translator.disable();
        expect(document.querySelector(".excluded").textContent).toBe(
          "SECRET ignored"
        );
      }
    );

    test.each(
      ["custom-box", "unknownbox"].flatMap((tag) =>
        ["true", "false"].flatMap((transOnly) =>
          ["compact", "attribute"].map((placetagFormat) => ({
            tag,
            transOnly,
            placetagFormat,
          }))
        )
      )
    )(
      "flattens unsupported atomic shells and their block descendants: %j",
      async ({ tag, transOnly, placetagFormat }) => {
        document.body.innerHTML = `<main id="root"><div id="target">Before <${tag} class="unsupported" style="display:inline-block"><div class="layout">middle</div></${tag}> between <div class="atomic" style="display:inline-flex"><${tag} class="unsupported"><div class="layout">nested</div></${tag}></div> after.</div></main>`;
        const target = document.querySelector("#target");
        const originalNodes = [...target.childNodes];
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text
            .replace("middle", "translated middle")
            .replace("nested", "translated nested"),
        }));
        const translator = createTranslator(
          { hasRichText: "true", transOnly },
          {
            transApis: [
              {
                ...createApiSetting(DEFAULT_API_SETTING.apiSlug),
                placetagFormat,
              },
            ],
          }
        );
        await flushAsync();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const inner = target.querySelector(`.${Translator.KISS_CLASS.inner}`);
        expect(inner.textContent).toBe(
          "Before translated middle between translated nested after."
        );
        expect(inner.querySelector(".unsupported, .layout")).toBeNull();
        expect(inner.querySelector(".atomic").textContent).toBe(
          "translated nested"
        );
        expect(
          window.getComputedStyle(inner.querySelector(".atomic")).display
        ).toBe("inline-flex");

        translator.disable();
        originalNodes.forEach((node, index) =>
          expect(target.childNodes[index]).toBe(node)
        );
      }
    );

    test.each(
      ["true", "false"].flatMap((transOnly) =>
        ["compact", "attribute"].map((placetagFormat) => ({
          transOnly,
          placetagFormat,
        }))
      )
    )(
      "restores real inline tables with captions and translated cells: %j",
      async ({ transOnly, placetagFormat }) => {
        document.body.innerHTML = `<main id="root"><div id="target">Before <table class="atomic" style="display:inline-table;width:200px"><caption>Summary</caption><thead><tr><th>Heading</th></tr></thead><tbody><tr><td>First cell <b>bold</b></td><td>Second cell <code>kept</code></td><td class="excluded">SECRET ignored</td><td hidden>SECRET hidden</td></tr></tbody></table> after.</div></main>`;
        const target = document.querySelector("#target");
        const originalNodes = [...target.childNodes];
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text
            .replace("Summary", "translated summary")
            .replace("Heading", "translated heading")
            .replace("First cell", "translated first")
            .replace("Second cell", "translated second"),
        }));
        const translator = createTranslator(
          { hasRichText: "true", transOnly, ignoreSelector: ".excluded" },
          {
            transApis: [
              {
                ...createApiSetting(DEFAULT_API_SETTING.apiSlug),
                placetagFormat,
              },
            ],
          }
        );
        await flushAsync();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).not.toMatch(/SECRET|kept/);
        const inner = target.querySelector(`.${Translator.KISS_CLASS.inner}`);
        const table = inner.querySelector("table.atomic");
        expect(table).not.toBeNull();
        expect(table.caption.textContent).toBe("translated summary");
        expect(table.querySelector("thead > tr > th").textContent).toBe(
          "translated heading"
        );
        expect(
          [...table.querySelectorAll("tbody > tr > td")].map(
            (cell) => cell.textContent
          )
        ).toEqual(["translated first bold", "translated second kept"]);
        expect(table.querySelector("td > b").textContent).toBe("bold");
        expect(table.querySelector("td > code").textContent).toBe("kept");
        expect(inner.querySelector(".excluded, [hidden]")).toBeNull();
        expect(window.getComputedStyle(table).display).toBe("inline-table");
        expect(table.style.width).toBe("200px");
        expect(
          [...inner.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent)
        ).toEqual(["Before ", " after."]);

        translator.disable();
        originalNodes.forEach((node, index) =>
          expect(target.childNodes[index]).toBe(node)
        );
      }
    );

    test.each(
      ["true", "false"].flatMap((transOnly) =>
        ["compact", "attribute"].map((placetagFormat) => ({
          transOnly,
          placetagFormat,
        }))
      )
    )(
      "retains Google result counter-flips in translated headings and site details: %j",
      async ({ transOnly, placetagFormat }) => {
        document.body.innerHTML = `
        <style>
          .V9tjod { display:block }
          .V9tjod, .V9tjod .LC20lb, .V9tjod .ESMNde { transform:scaleY(-1) }
          .LC20lb, .ESMNde { display:inline-block }
          .q0vns { display:flex }
        </style>
        <main id="root"><span class="V9tjod"><a href="/result"><h3 class="LC20lb">Nobara title</h3><br><div class="ESMNde"><div class="q0vns"><span class="icon"><img src="/favicon.png" alt=""></span><div class="details"><div class="site-name">Example site</div><div class="site-url"><cite>https://example.com</cite></div></div></div></div></a></span></main>`;
        const link = document.querySelector("#root a");
        const originalNodes = [...link.childNodes];
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text
            .replace("Nobara title", "诺巴拉标题")
            .replace("Example site", "示例站点"),
        }));
        const translator = createTranslator(
          { hasRichText: "true", transOnly },
          {
            transApis: [
              {
                ...createApiSetting(DEFAULT_API_SETTING.apiSlug),
                placetagFormat,
              },
            ],
          }
        );
        await flushAsync();

        expect(apiTranslate).toHaveBeenCalledTimes(2);
        const inners = link.querySelectorAll(`.${Translator.KISS_CLASS.inner}`);
        const title = inners[0].querySelector("h3.LC20lb");
        const site = inners[1].querySelector(".ESMNde > .q0vns > .details");
        expect(title).not.toBeNull();
        expect(title.textContent).toBe("诺巴拉标题");
        expect(site).not.toBeNull();
        expect(site.querySelector(".site-name").textContent).toBe("示例站点");
        expect(site.querySelector(".site-url > cite").textContent).toBe(
          "https://example.com"
        );
        expect(inners[1].querySelector(".q0vns > .icon > img")).not.toBeNull();
        expect(window.getComputedStyle(title).transform).toBe("scaleY(-1)");
        expect(window.getComputedStyle(site.closest(".ESMNde")).transform).toBe(
          "scaleY(-1)"
        );

        translator.updateRule({
          transOnly: transOnly === "true" ? "false" : "true",
        });
        await flushAsync();
        translator.disable();
        expect([...link.childNodes]).toEqual(originalNodes);
        originalNodes.forEach((node, index) =>
          expect(link.childNodes[index]).toBe(node)
        );
      }
    );

    test.each(
      [false, true].flatMap((transOnly) =>
        [false, true].map((wrapOriginal) => ({
          transOnly: String(transOnly),
          wrapOriginal: String(wrapOriginal),
        }))
      )
    )("restores skipped and kept source nodes in order: %j", async (rule) => {
      document.body.innerHTML =
        '<style>.css-hidden { display:none }</style><main id="root"><p id="target">Before <span class="excluded">SECRET ignored</span><unknown-box hidden>SECRET hidden</unknown-box><code>kept<span class="css-hidden">SECRET nested</span></code><script>SECRET script</script> after.</p></main>';
      const target = document.querySelector("#target");
      const originals = [...target.childNodes];
      const translator = createTranslator({
        ...rule,
        ignoreSelector: ".excluded",
        keepSelector: "code, script, unknown-box",
      });
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).not.toMatch(/SECRET|kept/);
      expect(
        target.querySelector(`.${Translator.KISS_CLASS.inner} .excluded`)
      ).toBeNull();
      translator.updateRule({ transOnly: "true" });
      await flushAsync();
      translator.updateRule({ transOnly: "false" });
      await flushAsync();
      translator.disable();
      expect([...target.childNodes]).toEqual(originals);
      originals.forEach((node, index) =>
        expect(target.childNodes[index]).toBe(node)
      );
    });

    test.each([
      '<link rel="mw:PageProp/Category" href="./Category:Example">',
      '<meta name="example" content="secret">',
      '<div style="display:none">secret</div>',
      '<unknown-widget style="display:none">secret</unknown-widget>',
      '<span class="css-hidden">secret</span>',
      "<unknown-widget hidden>secret</unknown-widget>",
    ])("continues across elements without a layout box: %s", async (html) => {
      document.body.innerHTML =
        '<style>.css-hidden { display:none }</style><main id="root"><div id="target">Before ' +
        html +
        "after.</div></main>";
      const source = document.querySelector("#target");
      const auxiliary = source.firstElementChild;
      const translator = createTranslator();
      await flushAsync();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Before after.",
      ]);
      translator.disable();
      expect(source.firstElementChild).toBe(auxiliary);
    });

    test.each([
      ['<div style="display:inline">middle</div>', false],
      ['<span style="display:block">middle</span>', true],
      ['<a style="display:block">middle</a>', true],
      ['<b style="display:inline-block">middle</b>', false],
      ['<span style="display:inline-flex">middle</span>', false],
      ['<span style="display:inline-grid">middle</span>', false],
      ['<div style="display:contents">middle</div>', false],
      ['<span style="display:contents"><div>middle</div></span>', true],
    ])(
      "uses rendered layout for paragraph boundaries: %s",
      async (html, block) => {
        document.body.innerHTML =
          '<main id="root"><div id="target">Before ' +
          html +
          " after.</div></main>";
        expect(
          Translator.isBlockNode(
            document.querySelector("#target").firstElementChild
          )
        ).toBe(block);
        createTranslator({ hasRichText: "false" });
        await flushAsync();
        const texts = apiTranslate.mock.calls.map(([args]) => args.text);
        if (block) {
          expect(texts).toHaveLength(3);
        } else {
          expect(texts).toEqual(["Before middle after."]);
        }
      }
    );

    test("keeps the structure of MathJax CHTML formulas in the translation", async () => {
      const formula =
        '<mjx-container class="MathJax" jax="CHTML" style="font-size: 122.8%;"><mjx-math data-latex="a \\ne 0"><mjx-mi><mjx-c class="mjx-c1D44E">𝑎</mjx-c></mjx-mi><mjx-break size="4"></mjx-break><mjx-mo space="4"><mjx-c class="mjx-c2260">≠</mjx-c></mjx-mo></mjx-math><mjx-assistive-mml><span>MathML copy</span></mjx-assistive-mml></mjx-container>';
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text.replace("Suppose", "假设"),
        isSame: false,
      }));
      document.body.innerHTML = `<main id="root"><p id="target">Suppose that ${formula} holds here.</p></main>`;
      createTranslator({ keepSelector: DEFAULT_KEEP_SELECTOR });
      await flushAsync();

      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toContain("假设");
      expect(inner.querySelector("mjx-container").outerHTML).toBe(formula);
    });

    test("keeps the MathML copy visible for MathJax SVG formulas", async () => {
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text.replace("Suppose", "假设"),
        isSame: false,
      }));
      document.body.innerHTML =
        '<main id="root"><p id="target">Suppose that <mjx-container class="MathJax" jax="SVG"><svg><use href="#glyph"></use></svg><mjx-assistive-mml><span>MathML copy</span></mjx-assistive-mml></mjx-container> holds here.</p></main>';
      createTranslator({ keepSelector: DEFAULT_KEEP_SELECTOR });
      await flushAsync();

      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toContain("MathML copy");
      expect(inner.querySelector("mjx-assistive-mml")).toBeNull();
      expect(
        document.querySelector("#target mjx-assistive-mml")
      ).not.toBeNull();
    });

    test("rechecks formula display after a temporary rendering state", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Before the formula <span class="MathJax" style="display:none">x+y</span> and after it.</p></main>';
      const formula = document.querySelector(".MathJax");
      expect(Translator.isBlockNode(formula)).toBe(false);
      formula.style.display = "inline";
      expect(Translator.isBlockNode(formula)).toBe(false);
      createTranslator({ keepSelector: ".MathJax" });
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toMatch(
        /^Before the formula .+ and after it\.$/
      );
    });

    test("skips Wikipedia's MathML accessibility copies while keeping displayed formula boundaries", async () => {
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text.replace("{{1}} <i1>", "{{1}<i1>} "),
        isSame: false,
      }));
      document.body.innerHTML =
        '<main id="root"><p id="target">Before the inline formula <span class="mwe-math-mathml-a11y" style="position:absolute;display:block"><math id="inline" class="mathjax_ignore"><mi id="variable">x</mi></math></span><mjx-container class="MathJax" jax="SVG" style="display:inline"><svg><defs><path id="glyph" d="M0 0L5 5"/></defs><use href="#glyph"/></svg></mjx-container> <i>and after</i> it.<span class="mwe-math-mathml-a11y" style="position:absolute;display:block">secret block copy</span><mjx-container class="MathJax" display="true" style="display:block"><svg></svg></mjx-container>After the displayed formula.</p></main>';
      const target = document.getElementById("target");
      const copies = [...target.querySelectorAll(".mwe-math-mathml-a11y")];
      const block = target.querySelector("mjx-container[display='true']");
      createTranslator();
      await flushAsync();

      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Before the inline formula {{1}} <i1>and after</i1> it.",
        "After the displayed formula.",
      ]);
      expect([...target.querySelectorAll(".mwe-math-mathml-a11y")]).toEqual(
        copies
      );
      expect(block.previousElementSibling.matches("kiss-translator")).toBe(
        true
      );
      const formula = target.querySelector("kiss-translator math");
      expect(formula.textContent).toBe("x");
      expect(formula.classList.contains("mathjax_ignore")).toBe(true);
      expect(formula.hasAttribute("id")).toBe(false);
      expect(formula.querySelector("[id]")).toBeNull();
      expect(target.querySelector("kiss-translator i").textContent.trim()).toBe(
        "and after"
      );
    });

    test.each(["true", "false"])(
      "scan and preview keep formula internals atomic: autoScan=%s",
      async (autoScan) => {
        document.body.innerHTML =
          '<main id="root"><p id="target">Before the formula <span class="MathJax" style="display:inline"><span id="internal" style="display:block">x+y</span></span> and after it.</p></main>';
        const translator = createTranslator({
          autoScan,
          selector: "p, #internal",
          keepSelector: ".MathJax",
        });
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(translator.previewRule().targets).toEqual([
          document.getElementById("target"),
        ]);
        expect(
          translator.previewRule({
            ...Translator.DEFAULT_RULE,
            rootsSelector: "#internal",
            autoScan,
            selector: "#internal",
            keepSelector: ".MathJax",
          }).targets
        ).toEqual([]);
        expect(document.querySelector(".MathJax kiss-translator")).toBeNull();
      }
    );

    test.each(
      ["true", "false"].flatMap((autoScan) =>
        ["insert", "remove", "text", "replace", "stale-translation"].map(
          (change) => [autoScan, change]
        )
      )
    )(
      "updates the owning paragraph after formula changes: autoScan=%s change=%s",
      async (autoScan, change) => {
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text,
          isSame: false,
        }));
        document.body.innerHTML =
          '<main id="root"><p id="target">Before the formula <span class="MathJax" style="display:inline"><span class="math" style="display:inline-block"><span id="internal" style="display:block"><span id="value">x+y</span></span></span></span> and after it.</p><p id="sibling">An independent neighboring paragraph.</p></main>';
        const translator = createTranslator({
          autoScan,
          selector: "p, #internal",
          keepSelector: ".MathJax, .math",
        });
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(2);
        const target = document.getElementById("target");
        const siblingWrapper = document.querySelector(
          "#sibling kiss-translator"
        );
        const originalFormula = target.querySelector(".MathJax");
        const internal = originalFormula.querySelector("#internal");
        const value = internal.querySelector("#value");
        apiTranslate.mockClear();
        if (change === "insert") {
          value.appendChild(document.createTextNode("+z"));
        } else if (change === "remove") {
          value.remove();
        } else if (change === "text") {
          value.firstChild.nodeValue = "a+b";
        } else if (change === "replace") {
          const replacement = originalFormula.cloneNode(true);
          replacement.querySelector("#value").textContent = "a+b";
          originalFormula.replaceWith(replacement);
        } else {
          internal.insertAdjacentHTML(
            "beforeend",
            '<kiss-translator class="kiss-translator-wrapper notranslate">Stale formula translation</kiss-translator>'
          );
          value.firstChild.nodeValue = "a+b";
        }
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toMatch(
          /^Before the formula .+ and after it\.$/
        );
        expect(
          target.querySelectorAll(":scope > kiss-translator")
        ).toHaveLength(1);
        expect(target.querySelector(".MathJax kiss-translator")).toBeNull();
        expect(document.querySelector("#sibling kiss-translator")).toBe(
          siblingWrapper
        );
        const translatedFormula = target.querySelector(
          "kiss-translator .MathJax"
        );
        expect(translatedFormula.textContent).toBe(
          target.querySelector(".MathJax").textContent
        );
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const formula = target.querySelector(".MathJax");
        translator.updateRule({ transOnly: "true" });
        await flushMutations();
        expect(target.contains(formula)).toBe(true);
        expect(formula.getAttribute("data-kiss-hidden")).toBe("true");
        translator.updateRule({ transOnly: "false" });
        await flushMutations();
        expect(formula.hasAttribute("data-kiss-hidden")).toBe(false);
        expect(target.querySelector(".MathJax")).toBe(formula);
        translator.disable();
        expect(target.querySelector(".MathJax")).toBe(formula);
        expect(target.querySelector("kiss-translator")).toBeNull();
      }
    );

    test.each([
      {},
      { autoScan: "false", selector: "p" },
      { scanAll: "true" },
      { isPlainText: true },
    ])("continues the paragraph across auxiliary nodes: %j", async (rule) => {
      document.body.innerHTML =
        '<main id="root"><p>Before the auxiliary nodes <script>secret script!</script><style>/* secret style. */</style><template>secret template</template><span style="display:none">secret preview?</span>and after them.</p></main>';
      createTranslator({ ...rule, splitParagraph: "split_punctuation" });
      await flushAsync();

      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Before the auxiliary nodes and after them.",
      ]);
    });

    test.each([
      ["<br>", {}],
      ["<div></div>", {}],
      ["<span data-kiss-ui>plugin content</span>", {}],
      [
        '<span class="excluded" style="display:block">excluded text</span>',
        { ignoreSelector: ".excluded" },
      ],
      [
        '<span class="block" style="display:none">hidden block</span>',
        { blockSelector: ".block" },
      ],
    ])("keeps the boundary at %s", async (boundary, rule) => {
      document.body.innerHTML =
        '<main id="root"><div id="target">Before the boundary ' +
        boundary +
        "after the boundary.</div></main>";
      createTranslator({
        autoScan: "false",
        selector: "#target, #target > div",
        ...rule,
      });
      await flushAsync();

      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Before the boundary",
        "after the boundary.",
      ]);
    });

    test("preserves metadata inside a plain-text pre without flattening it", async () => {
      document.body.innerHTML =
        '<main id="root"><pre>Before the metadata <script>secret source</script>and after it.</pre></main>';
      const script = document.querySelector("pre script");
      createPlainTextTranslator();
      await flushAsync();

      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        "Before the metadata and after it.",
      ]);
      expect(document.querySelector("pre script")).toBe(script);
    });

    test.each([false, true])(
      "restores original node order across translation-only mode (adopted: %s)",
      async (adopted) => {
        document.body.innerHTML =
          '<main id="root"><p id="target">Before the auxiliary nodes <span style="display:none">secret preview</span><script>secret source</script>and after them.</p></main>';
        const target = document.getElementById("target");
        const originals = [...target.childNodes];
        if (adopted) {
          target.insertAdjacentHTML(
            "beforeend",
            '<kiss-translator class="kiss-translator-wrapper notranslate"><font class="kiss-translator-inner">Existing translation</font></kiss-translator>'
          );
        }
        const translator = createTranslator();
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(adopted ? 0 : 1);

        translator.updateRule({ transOnly: "true" });
        await flushAsync();
        expect(originals.every((node) => target.contains(node))).toBe(true);
        expect(
          originals.every((node) =>
            node.nodeType === Node.TEXT_NODE
              ? node.nodeValue === ""
              : node.getAttribute("data-kiss-hidden") === "true"
          )
        ).toBe(true);
        translator.updateRule({ transOnly: "false" });
        await flushAsync();
        translator.disable();
        expect(target.childNodes).toHaveLength(originals.length);
        originals.forEach((node, index) => {
          expect(target.childNodes[index]).toBe(node);
        });
      }
    );

    test("does not translate when the manual selector hits a script directly", async () => {
      // 手动选择器直接命中 script：script 属非内容节点，不得发起请求，
      // 也不得插入译文包装器。
      document.body.innerHTML =
        '<main id="root"><p>Outside content.</p><script>secret source();</script></main>';
      createTranslator({ autoScan: "false", selector: "script" });
      await flushAsync();

      expect(apiTranslate).not.toHaveBeenCalled();
      expect(
        document.querySelector(`.${Translator.KISS_CLASS.warpper}`)
      ).toBeNull();
    });

    test("tolerates blank scripts matched by the manual selector", async () => {
      // 空白 script 命中选择器：不得抛错（用例跑通即证）、不得发请求、
      // 不得插入包装器。
      document.body.innerHTML =
        '<main id="root"><p>Outside content.</p><script></script><script>   </script></main>';
      createTranslator({ autoScan: "false", selector: "script" });
      await flushAsync();

      expect(apiTranslate).not.toHaveBeenCalled();
      expect(
        document.querySelector(`.${Translator.KISS_CLASS.warpper}`)
      ).toBeNull();
    });
  });

  test("skips whitespace-only groups around block children in selected list items", async () => {
    apiTranslate.mockImplementation(({ text }) =>
      Promise.resolve({
        trText: text.trim() ? `Translated ${text}` : " ",
        isSame: false,
      })
    );
    document.body.innerHTML = `
      <main id="root">
        <ul dir="auto">
          <li>
            <p dir="auto"><a href="https://website.ltx.video/blog/introducing-ltx-2" rel="nofollow">LTX-2: A New Chapter in Generative AI</a></p>
          </li>
          <li>
            <p dir="auto">ComfyUI official <a href="https://blog.comfy.org/p/ltx-2-open-source-audio-video-ai" rel="nofollow">blogpost</a></p>
          </li>
        </ul>
      </main>
    `;

    createTranslator(
      {
        autoScan: "false",
        selector: "li, p",
      },
      { minLength: 0 }
    );
    await flushAsync();

    const wrappers = document.querySelectorAll(
      `.${Translator.KISS_CLASS.warpper}`
    );
    const directListItemWrappers = Array.from(
      document.querySelectorAll("li")
    ).flatMap((li) =>
      Array.from(li.children).filter((child) =>
        child.classList.contains(Translator.KISS_CLASS.warpper)
      )
    );
    const requestedTexts = apiTranslate.mock.calls.map(([args]) => args.text);

    expect(wrappers.length).toBeGreaterThan(0);
    expect(directListItemWrappers).toHaveLength(0);
    expect(requestedTexts.every((text) => text.trim())).toBe(true);
  });

  describe("translated link activation", () => {
    const innerSelector = `.${Translator.KISS_CLASS.inner}`;
    const translatedLinkSelector = `${innerSelector} a`;

    test.each(["true", "false"])(
      "translates the whole paragraph including a short link (translation only: %s)",
      async (transOnly) => {
        document.body.innerHTML =
          '<main id="root"><p>Download manual <a href="/manual">A</a> before setup.</p></main>';
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text
            .replace("Download manual", "下载手册")
            .replace(">A<", ">甲<"),
        }));

        createTranslator({ transOnly });
        await flushMutations();

        expect(apiTranslate.mock.calls.map(([{ text }]) => text)).toEqual([
          expect.stringMatching(/Download manual .+A.+ before setup\./),
        ]);
        const host = document.querySelector("p");
        expect(host.querySelectorAll(innerSelector)).toHaveLength(1);
        expect(host.querySelector("br").hidden).toBe(transOnly === "true");
        expect(host.querySelector(translatedLinkSelector).textContent).toBe(
          "甲"
        );
      }
    );

    test("dispatches reordered translated links once through their respective sources", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Open <a href="#topic">the topic</a> or <a href="#topic">the alias</a>.</p></main>';
      const root = document.getElementById("root");
      const sources = [...root.querySelectorAll("a")];
      const captured = jest.fn();
      const delegated = jest.fn((event) => event.preventDefault());
      const direct = sources.map((source) => {
        const click = jest.fn();
        source.addEventListener("click", click);
        return click;
      });
      root.addEventListener("click", captured, true);
      root.addEventListener("click", (event) => {
        if (event.target.matches('a[href="#topic"]')) delegated(event);
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text
          .replace("the topic", "主题")
          .replace("the alias", "别名")
          .replace(/^Open (.*?) or (.*?)\.$/, "打开 $2 或 $1。"),
      }));

      createTranslator();
      await flushMutations();

      const translations = [...root.querySelectorAll(translatedLinkSelector)];
      expect(translations.map((link) => link.textContent)).toEqual([
        "别名",
        "主题",
      ]);
      expect(translations.map((link) => link.getAttributeNames())).toEqual([
        ["href"],
        ["href"],
      ]);
      const documentCapture = jest.fn();
      document.addEventListener("click", documentCapture, true);
      try {
        translations.forEach((link) => link.click());
      } finally {
        document.removeEventListener("click", documentCapture, true);
      }
      const events = captured.mock.calls.map(([event]) => event);
      expect(events.map((event) => event.target)).toEqual([
        sources[1],
        sources[0],
      ]);
      expect(documentCapture.mock.calls).toEqual(captured.mock.calls);
      expect(delegated.mock.calls).toEqual(captured.mock.calls);
      expect(direct.map((click) => click.mock.calls)).toEqual([
        [[events[1]]],
        [[events[0]]],
      ]);
    });

    test("preserves native modified clicks and uses the current source href", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a> before continuing.</p></main>';
      const root = document.getElementById("root");
      const source = root.querySelector("a");
      const events = [];
      root.addEventListener("click", (event) => {
        const link = event.target.closest("a");
        events.push([link, link.getAttribute("href"), event.ctrlKey]);
        event.preventDefault();
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));

      createTranslator();
      await flushAsync();

      const translatedLink = root.querySelector(translatedLinkSelector);
      source.setAttribute("href", "#different-details");
      translatedLink.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
        })
      );
      translatedLink.click();
      expect(events).toEqual([
        [translatedLink, "#different-details", true],
        [source, "#different-details", false],
      ]);
    });

    test.each(["false", "true"])(
      "lets a source link with target=_blank cancel navigation (translation only: %s)",
      async (transOnly) => {
        document.body.innerHTML =
          '<main id="root"><p>Read <a href="/details" target="_blank">the details</a> before continuing.</p></main>';
        const source = document.querySelector("a");
        const siteClick = jest.fn((event) => event.preventDefault());
        source.addEventListener("click", siteClick);
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: `译文 ${text}`,
        }));

        createTranslator({ transOnly });
        await flushMutations();

        const translatedLink = document.querySelector(translatedLinkSelector);
        translatedLink.click();
        expect(siteClick).toHaveBeenCalledTimes(1);
        expect(translatedLink.target).toBe("_blank");
        const [[event]] = siteClick.mock.calls;
        expect(event.target).toBe(source);
        expect(event.defaultPrevented).toBe(true);
      }
    );

    test("forwards translated clicks inside a closed shadow root", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="widget"></div></main>';
      const host = document.getElementById("widget");
      const shadow = host.attachShadow({ mode: "closed" });
      shadow.innerHTML =
        '<p>Read the <a href="#details">full details</a> before continuing.</p>';
      const source = shadow.querySelector("a");
      const siteClick = jest.fn();
      source.addEventListener("click", (event) => {
        siteClick(event.target);
        event.preventDefault();
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text.replace("full details", "完整详情"),
      }));

      const previousChrome = globalThis.chrome;
      globalThis.chrome = {
        ...previousChrome,
        dom: { openOrClosedShadowRoot: (el) => (el === host ? shadow : null) },
      };
      try {
        createTranslator({ hasShadowroot: "true", transOnly: "true" });
        await flushMutations();
        const translatedLink = shadow.querySelector(translatedLinkSelector);
        expect(translatedLink.textContent).toBe("完整详情");
        translatedLink.click();
        expect(siteClick).toHaveBeenCalledTimes(1);
        expect(siteClick).toHaveBeenCalledWith(source);
      } finally {
        globalThis.chrome = previousChrome;
      }
    });

    test.each([
      ["original-first", "false"],
      ["translation-first", "true"],
    ])(
      "activates a link in translation-only mode (%s, wrapped: %s)",
      async (transOrder, wrapOriginal) => {
        document.body.innerHTML =
          '<main id="root"><p>Read <a href="/details">the details</a> before continuing.</p></main>';
        const host = document.querySelector("p");
        const source = host.querySelector("a");
        const label = source.firstChild;
        const events = [];
        host.addEventListener("click", (event) => {
          events.push([event.target, host.contains(source), source.href]);
          event.preventDefault();
        });
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: `译文 ${text}`,
        }));
        createTranslator({ transOnly: "true", transOrder, wrapOriginal });
        await flushAsync();

        const translatedLink = host.querySelector(translatedLinkSelector);
        expect(
          host.querySelector(`template.${Translator.KISS_CLASS.backup}`)
        ).toBeNull();
        expect(source.isConnected).toBe(true);
        expect(host.contains(label)).toBe(true);
        expect(source.closest('[data-kiss-hidden="true"]')).not.toBeNull();
        translatedLink.click();
        expect(events).toEqual([[source, true, translatedLink.href]]);
        expect(source.isConnected).toBe(true);
        expect(source.closest('[data-kiss-hidden="true"]')).not.toBeNull();
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(host.querySelector(translatedLinkSelector)).toBe(translatedLink);
      }
    );

    test("preserves native navigation on plain left-click in translation-only mode when site does not cancel", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a> before continuing.</p></main>';
      const host = document.querySelector("p");
      const source = host.querySelector("a");
      const hostClicks = [];
      host.addEventListener("click", (event) => {
        hostClicks.push([event.target, host.contains(source)]);
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      createTranslator({ transOnly: "true" });
      await flushAsync();

      const translatedLink = host.querySelector(translatedLinkSelector);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      translatedLink.dispatchEvent(click);

      expect(hostClicks).toEqual([[source, true]]);
      expect(click.defaultPrevented).toBe(false);
      expect(source.isConnected).toBe(true);
      expect(source.getAttribute("data-kiss-hidden")).toBe("true");
    });

    test("syncs href updated by a site click handler before native navigation in translation-only mode", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a> before continuing.</p></main>';
      const host = document.querySelector("p");
      const source = host.querySelector("a");
      source.addEventListener("click", () => {
        source.setAttribute("href", "#updated");
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      createTranslator({ transOnly: "true" });
      await flushAsync();

      const translatedLink = host.querySelector(translatedLinkSelector);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      translatedLink.dispatchEvent(click);

      expect(click.defaultPrevented).toBe(false);
      expect(translatedLink.getAttribute("href")).toBe("#updated");
      expect(source.isConnected).toBe(true);
      expect(source.getAttribute("data-kiss-hidden")).toBe("true");
    });

    test("allows native download when a site click handler sets download dynamically in translation-only mode", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a> before continuing.</p></main>';
      const host = document.querySelector("p");
      const source = host.querySelector("a");
      source.addEventListener("click", () => {
        source.setAttribute("download", "report.pdf");
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      createTranslator({ transOnly: "true" });
      await flushAsync();

      const translatedLink = host.querySelector(translatedLinkSelector);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      translatedLink.dispatchEvent(click);

      expect(click.defaultPrevented).toBe(false);
      expect(translatedLink.getAttribute("download")).toBe("report.pdf");
      expect(source.isConnected).toBe(true);
      expect(source.getAttribute("data-kiss-hidden")).toBe("true");
    });

    test("keeps source link connected when a site handler stops propagation without preventing default", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a> before continuing.</p></main>';
      const host = document.querySelector("p");
      const source = host.querySelector("a");
      source.addEventListener("click", (event) => {
        event.stopPropagation();
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      createTranslator({ transOnly: "true" });
      await flushAsync();

      const translatedLink = host.querySelector(translatedLinkSelector);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      translatedLink.dispatchEvent(click);

      expect(click.defaultPrevented).toBe(true);
      expect(source.isConnected).toBe(true);
      jest.advanceTimersByTime(0);
      expect(source.isConnected).toBe(true);
      expect(source.getAttribute("data-kiss-hidden")).toBe("true");
    });

    test("observes source changes made by a link handler in translation-only mode", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a> before continuing.</p></main>';
      const host = document.querySelector("p");
      host.addEventListener("click", (event) => {
        event.preventDefault();
        host.append(" More details are now available.");
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      const translator = createTranslator();
      await flushAsync();

      translator.updateRule({ transOnly: "true" });
      await flushAsync();
      host.querySelector(translatedLinkSelector).click();
      await flushMutations();
      expect(apiTranslate.mock.calls.at(-1)[0].text).toContain(
        "More details are now available."
      );
    });

    test("keeps the site’s sibling reorder after restoring the original text", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a><em> first</em> before continuing.</p></main>';
      const host = document.querySelector("p");
      const source = host.querySelector("a");
      const sibling = host.querySelector("em");
      source.addEventListener("click", (event) => {
        event.preventDefault();
        source.before(sibling);
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      const translator = createTranslator({ transOnly: "true" });
      await flushMutations();

      host.querySelector(translatedLinkSelector).click();
      await flushMutations();
      translator.disable();

      expect(source.previousElementSibling).toBe(sibling);
      expect(host.textContent).toBe(
        "Read  firstthe details before continuing."
      );
    });

    test("does not restore a source link removed by its click handler", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Read <a href="#details">the details</a> before continuing.</p></main>';
      const host = document.querySelector("p");
      const source = host.querySelector("a");
      source.addEventListener("click", (event) => {
        event.preventDefault();
        source.remove();
      });
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      const translator = createTranslator({ transOnly: "true" });
      await flushAsync();

      host.querySelector(translatedLinkSelector).click();
      await flushMutations();
      translator.disable();
      expect(host.querySelector("a")).toBeNull();
      expect(source.parentNode).toBeNull();
      expect(host.textContent).toBe("Read  before continuing.");
    });

    test("translates a link through a boxless custom element without disconnecting it", async () => {
      const disconnected = jest.fn();
      customElements.define(
        "test-link-renderer",
        class extends HTMLElement {
          disconnectedCallback() {
            disconnected();
            this.replaceChildren();
          }
        }
      );
      document.body.innerHTML =
        '<main id="root"><p id="target">Before the widget <span style="display: contents"><test-link-renderer style="display: contents"><a href="/details">Read the details</a>.</test-link-renderer></span> after the widget.</p></main>';
      const observe = global.IntersectionObserver.prototype.observe;
      const observed = jest
        .spyOn(global.IntersectionObserver.prototype, "observe")
        .mockImplementation(function (node) {
          if (getComputedStyle(node).display !== "contents")
            observe.call(this, node);
        });
      const target = document.getElementById("target");
      const component = target.querySelector("test-link-renderer");
      const original = component.querySelector("a");
      const label = original.firstChild;
      const originalText = target.textContent;
      const siteClick = jest.fn((event) => event.preventDefault());
      original.addEventListener("click", siteClick);
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      const translator = createTranslator({
        autoScan: "false",
        selector: "#target",
        transOnly: "true",
        wrapOriginal: "true",
      });
      await flushMutations();

      expect(component.isConnected).toBe(true);
      const inner = original.querySelector(innerSelector);
      expect(inner.textContent).toBe("译文 Read the details");
      expect(label.isConnected).toBe(true);
      expect(label.parentElement.getAttribute("data-kiss-hidden")).toBe("true");
      expect(observed.mock.calls).not.toContainEqual([component]);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail: 1,
      });
      inner.dispatchEvent(click);
      expect(siteClick).toHaveBeenCalledTimes(1);
      const [[receivedClick]] = siteClick.mock.calls;
      expect(receivedClick.detail).toBe(1);
      expect(receivedClick === click).toBe(true);
      expect(disconnected).not.toHaveBeenCalled();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual(
        expect.arrayContaining([
          "Before the widget",
          expect.stringContaining("Read the details"),
          "after the widget.",
        ])
      );

      translator.updateRule({ transOnly: "false" });
      await flushMutations();
      expect(label.parentElement.closest("a")).toBe(original);
      translator.updateRule({ transOnly: "true" });
      await flushMutations();
      expect(label.isConnected).toBe(true);
      expect(label.parentElement.getAttribute("data-kiss-hidden")).toBe("true");
      inner.click();
      expect(siteClick).toHaveBeenCalledTimes(2);

      translator.disable();
      expect(component.querySelector("a")).toBe(original);
      expect(target.textContent).toBe(originalText);
      expect(disconnected).not.toHaveBeenCalled();
      observed.mockRestore();
    });

    test("retranslates the updated contents of an implicit custom element target", async () => {
      customElements.define("test-link-refresh", class extends HTMLElement {});
      document.body.innerHTML =
        '<main id="root"><section id="target"><test-link-refresh>Read <a href="/first">the first article</a>.</test-link-refresh></section></main>';
      const component = document.querySelector("test-link-refresh");
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文 ${text}`,
      }));
      createTranslator({
        autoScan: "false",
        selector: "#target",
        transOnly: "true",
      });
      await flushMutations();
      expect(
        component.querySelector("a").querySelector(innerSelector).textContent
      ).toBe("译文 the first article");

      component.innerHTML = 'Read <a href="/second">the next article</a>.';
      const newSource = component.querySelector("a");
      const siteClick = jest.fn((event) => event.preventDefault());
      newSource.addEventListener("click", siteClick);
      await flushMutations();
      const inner = newSource.querySelector(innerSelector);
      expect(inner.textContent).toBe("译文 the next article");
      inner.click();
      expect(siteClick).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual(
        expect.arrayContaining(["the first article", "the next article"])
      );
    });
  });

  describe("inline preservation and configurable ignores", () => {
    test.each([
      ["true", ""],
      ["false", ""],
      ["true", "  "],
      ["false", "  "],
    ])(
      "skips a blank keepSelector in autoScan=%s (%j)",
      async (autoScan, keepSelector) => {
        document.body.innerHTML =
          '<main id="root"><p id="target">Read <span>this guide</span> first.</p></main>';
        const matches = jest.spyOn(Element.prototype, "matches");
        try {
          createTranslator({
            autoScan,
            selector: "#target",
            keepSelector,
          });
          await flushAsync();

          expect(matches).not.toHaveBeenCalledWith(keepSelector);
          expect(apiTranslate).toHaveBeenCalledWith(
            expect.objectContaining({
              text: "Read <i1>this guide</i1> first.",
              textFormat: "html",
            })
          );
        } finally {
          matches.mockRestore();
        }
      }
    );

    test.each(["true", "false"])(
      "preserves ignored inline keep elements in autoScan=%s",
      async (autoScan) => {
        apiTranslate.mockImplementation(({ text }) =>
          Promise.resolve({ trText: text, isSame: false })
        );
        document.body.innerHTML =
          '<main id="root"><p id="target">Open <code class="excluded notranslate">README.rst<span class="excluded"> nested</span></code> and <span class="math" display="inline" translate="no">x+y</span> first.</p></main>';
        createTranslator({
          autoScan,
          selector: "#target",
          keepSelector: "code, .math",
          ignoreSelector: ".excluded, .notranslate, [translate='no']",
        });
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const requested = apiTranslate.mock.calls[0][0].text;
        expect(requested).not.toMatch(/README|nested|x\+y/);
        const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
        expect(inner.textContent).toBe("Open README.rst nested and x+y first.");
        expect(inner.querySelector("code .excluded")).not.toBeNull();
      }
    );

    test("translates linked headings containing inline code under DEFAULT_KEEP_SELECTOR while keeping code intact", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({
          trText: text
            .replace("Race in ", "竞态问题发生在 ")
            .replace(" when loading module", " 加载模块时"),
          isSame: false,
        })
      );
      document.body.innerHTML =
        '<main id="root"><h3><a href="/PowerShell/PowerShell/issues/28533"><span>Race in <code>PSSnapInHelpers.AnalyzePSSnapInAssembly</code> when loading module</span></a></h3></main>';
      createTranslator({
        autoScan: "false",
        selector: "h3",
        hasRichText: "true",
        keepSelector: DEFAULT_KEEP_SELECTOR,
      });
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      const requested = apiTranslate.mock.calls[0][0].text;
      expect(requested).toContain("Race in ");
      expect(requested).toContain(" when loading module");
      expect(requested).not.toContain(
        "PSSnapInHelpers.AnalyzePSSnapInAssembly"
      );
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.querySelector("a")?.getAttribute("href")).toBe(
        "/PowerShell/PowerShell/issues/28533"
      );
      expect(inner.querySelector("a code")?.textContent).toBe(
        "PSSnapInHelpers.AnalyzePSSnapInAssembly"
      );
      expect(inner.textContent).toBe(
        "竞态问题发生在 PSSnapInHelpers.AnalyzePSSnapInAssembly 加载模块时"
      );
    });

    test.each(["true", "false"])(
      "keeps a code-only link in the translated sentence (hasRichText=%s)",
      async (hasRichText) => {
        document.body.innerHTML =
          '<main id="root"><p>See <a href="/docs/foo"><span><code>Array.map()</code></span></a> for details.</p></main>';
        const paragraph = document.querySelector("p");
        const source = paragraph.querySelector("a");
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text
            .replace("See ", "参见 ")
            .replace(" for details.", " 获取详情。"),
        }));

        createTranslator({
          hasRichText,
          keepSelector: DEFAULT_KEEP_SELECTOR,
          transOnly: "true",
        });
        await flushAsync();

        expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
          "See {{1}} for details.",
        ]);
        const inner = paragraph.querySelector(
          `.${Translator.KISS_CLASS.inner}`
        );
        const translated = inner.querySelector("a");
        expect(translated.getAttribute("href")).toBe(
          source.getAttribute("href")
        );
        expect(translated.querySelector("code").textContent).toBe(
          "Array.map()"
        );
        expect(inner.textContent).toBe("参见 Array.map() 获取详情。");
      }
    );

    test("skips standalone code-only links without calling apiTranslate", async () => {
      document.body.innerHTML =
        '<main id="root"><ul><li><a href="thread/fn.current.html"><code>thread::current()</code></a></li></ul></main>';
      createTranslator({
        hasRichText: "true",
        keepSelector: DEFAULT_KEEP_SELECTOR,
      });
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test("skips standalone wrapped kept-only inline elements without calling apiTranslate", async () => {
      document.body.innerHTML =
        '<main id="root"><ul><li><strong><code>thread::current()</code></strong></li></ul></main>';
      createTranslator({
        hasRichText: "true",
        keepSelector: DEFAULT_KEEP_SELECTOR,
      });
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test("translates mixed code+text inline links while preserving code and href", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({
          trText: text.replace("See ", "参见 ").replace(" modules", " 模块"),
          isSame: false,
        })
      );
      document.body.innerHTML =
        '<main id="root"><p>See <a href="#modules"><code>std::*</code> modules</a>.</p></main>';
      createTranslator({
        hasRichText: "true",
        keepSelector: DEFAULT_KEEP_SELECTOR,
      });
      await flushAsync();
      expect(apiTranslate.mock.calls.map(([args]) => args.text)).toEqual([
        expect.stringMatching(/^See .*modules/),
      ]);
      expect(apiTranslate.mock.calls[0][0].text).not.toContain("std::*");
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.querySelector("a")?.getAttribute("href")).toBe("#modules");
      expect(inner.querySelector("a code")?.textContent).toBe("std::*");
      expect(inner.textContent).toBe("参见 std::* 模块.");
    });

    test("keeps a link containing code but strips fixed exclusions from its copy", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><p>Open <a class="kept excluded" display="inline"><code>README.rst</code><span data-kiss-ui>Plugin UI</span><script>script secret</script><textarea>input secret</textarea></a> first.</p></main>';
      createTranslator({ keepSelector: "a.kept", ignoreSelector: ".excluded" });
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).not.toMatch(
        /README|secret|Plugin/
      );
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.querySelector("a code").textContent).toBe("README.rst");
      expect(
        inner.querySelector("[data-kiss-ui], script, textarea")
      ).toBeNull();
      expect(document.querySelector("a.kept [data-kiss-ui]")).not.toBeNull();
    });

    test("does not exempt ignored blocks or ordinary ignored inline content", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Alpha <code class="excluded">Block secret</code> beta <span class="excluded">Inline secret</span> gamma.</p></main>';
      createTranslator({
        keepSelector: "code",
        blockSelector: "code",
        ignoreSelector: ".excluded",
      });
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalled();
      expect(
        apiTranslate.mock.calls.map(([args]) => args.text).join(" ")
      ).not.toContain("secret");
    });

    test("leaves an ignored ancestor blocked until the site removes its rule", async () => {
      const { mergeSelectors } = require("./rules");
      document.body.innerHTML =
        '<main id="root"><p>Visible content.</p><section translate="no"><p>Blocked content.</p></section></main>';
      document.documentElement.setAttribute("translate", "no");
      try {
        const translator = createTranslator({
          ignoreSelector: "[translate='no']",
        });
        await flushAsync();
        expect(apiTranslate).not.toHaveBeenCalled();
        translator.updateRule({
          ignoreSelector: mergeSelectors(
            "[translate='no']",
            "-[translate='no'], +[translate='no']:not(html):not(body)"
          ),
        });
        await flushMutations();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe("Visible content.");
      } finally {
        document.documentElement.removeAttribute("translate");
      }
    });

    test("translates visible content when only <html> carries translate=no", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Visible content.</p><section translate="no"><p>Blocked content.</p></section></main>';
      document.documentElement.setAttribute("translate", "no");
      try {
        createTranslator({
          ignoreSelector: "[translate='no']:not(html):not(body)",
        });
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe("Visible content.");
      } finally {
        document.documentElement.removeAttribute("translate");
      }
    });

    test.each([
      {},
      { autoScan: "false", selector: "p" },
      { scanAll: "true" },
      { isPlainText: "true" },
    ])(
      "never preserves plugin UI even with broad keepSelector: %j",
      async (mode) => {
        document.body.innerHTML =
          '<main id="root"><p>Alpha <code data-kiss-ui>Plugin secret</code> beta.</p><div class="kt-image-hover-root"><p>Hover secret</p></div><div class="kiss-player-feedback"><p>Subtitle secret</p></div></main>';
        const translator = createTranslator({
          ...mode,
          keepSelector: "code, div",
          ignoreSelector: ":not(*)",
        });
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalled();
        expect(
          apiTranslate.mock.calls.map(([args]) => args.text).join(" ")
        ).not.toContain("secret");
        expect(
          translator
            .previewRule()
            .targets.some((node) =>
              node.closest(Translator.KISS_IGNORE_SELECTOR)
            )
        ).toBe(false);
      }
    );
  });

  test("trims source indentation before creating whitespace placeholders", async () => {
    document.body.innerHTML =
      '<main id="root"><span id="target">\n\t\t1. Overall Structure\n\t</span></main>';

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
      },
      { minLength: 0 }
    );
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(apiTranslate.mock.calls[0][0].text).toBe("1. Overall Structure");
  });

  test("preserves raw internal newlines and protects tabs", async () => {
    const sourceText = "First\tcolumn\nSecond line";
    apiTranslate.mockImplementation(({ text }) =>
      Promise.resolve({ trText: text, isSame: false })
    );
    document.body.innerHTML =
      '<main id="root"><span id="target" style="white-space: pre-wrap"></span></main>';
    document.getElementById("target").textContent = sourceText;

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
      },
      { minLength: 0 }
    );
    await flushAsync();

    const requestedText = apiTranslate.mock.calls[0][0].text;
    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);

    expect(requestedText).toBe("First{{1}}column\nSecond line");
    expect(requestedText).not.toContain("\t");
    expect(inner.textContent).toBe(sourceText);
  });

  describe("raw newline serialization", () => {
    beforeEach(() => {
      global.Translator = {};
    });
    afterEach(() => {
      delete global.Translator;
    });

    test.each([undefined, null, ""])(
      "uses global placeholder defaults for missing or empty configuration (%s)",
      async (value) => {
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text,
          isSame: false,
        }));
        document.body.innerHTML =
          '<main id="root"><p id="target"><span style="display:inline-block">First\tSecond<br><strong>Third</strong></span></p></main>';
        createTranslator(
          { autoScan: "false", selector: "#target", hasRichText: "true" },
          {
            minLength: 0,
            transApis: [
              {
                ...createApiSetting(DEFAULT_API_SETTING.apiSlug),
                placeholder: value,
                placetag: value,
                placetagFormat: value,
              },
            ],
          }
        );
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const requestedText = apiTranslate.mock.calls[0][0].text;
        expect(requestedText).toMatch(/\{\{\d+\}\}/);
        expect(requestedText).toMatch(/<i\d+>/);
        const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
        expect(inner.textContent).toBe("First\tSecondThird");
        expect(inner.querySelectorAll("br")).toHaveLength(1);
        expect(inner.querySelector("strong").textContent).toBe("Third");
      }
    );

    test.each(["Google2", "BuiltinAI", "Google", "OpenAI"])(
      "restores wire breaks separately from original DOM br for %s",
      async (apiType) => {
        const special = ["Google2", "BuiltinAI"].includes(apiType);
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: special ? text.replace(/\n/g, "<br>") : text,
          isSame: false,
        }));
        document.body.innerHTML =
          '<main id="root"><p id="target"><span style="display:inline-block; white-space: pre-wrap">First\n\nSecond<br><strong>Third</strong></span></p></main>';
        createTranslator(
          {
            autoScan: "false",
            selector: "#target",
            apiSlug: "test",
            hasRichText: "true",
          },
          {
            minLength: 0,
            transApis: [
              { ...createApiSetting("test"), apiType, placeholder: "[ ]" },
            ],
          }
        );
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toContain(
          "First\n\nSecond[1]"
        );
        const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
        expect(inner.textContent).toBe("First\n\nSecondThird");
        expect(inner.querySelectorAll("br")).toHaveLength(1);
        expect(inner.querySelector("strong").textContent).toBe("Third");
      }
    );

    test.each(["Google2", "BuiltinAI"])(
      "restores %s wire breaks with an empty placeholder map without retrying",
      async (apiType) => {
        apiTranslate.mockResolvedValue({
          trText: "First<br><br>Second",
          isSame: false,
        });
        document.body.innerHTML =
          '<main id="root"><p>First\n\nSecond</p></main>';
        createTranslator(
          {},
          {
            transApis: [
              { ...createApiSetting(DEFAULT_API_SETTING.apiSlug), apiType },
            ],
          }
        );
        await flushAsync();
        const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
        expect(inner.textContent).toBe("First\n\nSecond");
        expect(inner.querySelector("br")).toBeNull();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
      }
    );

    test("accepts a response with missing newlines without adding retries", async () => {
      apiTranslate.mockResolvedValue({
        trText: "Merged translation",
        isSame: false,
      });
      document.body.innerHTML =
        '<main id="root"><p style="white-space: pre-wrap">First\n\nSecond</p></main>';
      createTranslator();
      await flushAsync();
      expect(
        document.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
      ).toBe("Merged translation");
      expect(apiTranslate).toHaveBeenCalledTimes(1);
    });

    test.each(["normal", "nowrap"])(
      "collapses source newlines and indentation to spaces when white-space is %s",
      async (whiteSpace) => {
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text,
          isSame: false,
        }));
        document.body.innerHTML = `<main id="root"><ul><li id="target" style="white-space: ${whiteSpace}"><code>crf</code>. Higher CRF values will\n  result in\n\t\ta smaller\u00a0\noutput.</li></ul></main>`;

        createTranslator(
          {
            autoScan: "false",
            selector: "#target",
            hasRichText: "true",
            terms: "will result,将会导致",
          },
          { minLength: 0 }
        );
        await flushAsync();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        const requestedText = apiTranslate.mock.calls[0][0].text;
        // 源码换行折叠为空格，不向接口发送伪换行，且跨源码换行的术语也能正确匹配
        expect(requestedText).not.toContain("\n");
        expect(requestedText).toBe(
          "{{1}}. Higher CRF values {{2}} in a smaller&nbsp; output."
        );
      }
    );

    test.each(["pre", "pre-wrap", "pre-line", "break-spaces"])(
      "preserves rendered newlines inherited from white-space: %s",
      async (whiteSpace) => {
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text,
          isSame: false,
        }));
        // 模拟 X 平台推文结构：父级 div 设置 white-space，文本位于子级 span 内
        document.body.innerHTML = `<main id="root"><div id="target" style="white-space: ${whiteSpace}"><span>First line.\n\nSecond paragraph.</span></div></main>`;

        createTranslator(
          {
            autoScan: "false",
            selector: "#target",
            hasRichText: "false",
          },
          { minLength: 0 }
        );
        await flushAsync();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe(
          "First line.\n\nSecond paragraph."
        );
      }
    );

    test("respects child white-space: normal overriding ancestor white-space: pre-wrap", async () => {
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text,
        isSame: false,
      }));
      document.body.innerHTML =
        '<main id="root"><div id="target" style="white-space: pre-wrap">Keep\nbreak <span style="white-space: normal">collapse\n  this</span></div></main>';

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          hasRichText: "false",
        },
        { minLength: 0 }
      );
      await flushAsync();

      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe(
        "Keep\nbreak collapse this"
      );
    });

    test("keeps explicit <br> tags while collapsing source newlines in normal white-space", async () => {
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text,
        isSame: false,
      }));
      document.body.innerHTML =
        '<main id="root"><p id="target"><span style="display:inline-block">First line\nwrapped<br>Second line</span></p></main>';

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          hasRichText: "true",
        },
        { minLength: 0 }
      );
      await flushAsync();

      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe(
        "<i1>First line wrapped{{1}}Second line</i1>"
      );
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.querySelectorAll("br")).toHaveLength(1);
    });

    test.each([
      ["open", "normal", "pre-wrap", "First line.\n\nSecond paragraph."],
      ["open", "pre-wrap", "normal", "First line. Second paragraph."],
      ["closed", "normal", "pre-wrap", "First line.\n\nSecond paragraph."],
      ["closed", "pre-wrap", "normal", "First line. Second paragraph."],
    ])(
      "follows %s shadow slot white-space for slotted text (%s host, %s slot)",
      async (mode, hostWhiteSpace, slotWhiteSpace, expected) => {
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: text,
          isSame: false,
        }));
        const root = document.createElement("main");
        root.id = "root";
        const host = document.createElement("div");
        host.id = "target";
        host.style.whiteSpace = hostWhiteSpace;
        host.textContent = "First line.\n\nSecond paragraph.";
        const shadow = host.attachShadow({ mode });
        shadow.innerHTML = `<div style="white-space: ${slotWhiteSpace}"><slot></slot></div>`;
        root.appendChild(host);
        document.body.replaceChildren(root);

        const prevChrome = globalThis.chrome;
        if (mode === "closed") {
          globalThis.chrome = {
            ...prevChrome,
            dom: {
              openOrClosedShadowRoot: (el) => (el === host ? shadow : null),
            },
          };
        }

        try {
          createTranslator(
            {
              autoScan: "false",
              selector: "#target",
              hasRichText: "false",
            },
            { minLength: 0 }
          );
          await flushAsync();

          expect(apiTranslate).toHaveBeenCalledTimes(1);
          expect(apiTranslate.mock.calls[0][0].text).toBe(expected);
        } finally {
          if (mode === "closed") {
            globalThis.chrome = prevChrome;
          }
        }
      }
    );

    test.each([
      ["normal", "\n  First line\n  wrapped\n", "First line wrapped"],
      [
        "pre-wrap",
        "First line.\n\nSecond paragraph.",
        "First line.\n\nSecond paragraph.",
      ],
    ])(
      "hover bubble normalizes newlines according to white-space: %s",
      async (whiteSpace, sourceText, expected) => {
        document.body.innerHTML = `<main id="root"><p id="target" style="white-space: ${whiteSpace}"></p></main>`;
        document.getElementById("target").textContent = sourceText;
        createTranslator(
          { transOpen: "false", fromLang: "auto" },
          {
            preInit: true,
            minLength: 0,
            mouseHoverSetting: {
              useMouseHover: true,
              mouseHoverKey: [],
              mouseHoverKey2: [],
              displayMode: "bubble",
            },
          }
        );
        await hoverNode(document.getElementById("target"));
        await flushAsync();

        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(apiTranslate.mock.calls[0][0].text).toBe(expected);
        expect(tryDetectLang.mock.calls[0][0]).toBe(expected);
      }
    );

    test("hover bubble preserves explicit <br> breaks followed by source newlines", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="target">First line\n  wrapped<br>\n  Second line</p></main>';
      createTranslator(
        { transOpen: "false", fromLang: "auto" },
        {
          preInit: true,
          minLength: 0,
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKey: [],
            mouseHoverKey2: [],
            displayMode: "bubble",
          },
        }
      );
      await hoverNode(document.getElementById("target"));
      await flushAsync();

      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe(
        "First line wrapped\nSecond line"
      );
      expect(tryDetectLang.mock.calls[0][0]).toBe(
        "First line wrapped\nSecond line"
      );
    });

    test("textLength paragraph splitting stays consistent between direct text and span-wrapped text with source newlines", async () => {
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text,
        isSame: false,
      }));
      const firstSentence = "Alpha\n      beta.";
      const secondSentence = " Gamma delta.";

      document.body.innerHTML = `<main id="root"><p id="plain">${firstSentence}${secondSentence}</p><p id="wrapped"><span>${firstSentence}</span>${secondSentence}</p></main>`;

      createTranslator(
        {
          autoScan: "false",
          selector: "#plain, #wrapped",
          splitParagraph: "split_textlength",
          splitLength: firstSentence.length,
          hasRichText: "false",
        },
        { minLength: 0 }
      );
      await flushAsync();

      const plainWrappers = document.querySelectorAll(
        `#plain .${Translator.KISS_CLASS.warpper}`
      );
      const wrappedWrappers = document.querySelectorAll(
        `#wrapped .${Translator.KISS_CLASS.warpper}`
      );
      expect(plainWrappers.length).toBe(wrappedWrappers.length);
      expect(plainWrappers.length).toBe(2);
    });
  });

  test("keeps literal backslash-t text unchanged", async () => {
    const sourceText = "Show \\t literally";
    apiTranslate.mockImplementation(({ text }) =>
      Promise.resolve({ trText: text, isSame: false })
    );
    document.body.innerHTML =
      '<main id="root"><span id="target"></span></main>';
    document.getElementById("target").textContent = sourceText;

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
      },
      { minLength: 0 }
    );
    await flushAsync();

    const requestedText = apiTranslate.mock.calls[0][0].text;
    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);

    expect(requestedText).toBe(sourceText);
    expect(inner.textContent).toBe(sourceText);
  });

  test("still translates mixed inline text groups", async () => {
    apiTranslate.mockResolvedValue({
      trText: "Translated mixed inline content",
      isSame: false,
    });
    document.body.innerHTML =
      '<main id="root"><p id="target">Text <em>emphasis</em> tail</p></main>';

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
      },
      { minLength: 0 }
    );
    await flushAsync();

    const wrapper = document.querySelector(`.${Translator.KISS_CLASS.warpper}`);
    const requestedTexts = apiTranslate.mock.calls.map(([args]) => args.text);
    const combinedRequestedText = requestedTexts.join(" ");

    expect(apiTranslate).toHaveBeenCalled();
    expect(combinedRequestedText).toContain("Text");
    expect(combinedRequestedText).toContain("tail");
    expect(
      requestedTexts.some(
        (text) => text.startsWith("Text ") && text.endsWith(" tail")
      )
    ).toBe(true);
    expect(wrapper).not.toBeNull();
    expect(wrapper.textContent).toBe("Translated mixed inline content");
  });

  test("compiles one favorite regex per word list across paragraphs and rescans", () => {
    document.body.innerHTML = `
      <main id="root">
        <p>Native library tools</p>
        <p>Library for native tools</p>
      </main>
    `;
    const highlights = document.getElementsByClassName(
      Translator.KISS_CLASS.highlight
    );
    const regex = jest.spyOn(global, "RegExp");
    try {
      const translator = createTranslator(
        { transOpen: "false", highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS },
        { preInit: true },
        ["native", "NATIVE", "library"]
      );
      translator.rescan();
      expect(highlights).toHaveLength(4);
      document.dispatchEvent(
        new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
          detail: { word: "tools", isFavorite: true },
        })
      );
      expect(highlights).toHaveLength(6);
      translator.rescan({ clearFavoriteHighlights: true });
      expect(highlights).toHaveLength(6);

      expect(
        regex.mock.calls
          .filter(
            ([pattern, flags]) =>
              flags === "gi" &&
              typeof pattern === "string" &&
              pattern.startsWith("\\b(")
          )
          .map(([pattern]) => pattern)
      ).toEqual([
        "\\b(native|library)\\b",
        "\\b(tools)\\b",
        "\\b(native|library|tools)\\b",
      ]);
    } finally {
      regex.mockRestore();
    }
  });

  test("matches literal favorites across nodes after removal and re-adding", () => {
    document.body.innerHTML = `
      <main id="root">
        <p>Node.js and NodeXjs</p>
        <p>NODE.JS with a+b, aab and mynode.js</p>
      </main>
    `;
    const translator = createTranslator(
      { transOpen: "false", highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS },
      { preInit: true },
      ["node.js", "a+b"]
    );
    const highlights = () =>
      Array.from(
        document.querySelectorAll(`#root .${Translator.KISS_CLASS.highlight}`),
        (node) => node.textContent
      );
    const update = (word, isFavorite) => {
      document.dispatchEvent(
        new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
          detail: { word, isFavorite },
        })
      );
      translator.rescan({ clearFavoriteHighlights: true });
    };

    expect(highlights()).toEqual(["Node.js", "NODE.JS", "a+b"]);
    update("NODE.JS", false);
    expect(highlights()).toEqual(["a+b"]);
    update("a+b", false);
    expect(highlights()).toEqual([]);
    update("node.js", true);
    expect(highlights()).toEqual(["Node.js", "NODE.JS"]);
  });

  test("keeps pre-translation highlights out of the translation request", async () => {
    const sourceText = "A model evaluation security incident report";
    document.body.innerHTML = '<main id="root"><p id="target"></p></main>';
    document.getElementById("target").textContent = sourceText;

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        hasRichText: "true",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      { minLength: 0 },
      ["incident"]
    );
    await flushAsync();

    const highlight = document.querySelector(
      `#target > .${Translator.KISS_CLASS.highlight}`
    );

    expect(highlight).not.toBeNull();
    expect(highlight.textContent).toBe("incident");
    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(apiTranslate.mock.calls[0][0].text).toBe(sourceText);
  });

  test("filters only extension highlights from rich text requests", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="target">Review the <strong>incident response</strong> details</p>
      </main>
    `;

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        hasRichText: "true",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      { minLength: 0 },
      ["incident"]
    );
    await flushAsync();

    const requestedText = apiTranslate.mock.calls[0][0].text;
    const highlight = document.querySelector(
      `#target strong > .${Translator.KISS_CLASS.highlight}`
    );

    expect(highlight).not.toBeNull();
    expect(requestedText).toBe("Review the <i1>incident response</i1> details");
  });

  test.each([
    ["true", "<i2><i1>原生</i1></i2>用户界面", true],
    ["true", "原生用户界面", false],
    ["false", "原生用户界面", false],
  ])(
    "renders favorite highlights with rich text %s and returned text %s",
    async (hasRichText, trText, translatedHighlight) => {
      document.body.innerHTML =
        '<main id="root"><p id="target"><strong>native</strong> user interface</p></main>';
      apiTranslate.mockResolvedValue({ trText, isSame: false });
      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          hasRichText,
          highlightWords: OPT_HIGHLIGHT_WORDS_BOTH,
          highlightStyle: "color: red;",
        },
        { minLength: 0, tranboxSetting: { enDict: OPT_DICT_YOUDAO } },
        ["native"]
      );
      await flushAsync();

      const { highlight, inner } = Translator.KISS_CLASS;
      const source = document.querySelector(`#target > strong > .${highlight}`);
      const translation = document.querySelector(`.${inner}`);
      const favorite = translation.querySelector(`strong > .${highlight}`);
      expect(apiTranslate.mock.calls[0][0].text).toBe(
        hasRichText === "true"
          ? "<i2><i1>native</i1></i2> user interface"
          : "native user interface"
      );
      expect(source.textContent).toBe("native");
      expect(source.style.color).toBe("red");
      expect(translation.textContent).toBe("原生用户界面");
      if (translatedHighlight) {
        expect(favorite.textContent).toBe("原生");
        expect(favorite.style.color).toBe("red");
        favorite.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        jest.advanceTimersByTime(300);
        expect(apiYoudaoDict).toHaveBeenCalledWith("native");
      } else {
        expect(translation.querySelector(`.${highlight}`)).toBeNull();
      }
    }
  );

  test("rescans across both-highlight mode and ignores an older response", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">native interface</p></main>';
    let resolveOld;
    apiTranslate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    );
    const translator = createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        hasRichText: "true",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      { minLength: 0 },
      ["native"]
    );
    await flushAsync();

    const { highlight, inner } = Translator.KISS_CLASS;
    apiTranslate.mockResolvedValue({
      trText: "<i1>原生</i1>界面",
      isSame: false,
    });
    translator.updateRule({ highlightWords: OPT_HIGHLIGHT_WORDS_BOTH });
    await flushMutations();
    resolveOld({ trText: "旧译文", isSame: false });
    await flushMutations();
    expect(document.querySelector(`.${inner} .${highlight}`).textContent).toBe(
      "原生"
    );
    expect(document.getElementById("target").textContent).not.toContain(
      "旧译文"
    );

    apiTranslate.mockResolvedValue({ trText: "原生界面", isSame: false });
    translator.updateRule({ highlightWords: OPT_HIGHLIGHT_WORDS_DISABLE });
    await flushMutations();
    expect(apiTranslate.mock.calls.map(([request]) => request.text)).toEqual([
      "native interface",
      "<i1>native</i1> interface",
      "native interface",
    ]);
    expect(document.querySelector(`#target .${highlight}`)).toBeNull();
  });

  test.each(
    [
      OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      OPT_HIGHLIGHT_WORDS_AFTERTRANS,
      OPT_HIGHLIGHT_WORDS_BOTH,
    ].flatMap((mode) =>
      ["false", "true"].map((wrapOriginal) => [mode, wrapOriginal])
    )
  )(
    "updates original favorites for %s (wrapOriginal=%s)",
    async (mode, wrapOriginal) => {
      document.body.innerHTML =
        '<main id="root"><p id="target">native interface</p></main>';
      const both = mode === OPT_HIGHLIGHT_WORDS_BOTH;
      apiTranslate.mockResolvedValue({
        trText: both ? "<i1>原生</i1>界面" : "原生界面",
        isSame: false,
      });
      const translator = createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          hasRichText: "true",
          highlightWords: mode,
          transOnly: "true",
          wrapOriginal,
        },
        { minLength: 0 },
        ["native"]
      );
      await flushAsync();
      const { highlight, inner, warpper } = Translator.KISS_CLASS;
      const target = document.getElementById("target");
      const translation = target.querySelector(`.${inner}`);
      const favorite = translation.querySelector(`.${highlight}`);
      const sourceHighlights = () =>
        [...target.querySelectorAll(`.${highlight}`)].filter(
          (node) => !translation.contains(node)
        );
      expect(sourceHighlights().map((node) => node.textContent)).toEqual([
        "native",
      ]);
      expect(
        sourceHighlights().every((node) =>
          Boolean(node.closest('[data-kiss-hidden="true"]'))
        )
      ).toBe(true);
      expect(favorite?.textContent ?? null).toBe(both ? "原生" : null);

      [
        ["native", false],
        ["interface", true],
      ].forEach(([word, isFavorite]) => {
        document.dispatchEvent(
          new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
            detail: { word, isFavorite },
          })
        );
      });
      expect(sourceHighlights().map((node) => node.textContent)).toEqual([
        "interface",
      ]);
      expect(
        sourceHighlights().every((node) =>
          Boolean(node.closest('[data-kiss-hidden="true"]'))
        )
      ).toBe(true);
      translator.updateRule({ transOnly: "false" });
      await flushMutations();
      const originalNodes = [...target.childNodes].filter(
        (node) => !node.classList?.contains(warpper)
      );
      expect(originalNodes.map((node) => node.textContent).join("")).toBe(
        "native interface"
      );
      expect(
        [...target.querySelectorAll(`.${highlight}`)]
          .filter((node) => !translation.contains(node))
          .map((node) => node.textContent)
      ).toEqual(["interface"]);
      expect(target.querySelector(`.${inner}`)).toBe(translation);
      expect(translation.querySelector(`.${highlight}`)).toBe(favorite);
      expect(apiTranslate).toHaveBeenCalledTimes(1);

      apiTranslate.mockResolvedValue({
        trText: both ? "原生<i1>界面</i1>" : "原生界面",
        isSame: false,
      });
      translator.rescan();
      await flushMutations();
      expect(apiTranslate.mock.calls[1][0].text).toBe(
        both ? "native <i1>interface</i1>" : "native interface"
      );
      expect(
        target.querySelector(`.${inner} .${highlight}`)?.textContent ?? null
      ).toBe(both ? "界面" : null);
    }
  );

  test("applies post-translation highlights to every original node in a group", async () => {
    document.body.innerHTML = '<main id="root"><p id="target"></p></main>';
    const target = document.getElementById("target");
    target.append(
      document.createTextNode("Use native "),
      document.createTextNode("library interfaces.")
    );
    const translator = createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        highlightWords: OPT_HIGHLIGHT_WORDS_AFTERTRANS,
        transOnly: "true",
      },
      { minLength: 0 },
      ["native", "library"]
    );
    await flushAsync();
    translator.updateRule({ transOnly: "false" });
    await flushMutations();

    const { highlight, warpper } = Translator.KISS_CLASS;
    expect(
      [...target.querySelectorAll(`.${highlight}`)].map(
        (node) => node.textContent
      )
    ).toEqual(["native", "library"]);
    expect(
      [...target.childNodes]
        .filter((node) => !node.classList?.contains(warpper))
        .map((node) => node.textContent)
        .join("")
    ).toBe("Use native library interfaces.");
    expect(apiTranslate).toHaveBeenCalledTimes(1);
  });

  test.each([
    [OPT_HIGHLIGHT_WORDS_BEFORETRANS, "true", false],
    [OPT_HIGHLIGHT_WORDS_AFTERTRANS, "true", false],
    [OPT_HIGHLIGHT_WORDS_BOTH, "false", false],
    [OPT_HIGHLIGHT_WORDS_BOTH, "true", true],
  ])(
    "preserves inline elements with %s and rich text=%s",
    async (mode, hasRichText, preserveHighlights) => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Use <code>native</code> and <span class="kept">interface</span>.</p></main>';
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: text,
        isSame: false,
      }));
      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          hasRichText,
          highlightWords: mode,
          keepSelector: ".kept",
        },
        { minLength: 0 },
        ["native", "interface"]
      );
      await flushAsync();

      const { highlight, inner } = Translator.KISS_CLASS;
      const translation = document.querySelector(`.${inner}`);
      expect(translation.textContent).toBe("Use native and interface.");
      expect(translation.querySelector("span.kept").textContent).toBe(
        "interface"
      );
      if (hasRichText === "true") {
        expect(translation.querySelector("code").textContent).toBe("native");
      }
      expect(
        [...translation.querySelectorAll(`.${highlight}`)].map(
          (node) => node.textContent
        )
      ).toEqual(preserveHighlights ? ["native", "interface"] : []);
      expect(apiTranslate.mock.calls[0][0].text).not.toContain("interface");
    }
  );

  describe("suspending unused page observers", () => {
    test.each([true, false])(
      "rebuilds the live index after disable (preInit=%s)",
      async (preInit) => {
        document.body.innerHTML =
          '<main id="root"><p>Old paragraph</p><p>Removed paragraph</p></main>';
        const root = document.getElementById("root");
        const translator = createTranslator({}, { preInit });
        await flushMutations();
        const observe = jest.spyOn(IntersectionObserver.prototype, "observe");
        const disconnect = jest.spyOn(MutationObserver.prototype, "disconnect");
        try {
          root.firstChild.firstChild.data = "Queued before disable";
          await Promise.resolve();
          translator.disable();
          translator.disable();
          root.lastChild.remove();
          root.firstChild.textContent = "Edited while disabled";
          root.insertAdjacentHTML("beforeend", "<p>Added while disabled</p>");
          await flushMutations();
          expect(disconnect).toHaveBeenCalledTimes(1);
          expect(observe).not.toHaveBeenCalled();
          expect(root.querySelector(".kiss-translator-wrapper")).toBeNull();

          apiTranslate.mockClear();
          translator.enable();
          await flushMutations();
          expect(
            apiTranslate.mock.calls.map(([args]) => args.text).sort()
          ).toEqual(["Added while disabled", "Edited while disabled"]);
          expect(
            root.querySelectorAll(".kiss-translator-wrapper")
          ).toHaveLength(2);
        } finally {
          observe.mockRestore();
          disconnect.mockRestore();
        }
      }
    );

    test("keeps observing new content for highlights after disabling translation", async () => {
      document.body.innerHTML = '<main id="root"><p>Start here</p></main>';
      const translator = createTranslator(
        { highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS },
        {},
        ["library"]
      );
      await flushMutations();
      translator.disable();
      document
        .getElementById("root")
        .insertAdjacentHTML("beforeend", "<p>New library</p>");
      await flushMutations();
      expect(
        document.querySelector(".kiss-translator-highlight").textContent
      ).toBe("library");
    });
  });

  describe("idle page initialization", () => {
    let roots;
    let targets;

    beforeEach(() => {
      document.body.innerHTML = '<main id="root"><p>Before edits</p></main>';
      roots = jest.spyOn(MutationObserver.prototype, "observe");
      targets = jest.spyOn(IntersectionObserver.prototype, "observe");
    });

    afterEach(() => {
      roots.mockRestore();
      targets.mockRestore();
    });

    test("defers indexing until enable and translates the current DOM once", async () => {
      const translator = createTranslator(
        { transOpen: "false" },
        { preInit: true }
      );
      document.querySelector("p").textContent = "Updated paragraph";
      await flushMutations();
      expect(roots).not.toHaveBeenCalled();
      expect(targets).not.toHaveBeenCalled();
      translator.enable();
      translator.enable();
      await flushMutations();
      expect(roots).toHaveBeenCalledTimes(1);
      expect(targets).toHaveBeenCalledTimes(1);
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Updated paragraph" })
      );
    });

    test.each([
      { highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS },
      { highlightWords: OPT_HIGHLIGHT_WORDS_BOTH },
      { injectCss: "p { color: blue; }" },
      { isPlainText: true },
      { hasShadowroot: "true" },
      { scanAll: "true" },
    ])("keeps early initialization for %j", (rule) => {
      createTranslator({ transOpen: "false", ...rule }, { preInit: true });
      expect(roots).toHaveBeenCalledWith(
        document.getElementById("root"),
        expect.objectContaining({ subtree: true })
      );
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test("builds the first viewport observer with the latest API margin", () => {
      const margins = [];
      const Original = global.IntersectionObserver;
      global.IntersectionObserver = class extends Original {
        constructor(callback, options) {
          super(callback);
          margins.push(options.rootMargin);
        }
      };
      const api = createApiSetting(DEFAULT_API_SETTING.apiSlug);
      try {
        const translator = createTranslator(
          { transOpen: "false" },
          { preInit: true, transApis: [{ ...api, rootMargin: 2000 }] }
        );
        translator.updateApiSettings([{ ...api, rootMargin: 0 }]);
        translator.enable();
        expect(margins).toEqual(["0px 0px 0px 0px"]);
      } finally {
        global.IntersectionObserver = Original;
      }
    });

    test("ignores late viewport notifications while editing rules", () => {
      const translator = createTranslator();
      const observer = targets.mock.instances[0];
      const target = document.querySelector("p");
      translator.beginRuleEditing();
      observer.callback([{ target, isIntersecting: true }]);
      expect(() =>
        translator.updateRule({ textStyle: "underline" })
      ).not.toThrow();
    });

    test.each([true, false])(
      "respects preInit=%s on a large document",
      (preInit) => {
        const aside = document.createElement("aside");
        aside.innerHTML = "<span></span>".repeat(3500);
        document.body.append(aside);
        createTranslator({ transOpen: "false" }, { preInit });
        expect(roots).toHaveBeenCalledTimes(preInit ? 1 : 0);
      }
    );

    test("starts observing when hover is enabled on an idle page", async () => {
      const translator = createTranslator(
        { transOpen: "false" },
        {
          preInit: true,
          mouseHoverSetting: { displayMode: "bubble" },
        }
      );
      expect(roots).not.toHaveBeenCalled();
      translator.toggleMouseHover();
      await hoverNode(document.querySelector("p"));
      await flushAsync();
      expect(roots).toHaveBeenCalledTimes(1);
      expect(apiTranslate).toHaveBeenCalledTimes(1);
    });

    test("starts highlighting when an idle rule begins to require it", () => {
      const translator = createTranslator(
        { transOpen: "false" },
        { preInit: true },
        ["before"]
      );
      expect(roots).not.toHaveBeenCalled();
      translator.updateRule({ highlightWords: OPT_HIGHLIGHT_WORDS_BOTH });
      expect(roots).toHaveBeenCalledTimes(1);
      expect(
        document.querySelector(".kiss-translator-highlight").textContent
      ).toBe("Before");
    });
  });

  describe("favorite highlights on dynamic pages", () => {
    const highlight = `.${Translator.KISS_CLASS.highlight}`;
    const changeFavorite = (word, isFavorite) => {
      document.dispatchEvent(
        new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
          detail: { word, isFavorite },
        })
      );
    };
    const rule = {
      autoScan: "false",
      selector: "p",
      transOpen: "false",
      highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
    };

    test("drops removed paragraphs and nested scopes but keeps same-batch moves", async () => {
      document.body.innerHTML = `
        <main id="root">
          <p id="removed">Library</p>
          <section><article><p id="nested">Library</p></article></section>
          <p id="moved">Library</p><p id="reordered">Library</p>
          <aside></aside>
        </main>
      `;
      createTranslator(rule, { preInit: true });
      const root = document.getElementById("root");
      const removed = document.getElementById("removed");
      const nested = document.getElementById("nested");
      const moved = document.getElementById("moved");
      const reordered = document.getElementById("reordered");
      removed.remove();
      root.querySelector("section").remove();
      root.querySelector("aside").append(moved);
      root.append(reordered);
      // Check after observer delivery, before an idle scan can rediscover moved nodes.
      await Promise.resolve();
      changeFavorite("library", true);

      expect(removed.querySelector(highlight)).toBeNull();
      expect(nested.querySelector(highlight)).toBeNull();
      expect(moved.querySelector(highlight)).not.toBeNull();
      expect(reordered.querySelector(highlight)).not.toBeNull();
    });

    test("drops favorite highlight scopes inside removed shadow hosts", async () => {
      document.body.innerHTML =
        '<main id="root"><div id="host"></div><div id="kept"></div></main>';
      const host = document.getElementById("host");
      const kept = document.getElementById("kept");
      const removedShadow = host.attachShadow({ mode: "open" });
      removedShadow.innerHTML = "<p>Library</p>";
      const keptShadow = kept.attachShadow({ mode: "open" });
      keptShadow.innerHTML = "<p>Library</p>";

      createTranslator({ ...rule, scanAll: "true" }, { preInit: true });
      host.remove();
      await Promise.resolve();
      changeFavorite("library", true);

      expect(removedShadow.querySelector(highlight)).toBeNull();
      expect(keptShadow.querySelector(highlight)).not.toBeNull();
    });

    test("refreshes a reattached paragraph after favorites changed while detached", async () => {
      document.body.innerHTML = '<main id="root"><p>Native library</p></main>';
      createTranslator(rule, { preInit: true }, ["native"]);
      await flushMutations();
      const paragraph = document.querySelector("p");
      paragraph.remove();
      await flushMutations();
      changeFavorite("native", false);
      changeFavorite("library", true);
      expect(paragraph.querySelector(highlight).textContent).toBe("Native");

      document.getElementById("root").append(paragraph);
      await flushMutations();
      expect(
        Array.from(
          paragraph.querySelectorAll(highlight),
          (node) => node.textContent
        )
      ).toEqual(["library"]);
      changeFavorite("library", false);
      expect(paragraph.querySelector(highlight)).toBeNull();
    });

    test.each([
      OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      OPT_HIGHLIGHT_WORDS_AFTERTRANS,
      OPT_HIGHLIGHT_WORDS_BOTH,
    ])(
      "only updates hidden originals of remaining translation-only hosts (%s)",
      async (mode) => {
        document.body.innerHTML =
          '<main id="root"><p>Old library</p><p>Current library</p></main>';
        const translator = createTranslator(
          {
            ...rule,
            transOpen: "true",
            transOnly: "true",
            highlightWords: mode,
          },
          { minLength: 0 }
        );
        await flushMutations();
        const [old, current] = document.querySelectorAll("p");
        old.remove();
        await flushMutations();
        changeFavorite("library", true);
        expect(old.querySelector(highlight)).toBeNull();
        expect(current.querySelector(highlight).textContent).toBe("library");
        expect(
          current.querySelector(highlight).getAttribute("data-kiss-hidden")
        ).toBe("true");

        translator.updateRule({ transOnly: "false" });
        await flushMutations();
        expect(current.querySelector(highlight).textContent).toBe("library");
        translator.stop();
        changeFavorite("current", true);
        expect(
          current.querySelector(`[data-kiss-favorite-word="current"]`)
        ).toBeNull();
      }
    );
  });

  test("updates current-page highlights without retranslating", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="target">Library tools improve library research</p>
        <p id="outside">library outside</p>
      </main>
    `;

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      { minLength: 0 }
    );
    await flushAsync();
    const wrapper = document.querySelector(`.${Translator.KISS_CLASS.warpper}`);
    const translateCalls = apiTranslate.mock.calls.length;

    document.dispatchEvent(
      new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
        detail: { word: "library", isFavorite: true },
      })
    );

    const highlights = document.querySelectorAll(
      `#target > .${Translator.KISS_CLASS.highlight}`
    );
    expect(highlights).toHaveLength(2);
    expect(highlights[0].textContent).toBe("Library");
    expect(highlights[0].dataset.kissFavoriteWord).toBe("library");
    expect(
      document.querySelector(`#outside .${Translator.KISS_CLASS.highlight}`)
    ).toBeNull();
    expect(apiTranslate).toHaveBeenCalledTimes(translateCalls);
    expect(document.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBe(
      wrapper
    );

    document.dispatchEvent(
      new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
        detail: { word: "LIBRARY", isFavorite: false },
      })
    );

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.highlight}`)
    ).toBeNull();
    expect(document.getElementById("target").textContent).toContain(
      "Library tools improve library research"
    );
    await flushAsync();
    expect(apiTranslate).toHaveBeenCalledTimes(translateCalls);
    expect(document.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBe(
      wrapper
    );
  });

  test("applies updated favorites to post-translation and dynamic scopes", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p class="target">Existing library</p>
      </main>
    `;

    createTranslator(
      {
        autoScan: "false",
        selector: ".target",
        highlightWords: OPT_HIGHLIGHT_WORDS_AFTERTRANS,
      },
      { minLength: 0 }
    );
    await flushAsync();

    document.dispatchEvent(
      new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
        detail: { word: "library", isFavorite: true },
      })
    );
    expect(
      document.querySelector(`.target .${Translator.KISS_CLASS.highlight}`)
    ).not.toBeNull();

    const dynamic = document.createElement("p");
    dynamic.className = "target";
    dynamic.textContent = "Dynamic library";
    document.getElementById("root").appendChild(dynamic);
    await Promise.resolve();
    jest.runOnlyPendingTimers();
    await Promise.resolve();
    await Promise.resolve();
    await flushAsync();

    expect(
      dynamic.querySelector(`.${Translator.KISS_CLASS.highlight}`)
    ).not.toBeNull();
  });

  test("stops reacting to favorite changes after Translator stops", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">library</p></main>';
    const translator = createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      { minLength: 0 }
    );
    await flushAsync();

    translator.stop();
    document.dispatchEvent(
      new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
        detail: { word: "library", isFavorite: true },
      })
    );

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.highlight}`)
    ).toBeNull();
  });

  test("uses the selected dictionary and shows every definition on hover", async () => {
    apiMicrosoftDict.mockResolvedValue({
      word: "library",
      aus: [{ key: "美", phonetic: "laɪbreri" }],
      trs: [
        { pos: "n.", def: "图书馆" },
        { pos: "n.", def: "藏书" },
        { pos: "n.", def: "文库" },
        { pos: "n.", def: "程序库" },
      ],
    });
    document.body.innerHTML =
      '<main id="root"><p id="target">library</p></main>';

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      {
        minLength: 0,
        tranboxSetting: { enDict: OPT_DICT_BING },
      },
      ["library"]
    );
    await flushAsync();
    const highlight = document.querySelector(
      `.${Translator.KISS_CLASS.highlight}`
    );

    highlight.dispatchEvent(
      new MouseEvent("mouseover", { bubbles: true, clientX: 30, clientY: 40 })
    );
    jest.advanceTimersByTime(300);
    await apiMicrosoftDict.mock.results[0].value;
    await Promise.resolve();
    await Promise.resolve();

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(apiMicrosoftDict).toHaveBeenCalledWith("library");
    expect(apiYoudaoDict).not.toHaveBeenCalled();
    expect(bubble.textContent).toContain("[n.] 图书馆");
    expect(bubble.textContent).toContain("[n.] 程序库");
    expect(bubble.style.maxHeight).toBe("60vh");
    expect(bubble.style.overflowY).toBe("auto");
  });

  test("uses Youdao when it is the selected favorite-word dictionary", async () => {
    apiYoudaoDict.mockResolvedValue({
      ec: {
        word: {
          "return-phrase": "library",
          ukphone: "ˈlaɪbrəri",
          trs: [{ pos: "n.", tran: "图书馆" }],
        },
      },
    });
    document.body.innerHTML =
      '<main id="root"><p id="target">library</p></main>';

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      {
        minLength: 0,
        tranboxSetting: { enDict: OPT_DICT_YOUDAO },
      },
      ["library"]
    );
    await flushAsync();

    document
      .querySelector(`.${Translator.KISS_CLASS.highlight}`)
      .dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    jest.advanceTimersByTime(300);
    await apiYoudaoDict.mock.results[0].value;
    await Promise.resolve();
    await Promise.resolve();

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(apiYoudaoDict).toHaveBeenCalledWith("library");
    expect(apiMicrosoftDict).not.toHaveBeenCalled();
    expect(bubble.textContent).toContain("英 [ˈlaɪbrəri]");
    expect(bubble.textContent).toContain("[n.] 图书馆");
  });

  test("does not fall back when favorite-word dictionary lookup is disabled", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">library</p></main>';

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      {
        minLength: 0,
        tranboxSetting: { enDict: "-" },
      },
      ["library"]
    );
    await flushAsync();

    document
      .querySelector(`.${Translator.KISS_CLASS.highlight}`)
      .dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    jest.advanceTimersByTime(300);

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(apiMicrosoftDict).not.toHaveBeenCalled();
    expect(apiYoudaoDict).not.toHaveBeenCalled();
    expect(bubble.dataset.state).toBe("unavailable");
  });

  test("does not show a stale definition after leaving the highlighted word", async () => {
    let resolveLookup;
    apiMicrosoftDict.mockReturnValue(
      new Promise((resolve) => {
        resolveLookup = resolve;
      })
    );
    document.body.innerHTML =
      '<main id="root"><p id="target">library</p></main>';

    createTranslator(
      {
        autoScan: "false",
        selector: "#target",
        highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
      },
      {
        minLength: 0,
        tranboxSetting: { enDict: OPT_DICT_BING },
      },
      ["library"]
    );
    await flushAsync();
    const highlight = document.querySelector(
      `.${Translator.KISS_CLASS.highlight}`
    );

    highlight.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    jest.advanceTimersByTime(300);
    highlight.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    resolveLookup({
      word: "library",
      trs: [{ pos: "n.", def: "图书馆" }],
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();
  });

  test("continues scanning block children after processing mixed parent nodes", async () => {
    apiTranslate.mockImplementation(({ text }) =>
      Promise.resolve({
        trText: `Translated ${text}`,
        isSame: false,
      })
    );
    document.body.innerHTML = `
      <main id="root">
        <section id="mixed">
          Intro text
          <p>Nested paragraph</p>
        </section>
      </main>
    `;

    createTranslator({}, { minLength: 0 });
    await flushAsync();

    const requestedTexts = apiTranslate.mock.calls.map(([args]) => args.text);

    expect(requestedTexts.some((text) => text.includes("Intro text"))).toBe(
      true
    );
    expect(requestedTexts).toContain("Nested paragraph");
  });

  test("adopts restored translation wrappers without retranslating", async () => {
    document.body.innerHTML = `
      <main id="root">
        <h3>
          <a href="/discussion/1">How to fix playback buttons?</a>
          <kiss-translator class="kiss-translator-wrapper notranslate">
            <font lang="zh-CN" class="kiss-translator-inner">Existing translation</font>
          </kiss-translator>
        </h3>
      </main>
    `;

    createTranslator(
      {
        autoScan: "false",
        selector: "h3",
      },
      { minLength: 0 }
    );
    await flushAsync();

    const wrappers = document.querySelectorAll(
      `.${Translator.KISS_CLASS.warpper}`
    );
    const requestedTexts = apiTranslate.mock.calls.map(([args]) => args.text);
    const inner = wrappers[0].querySelector(`.${Translator.KISS_CLASS.inner}`);

    expect(wrappers).toHaveLength(1);
    expect(inner.textContent).toContain("Existing translation");
    expect(
      document.querySelector(`h3 a .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
    expect(requestedTexts).toEqual([]);
  });

  test("adopts both direct wrappers and restores their sources in order", async () => {
    document.body.innerHTML = `<main id="root"><p>
      <b>First source</b><kiss-translator class="kiss-translator-wrapper notranslate">First translation</kiss-translator>
      <br>
      <i>Second source</i><kiss-translator class="kiss-translator-wrapper notranslate">Second translation</kiss-translator>
    </p></main>`;
    const host = document.querySelector("p");
    const originals = [...host.children];
    const translator = createTranslator();
    await flushAsync();
    translator.updateRule({ transOnly: "true" });
    await flushAsync();
    expect(
      [...host.querySelectorAll("b, i")].every(
        (el) => el.getAttribute("data-kiss-hidden") === "true"
      )
    ).toBe(true);
    expect(
      [...host.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)].map(
        (el) => el.textContent.trim()
      )
    ).toEqual(["First translation", "Second translation"]);
    translator.updateRule({ transOnly: "false" });
    await flushAsync();
    expect(
      [...host.querySelectorAll("b, i")].every(
        (el) => !el.hasAttribute("data-kiss-hidden")
      )
    ).toBe(true);
    expect([...host.children]).toEqual(originals);
    expect(apiTranslate).not.toHaveBeenCalled();
  });

  test("syncs translation-only mode after adopting restored wrappers", async () => {
    document.body.innerHTML = `
      <main id="root">
        <h3>
          <a href="/discussion/1">How to fix playback buttons?</a>
          <kiss-translator class="kiss-translator-wrapper notranslate">
            <br>
            <font lang="zh-CN" class="kiss-translator-inner">Existing translation</font>
          </kiss-translator>
        </h3>
      </main>
    `;

    const translator = createTranslator(
      {
        autoScan: "false",
        selector: "h3",
      },
      { minLength: 0 }
    );
    await flushAsync();

    translator.updateRule({ transOnly: "true" });
    await flushAsync();

    expect(
      document.querySelector("h3 a")?.getAttribute("data-kiss-hidden")
    ).toBe("true");
    expect(document.querySelector("h3").textContent).toContain(
      "Existing translation"
    );

    translator.updateRule({ transOnly: "false" });
    await flushAsync();

    expect(
      document.querySelector("h3 a")?.hasAttribute("data-kiss-hidden")
    ).toBe(false);
    expect(document.querySelector("h3 a")?.textContent).toBe(
      "How to fix playback buttons?"
    );
    expect(apiTranslate).not.toHaveBeenCalled();
  });

  test("restores original nodes from template backup after transOnly turbo restore", async () => {
    document.body.innerHTML = `
      <main id="root">
        <h3>
          <kiss-translator class="kiss-translator-wrapper notranslate">
            <br hidden>
            <font lang="zh-CN" class="kiss-translator-inner">Existing translation</font>
            <template class="kiss-translator-backup">
              <a href="/discussion/1">How to fix playback buttons?</a>
            </template>
          </kiss-translator>
        </h3>
      </main>
    `;

    const translator = createTranslator(
      {
        autoScan: "false",
        selector: "h3",
        transOnly: "true",
      },
      { minLength: 0 }
    );
    await flushAsync();

    expect(document.querySelector("h3 a")).toBeNull();
    expect(apiTranslate).not.toHaveBeenCalled();

    translator.updateRule({ transOnly: "false" });
    await flushAsync();

    expect(document.querySelector("h3 a")?.textContent).toBe(
      "How to fix playback buttons?"
    );
    expect(apiTranslate).not.toHaveBeenCalled();
  });

  test("does not query shadow roots inside KISS translator elements when scanAll is enabled", async () => {
    document.body.innerHTML = `
      <main id="root">
        <div id="page-host">Page content</div>
        <div id="kiss-translator-fab">
          <div id="plugin-child">Plugin content</div>
        </div>
      </main>
    `;
    const pageHost = document.getElementById("page-host");
    const pluginChild = document.getElementById("plugin-child");
    const openOrClosedShadowRoot = jest.fn((element) =>
      element === pageHost ? null : undefined
    );
    globalThis.chrome = {
      dom: {
        openOrClosedShadowRoot,
      },
    };

    createTranslator({ scanAll: "true" });
    await flushAsync();

    expect(openOrClosedShadowRoot).toHaveBeenCalledWith(pageHost);
    expect(openOrClosedShadowRoot).not.toHaveBeenCalledWith(pluginChild);
  });

  test("still discovers shadow roots on regular HTML elements when scanAll is enabled", async () => {
    document.body.innerHTML = `
      <main id="root">
        <section id="host">Page content</section>
      </main>
    `;
    const host = document.getElementById("host");
    const shadowRoot = host.attachShadow({ mode: "open" });
    Object.defineProperty(shadowRoot, "adoptedStyleSheets", {
      configurable: true,
      writable: true,
      value: [],
    });
    shadowRoot.innerHTML = "<p>Shadow content</p>";
    const observe = jest.spyOn(MutationObserver.prototype, "observe");
    try {
      createTranslator({ scanAll: "true" });
      await flushAsync();

      expect(observe).toHaveBeenCalledWith(
        shadowRoot,
        expect.objectContaining({ subtree: true })
      );
    } finally {
      observe.mockRestore();
    }
  });

  test("does not pass SVG elements to the Chrome closed shadow root API", async () => {
    document.body.innerHTML = `
      <main id="root">
        <svg id="icon"><path d="M0 0h1v1z"></path></svg>
        <div id="host">Page content</div>
      </main>
    `;
    const svg = document.getElementById("icon");
    const host = document.getElementById("host");
    const openOrClosedShadowRoot = jest.fn((element) => {
      if (!(element instanceof HTMLElement)) {
        throw new TypeError("HTMLElement element expected");
      }
      return null;
    });
    globalThis.chrome = {
      dom: {
        openOrClosedShadowRoot,
      },
    };

    createTranslator({ scanAll: "true" });
    await flushAsync();

    expect(openOrClosedShadowRoot).toHaveBeenCalledWith(host);
    expect(openOrClosedShadowRoot).not.toHaveBeenCalledWith(svg);
  });

  test("honors persisted plain text rules during initialization", async () => {
    global.IntersectionObserver = class {
      observe() {}

      unobserve() {}

      disconnect() {}
    };
    document.body.innerHTML = '<main id="root"><pre>First line</pre></main>';

    createTranslator({ transOpen: "false", isPlainText: "true" });
    await flushAsync();

    expect(document.querySelector("pre > span")?.textContent).toBe(
      "First line"
    );
  });

  test("splits plain text pre content into bounded block chunks", async () => {
    global.IntersectionObserver = class {
      constructor() {}

      observe() {}

      unobserve() {}

      disconnect() {}
    };
    document.body.innerHTML = '<main id="root"><pre></pre></main>';
    const pre = document.querySelector("pre");
    pre.textContent = [
      "First line with indentation",
      "  second line with leading spaces",
      "",
      "A very long plain text line that needs to be split into smaller chunks without changing the global max length filter.",
      "Literal <tag> should stay text.",
    ].join("\n");

    createPlainTextTranslator({}, { maxLength: 45, minLength: 0 });
    await flushAsync();

    const chunks = Array.from(pre.querySelectorAll(":scope > span"));
    const blankLines = Array.from(pre.children).filter(
      (child) => child.tagName === "BR"
    );

    expect(chunks.length).toBeGreaterThan(1);
    expect(blankLines).toHaveLength(1);
    expect(chunks.every((chunk) => chunk.textContent.length < 45)).toBe(true);
    expect(chunks[0].style.display).toBe("block");
    expect(chunks[0].style.whiteSpace).toBe("pre-wrap");
    expect(pre.querySelector("tag")).toBeNull();
    expect(pre.textContent).toContain("  second line");
    expect(pre.textContent).toContain("Literal <tag> should stay text.");
    expect(apiTranslate).not.toHaveBeenCalled();
  });

  test("splits plain text pre content at single line breaks", async () => {
    global.IntersectionObserver = class {
      constructor() {}

      observe() {}

      unobserve() {}

      disconnect() {}
    };
    document.body.innerHTML = '<main id="root"><pre></pre></main>';
    const pre = document.querySelector("pre");
    pre.textContent = "First line\nSecond line\nThird line";

    createPlainTextTranslator({}, { minLength: 0 });
    await flushAsync();

    const chunks = Array.from(pre.querySelectorAll(":scope > span")).map(
      (chunk) => chunk.textContent
    );

    expect(chunks).toEqual(["First line", "Second line", "Third line"]);
  });

  test("streams very long plain text pre preprocessing in idle batches", async () => {
    const observed = [];
    global.IntersectionObserver = class {
      constructor() {}

      observe(target) {
        observed.push(target);
      }

      unobserve() {}

      disconnect() {}
    };
    document.body.innerHTML = '<main id="root"><pre></pre></main>';
    const pre = document.querySelector("pre");
    pre.textContent = Array.from(
      { length: 150 },
      (_, index) => `Line ${index + 1}`
    ).join("\n");

    createPlainTextTranslator({}, { minLength: 0 });

    expect(pre.querySelectorAll(":scope > span")).toHaveLength(20);
    expect(apiTranslate).not.toHaveBeenCalled();

    jest.advanceTimersByTime(100);
    await Promise.resolve();

    const chunksAfterIdle = Array.from(pre.querySelectorAll(":scope > span"));
    expect(chunksAfterIdle.length).toBeGreaterThan(20);
    expect(chunksAfterIdle.length).toBeLessThanOrEqual(120);
    expect(observed).toEqual(expect.arrayContaining(chunksAfterIdle));

    jest.runOnlyPendingTimers();
    await Promise.resolve();

    expect(pre.querySelectorAll(":scope > span")).toHaveLength(150);
  });

  test.each(["disable", "stop", "mode-off", "navigation"])(
    "preserves the complete pending plain text source on %s",
    async (action) => {
      global.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
      document.body.innerHTML = '<main id="root"><pre></pre></main>';
      const pre = document.querySelector("pre");
      const source = Array.from(
        { length: 150 },
        (_, index) => `Line ${index + 1}`
      ).join("\n");
      pre.textContent = source;
      const translator = createPlainTextTranslator({}, { minLength: 0 });
      expect(pre.querySelectorAll(":scope > span")).toHaveLength(20);

      if (action === "disable") translator.disable();
      if (action === "stop") translator.stop();
      if (action === "mode-off") translator.updateRule({ isPlainText: false });
      if (action === "navigation") pre.remove();
      jest.runOnlyPendingTimers();
      await Promise.resolve();

      expect(pre.textContent).toBe(source);
      expect(pre.querySelectorAll(":scope > span")).toHaveLength(0);
      expect(pre.dataset.kissPreprocessed).toBeUndefined();
      expect(apiTranslate).not.toHaveBeenCalled();
    }
  );

  test("resumes lazy plain text preprocessing after disabling and enabling", async () => {
    global.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    document.body.innerHTML = '<main id="root"><pre></pre></main>';
    const pre = document.querySelector("pre");
    const source = Array.from(
      { length: 150 },
      (_, index) => `Line ${index + 1}`
    ).join("\n");
    pre.textContent = source;
    const translator = createPlainTextTranslator({}, { minLength: 0 });
    translator.disable();
    expect(pre.textContent).toBe(source);
    translator.enable();
    expect(pre.querySelectorAll(":scope > span")).toHaveLength(20);

    for (let batch = 0; batch < 4; batch++) {
      jest.runOnlyPendingTimers();
      await Promise.resolve();
    }
    expect(
      Array.from(pre.querySelectorAll(":scope > span"))
        .map((chunk) => chunk.textContent)
        .join("\n")
    ).toBe(source);
    expect(apiTranslate).not.toHaveBeenCalled();
  });

  test.each(["disabled", "removed", "reconfigured", "all-disabled"])(
    "preserves every pending plain text chunk when the API is %s",
    async (change) => {
      let intersectionCallback;
      global.IntersectionObserver = class {
        constructor(callback) {
          intersectionCallback = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      };
      document.body.innerHTML = '<main id="root"><pre></pre></main>';
      const pre = document.querySelector("pre");
      const source = Array.from(
        { length: 150 },
        (_, index) => `Original line ${index + 1}`
      ).join("\n");
      pre.textContent = source;
      const currentApi = createApiSetting("current");
      const firstApi = createApiSetting("first");
      const translator = createPlainTextTranslator(
        { apiSlug: "current" },
        { transApis: [currentApi, firstApi], minLength: 0 }
      );
      expect(pre.querySelectorAll(":scope > span")).toHaveLength(20);

      const nextApis =
        change === "all-disabled"
          ? [
              { ...currentApi, isDisabled: true },
              { ...firstApi, isDisabled: true },
            ]
          : change === "removed"
            ? [firstApi]
            : [
                change === "disabled"
                  ? { ...currentApi, isDisabled: true }
                  : { ...currentApi, placeholder: "[[ ]]" },
                firstApi,
              ];
      translator.updateApiSettings(nextApis);
      expect(pre.querySelectorAll(":scope > span").length).toBeLessThanOrEqual(
        20
      );
      for (let batch = 0; batch < 4; batch++) {
        jest.runOnlyPendingTimers();
        await Promise.resolve();
      }

      if (change === "all-disabled") {
        expect(pre.textContent).toBe(source);
        expect(pre.querySelectorAll(":scope > span")).toHaveLength(0);
        expect(apiTranslate).not.toHaveBeenCalled();
      } else {
        const chunks = Array.from(pre.querySelectorAll(":scope > span"));
        expect(chunks).toHaveLength(150);
        expect(chunks.map((chunk) => chunk.textContent).join("\n")).toBe(
          source
        );
        intersectionCallback([{ target: chunks[0], isIntersecting: true }]);
        await flushAsync();
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledWith(
          expect.objectContaining({
            apiSetting: expect.objectContaining({
              apiSlug: change === "reconfigured" ? "current" : "first",
              isDisabled: false,
            }),
          })
        );
        expect(
          apiTranslate.mock.calls.some(([args]) => args.apiSetting.isDisabled)
        ).toBe(false);
      }
    }
  );

  test("only translates visible plain text chunks", async () => {
    const observed = [];
    let intersectionCallback;
    global.IntersectionObserver = class {
      constructor(callback) {
        intersectionCallback = callback;
      }

      observe(target) {
        observed.push(target);
      }

      unobserve() {}

      disconnect() {}
    };
    document.body.innerHTML = '<main id="root"><pre></pre></main>';
    document.querySelector("pre").textContent =
      "First visible chunk.\n\nSecond chunk waits for scrolling.";

    createPlainTextTranslator({}, { minLength: 0 });
    await flushAsync();

    const chunks = Array.from(document.querySelectorAll("pre > span"));
    expect(chunks).toHaveLength(2);
    expect(observed).toEqual(expect.arrayContaining(chunks));
    expect(apiTranslate).not.toHaveBeenCalled();

    intersectionCallback([{ target: chunks[0], isIntersecting: true }]);
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledTimes(1);
    expect(apiTranslate.mock.calls[0][0].text).toContain("First visible chunk");
  });

  test("keeps default mouse hover mode as inline bilingual translation", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hover</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      {
        transOpen: "false",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
        },
      }
    );
    await hoverNode(target);
    await flushAsync();

    const wrapper = document.querySelector(`.${Translator.KISS_CLASS.warpper}`);
    expect(wrapper).not.toBeNull();
    const inner = wrapper.querySelector(`.${Translator.KISS_CLASS.inner}`);
    expect(inner.textContent).toBe("Translated");
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();
  });

  test("keeps a pending translation-only hover request visible when retriggered", async () => {
    let resolveTranslation;
    apiTranslate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTranslation = resolve;
        })
    );
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hover</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      {
        transOpen: "false",
        transOnly: "true",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
        },
      }
    );

    await hoverNode(target);
    await hoverNode(target);
    resolveTranslation({ trText: "Delayed translation", isSame: false });
    await flushAsync();

    const wrapper = document.querySelector(`.${Translator.KISS_CLASS.warpper}`);
    expect(wrapper).not.toBeNull();
    expect(wrapper.isConnected).toBe(true);
    expect(
      wrapper.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
    ).toBe("Delayed translation");
    expect(target.contains(wrapper)).toBe(true);
  });

  test.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    "resolves the first nested hover once (preInit=%s, shortcut=%s)",
    async (preInit, shortcut) => {
      document.body.innerHTML =
        '<main id="root"><p>Hello <em>nested</em> hover</p></main>';
      const translator = createTranslator(
        { transOpen: "false" },
        {
          preInit,
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKey: shortcut ? ["ControlLeft"] : [],
            displayMode: "bubble",
          },
        }
      );

      await hoverNode(document.querySelector("em"));
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(shortcut ? 0 : 1);
      if (shortcut) {
        for (const type of ["keydown", "keyup"]) {
          window.dispatchEvent(
            new KeyboardEvent(type, { code: "ControlLeft", bubbles: true })
          );
        }
      }
      await flushAsync();

      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate).toHaveBeenCalledWith(
        expect.objectContaining({ text: expect.stringContaining("Hello") })
      );
      expect(translator.rule.transOpen).toBe("false");
    }
  );

  test.each(["stop", "toggle"])(
    "cancels a pending hover on %s",
    async (action) => {
      document.body.innerHTML = '<main id="root"><p>Pending hover</p></main>';
      const translator = createTranslator(
        { transOpen: "false" },
        {
          preInit: false,
          mouseHoverSetting: { useMouseHover: true, displayMode: "bubble" },
        }
      );
      document
        .querySelector("p")
        .dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
      if (action === "stop") {
        translator.stop();
      } else {
        translator.toggleMouseHover();
        translator.toggleMouseHover();
      }
      await flushAsync();
      expect(apiTranslate).not.toHaveBeenCalled();
    }
  );

  test("shows mouse hover bubble without inserting translation wrappers", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hover</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      {
        transOpen: "false",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
          bubbleStyle: "background: rgb(1, 2, 3); font-size: 18px;",
        },
      }
    );
    await hoverNode(target, 30, 40);
    await flushAsync();

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Hello hover" })
    );
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
    expect(bubble).not.toBeNull();
    expect(bubble.textContent).toBe("Translated");
    expect(bubble.getAttribute("style")).toContain("font-size: 18px");
    expect(bubble.style.position).toBe("fixed");
    expect(bubble.style.zIndex).toBe("2147483647");
  });

  test("uses the configured translation service only for hover bubbles", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Independent bubble API</p></main>';
    const target = document.getElementById("target");
    const pageApi = createApiSetting("page-api");
    const bubbleApi = createApiSetting("bubble-api");

    createTranslator(
      { transOpen: "false", apiSlug: pageApi.apiSlug },
      {
        preInit: true,
        transApis: [pageApi, bubbleApi],
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
          apiSlug: bubbleApi.apiSlug,
        },
      }
    );
    await hoverNode(target);
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({
        apiSetting: expect.objectContaining({ apiSlug: bubbleApi.apiSlug }),
      })
    );
  });

  test("follows the page rule when legacy bubble settings omit apiSlug", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Legacy bubble settings</p></main>';
    const target = document.getElementById("target");
    const pageApi = createApiSetting("page-api");

    createTranslator(
      { transOpen: "false", apiSlug: pageApi.apiSlug },
      {
        preInit: true,
        transApis: [pageApi],
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await hoverNode(target);
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({
        apiSetting: expect.objectContaining({ apiSlug: pageApi.apiSlug }),
      })
    );
  });

  test.each([
    ["missing", "missing-api", []],
    ["disabled", "disabled-api", [createApiSetting("disabled-api", true)]],
  ])(
    "falls back to the page rule for a %s bubble API",
    async (_, apiSlug, extraApis) => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Unavailable bubble API</p></main>';
      const target = document.getElementById("target");
      const pageApi = createApiSetting("page-api");

      createTranslator(
        { transOpen: "false", apiSlug: pageApi.apiSlug },
        {
          preInit: true,
          transApis: [pageApi, ...extraApis],
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKey: [],
            mouseHoverKey2: [],
            displayMode: "bubble",
            apiSlug,
          },
        }
      );
      await hoverNode(target);
      await flushAsync();

      expect(apiTranslate).toHaveBeenCalledWith(
        expect.objectContaining({
          apiSetting: expect.objectContaining({ apiSlug: pageApi.apiSlug }),
        })
      );
    }
  );

  test("ignores the bubble API in inline bilingual mode", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Inline translation</p></main>';
    const target = document.getElementById("target");
    const pageApi = createApiSetting("page-api");
    const bubbleApi = createApiSetting("bubble-api");

    createTranslator(
      { transOpen: "false", apiSlug: pageApi.apiSlug },
      {
        preInit: true,
        transApis: [pageApi, bubbleApi],
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bilingual",
          apiSlug: bubbleApi.apiSlug,
        },
      }
    );
    await hoverNode(target);
    await flushAsync();

    expect(apiTranslate).toHaveBeenCalledWith(
      expect.objectContaining({
        apiSetting: expect.objectContaining({ apiSlug: pageApi.apiSlug }),
      })
    );
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("shows the hidden original in a bubble after the configured hover delay", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hidden original</p></main>';

    const translator = createTranslator(
      {
        transOnly: "true",
        transOnlyRevert: "false",
        transOnlyRevertDelay: "0.3",
      },
      {
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await flushAsync();

    const wrapper = document.querySelector(`.${Translator.KISS_CLASS.warpper}`);
    const inner = wrapper.querySelector(`.${Translator.KISS_CLASS.inner}`);
    const translateCallCount = apiTranslate.mock.calls.length;

    await hoverNode(inner);
    jest.advanceTimersByTime(299);
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();

    jest.advanceTimersByTime(1);
    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(bubble.textContent).toBe("Hello hidden original");
    expect(apiTranslate).toHaveBeenCalledTimes(translateCallCount);
    expect(document.getElementById("target").textContent).not.toContain(
      "Hello hidden original"
    );

    translator.updateRule({ transOnly: "false" });
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();
  });

  test.each(["false", "true"])(
    "keeps the inline original while the pointer stays on the restored text (wrapOriginal=%s)",
    async (wrapOriginal) => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Hello inline original</p></main>';
      createTranslator({
        transOnly: "true",
        transOnlyRevert: "true",
        transOnlyRevertDelay: "0.3",
        wrapOriginal,
      });
      await flushAsync();

      const target = document.getElementById("target");
      const wrapper = document.querySelector(
        `.${Translator.KISS_CLASS.warpper}`
      );
      const inner = wrapper.querySelector(`.${Translator.KISS_CLASS.inner}`);
      const isOriginalHidden = () => {
        if (wrapOriginal === "true") {
          const orig = target.querySelector(
            `.${Translator.KISS_CLASS.original}`
          );
          return orig?.getAttribute("data-kiss-hidden") === "true";
        }
        return !target.textContent.includes("Hello inline original");
      };
      expect(isOriginalHidden()).toBe(true);

      inner.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      jest.advanceTimersByTime(300);
      expect(isOriginalHidden()).toBe(false);
      expect(target.textContent).toContain("Hello inline original");

      // The translation is now hidden, so the browser reports the pointer moving
      // onto whatever element holds the restored text.
      const restored =
        wrapOriginal === "true"
          ? target.querySelector(`.${Translator.KISS_CLASS.original}`)
          : target;
      expect(restored).not.toBeNull();
      inner.dispatchEvent(
        new MouseEvent("mouseout", { bubbles: true, relatedTarget: restored })
      );
      restored.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      expect(isOriginalHidden()).toBe(false);
      expect(target.textContent).toContain("Hello inline original");

      restored.dispatchEvent(
        new MouseEvent("mouseout", {
          bubbles: true,
          relatedTarget: document.body,
        })
      );
      expect(isOriginalHidden()).toBe(true);
    }
  );

  test("shows the hidden original immediately when the hover shortcut is used", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Hello shortcut original</p></main>';

    createTranslator(
      {
        transOnly: "true",
        transOnlyRevert: "true",
        transOnlyRevertDelay: "10",
      },
      {
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: ["ControlLeft"],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await flushAsync();

    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
    const translateCallCount = apiTranslate.mock.calls.length;
    await hoverNode(inner);

    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "ControlLeft", bubbles: true })
    );
    window.dispatchEvent(
      new KeyboardEvent("keyup", { code: "ControlLeft", bubbles: true })
    );

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(bubble.textContent).toBe("Hello shortcut original");
    expect(apiTranslate).toHaveBeenCalledTimes(translateCallCount);
  });

  test("shows the original after translation-only mode is enabled dynamically", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Original hidden after control panel toggle</p></main>';

    const translator = createTranslator(
      {
        transOnly: "false",
        transOnlyRevert: "false",
        transOnlyRevertDelay: "0",
      },
      {
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await flushAsync();

    translator.updateRule({ transOnly: "true" });
    await flushAsync();

    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
    const translateCallCount = apiTranslate.mock.calls.length;
    await hoverNode(inner);
    jest.advanceTimersByTime(1);

    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
        .textContent
    ).toBe("Original hidden after control panel toggle");
    expect(apiTranslate).toHaveBeenCalledTimes(translateCallCount);
  });

  test("cancels a pending original bubble after leaving the translation", async () => {
    document.body.innerHTML =
      '<main id="root"><p>Original bubble should be cancelled</p></main>';

    createTranslator(
      {
        transOnly: "true",
        transOnlyRevert: "true",
        transOnlyRevertDelay: "0.5",
      },
      {
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await flushAsync();

    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
    await hoverNode(inner);
    await hoverNode(document.body);
    jest.advanceTimersByTime(1000);

    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();
  });

  test("shows rich original text only for the latest hovered translation", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p>First <strong>rich</strong> original</p>
        <p>Second <em>latest</em> original</p>
      </main>
    `;

    createTranslator(
      {
        transOnly: "true",
        transOnlyRevert: "true",
        transOnlyRevertDelay: "0.5",
      },
      {
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await flushAsync();

    const inners = document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`);
    expect(inners).toHaveLength(2);

    await hoverNode(inners[0]);
    jest.advanceTimersByTime(200);
    await hoverNode(inners[1]);
    jest.advanceTimersByTime(499);
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();

    jest.advanceTimersByTime(1);
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
        .textContent
    ).toBe("Second latest original");
  });

  test("keeps forced bubble positioning when custom CSS misses trailing semicolon", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hover</p></main>';

    createTranslator(
      {
        transOpen: "false",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
          bubbleStyle: "background: red",
        },
      }
    );
    await hoverNode(document.getElementById("target"));
    await flushAsync();

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(bubble.style.background).toBe("red");
    expect(bubble.style.position).toBe("fixed");
    expect(bubble.style.zIndex).toBe("2147483647");
  });

  test("repositions an existing mouse hover bubble on raw mousemove", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hover</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      {
        transOpen: "false",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await hoverNode(target, 10, 20);
    await flushAsync();

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    const initialLeft = bubble.style.left;
    const initialTop = bubble.style.top;

    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        clientX: 80,
        clientY: 90,
      })
    );

    expect(bubble.style.left).not.toBe(initialLeft);
    expect(bubble.style.top).not.toBe(initialTop);
  });

  test("uses the shared loading icon and default blue style for mouse hover bubble", async () => {
    apiTranslate.mockImplementationOnce(() => new Promise(() => {}));
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hover</p></main>';

    createTranslator(
      {
        transOpen: "false",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );
    await hoverNode(document.getElementById("target"));

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(bubble.dataset.state).toBe("loading");
    expect(bubble.querySelector("svg")).not.toBeNull();
    expect(bubble.getAttribute("style")).toContain(
      "background: rgb(25, 118, 210)"
    );
  });

  test("ignores stale mouse hover bubble translation results", async () => {
    let resolveFirst;
    apiTranslate
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce({ trText: "Second translation", isSame: false });
    document.body.innerHTML = `
      <main id="root">
        <p id="first">First hover</p>
        <p id="second">Second hover</p>
      </main>
    `;

    createTranslator(
      {
        transOpen: "false",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );

    await hoverNode(document.getElementById("first"));
    await hoverNode(document.getElementById("second"));
    await flushAsync();
    resolveFirst({ trText: "First translation", isSame: false });
    await Promise.resolve();
    await Promise.resolve();

    const bubble = document.querySelector(
      `.${Translator.KISS_CLASS.hoverBubble}`
    );
    expect(bubble.textContent).toBe("Second translation");
  });

  test("injects inline <style> when CSSStyleSheet constructor is unavailable", async () => {
    global.CSSStyleSheet = class {
      constructor() {
        throw new Error("CSSStyleSheet not available");
      }
    };

    document.body.innerHTML =
      '<main id="root"><section id="host">Content</section></main>';
    const host = document.getElementById("host");
    const shadowRoot = host.attachShadow({ mode: "open" });
    Object.defineProperty(shadowRoot, "adoptedStyleSheets", {
      configurable: true,
      writable: true,
      value: [],
    });
    shadowRoot.innerHTML = "<p>Shadow content</p>";

    createTranslator({ scanAll: "true" });
    await flushAsync();

    const style = shadowRoot.querySelector("style");
    expect(style).not.toBeNull();
    expect(style.id).toBe("kiss-translator-fallback-style");
    expect(style.textContent.length).toBeGreaterThan(0);
    expect(shadowRoot.querySelectorAll("style")).toHaveLength(1);
  });

  test("falls back to inline <style> when adoptedStyleSheets setter throws", async () => {
    document.body.innerHTML =
      '<main id="root"><section id="host">Content</section></main>';
    const host = document.getElementById("host");
    const shadowRoot = host.attachShadow({ mode: "open" });
    Object.defineProperty(shadowRoot, "adoptedStyleSheets", {
      configurable: true,
      get: () => [],
      set: () => {
        throw new Error("adoptedStyleSheets not allowed");
      },
    });
    shadowRoot.innerHTML = "<p>Shadow content</p>";

    createTranslator({ scanAll: "true" });
    await flushAsync();

    const style = shadowRoot.querySelector("style");
    expect(style).not.toBeNull();
    expect(style.id).toBe("kiss-translator-fallback-style");
    expect(style.textContent.length).toBeGreaterThan(0);
    expect(shadowRoot.querySelectorAll("style")).toHaveLength(1);
  });

  test("removes mouse hover bubble when mouse hover is disabled", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello hover</p></main>';
    const target = document.getElementById("target");
    const translator = createTranslator(
      {
        transOpen: "false",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          displayMode: "bubble",
        },
      }
    );

    await hoverNode(target);
    await flushAsync();
    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).not.toBeNull();

    translator.toggleMouseHover();

    expect(
      document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
    ).toBeNull();
  });

  test("wraps original nodes with a reusable text style and unwraps on disable", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="target">Text <em id="emphasis">emphasis</em> tail</p>
      </main>
    `;
    const target = document.getElementById("target");
    const emphasis = document.getElementById("emphasis");
    const translator = createTranslator(
      {
        wrapOriginal: "true",
        originalTextStyle: "original_custom",
        autoScan: "false",
        selector: "#target",
      },
      {
        minLength: 0,
        customStyles: [
          {
            styleSlug: "original_custom",
            styleName: "Original Custom",
            styleCode: "background: yellow;",
          },
        ],
      }
    );
    await flushAsync();

    const original = target.querySelector(
      `:scope > .${Translator.KISS_CLASS.original}`
    );
    expect(original).not.toBeNull();
    expect(original.classList.length).toBeGreaterThan(1);
    expect(original.querySelector("#emphasis")).toBe(emphasis);
    expect(
      target.querySelectorAll(`.${Translator.KISS_CLASS.original}`)
    ).toHaveLength(1);

    translator.disable();

    expect(
      target.querySelector(`.${Translator.KISS_CLASS.original}`)
    ).toBeNull();
    expect(target.querySelector("#emphasis")).toBe(emphasis);
    expect(target.textContent).toContain("Text emphasis tail");
    expect(
      target.querySelector(`.${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
  });

  test("updates original wrapping and style without translating again", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hello original</p></main>';
    const target = document.getElementById("target");
    const translator = createTranslator(
      { wrapOriginal: "false" },
      {
        minLength: 0,
        customStyles: [
          {
            styleSlug: "original_one",
            styleName: "Original One",
            styleCode: "color: red;",
          },
          {
            styleSlug: "original_two",
            styleName: "Original Two",
            styleCode: "color: blue;",
          },
        ],
      }
    );
    await flushAsync();
    const requestCount = apiTranslate.mock.calls.length;

    translator.updateRule({
      wrapOriginal: "true",
      originalTextStyle: "original_one",
    });
    await flushAsync();

    let original = target.querySelector(
      `:scope > .${Translator.KISS_CLASS.original}`
    );
    expect(original).not.toBeNull();
    const firstStyleClass = Array.from(original.classList).find(
      (className) => className !== Translator.KISS_CLASS.original
    );
    expect(apiTranslate).toHaveBeenCalledTimes(requestCount);

    translator.updateRule({ originalTextStyle: "original_two" });
    await flushAsync();

    original = target.querySelector(
      `:scope > .${Translator.KISS_CLASS.original}`
    );
    expect(original.classList.contains(firstStyleClass)).toBe(false);
    expect(apiTranslate).toHaveBeenCalledTimes(requestCount);

    translator.updateRule({ transOrder: "translation-first" });
    await flushAsync();
    expect(target.firstElementChild.classList).toContain(
      Translator.KISS_CLASS.warpper
    );
    expect(target.lastElementChild).toBe(original);

    translator.updateRule({ wrapOriginal: "false" });
    await flushAsync();
    expect(
      target.querySelector(`.${Translator.KISS_CLASS.original}`)
    ).toBeNull();
    expect(apiTranslate).toHaveBeenCalledTimes(requestCount);
  });

  test("toggles a wrapped original in place through translation-only mode and cleans it up", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hidden original</p></main>';
    const target = document.getElementById("target");
    const translator = createTranslator({
      wrapOriginal: "true",
      originalTextStyle: "style_none",
      transOnly: "true",
      transOrder: "translation-first",
    });
    await flushAsync();

    const translation = target.querySelector(
      `.${Translator.KISS_CLASS.warpper}`
    );
    expect(
      translation.querySelector(`template.${Translator.KISS_CLASS.backup}`)
    ).toBeNull();
    const wrappedOriginal = target.querySelector(
      `.${Translator.KISS_CLASS.original}`
    );
    expect(wrappedOriginal).not.toBeNull();
    expect(wrappedOriginal.getAttribute("data-kiss-hidden")).toBe("true");

    const requestCount = apiTranslate.mock.calls.length;
    translator.updateRule({ wrapOriginal: "false" });
    await flushAsync();
    expect(
      target.querySelector(`.${Translator.KISS_CLASS.original}`)
    ).toBeNull();
    expect(target.textContent).not.toContain("Hidden original");
    expect(apiTranslate).toHaveBeenCalledTimes(requestCount);

    translator.updateRule({
      wrapOriginal: "true",
      originalTextStyle: "blockquote",
    });
    await flushAsync();
    expect(
      target
        .querySelector(`.${Translator.KISS_CLASS.original}`)
        ?.getAttribute("data-kiss-hidden")
    ).toBe("true");
    expect(apiTranslate).toHaveBeenCalledTimes(requestCount);

    translator.updateRule({ transOnly: "false" });
    await flushAsync();
    expect(target.lastElementChild.classList).toContain(
      Translator.KISS_CLASS.original
    );
    expect(target.lastElementChild.hasAttribute("data-kiss-hidden")).toBe(
      false
    );

    translator.updateRule({ transOnly: "true" });
    await flushAsync();
    expect(
      target
        .querySelector(`.${Translator.KISS_CLASS.original}`)
        ?.getAttribute("data-kiss-hidden")
    ).toBe("true");

    translator.disable();
    expect(target.textContent).toBe("Hidden original");
    expect(
      target.querySelector(`.${Translator.KISS_CLASS.original}`)
    ).toBeNull();
  });

  test("does not wrap original nodes when translation produces no result", async () => {
    apiTranslate.mockResolvedValueOnce({ trText: "", isSame: false });
    document.body.innerHTML =
      '<main id="root"><p id="target">Untranslated original</p></main>';

    createTranslator({ wrapOriginal: "true" });
    await flushAsync();

    const target = document.getElementById("target");
    expect(
      target.querySelector(`.${Translator.KISS_CLASS.original}`)
    ).toBeNull();
    expect(
      target.querySelector(`.${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
    expect(target.textContent).toBe("Untranslated original");
  });

  test("rescans changed wrapped content without nesting original wrappers", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Initial original</p></main>';
    const translator = createTranslator(
      { wrapOriginal: "true" },
      { minLength: 0 }
    );
    await flushAsync();

    const target = document.getElementById("target");
    const original = target.querySelector(`.${Translator.KISS_CLASS.original}`);
    const requestCount = apiTranslate.mock.calls.length;
    original.firstChild.nodeValue = "Changed original";

    translator.rescan();
    await flushAsync();

    expect(apiTranslate.mock.calls.length).toBeGreaterThan(requestCount);
    expect(
      target.querySelectorAll(`.${Translator.KISS_CLASS.original}`)
    ).toHaveLength(1);
    expect(
      target.querySelector(`.${Translator.KISS_CLASS.original}`).textContent
    ).toBe("Changed original");
  });

  test("holds the left mouse button to translate the whole text block and restore on second hold", async () => {
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="first">First paragraph</p>
          <p id="second">Second paragraph</p>
        </section>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);
    expect(document.getElementById("first").textContent).toContain(
      "First paragraph"
    );
    expect(document.getElementById("second").textContent).toContain(
      "Second paragraph"
    );

    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    // 再次按住左键：整块区域一起还原
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("drops stale whole-area results after a second hold restores pending translations", async () => {
    const resolvers = [];
    apiTranslate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="first">First paragraph</p>
          <p id="second">Second paragraph</p>
        </section>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false", wrapOriginal: "true" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    // 两个段落的请求仍在途：loading 容器已插入
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);
    expect(resolvers).toHaveLength(2);

    // 第二次按住：整块还原，loading 容器被移除，但请求尚未完成
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 在途请求此刻才完成：过期结果必须被丢弃，
    // 不得再把已还原的原文包裹进 .original 容器或插入译文
    resolvers.forEach((resolve) =>
      resolve({ trText: "Translated", isSame: false })
    );
    await Promise.resolve();
    await Promise.resolve();
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.original}`)
    ).toHaveLength(0);
    expect(document.getElementById("first").textContent).toBe(
      "First paragraph"
    );
    expect(document.getElementById("second").textContent).toBe(
      "Second paragraph"
    );
  });

  test("keeps restored original text visible when a pending transOnly whole-area request finishes", async () => {
    const resolvers = [];
    apiTranslate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="first">First paragraph</p>
          <p id="second">Second paragraph</p>
        </section>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false", transOnly: "true" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);

    // 第二次按住还原后，在途的仅译文请求完成：
    // 不得把已还原的原文搬走（#removeOriginal 会移动原文节点导致原文消失）
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
    expect(document.getElementById("first").textContent).toBe(
      "First paragraph"
    );

    resolvers.forEach((resolve) =>
      resolve({ trText: "Translated", isSame: false })
    );
    await Promise.resolve();
    await Promise.resolve();
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
    expect(document.getElementById("first").isConnected).toBe(true);
    expect(document.getElementById("first").textContent).toBe(
      "First paragraph"
    );
    expect(document.getElementById("second").textContent).toBe(
      "Second paragraph"
    );
  });

  test("ignores stale failed whole-area requests after restore without touching a new translation", async () => {
    const resolvers = [];
    apiTranslate.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          resolvers.push({ resolve, reject });
        })
    );
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="first">First paragraph</p>
          <p id="second">Second paragraph</p>
        </section>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    const hold = () => {
      first.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(first, 20, 20);
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);
    expect(resolvers).toHaveLength(2);

    // 第二次按住：还原，移除两个 loading 容器
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 第三次按住：发起新一轮翻译
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);
    expect(resolvers).toHaveLength(4);

    // 旧请求此刻才失败：过期失败结果必须被丢弃，
    // 不得在宿主的新译文容器里渲染重试按钮或清空其内容
    resolvers[0].reject(new Error("network error"));
    resolvers[1].reject(new Error("network error"));
    await Promise.resolve();
    await Promise.resolve();
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.retry}`)
    ).toHaveLength(0);

    // 新一轮请求正常完成，译文与原文都完好
    resolvers[2].resolve({ trText: "Translated", isSame: false });
    resolvers[3].resolve({ trText: "Translated", isSame: false });
    await Promise.resolve();
    await Promise.resolve();
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`)
    ).toHaveLength(2);
    expect(document.getElementById("first").textContent).toContain(
      "First paragraph"
    );
    expect(document.getElementById("second").textContent).toContain(
      "Second paragraph"
    );
  });

  test("expands hold translation to the whole area when paragraphs are nested in wrappers", async () => {
    document.body.innerHTML = `
      <main id="root">
        <div id="area">
          <div class="para"><p id="first">Alpha paragraph</p></div>
          <div class="para"><p id="second">Beta paragraph</p></div>
          <div class="para"><p id="third">Gamma paragraph</p></div>
        </div>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    const translated = [
      ...document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`),
    ].map((node) => node.textContent);
    expect(translated).toHaveLength(3);
    expect(translated).toEqual(["Translated", "Translated", "Translated"]);
  });

  test("cancels hold translation when the mouse moves to select text", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Selectable text</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        button: 0,
        clientX: 40,
        clientY: 25,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("falls back to the default hold delay when mouseHoverHoldDelay is 0", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hold target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 0,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );

    // 0 应回退到默认 800ms：未到 800ms 前不触发
    // 注意不能在此处调用 flushAsync（其 runOnlyPendingTimers 会无视剩余时间
    // 提前执行挂起的定时器），直接用真实时钟推进断言。
    jest.advanceTimersByTime(700);
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 达到默认 800ms 时触发
    jest.advanceTimersByTime(100);
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(1);

    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
  });

  test("cancels pending hold translation on pointercancel and contextmenu", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hold target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    await hoverNode(target, 20, 20);

    // pointercancel（触摸手势被浏览器接管）取消按住
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    document.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    jest.advanceTimersByTime(400);
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // contextmenu（右键/移动端长按菜单）取消按住
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    document.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    jest.advanceTimersByTime(400);
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("translates on a long right-button press in right-button mode", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("ignores left-button presses in right-button mode", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(500);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("keeps the native menu for a short right click", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 未到按住延迟就松开：属于普通单击右键
    jest.advanceTimersByTime(100);
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);

    expect(menu.defaultPrevented).toBe(false);
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("suppresses the native menu after a successful right-button hold", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);

    expect(menu.defaultPrevented).toBe(true);
    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("keeps the native menu when context-menu suppression is disabled", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverSuppressContextMenu: false,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);

    expect(menu.defaultPrevented).toBe(false);
    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("keeps tracking the right-button hold when the menu fires while pressing", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 模拟在按下瞬间就触发 contextmenu 的平台：菜单被屏蔽且按住继续跟踪
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);

    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("does not suppress a later left click in right-button mode", async () => {
    document.body.innerHTML =
      '<main id="root"><a id="link" href="#">Link text</a></main>';
    const link = document.getElementById("link");
    document.elementFromPoint = () => link;

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverPreventClick: true,
        },
      }
    );

    await hoverNode(link, 20, 20);
    link.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );
    document.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
      })
    );

    // 右键模式不使用“阻止点击跳转”，随后的左键点击不应被拦截
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    link.dispatchEvent(click);

    expect(
      document.querySelector(`#link .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
    expect(click.defaultPrevented).toBe(false);
  });

  test("suppresses the native menu by default when the setting key is missing", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          // 旧版本升级上来的设置没有 mouseHoverSuppressContextMenu 键：
          // 默认值应为开启，与设置界面的开关显示保持一致
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);

    expect(menu.defaultPrevented).toBe(true);
    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("keeps the native menu for a right press inside a shadow DOM input", async () => {
    document.body.innerHTML = '<main id="root"><div id="host"></div></main>';
    const host = document.getElementById("host");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = '<input id="field" value="shadow field" />';
    const field = shadow.getElementById("field");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    // 事件从 Shadow DOM 内派发时，document 上看到的目标是宿主元素，
    // 因此必须用 composedPath 识别出真正的输入框
    field.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        composed: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(400);
    await flushAsync();
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      composed: true,
      cancelable: true,
      button: 2,
    });
    field.dispatchEvent(menu);

    expect(menu.defaultPrevented).toBe(false);
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("drops the pending right-button hold when the native menu is allowed", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverSuppressContextMenu: false,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 模拟在按下瞬间弹出原生菜单的平台（macOS/Linux）：菜单接管这次右键，
    // 且此后不会再派发 mouseup，因此不能继续按住触发翻译
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);

    jest.advanceTimersByTime(400);
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("ends the hold when the trigger button changes during the press", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    const translator = createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 按住期间设置被改成左键模式（设置界面/同步写入后内容脚本实时生效）：
    // 松开右键仍应结束本次按住，不能再触发翻译
    translator.setting.mouseHoverSetting.mouseHoverHoldButton = "left";
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );

    jest.advanceTimersByTime(400);
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("keeps a later right-button menu suppressed when an earlier fallback cleanup is pending", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="a">First target</p><p id="b">Second target</p></main>';
    const first = document.getElementById("a");
    const second = document.getElementById("b");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    // 第一次按住：翻译成功后松开，但先不派发 contextmenu
    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );

    // 500ms 兜底清理尚未触发时开始第二次按住并翻译成功
    jest.advanceTimersByTime(50);
    await hoverNode(second, 20, 20);
    second.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    jest.advanceTimersByTime(400);
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );

    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    second.dispatchEvent(menu);

    // 过期的兜底清理不得清掉第二次按住设置的屏蔽标记
    expect(menu.defaultPrevented).toBe(true);
    expect(
      document.querySelector(`#b .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("keeps the translation on a press-time-menu platform without a mouseup", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 模拟 macOS/Linux“按下瞬间就弹菜单”：此时屏蔽菜单，按住继续跟踪
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);

    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();

    // 该平台之后可能不派发 mouseup：随后的 buttons=0 移动属于已知平台行为，
    // 不能被当成“浏览器手势接管”而把刚生成的译文撤回
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("reverts the right-button hold translation when the browser takes over the press", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverHoldRevertOnGesture: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 触发前指针已经在移动（4px，仍在取消阈值内）= 本意是拖拽/手势
    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 2,
        button: 2,
        clientX: 24,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();

    // 浏览器（如 Edge 内置鼠标手势）接管了这次按住：没有 mouseup，
    // 页面只能在随后的 mousemove 里通过 buttons 得知按键其实已经松开
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
  });

  test("keeps the translation when the pointer only moves after the hold triggered", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverHoldRevertOnGesture: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 按住不动直到触发：这才是“按住翻译”的本意
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();

    // 看到译文之后才小幅移动，Edge 手势顺手接管了这次松开事件：
    // 不属于“本意是拖拽/手势”，必须保留译文
    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 2,
        button: 2,
        clientX: 24,
        clientY: 20,
      })
    );
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 27,
        clientY: 20,
      })
    );
    await flushAsync();

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test.each([false, undefined])(
    "keeps the translation when the gesture revert is not enabled (%s)",
    async (revertOnGesture) => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Right button target</p></main>';
      const target = document.getElementById("target");

      createTranslator(
        { transOpen: "false" },
        {
          preInit: true,
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKey: [],
            mouseHoverKey2: [],
            mouseHoverKeyHold: true,
            mouseHoverKey2Hold: false,
            mouseHoverHoldButton: "right",
            mouseHoverHoldDelay: 300,
            mouseHoverTransMode: "paragraph",
            // undefined = 未配置（默认关闭），false = 显式关闭
            mouseHoverHoldRevertOnGesture: revertOnGesture,
          },
        }
      );

      await hoverNode(target, 20, 20);
      target.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 2,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      await flushAsync();
      document.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          buttons: 0,
          clientX: 80,
          clientY: 80,
        })
      );
      await flushAsync();

      expect(
        document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
      ).not.toBeNull();
    }
  );

  test("does not revert while the right button is still reported as held", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          // 显式开启，否则默认关闭时这个防护性测试会空转
          mouseHoverHoldRevertOnGesture: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    // 右键仍按下时的移动不应撤回译文（也不能误判成手势接管）
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 2,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("does not revert a left-button hold when a move reports no buttons", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Left button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          // 显式开启，确保测的是“左键模式不参与接管撤回”而不是默认值
          mouseHoverHoldRevertOnGesture: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("puts the translation back when the taken-over hold had restored it", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverHoldRevertOnGesture: true,
        },
      }
    );

    const pressRight = () =>
      target.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 2,
          clientX: 20,
          clientY: 20,
        })
      );
    const wrapper = () =>
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`);

    // 第一次按住：翻译
    await hoverNode(target, 20, 20);
    pressRight();
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(wrapper()).not.toBeNull();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );

    // 第二次按住：还原（本次按住的改动是把译文移除）
    pressRight();
    // 触发前的移动 = 本意是拖拽/手势，被接管时才需要撤回
    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 2,
        button: 2,
        clientX: 24,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(wrapper()).toBeNull();

    // 被浏览器手势接管：撤回 = 把译文放回去
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(wrapper()).not.toBeNull();
  });

  test("reverts the hold translation of the default area mode when taken over", async () => {
    document.body.innerHTML =
      '<main id="root"><article><p id="target">Right button target</p></article></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverSuppressContextMenu: true,
          mouseHoverHoldRevertOnGesture: true,
          // 不设置 mouseHoverTransMode：使用默认的“整篇文章/区域”模式
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    // 触发前已移动 = 本意是拖拽/手势
    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 2,
        button: 2,
        clientX: 24,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`).length
    ).toBeGreaterThan(0);

    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("restores the translation after a takeover when the source language is auto", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      {
        transOpen: "false",
        // 默认规则即 auto：语言检测会让异步任务在 await 之后检查代次
        fromLang: "auto",
      },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverHoldRevertOnGesture: true,
        },
      }
    );

    const pressRight = () =>
      target.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 2,
          clientX: 20,
          clientY: 20,
        })
      );
    const wrapper = () =>
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`);

    // 第一次按住：翻译
    await hoverNode(target, 20, 20);
    pressRight();
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(wrapper()).not.toBeNull();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );

    // 第二次按住：还原，随后被浏览器接管 → 撤回应把译文放回来
    pressRight();
    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 2,
        button: 2,
        clientX: 24,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(wrapper()).toBeNull();

    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(wrapper()).not.toBeNull();
  });

  test("does not suppress the menu when the hold cannot translate the target", async () => {
    // 单字符非字母数字文本命中 #isInvalidText，不会产生译文。
    // 用链接而不是按钮：button 在默认忽略选择器里，会绕过 atomic 分支。
    document.body.innerHTML =
      '<main id="root"><a id="target" href="#">&times;</a></main>';
    const target = document.getElementById("target");
    // 让目标解析确定命中链接（atomic 分支），否则会落到容器路径而测不到守卫
    document.elementFromPoint = () => target;

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 2 })
    );
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    target.dispatchEvent(menu);

    // 没有译文就不该吞掉原生菜单
    expect(menu.defaultPrevented).toBe(false);
  });

  test("does not suppress the input context menu after a lost mouseup", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Right button target</p><input id="field" /></main>';
    const target = document.getElementById("target");
    const field = document.getElementById("field");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverSuppressContextMenu: true,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    // 翻译成功但不派发 mouseup（模拟松开事件丢失）
    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();

    // 下一次按下落在输入框内：必须清掉上一轮残留的屏蔽标记
    field.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 2,
        clientX: 30,
        clientY: 30,
      })
    );
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    field.dispatchEvent(menu);

    expect(menu.defaultPrevented).toBe(false);
  });

  test("keeps tracking a left-button hold when a synthetic move reports no buttons", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Left button target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    // 页面自绘的合成 mousemove：buttons 缺省为 0，但位移仅 3px
    target.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, clientX: 23, clientY: 20 })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("restores the paragraph when a translated child keeps a wrapper", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Paragraph text <a id="link" href="#">link text</a> tail</p></main>';
    const target = document.getElementById("target");
    const link = document.getElementById("link");
    // Supply the actual hit target instead of relying on empty computed styles
    // in jsdom to classify a normal inline link as a block.
    document.elementFromPoint = () => link;

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldButton: "right",
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
          mouseHoverHoldRevertOnGesture: true,
        },
      }
    );

    const pressRightOn = (node) =>
      node.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 2,
          clientX: 20,
          clientY: 20,
        })
      );
    const releaseRight = () =>
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 2 })
      );
    const directWrapper = (node) =>
      node.querySelector(`:scope > .${Translator.KISS_CLASS.warpper}`);

    // 先单独翻译链接：它会在段落内部留下一个译文容器
    await hoverNode(link, 20, 20);
    pressRightOn(link);
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(directWrapper(link)).not.toBeNull();
    releaseRight();

    // 再翻译段落
    document.elementFromPoint = () => target;
    await hoverNode(target, 20, 20);
    pressRightOn(target);
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(directWrapper(target)).not.toBeNull();
    releaseRight();

    // 第三次按住：还原段落（链接的译文仍在，会被误当成“段落已翻译”）
    pressRightOn(target);
    target.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 2,
        button: 2,
        clientX: 24,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    expect(directWrapper(target)).toBeNull();

    // 被浏览器接管 → 撤回应把段落译文放回来（而不是空操作）
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        buttons: 0,
        clientX: 80,
        clientY: 80,
      })
    );
    await flushAsync();

    expect(directWrapper(target)).not.toBeNull();
  });

  test("does not register hold handlers on touch-only devices", async () => {
    window.matchMedia.mockImplementation((query) => ({
      matches: query !== "(any-hover: hover)",
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
    document.body.innerHTML =
      '<main id="root"><p id="target">Hold target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(500);
    await flushAsync();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("registers hold handlers on hybrid touch devices with a hover-capable secondary input", async () => {
    window.matchMedia.mockImplementation((query) => ({
      matches: query !== "(hover: hover)",
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
    document.body.innerHTML =
      '<main id="root"><p id="target">Hold target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(target, 20, 20);
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("uses the element under the cursor instead of a stale hovered node", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="old">Old paragraph</p></main>';
    const oldNode = document.getElementById("old");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(oldNode, 20, 20);

    // 光标下的 DOM 被动态替换，新元素尚未被扫描登记
    const newP = document.createElement("p");
    newP.id = "new";
    newP.textContent = "New paragraph";
    document.getElementById("root").appendChild(newP);
    document.elementFromPoint = () => newP;

    newP.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#new .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#old .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
  });

  test("falls back to the mousedown target when no hover coordinates exist", async () => {
    document.body.innerHTML =
      '<main id="root"><p id="target">Hold target</p></main>';
    const target = document.getElementById("target");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    // 页面加载后光标未移动，直接长按：没有 hover 坐标可供定位
    target.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#target .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("does not suppress click when the held link is excluded by rules", async () => {
    document.body.innerHTML =
      '<main id="root"><a id="link" href="#">darkwalker1212:feat/MouseHold</a></main>';
    const link = document.getElementById("link");
    document.elementFromPoint = () => link;

    createTranslator(
      { transOpen: "false", rootsSelector: "body", ignoreSelector: "#link" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
          mouseHoverPreventClick: true,
        },
      }
    );

    await hoverNode(link, 20, 20);
    link.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    link.dispatchEvent(click);

    // 被规则排除的目标没有被翻译，也不应吞掉点击
    expect(click.defaultPrevented).toBe(false);
    expect(
      document.querySelector(`#link .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
  });

  test("does not send queued whole-area requests after the container is restored", async () => {
    const resolvers = [];
    apiTranslate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    const drain = async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
      jest.advanceTimersByTime(16);
      for (let i = 0; i < 8; i++) await Promise.resolve();
    };
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          ${[1, 2, 3, 4, 5, 6]
            .map((i) => `<p id="p${i}">Paragraph ${i}</p>`)
            .join("")}
        </section>
      </main>
    `;
    const first = document.getElementById("p1");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    const hold = () => {
      first.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(first, 20, 20);
    hold();
    await drain();
    expect(resolvers).toHaveLength(5); // 并发上限 5，第 6 个单元在排队

    // 第二次按住：还原，移除所有 loading 容器（包括排队中单元的容器）
    hold();
    await drain();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 完成全部在途请求：排队任务被唤醒后必须放弃，不得再调用翻译接口
    for (let i = 0; i < 5; i++) {
      resolvers[i]({ trText: "Translated", isSame: false });
    }
    await drain();
    await drain();

    expect(resolvers).toHaveLength(5);
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("does not send requests when the area is restored during language detection", async () => {
    const detectResolvers = [];
    tryDetectLang.mockImplementation(
      () =>
        new Promise((resolve) => {
          detectResolvers.push(resolve);
        })
    );
    const apiResolvers = [];
    apiTranslate.mockImplementation(
      () =>
        new Promise((resolve) => {
          apiResolvers.push(resolve);
        })
    );
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="p1">First paragraph</p>
          <p id="p2">Second paragraph</p>
        </section>
      </main>
    `;
    const first = document.getElementById("p1");

    createTranslator(
      { transOpen: "false", fromLang: "auto" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    const hold = () => {
      first.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(first, 20, 20);
    hold();
    await flushAsync();
    expect(detectResolvers).toHaveLength(2); // 两个单元都停在语言检测
    expect(apiResolvers).toHaveLength(0);

    // 语言检测完成前第二次按住：还原区域
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 检测此刻才完成：过期任务必须被废弃，不得创建容器或发起请求
    detectResolvers.forEach((resolve) => resolve("en"));
    await flushAsync();
    await flushAsync();

    expect(apiResolvers).toHaveLength(0);
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);
  });

  test("clears a stale paragraph hold state after restore during language detection", async () => {
    const detectResolvers = [];
    tryDetectLang.mockImplementation(
      () =>
        new Promise((resolve) => {
          detectResolvers.push(resolve);
        })
    );
    document.body.innerHTML = `
      <main id="root">
        <p id="p1">First paragraph</p>
      </main>
    `;
    const first = document.getElementById("p1");

    createTranslator(
      { transOpen: "false", fromLang: "auto" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    const hold = () => {
      first.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(first, 20, 20);
    hold();
    await flushAsync();
    expect(detectResolvers).toHaveLength(1);

    // 语言检测完成前第二次按住：还原当前段
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    detectResolvers[0]("en");
    await flushAsync();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 过期任务必须回滚 processed 标记，后续按住仍可再次翻译当前段
    tryDetectLang.mockResolvedValue("en");
    hold();
    await flushAsync();
    await flushAsync();
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("applies a tightened target selector to cached whole-area units", async () => {
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="p1">Paragraph 1</p>
          <p id="p2">Paragraph 2</p>
        </section>
      </main>
    `;
    const second = document.getElementById("p2");

    const translator = createTranslator(
      { transOpen: "false", autoScan: "false", selector: "#p1, #p2" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    const hold = () => {
      second.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(second, 20, 20);
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);

    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 收紧目标选择器：缓存中的 p1 必须在用时被完整规则校验剔除
    translator.updateRule({ selector: "#p2" });
    await flushAsync();

    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(1);
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
    expect(
      document.querySelector(`#p2 .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("holds to translate a paragraph inside an open shadow root", async () => {
    document.body.innerHTML =
      '<main id="root"><section id="host"></section></main>';
    const host = document.getElementById("host");
    const shadowRoot = host.attachShadow({ mode: "open" });
    Object.defineProperty(shadowRoot, "adoptedStyleSheets", {
      configurable: true,
      writable: true,
      value: [],
    });
    shadowRoot.innerHTML = '<p id="sp">Shadow paragraph</p>';
    const sp = shadowRoot.getElementById("sp");
    // Shadow DOM 命中时 elementFromPoint 只返回宿主元素
    document.elementFromPoint = () => host;

    createTranslator(
      { transOpen: "false", scanAll: "true" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await flushAsync();

    sp.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        composed: true,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(100);
    await flushAsync();

    sp.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        composed: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      sp.querySelector(`.${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("caps concurrent hold-triggered whole-area requests and drains the queue", async () => {
    const resolvers = [];
    apiTranslate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    const drain = async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
      jest.advanceTimersByTime(16);
      for (let i = 0; i < 8; i++) await Promise.resolve();
    };
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          ${[1, 2, 3, 4, 5, 6, 7]
            .map((i) => `<p id="p${i}">Paragraph ${i}</p>`)
            .join("")}
        </section>
      </main>
    `;
    const first = document.getElementById("p1");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(300);
    await drain();

    // 所有单元的 loading 容器都已插入，但在途请求被限制在 5 个并发名额内
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(7);
    expect(resolvers).toHaveLength(5);

    // 完成一个请求 → 释放一个名额 → 队列中第 6 个请求发出
    resolvers[0]({ trText: "Translated", isSame: false });
    await drain();
    expect(resolvers).toHaveLength(6);

    // 再完成一个 → 第 7 个请求发出
    resolvers[1]({ trText: "Translated", isSame: false });
    await drain();
    expect(resolvers).toHaveLength(7);

    // 完成其余请求 → 全部段落翻译完成，原文完好
    for (let i = 2; i < 7; i++) {
      resolvers[i]({ trText: "Translated", isSame: false });
    }
    await drain();

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`)
    ).toHaveLength(7);
    expect(document.getElementById("p7").textContent).toContain("Paragraph 7");

    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
  });

  test("picks up newly added content in the whole area after DOM changes", async () => {
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="p1">Paragraph 1</p>
          <p id="p2">Paragraph 2</p>
        </section>
      </main>
    `;
    const first = document.getElementById("p1");
    const area = document.getElementById("area");

    const translator = createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    const hold = () => {
      first.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(first, 20, 20);
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);

    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 区域新增段落：生产环境中 MutationObserver 驱动的重扫描会使单元缓存失效。
    // 测试环境 MO→空闲定时器链在假定时器下不可靠，这里与仓库既有重扫描测试
    // 一致，显式调用 rescan() 触发同样的失效路径（rescan -> #init 清空缓存）。
    const p3 = document.createElement("p");
    p3.id = "p3";
    p3.textContent = "Paragraph 3";
    area.appendChild(p3);
    translator.rescan();
    await flushAsync();

    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(3);
  });

  test("applies a changed ignore selector to cached whole-area units", async () => {
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="p1">Paragraph 1</p>
          <p id="p2">Paragraph 2</p>
        </section>
      </main>
    `;
    const second = document.getElementById("p2");

    const translator = createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
        },
      }
    );

    const hold = () => {
      second.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(second, 20, 20);
    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(2);

    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(0);

    // 动态变更忽略规则：只重挂 IO、不触发重扫描，缓存单元需在用时重新过滤
    translator.updateRule({ ignoreSelector: "#p1" });
    await flushAsync();

    hold();
    await flushAsync();
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(1);
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();
    expect(
      document.querySelector(`#p2 .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("translates only the current paragraph in paragraph scope mode", async () => {
    document.body.innerHTML = `
      <main id="root">
        <section id="area">
          <p id="first">First paragraph</p>
          <p id="second">Second paragraph</p>
        </section>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
    ).toHaveLength(1);
    expect(
      document.querySelector(`#first .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#second .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();
  });

  test("translates the whole mail body when holding on any paragraph", async () => {
    document.body.innerHTML = `
      <div id="email">
        <div id="first">First line of the mail</div>
        <div id="second">Second line of the mail</div>
        <div id="third">Third line of the mail</div>
      </div>
    `;
    const second = document.getElementById("second");

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(second, 20, 20);
    second.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`)
    ).toHaveLength(3);
    expect(
      document.querySelector(`#first .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#second .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#third .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    const wrapper = document.querySelector(
      `#first .${Translator.KISS_CLASS.warpper}`
    );
    expect(wrapper.style.display).toBe("block");
    expect(wrapper.style.margin).toBe("8px 0px");
  });

  test("renders hold translation inline when inline display mode is selected", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="first">First paragraph</p>
        <p id="second">Second paragraph</p>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
          mouseHoverTransDisplay: "inline",
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    const wrapper = document.querySelector(
      `#first .${Translator.KISS_CLASS.warpper}`
    );
    expect(wrapper).not.toBeNull();
    expect(wrapper.style.display).toBe("");
    expect(wrapper.style.margin).toBe("");
  });

  test("translates the whole flat article area and leaves the sidebar untouched", async () => {
    document.body.innerHTML = `
      <main id="root">
        <article id="post">
          <p id="first">First paragraph</p>
          <p id="second">Second paragraph</p>
        </article>
        <aside id="sidebar">Sidebar should stay untouched</aside>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`)
    ).toHaveLength(2);
    expect(
      document.querySelector(`#sidebar .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();
  });

  test("translates the nearest nested region in region scope mode", async () => {
    document.body.innerHTML = `
      <main id="root">
        <article id="post">
          <p id="intro">Intro paragraph</p>
          <section id="group">
            <p id="first">First paragraph</p>
            <p id="second">Second paragraph</p>
          </section>
          <p id="outro">Outro paragraph</p>
        </article>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "region",
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    // 只翻译最近的嵌套区域（section#group），不扩到整篇文章
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`)
    ).toHaveLength(2);
    expect(
      document.querySelector(`#group #first .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#group #second .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#intro .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();
    expect(
      document.querySelector(`#outro .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();
  });

  test("translates the whole article in area scope mode when paragraphs are nested in a section", async () => {
    document.body.innerHTML = `
      <main id="root">
        <article id="post">
          <p id="intro">Intro paragraph</p>
          <section id="group">
            <p id="first">First paragraph</p>
            <p id="second">Second paragraph</p>
          </section>
          <p id="outro">Outro paragraph</p>
        </article>
      </main>
    `;
    const first = document.getElementById("first");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(first, 20, 20);
    first.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    // 区域模式优先整篇文章：嵌套结构下的段落也全部翻译
    expect(
      document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`)
    ).toHaveLength(4);
    expect(
      document.querySelector(`#intro .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#first .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#second .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#outro .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
  });

  test("translates direct text and block children of a mixed mail body container", async () => {
    document.body.innerHTML = `
      <div id="email">
        <div id="mixed">First line text
          <div id="line1">Second line text</div>
          <div id="line2">Third line text</div>
        </div>
      </div>
    `;
    const line1 = document.getElementById("line1");

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(line1, 20, 20);
    line1.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    const inners = [
      ...document.querySelectorAll(`.${Translator.KISS_CLASS.inner}`),
    ].map((node) => node.textContent);
    expect(inners).toHaveLength(3);
    expect(
      document.querySelector(`#mixed .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#line1 .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    expect(
      document.querySelector(`#line2 .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
  });

  test("excludes the mail title bar from the whole-area scope", async () => {
    document.body.innerHTML = `
      <div id="email">
        <div id="title">Subject: Outlook test mail</div>
        <div id="body">
          First body line
          <div dir="auto">Second body line</div>
          <div dir="auto">Third body line</div>
        </div>
      </div>
    `;
    const secondLine = document.querySelector("#body [dir='auto']");

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(secondLine, 20, 20);
    secondLine.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelectorAll(`#body .${Translator.KISS_CLASS.inner}`).length
    ).toBeGreaterThanOrEqual(3);
    expect(
      document.querySelector(`#title .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();
  });

  test("holds to translate a link inside a widget container", async () => {
    document.body.innerHTML = `
      <div id="widget">
        <svg id="icon" width="16" height="16"><path d="M0 0"/></svg>
        <a id="link" href="#">darkwalker1212:feat/MouseHold</a>
        had recent pushes 25 minutes ago
      </div>
    `;
    const link = document.getElementById("link");
    document.elementFromPoint = () => link;

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(link, 20, 20);
    link.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#link .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
  });

  test("holds to translate widget text next to a link", async () => {
    document.body.innerHTML = `
      <div id="widget">
        <svg id="icon" width="16" height="16"><path d="M0 0"/></svg>
        <a id="link" href="#">darkwalker1212:feat/MouseHold</a>
        had recent pushes 25 minutes ago
      </div>
    `;
    const widget = document.getElementById("widget");
    document.elementFromPoint = () => widget;

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(widget, 20, 20);
    widget.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#widget .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
  });

  test("skips a button when the ignore selector includes button", async () => {
    document.body.innerHTML =
      '<main id="root"><button id="btn">New branch</button></main>';
    const btn = document.getElementById("btn");
    document.elementFromPoint = () => btn;

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(btn, 20, 20);
    btn.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#btn .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();
  });

  test("translates a button when it is removed from the ignore selector", async () => {
    document.body.innerHTML =
      '<main id="root"><button id="btn">New branch</button></main>';
    const btn = document.getElementById("btn");
    document.elementFromPoint = () => btn;

    createTranslator(
      { transOpen: "false", rootsSelector: "body", ignoreSelector: "" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "area",
        },
      }
    );

    await hoverNode(btn, 20, 20);
    btn.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#btn .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
    const wrapper = document.querySelector(
      `#btn .${Translator.KISS_CLASS.warpper}`
    );
    expect(wrapper.style.display).toBe("");
  });

  test("holds to translate a headline wrapped by a link when autoScan is enabled", async () => {
    document.body.innerHTML = `
      <main id="root">
        <article>
          <section>
            <div data-testid="card-text-wrapper">
              <div data-testid="anchor-inner-wrapper">
                <a href="/news/articles/x" data-testid="internal-link">
                  <div>
                    <div>
                      <h2 data-testid="card-headline">Israel rejects Trump plan for Gaza</h2>
                    </div>
                  </div>
                </a>
              </div>
            </div>
          </section>
        </article>
      </main>
    `;
    const h2 = document.querySelector("h2");
    document.elementFromPoint = () => h2;

    createTranslator(
      { transOpen: "false", autoScan: "true", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(h2, 20, 20);
    h2.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
    await flushAsync();

    expect(
      document.querySelector(
        `h2 .${Translator.KISS_CLASS.warpper} .${Translator.KISS_CLASS.inner}`
      )
    ).not.toBeNull();
  });

  test("holds to translate a Yahoo-style news title inside a wrapped link", async () => {
    document.body.innerHTML = `
      <main id="root">
        <ul>
          <li>
            <article>
              <a href="https://news.yahoo.co.jp/pickup/6591226">
                <div>
                  <div>
                    <h1>
                      <span class="news-title">韓国サッカー性接待疑惑 捜査検討</span>
                    </h1>
                  </div>
                </div>
              </a>
            </article>
          </li>
        </ul>
      </main>
    `;
    const span = document.querySelector(".news-title");
    document.elementFromPoint = () => span;

    createTranslator(
      { transOpen: "false", autoScan: "true", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(span, 20, 20);
    span.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
    await flushAsync();

    expect(
      span.querySelector(
        `.${Translator.KISS_CLASS.warpper} .${Translator.KISS_CLASS.inner}`
      )
    ).not.toBeNull();
    // 解除行数截断的 selectStyle 应写回到标题 span 自身
    expect(span.getAttribute("style") || "").toContain("height: auto");
  });

  test("holds to translate a link that directly wraps a text span and restores on second hold", async () => {
    document.body.innerHTML = `
      <main id="root">
        <a href="/news/1"><span class="news-title">韓国サッカー性接待疑惑 捜査検討</span></a>
      </main>
    `;
    const span = document.querySelector(".news-title");
    document.elementFromPoint = () => span;

    createTranslator(
      { transOpen: "false", autoScan: "true", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    const hold = async () => {
      await hoverNode(span, 20, 20);
      span.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(200);
      await flushAsync();
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
      await flushAsync();
    };

    await hold();

    expect(
      span.querySelector(
        `.${Translator.KISS_CLASS.warpper} .${Translator.KISS_CLASS.inner}`
      )
    ).not.toBeNull();
    expect(span.getAttribute("style") || "").toContain("height: auto");

    // 再次按住：应还原译文
    const wrapper = span.querySelector(`.${Translator.KISS_CLASS.warpper}`);
    document.elementFromPoint = () => wrapper;
    await hold();

    expect(span.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
  });

  test("descends into the title span when the hold lands on the heading wrapper", async () => {
    document.body.innerHTML = `
      <main id="root">
        <ul>
          <li>
            <article>
              <a href="https://news.yahoo.co.jp/pickup/6591212">
                <div>
                  <div>
                    <h1>
                      <span class="news-title">沖縄尚学・末吉と横浜・織田 抱擁</span>
                    </h1>
                    <span class="comment"><span>252</span></span>
                  </div>
                </div>
              </a>
            </article>
          </li>
        </ul>
      </main>
    `;
    const h1 = document.querySelector("h1");
    const span = document.querySelector(".news-title");
    document.elementFromPoint = () => h1;

    createTranslator(
      { transOpen: "false", autoScan: "true", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(h1, 20, 20);
    h1.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
    await flushAsync();

    expect(
      span.querySelector(
        `.${Translator.KISS_CLASS.warpper} .${Translator.KISS_CLASS.inner}`
      )
    ).not.toBeNull();
    expect(span.getAttribute("style") || "").toContain("height: auto");
  });

  test("respects the target element selector when autoScan is disabled", async () => {
    document.body.innerHTML = `
      <main id="root">
        <p id="allowed">Allowed text</p>
        <p id="blocked">Blocked text</p>
      </main>
    `;
    const allowed = document.getElementById("allowed");
    const blocked = document.getElementById("blocked");

    createTranslator(
      { transOpen: "false", autoScan: "false", selector: "#allowed" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    document.elementFromPoint = () => blocked;
    await hoverNode(blocked, 20, 20);
    blocked.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#blocked .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();

    document.elementFromPoint = () => allowed;
    await hoverNode(allowed, 20, 20);
    allowed.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#allowed .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
  });

  test("skips targets outside rule roots", async () => {
    document.body.innerHTML = `
      <main id="root"><p id="inside">Inside text</p></main>
      <div id="outside">Outside text</div>
    `;
    const outside = document.getElementById("outside");
    document.elementFromPoint = () => outside;

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(outside, 20, 20);
    outside.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    expect(
      document.querySelector(`#outside .${Translator.KISS_CLASS.inner}`)
    ).toBeNull();
  });

  test("suppresses click after hold-to-translate on a link when enabled", async () => {
    document.body.innerHTML = `
      <main id="root">
        <a id="link" href="#">darkwalker1212:feat/MouseHold</a>
      </main>
    `;
    const link = document.getElementById("link");
    document.elementFromPoint = () => link;

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
          mouseHoverPreventClick: true,
        },
      }
    );

    await hoverNode(link, 20, 20);
    link.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(
      document.querySelector(`#link .${Translator.KISS_CLASS.inner}`)
    ).not.toBeNull();
  });

  test("does not suppress click after hold-to-translate on a link by default", async () => {
    document.body.innerHTML = `
      <main id="root">
        <a id="link" href="#">darkwalker1212:feat/MouseHold</a>
      </main>
    `;
    const link = document.getElementById("link");
    document.elementFromPoint = () => link;

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    await hoverNode(link, 20, 20);
    link.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );

    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(false);
  });

  test("does not suppress a quick click when the hold option is enabled", async () => {
    document.body.innerHTML = `
      <main id="root">
        <a id="link" href="#">darkwalker1212:feat/MouseHold</a>
      </main>
    `;
    const link = document.getElementById("link");
    document.elementFromPoint = () => link;

    createTranslator(
      { transOpen: "false", rootsSelector: "body" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverHoldDelay: 200,
          mouseHoverTransMode: "paragraph",
          mouseHoverPreventClick: true,
        },
      }
    );

    await hoverNode(link, 20, 20);
    link.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })
    );
    // 快速松开，未达到按住延迟
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0 })
    );
    jest.advanceTimersByTime(200);
    await flushAsync();

    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(false);
  });

  test("discards pending hold tasks when Translator is disabled, stopped, or rescanned during language detection", async () => {
    for (const lifecycle of ["disable", "stop", "rescan"]) {
      const detectResolvers = [];
      tryDetectLang.mockImplementation(
        () =>
          new Promise((resolve) => {
            detectResolvers.push(resolve);
          })
      );
      apiTranslate.mockClear();
      document.body.innerHTML = `
        <main id="root">
          <p id="p1">Pending hold target</p>
        </main>
      `;
      const first = document.getElementById("p1");

      const translator = createTranslator(
        { transOpen: "false", fromLang: "auto" },
        {
          preInit: true,
          transInterval: 10000,
          mouseHoverSetting: {
            useMouseHover: true,
            mouseHoverKey: [],
            mouseHoverKey2: [],
            mouseHoverKeyHold: true,
            mouseHoverKey2Hold: false,
            mouseHoverHoldDelay: 300,
            mouseHoverTransMode: "paragraph",
          },
        }
      );
      translator.enable();

      const hold = () => {
        first.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true,
            button: 0,
            clientX: 20,
            clientY: 20,
          })
        );
        jest.advanceTimersByTime(300);
        document.dispatchEvent(
          new MouseEvent("mouseup", { bubbles: true, button: 0 })
        );
      };

      await hoverNode(first, 20, 20);
      hold();
      await flushAsync();
      expect(detectResolvers).toHaveLength(1);

      if (lifecycle === "rescan") {
        translator.rescan();
      } else {
        translator[lifecycle]();
      }

      detectResolvers[0]("en");
      await flushAsync();
      await flushAsync();

      expect(apiTranslate).not.toHaveBeenCalled();
      expect(
        document.querySelectorAll(`.${Translator.KISS_CLASS.warpper}`)
      ).toHaveLength(0);

      if (lifecycle === "disable") {
        // 取消语言检测后不能残留 processed 标记，仍可单独按住翻译。
        tryDetectLang.mockResolvedValue("en");
        await hoverNode(first, 20, 20);
        hold();
        await flushAsync();
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalled();
        expect(
          first.querySelector(`.${Translator.KISS_CLASS.warpper}`)
        ).not.toBeNull();
      }
    }
  });

  test("does not cancel a pending hold translation when a later hold is rejected by rules", async () => {
    const detectResolvers = [];
    tryDetectLang.mockImplementation(
      () =>
        new Promise((resolve) => {
          detectResolvers.push(resolve);
        })
    );
    document.body.innerHTML = `
      <main id="root">
        <p id="good">Valid paragraph</p>
      </main>
      <a id="bad" href="#">Outside roots</a>
    `;
    const good = document.getElementById("good");
    const bad = document.getElementById("bad");

    createTranslator(
      { transOpen: "false", fromLang: "auto", rootsSelector: "#root" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    const holdOn = (node) => {
      document.elementFromPoint = () => node;
      node.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(good, 20, 20);
    holdOn(good);
    await flushAsync();
    expect(detectResolvers).toHaveLength(1);

    // 第二个目标在 rootsSelector 之外，不应推进 hold generation
    await hoverNode(bad, 20, 20);
    holdOn(bad);
    await flushAsync();
    expect(detectResolvers).toHaveLength(1);

    detectResolvers[0]("en");
    await flushAsync();
    await flushAsync();
    expect(apiTranslate).toHaveBeenCalled();
    expect(
      document.querySelector(`#good .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("restores a pending paragraph translation on the second hold", async () => {
    const apiResolvers = [];
    apiTranslate.mockImplementation(
      () =>
        new Promise((resolve) => {
          apiResolvers.push(resolve);
        })
    );
    document.body.innerHTML =
      '<main id="root"><p id="p1">Pending paragraph</p></main>';
    const first = document.getElementById("p1");

    createTranslator(
      { transOpen: "false" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    const hold = () => {
      first.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(first, 20, 20);
    hold();
    await flushAsync();
    expect(apiResolvers).toHaveLength(1);
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();

    // 网络请求仍在途时第二次按住：应移除 loading wrapper 并允许后续结果被丢弃
    hold();
    await flushAsync();
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();

    apiResolvers[0]({ trText: "Translated", isSame: false });
    await flushAsync();
    await flushAsync();
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();

    // 还原后再次按住应能重新翻译
    hold();
    await flushAsync();
    await flushAsync();
    expect(apiResolvers).toHaveLength(2);
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  test("rebuilds observed roots and invalidates old roots when rootsSelector changes", async () => {
    document.body.innerHTML = `
      <div id="root1"><p id="p1">Root one paragraph</p></div>
      <div id="root2"><p id="p2">Root two paragraph</p></div>
    `;
    const p1 = document.getElementById("p1");
    const p2 = document.getElementById("p2");

    const translator = createTranslator(
      { transOpen: "false", rootsSelector: "#root1" },
      {
        preInit: true,
        mouseHoverSetting: {
          useMouseHover: true,
          mouseHoverKey: [],
          mouseHoverKey2: [],
          mouseHoverKeyHold: true,
          mouseHoverKey2Hold: false,
          mouseHoverHoldDelay: 300,
          mouseHoverTransMode: "paragraph",
        },
      }
    );

    const holdOn = (node) => {
      document.elementFromPoint = () => node;
      node.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
        })
      );
      jest.advanceTimersByTime(300);
      document.dispatchEvent(
        new MouseEvent("mouseup", { bubbles: true, button: 0 })
      );
    };

    await hoverNode(p2, 20, 20);
    holdOn(p2);
    await flushAsync();
    expect(
      document.querySelector(`#p2 .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();

    translator.updateRule({ rootsSelector: "#root2" });
    await flushAsync();
    await flushAsync();

    await hoverNode(p1, 20, 20);
    holdOn(p1);
    await flushAsync();
    expect(
      document.querySelector(`#p1 .${Translator.KISS_CLASS.warpper}`)
    ).toBeNull();

    await hoverNode(p2, 20, 20);
    holdOn(p2);
    await flushAsync();
    await flushAsync();
    expect(
      document.querySelector(`#p2 .${Translator.KISS_CLASS.warpper}`)
    ).not.toBeNull();
  });

  describe("Translator terms wiring", () => {
    test("长词不被短词切割（API/APIKey 接线）", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "APIKey and API";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "API,接口;APIKey",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      const requestedText = apiTranslate.mock.calls[0][0].text;
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(requestedText).toBe("[[1]] and [[2]]");
      expect(inner.textContent).toBe("APIKey and 接口");
      expect(inner.textContent).not.toContain("接口Key");
    });

    test("长词触发而短词不抢占（GPT/GPTs 接线）", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "GPTs and GPT";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "GPT;GPTs,智能体集合",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      const requestedText = apiTranslate.mock.calls[0][0].text;
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(requestedText).toBe("[[1]] and [[2]]");
      expect(inner.textContent).toBe("智能体集合 and GPT");
    });

    test("Dr.whob,神经病; 真实链路：请求前保护 + 返回后恢复", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent =
        "The Dr.whob feature will ship in the next release.";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "Dr.whob,神经病;",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 1. 发送到翻译提供商前，原始术语已被替换为受保护占位符
      const requestedText = apiTranslate.mock.calls[0][0].text;
      expect(requestedText).toBe(
        "The [[1]] feature will ship in the next release."
      );
      expect(requestedText).not.toContain("Dr.whob");

      // 2. 提供商返回后，目标术语被正确恢复到最终输出
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toContain("神经病");
      expect(inner.textContent).not.toContain("Dr.whob");
      expect(inner.textContent).toContain("feature will ship");
    });

    test("provider 返回错误自然语言译文时，术语仍由占位符恢复（不依赖 provider 质量）", async () => {
      apiTranslate.mockImplementation(() =>
        Promise.resolve({
          trText: "[[1]] translated by a totally different provider",
          isSame: false,
        })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent =
        "The Dr.whob feature will ship in the next release.";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "Dr.whob,神经病;",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      // 本地术语机制独立于 provider 自行翻译：即使 provider 翻错，目标术语仍然恢复
      expect(inner.textContent).toContain("神经病");
      expect(inner.textContent).toContain(
        "translated by a totally different provider"
      );
    });

    test("provider 失败后重试：两次请求收到一致的受保护输入，术语仍恢复", async () => {
      apiTranslate
        .mockRejectedValueOnce(new Error("provider A down"))
        .mockImplementation(({ text }) =>
          Promise.resolve({ trText: text, isSame: false })
        );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "GPTs and GPT";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "GPT;GPTs,智能体集合",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 首次请求失败 → 出现重试按钮
      const retry = document.querySelector(`.${Translator.KISS_CLASS.retry}`);
      expect(retry).not.toBeNull();

      // 用户点击重试（回退路径）→ 第二次请求收到完全一致的受保护输入
      retry.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushAsync();
      expect(apiTranslate.mock.calls).toHaveLength(2);
      expect(apiTranslate.mock.calls[0][0].text).toBe("[[1]] and [[2]]");
      expect(apiTranslate.mock.calls[1][0].text).toBe(
        apiTranslate.mock.calls[0][0].text
      );
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("智能体集合 and GPT");
    });

    test("a failed group keeps its retry node in its own wrapper and does not clear a sibling group's translation", async () => {
      let rejectFirst;
      apiTranslate.mockImplementation(({ text }) => {
        if (text.includes("First")) {
          return new Promise((_, reject) => {
            rejectFirst = reject;
          });
        }
        return Promise.resolve({ trText: `translated ${text}`, isSame: false });
      });
      document.body.innerHTML =
        '<main id="root"><div id="target">First paragraph text<br><br>Second paragraph text</div></main>';

      createTranslator(
        { autoScan: "false", selector: "#target" },
        { minLength: 0 }
      );
      await flushAsync();

      const wrappers = document.querySelectorAll(
        `#target > .${Translator.KISS_CLASS.warpper}`
      );
      expect(wrappers).toHaveLength(2);
      expect(wrappers[1].textContent).toContain("translated Second");

      // the earlier group fails only after the later group has succeeded
      rejectFirst(new Error("429 Too Many Requests"));
      await flushAsync();

      const after = document.querySelectorAll(
        `#target > .${Translator.KISS_CLASS.warpper}`
      );
      expect(after[1].textContent).toContain("translated Second");
      expect(
        after[1].querySelector(`.${Translator.KISS_CLASS.retry}`)
      ).toBeNull();
      expect(
        after[0].querySelector(`.${Translator.KISS_CLASS.retry}`)
      ).not.toBeNull();
    });

    test("占位符序号跨运行隔离：每次请求都从 1 开始编号", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="targetA"></span><span id="targetB"></span></main>';
      document.getElementById("targetA").textContent = "APIKey and API";
      document.getElementById("targetB").textContent = "GPTs and GPT";

      createTranslator(
        {
          autoScan: "false",
          selector: "#targetA",
          apiSlug: "terms-test",
          terms: "API,接口;APIKey;GPT;GPTs,智能体集合",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 目标 B（第二条并发请求）也独立从 1 开始编号
      document.getElementById("targetB").textContent = "GPTs and GPT";
      createTranslator(
        {
          autoScan: "false",
          selector: "#targetB",
          apiSlug: "terms-test",
          terms: "GPT;GPTs,智能体集合",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      expect(apiTranslate.mock.calls).toHaveLength(2);
      expect(apiTranslate.mock.calls[1][0].text).toBe("[[1]] and [[2]]");
      // 两次请求的占位符编号互不污染
      expect(apiTranslate.mock.calls[0][0].text).toBe("[[1]] and [[2]]");
    });

    test("哨兵术语由本地占位符恢复：provider 未收到原文、无法代为翻译", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent =
        "Xyzzy drives the pipeline.";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "Xyzzy,比特哨兵",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      const requestedText = apiTranslate.mock.calls[0][0].text;
      expect(requestedText).toBe("[[1]] drives the pipeline.");
      expect(requestedText).not.toContain("Xyzzy");
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      // 最终结果来自本地术语 chain（占位符还原），与 provider 是否认识该词无关
      expect(inner.textContent).toBe("比特哨兵 drives the pipeline.");
    });

    test("本地 terms 与 provider aiTerms 并存：两套机制互不替代、互不掩盖", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "Xyzzy";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "Xyzzy,本地哨兵",
          aiTerms: "Xyzzy,服务端哨兵",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      const args = apiTranslate.mock.calls[0][0];
      // 本地 terms：原文 Xyzzy 已被替换为占位符，provider 收不到原文
      expect(args.text).toBe("[[1]]");
      expect(args.text).not.toContain("Xyzzy");
      // provider aiTerms：作为 glossary 注入 prompt（机制独立，同时存在）
      expect(args.glossary).toEqual({ Xyzzy: "服务端哨兵" });
      // 最终输出由本地占位符还原，不被服务端术语遮蔽
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("本地哨兵");
    });

    test("整页路径 #translateFetch 携带规则级 aiTerms 生成的 glossary", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "Xyzzy usage";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          aiTerms: "Xyzzy,整页哨兵",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 整页翻译：glossary 来自规则级 rule.aiTerms，随 #translateFetch 注入 apiTranslate
      expect(apiTranslate.mock.calls[0][0].glossary).toEqual({
        Xyzzy: "整页哨兵",
      });
    });

    test("标题翻译同样携带规则级 aiTerms 的 glossary（整页+标题+泡泡范围）", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.title = "Xyzzy Title";
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "Xyzzy usage";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          transTitle: "true",
          aiTerms: "Xyzzy,标题哨兵",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 标题翻译走同一个 #translateFetch，同样携带规则级 glossary
      const titleCall = apiTranslate.mock.calls.find(
        ([args]) => args.text === document.title
      );
      expect(titleCall).toBeDefined();
      expect(titleCall[0].glossary).toEqual({ Xyzzy: "标题哨兵" });
    });

    test("provider 返回完全不同的自然语言译文时，哨兵术语仍稳定恢复", async () => {
      apiTranslate.mockImplementation(() =>
        Promise.resolve({
          trText: "[[1]]（完全错误的 provider 译文）",
          isSame: false,
        })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "Xyzzy term here";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "Xyzzy,比特哨兵",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("比特哨兵（完全错误的 provider 译文）");
    });

    test("合法术语与非法段共存：非法段只产生诊断，合法术语仍生效（API,接口;([,坏规则）", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "API and the rest";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          // `([` 无法作为正则解析 → hasErrors=true；`API,接口` 是合法术语，必须继续生效
          terms: "API,接口;([,坏规则",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 合法术语进入占位符替换链路：provider 收到占位符，不再收到原文 API
      const requestedText = apiTranslate.mock.calls[0][0].text;
      expect(requestedText).toBe("[[1]] and the rest");
      expect(requestedText).not.toContain("API");
      // 翻译返回后，目标译文恢复；非法段不参与替换，也不产生切割残留
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("接口 and the rest");
      expect(inner.textContent).not.toContain("坏规则");
    });

    test("所有条目均非法：不构造无效正则、不抛异常，原文仍正常翻译", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "API and the rest";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "([,坏规则;bad[re",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 无合法术语 → 无占位符替换，原文原样送译（无空匹配正则、无异常）
      expect(apiTranslate.mock.calls[0][0].text).toBe("API and the rest");
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("API and the rest");
    });

    test("P1 真实生产链路：嵌套捕获组 + lookbehind 规则在整页翻译中正常替换并不吞正文", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "xy";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "((ABCDEFG)),long;(?<=x)y,look",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 占位符正确替换：x 保留，y 被替换为 [[1]]
      expect(apiTranslate.mock.calls[0][0].text).toBe("x[[1]]");
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("xlook");
    });

    test("updateRule 推送新 terms 后立即重解析，不会停留构造时旧值", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "API and Xyzzy";

      const translator = createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "API,接口",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 初始术语 API 生效
      expect(apiTranslate.mock.calls[0][0].text).toBe("[[1]] and Xyzzy");

      // 运行期推送新术语：Xyzzy 应立即生效，API 移除
      document.getElementById("target").textContent = "API and Xyzzy";
      translator.updateRule({ terms: "Xyzzy,哨兵" });
      translator.rescan();
      await flushAsync();

      const lastCall = apiTranslate.mock.calls.at(-1)[0];
      expect(lastCall.text).toBe("API and [[1]]");
      expect(lastCall.text).not.toContain("Xyzzy");
    });

    test("updateRule 修改 aiTerms 后 #glossary 立即刷新，不停留构造时旧值", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "Xyzzy usage";

      const translator = createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          aiTerms: "Xyzzy,构造旧值",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 初始 #glossary 反映构造时的 aiTerms，作为 glossary 注入 provider
      expect(apiTranslate.mock.calls[0][0].glossary).toEqual({
        Xyzzy: "构造旧值",
      });

      // 运行期推送新 aiTerms：#glossary 必须同步刷新，不得停留构造时旧值
      document.getElementById("target").textContent = "Xyzzy usage";
      translator.updateRule({ aiTerms: "Xyzzy,运行新值" });
      translator.rescan();
      await flushAsync();

      const lastCall = apiTranslate.mock.calls.at(-1)[0];
      expect(lastCall.glossary).toEqual({ Xyzzy: "运行新值" });
    });

    test("updateRule 显式传 terms/aiTerms: undefined 时解析状态与 #rule 保持一致（不留旧值）", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      document.getElementById("target").textContent = "Xyzzy usage";

      const translator = createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "Xyzzy,本地哨兵",
          aiTerms: "Xyzzy,服务端哨兵",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 初始：本地术语替换为占位符、AI glossary 生效
      expect(apiTranslate.mock.calls[0][0].glossary).toEqual({
        Xyzzy: "服务端哨兵",
      });

      // 显式传 terms/aiTerms: undefined（如展开一个缺该 key 的 rule 对象）：
      // delta 循环会把 #rule.terms/#rule.aiTerms 置为 undefined，解析状态必须同步清空，
      // 不得停留在构造时旧值（历史缺陷：守卫用 !== undefined 会跳过重解析，导致解析状态残留）。
      document.getElementById("target").textContent = "Xyzzy usage";
      translator.updateRule({ terms: undefined, aiTerms: undefined });
      translator.rescan();
      await flushAsync();

      const lastCall = apiTranslate.mock.calls.at(-1)[0];
      // glossary 与 #rule.aiTerms 一致（已清空），不留旧值
      expect(lastCall.glossary).toEqual({});
      // 本地术语不再替换原文（#rule.terms 为空 → 无占位符）
      expect(lastCall.text).toContain("Xyzzy");
    });

    test("零宽臂术语真实链路：只有零宽分支可命中时，序列化产物无凭空占位符（统一计划 20260829 Task 6）", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      // 文本含 x（满足 (?=x) 前瞻）但不含 a（a 臂无命中）：
      // 修复前零宽分支会逐位置注入译文并产生凭空占位符；修复后运行期守卫跳过零宽命中。
      document.getElementById("target").textContent = "xX finish line";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          // 混合臂 a|(?=x) 合法保留（含可消费原子 a）；纯零宽模式在静态层即被排除
          terms: "a|(?=x),Y",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 占位符只能对应真实消费的命中：零命中 → 零占位符，原文原样送译
      const requestedText = apiTranslate.mock.calls[0][0].text;
      expect(requestedText).toBe("xX finish line");
      expect(requestedText).not.toMatch(/\[\[\d+\]\]/);
      // 最终输出无零宽注入的译文 Y
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("xX finish line");
    });

    test("零宽臂术语真实链路：消费臂命中时占位符与真实命中一一对应（统一计划 20260829 Task 6）", async () => {
      apiTranslate.mockImplementation(({ text }) =>
        Promise.resolve({ trText: text, isSame: false })
      );
      document.body.innerHTML =
        '<main id="root"><span id="target"></span></main>';
      // 文本恰含一个 a（消费臂命中 1 次）与多处 x（零宽分支命中点，必须零产出）
      document.getElementById("target").textContent = "aX finish line x";

      createTranslator(
        {
          autoScan: "false",
          selector: "#target",
          apiSlug: "terms-test",
          terms: "a|(?=x),Y",
        },
        {
          minLength: 0,
          transApis: [
            { ...createApiSetting("terms-test"), placeholder: "[[ ]]" },
          ],
        }
      );
      await flushAsync();

      // 消费臂恰命中 1 次 → 恰 1 个占位符；零宽命中点不产生占位符
      const requestedText = apiTranslate.mock.calls[0][0].text;
      const placeholders = requestedText.match(/\[\[\d+\]\]/g) || [];
      expect(placeholders).toEqual(["[[1]]"]);
      expect(requestedText).toBe("[[1]]X finish line x");
      // 恢复后：真实命中被替换为译文，其余文本原样
      const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
      expect(inner.textContent).toBe("YX finish line x");
    });
  });

  describe("trusted hook compatibility", () => {
    test("updateRule preserves trusted script updates", () => {
      const translator = createTranslator({ transOpen: "false" });
      translator.updateRule({
        transStartHook: "args => args",
        transEndHook: "args => args",
        injectJs: "document.title = 'injected'",
        toLang: "fr",
      });
      expect(translator.rule.transStartHook).toBe("args => args");
      expect(translator.rule.transEndHook).toBe("args => args");
      expect(translator.rule.injectJs).toBe("document.title = 'injected'");
      expect(translator.rule.toLang).toBe("fr");
    });

    test("legacy transStartHook blocks translation instead of silently sending to default service", async () => {
      document.body.innerHTML =
        '<main id="root"><p>Sample article for translation</p></main>';
      const translator = createTranslator(
        {
          transOpen: "false",
          apiSlug: DEFAULT_API_SETTING.apiSlug,
          transStartHook:
            "args => ({ ...args, apiSetting: args.apisMap.get('service-b') })",
        },
        {
          preInit: false,
          transApis: [
            { ...createApiSetting(DEFAULT_API_SETTING.apiSlug), key: "KEY_A" },
            {
              ...createApiSetting("service-b"),
              key: "KEY_B",
              url: "https://b.invalid/translate",
            },
          ],
        }
      );
      translator.enable();
      await flushAsync();
      await flushAsync();
      // 存在残留 transStartHook 时必须阻断请求，不能静默发给原默认服务 A
      expect(apiTranslate).not.toHaveBeenCalled();
    });

    test("explicitly selected enabled legacy script plugin fails safely with migration error on webpage and hover entries without rerouting", async () => {
      const legacyScriptError = Object.assign(
        new Error(
          "Legacy script plugins are no longer supported. Update the plugin to its declarative version and upgrade this service."
        ),
        { code: "LEGACY_SCRIPT_UNSUPPORTED" }
      );
      const legacyScriptApi = {
        apiSlug: "legacy-script",
        apiName: "Legacy Script",
        apiType: "custom-script",
        isDisabled: false,
        provider: {
          apiVersion: 1,
          implementation: { kind: "script" },
          capabilities: { translate: { outputModes: ["final"] } },
        },
      };
      const fallbackApi = createApiSetting("google-fallback");

      // 1. 普通网页入口明确选择未禁用的旧脚本插件：不静默退出、不改道至 fallbackApi，展示可处理迁移错误
      apiTranslate.mockImplementation(async ({ apiSetting }) => {
        if (apiSetting?.provider?.implementation?.kind === "script") {
          throw legacyScriptError;
        }
        return { trText: "unexpected-fallback", isSame: false };
      });
      document.body.innerHTML =
        '<main id="root"><p id="page-target">Hello webpage</p></main>';
      const pageTranslator = createTranslator(
        {
          transOpen: "false",
          apiSlug: "legacy-script",
        },
        {
          preInit: false,
          transApis: [legacyScriptApi, fallbackApi],
        }
      );
      pageTranslator.enable();
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].apiSetting.apiSlug).toBe(
        "legacy-script"
      );
      const retryButton = document.querySelector(
        `.${Translator.KISS_CLASS.retry}`
      );
      expect(retryButton).not.toBeNull();
      retryButton.dispatchEvent(
        new MouseEvent("mouseenter", { bubbles: true })
      );
      expect(
        document.querySelector("[data-kiss-ui]")?.textContent || ""
      ).toContain("Legacy script plugins are no longer supported");
      pageTranslator.stop();

      // 2. 悬浮气泡入口明确选择未禁用的旧脚本插件：不回退改道至网页服务 fallbackApi，在气泡中展示迁移错误
      apiTranslate.mockClear();
      document.body.innerHTML =
        '<main id="root"><p id="hover-target">Hello hover bubble</p></main>';
      const hoverTranslator = createTranslator(
        {
          transOpen: "false",
          apiSlug: "google-fallback",
        },
        {
          preInit: true,
          transApis: [fallbackApi, legacyScriptApi],
          mouseHoverSetting: {
            useMouseHover: true,
            displayMode: "bubble",
            apiSlug: "legacy-script",
            mouseHoverKey: [],
            mouseHoverKey2: [],
          },
        }
      );
      await hoverNode(document.getElementById("hover-target"));
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].apiSetting.apiSlug).toBe(
        "legacy-script"
      );
      expect(
        document.querySelector(".kiss-translator-hover-bubble")?.textContent
      ).toContain("Legacy script plugins are no longer supported");
      hoverTranslator.stop();

      // 3. 悬浮气泡入口选择的旧脚本插件若已禁用，继续沿用正常的禁用服务回退策略
      apiTranslate.mockClear();
      document.body.innerHTML =
        '<main id="root"><p id="disabled-hover-target">Hello disabled hover</p></main>';
      const disabledHoverTranslator = createTranslator(
        {
          transOpen: "false",
          apiSlug: "google-fallback",
        },
        {
          preInit: true,
          transApis: [fallbackApi, { ...legacyScriptApi, isDisabled: true }],
          mouseHoverSetting: {
            useMouseHover: true,
            displayMode: "bubble",
            apiSlug: "legacy-script",
            mouseHoverKey: [],
            mouseHoverKey2: [],
          },
        }
      );
      await hoverNode(document.getElementById("disabled-hover-target"));
      await flushAsync();
      await flushAsync();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].apiSetting.apiSlug).toBe(
        "google-fallback"
      );
      disabledHoverTranslator.stop();
    });
  });

  test("reuses layout and content-role caches across batched rescan mutations", async () => {
    const style = document.createElement("style");
    style.textContent = "div { display: block; } span { display: inline; }";
    document.head.appendChild(style);
    const depth = 25;
    document.body.innerHTML = `<main id="root"><div id="container">${"<span>".repeat(depth)}<b id="leaf">Initial</b>${"</span>".repeat(depth)}</div></main>`;
    createTranslator({});
    await flushMutations();

    const spans = [...document.querySelectorAll("#container span")];
    const getComputedStyleSpy = jest.spyOn(window, "getComputedStyle");
    try {
      spans.forEach((span, i) => {
        const extra = document.createElement("span");
        extra.textContent = ` word-${i}`;
        span.appendChild(extra);
      });
      await flushMutations();
      expect(getComputedStyleSpy.mock.calls.length).toBeLessThan(600);
    } finally {
      getComputedStyleSpy.mockRestore();
    }
  });

  describe("in-place zero-reparenting hide in translation-only mode", () => {
    test("keeps Text and Element parentNode intact so React/Vue removeChild and insertBefore never throw NotFoundError", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="p">Original <strong>bold</strong> text</p></main>';
      const p = document.getElementById("p");
      const firstText = p.firstChild;
      const strong = p.querySelector("strong");
      const lastText = p.lastChild;
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `译文:${text}`,
      }));

      createTranslator({ transOnly: "true" });
      await flushMutations();

      expect(firstText.parentNode).toBe(p);
      expect(firstText.nodeValue).toBe("");
      expect(strong.parentNode).toBe(p);
      expect(strong.getAttribute("data-kiss-hidden")).toBe("true");
      expect(getComputedStyle(strong).display).toBe("none");
      expect(lastText.parentNode).toBe(p);
      expect(lastText.nodeValue).toBe("");

      // 模拟 React reconciler 的 insertBefore / removeChild，不应抛出 NotFoundError
      const inserted = document.createElement("em");
      inserted.textContent = "tag";
      expect(() => p.insertBefore(inserted, firstText)).not.toThrow();
      expect(() =>
        p.insertBefore(document.createTextNode(" "), strong)
      ).not.toThrow();
      expect(() => p.removeChild(firstText)).not.toThrow();
      expect(() => p.removeChild(strong)).not.toThrow();
      expect(() => p.removeChild(lastText)).not.toThrow();
    });

    test("detects dynamic Text node updates from React while hidden and retranslates without restoring stale text", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="price">Original price is cheap</p></main>';
      const p = document.getElementById("price");
      const textNode = p.firstChild;
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `ZH:${text}`,
      }));

      const translator = createTranslator({ transOnly: "true" });
      await flushMutations();

      expect(textNode.parentNode).toBe(p);
      expect(textNode.nodeValue).toBe("");
      expect(
        p.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
      ).toBe("ZH:Original price is cheap");

      apiTranslate.mockClear();
      textNode.nodeValue = "Updated price is expensive";
      await flushMutations();

      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe(
        "Updated price is expensive"
      );
      expect(textNode.nodeValue).toBe("");
      expect(
        p.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
      ).toBe("ZH:Updated price is expensive");

      // 切回双语并关闭后，恢复的必须是更新后的新文本而非旧原文
      translator.updateRule({ transOnly: "false" });
      await flushMutations();
      expect(textNode.nodeValue).toBe("Updated price is expensive");

      translator.disable();
      expect(p.textContent).toBe("Updated price is expensive");
    });

    test("clears stale translation when a hidden Text node is updated to a skipped numeric price", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="sku">In stock now</p></main>';
      const p = document.getElementById("sku");
      const textNode = p.firstChild;
      apiTranslate.mockResolvedValue({ trText: "现货供应" });

      createTranslator({ transOnly: "true" });
      await flushMutations();
      expect(textNode.nodeValue).toBe("");
      expect(
        p.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
      ).toBe("现货供应");

      apiTranslate.mockClear();
      textNode.nodeValue = "¥199.00";
      await flushMutations();

      expect(apiTranslate).not.toHaveBeenCalled();
      expect(p.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
      expect(textNode.nodeValue).toBe("¥199.00");
    });

    test("shows cached original text in hover bubble and survives bilingual round-trip with both transOrder modes", async () => {
      for (const transOrder of ["original-first", "translation-first"]) {
        document.body.innerHTML =
          '<main id="root"><p id="item">Hello <strong>world</strong> today</p></main>';
        const p = document.getElementById("item");
        const firstText = p.firstChild;
        const strong = p.querySelector("strong");
        apiTranslate.mockResolvedValue({ trText: "你好 世界 今天" });

        const translator = createTranslator(
          { transOnly: "true", transOrder },
          {
            mouseHoverSetting: {
              useMouseHover: true,
              displayMode: "bubble",
              mouseHoverKey: [],
              mouseHoverKey2: [],
            },
          }
        );
        await flushMutations();

        const wrapper = p.querySelector(`.${Translator.KISS_CLASS.warpper}`);
        await hoverNode(wrapper);
        jest.advanceTimersByTime(600);
        await flushAsync();

        expect(
          document.querySelector(`.${Translator.KISS_CLASS.hoverBubble}`)
            ?.textContent
        ).toBe("Hello world today");

        translator.updateRule({ transOnly: "false" });
        await flushMutations();
        expect(firstText.nodeValue).toBe("Hello ");
        expect(strong.hasAttribute("data-kiss-hidden")).toBe(false);
        expect(p.textContent).toContain("Hello world today");

        translator.updateRule({ transOnly: "true" });
        await flushMutations();
        expect(firstText.nodeValue).toBe("");
        expect(strong.getAttribute("data-kiss-hidden")).toBe("true");

        translator.disable();
        expect(p.textContent).toBe("Hello world today");
        expect(strong.hasAttribute("data-kiss-hidden")).toBe(false);
        translator.stop();
      }
    });

    test("defers automatic startup while document is interactive to avoid mutating DOM during initial hydration", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="ssr">Server rendered paragraph</p></main>';
      const readyState = jest
        .spyOn(document, "readyState", "get")
        .mockReturnValue("interactive");
      try {
        const translator = createTranslator({ transOpen: "true" });
        // 尚在 interactive 阶段，window load 与兜底超时均未触发前不篡改 DOM
        expect(
          document.querySelector(`.${Translator.KISS_CLASS.warpper}`)
        ).toBeNull();
        expect(apiTranslate).not.toHaveBeenCalled();

        window.dispatchEvent(new Event("load"));
        await flushAsync();
        await flushAsync();
        expect(apiTranslate).toHaveBeenCalledTimes(1);
        expect(
          document.querySelector(`.${Translator.KISS_CLASS.warpper}`)
        ).not.toBeNull();
        translator.stop();
      } finally {
        readyState.mockRestore();
      }
    });

    test("cancels deferred hydration auto-start if disabled or toggled before load", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="ssr">Server rendered paragraph</p></main>';
      const readyState = jest
        .spyOn(document, "readyState", "get")
        .mockReturnValue("interactive");
      try {
        const translator = createTranslator({ transOpen: "true" });
        translator.toggle();
        window.dispatchEvent(new Event("load"));
        jest.advanceTimersByTime(2000);
        await flushAsync();
        expect(apiTranslate).not.toHaveBeenCalled();
        expect(translator.rule.transOpen).toBe("false");
        translator.stop();
      } finally {
        readyState.mockRestore();
      }
    });

    test("does not resurrect text when a host framework clears a hidden Text node to empty string", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="err">Invalid input message</p></main>';
      const p = document.getElementById("err");
      const textNode = p.firstChild;
      apiTranslate.mockResolvedValue({ trText: "无效输入提示" });

      const translator = createTranslator({ transOnly: "true" });
      await flushMutations();
      expect(textNode.nodeValue).toBe("");
      expect(
        p.querySelector(`.${Translator.KISS_CLASS.inner}`).textContent
      ).toBe("无效输入提示");

      // 模拟 React 清空错误提示 {errorMsg = ""}，外部对空文本节点再次写 ""
      textNode.nodeValue = "";
      await flushMutations();

      expect(p.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
      translator.disable();
      expect(textNode.nodeValue).toBe("");
      expect(p.textContent).toBe("");
    });

    test("keeps inline hover-reverted original visible across favorite highlight updates, wrapOriginal toggles, and wrapper removal", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Hello native world</p></main>';
      const target = document.getElementById("target");
      apiTranslate.mockResolvedValue({ trText: "你好原生世界" });

      const translator = createTranslator(
        {
          transOnly: "true",
          transOnlyRevert: "true",
          transOnlyRevertDelay: "0.3",
          highlightWords: OPT_HIGHLIGHT_WORDS_BEFORETRANS,
        },
        { minLength: 0 },
        []
      );
      await flushMutations();

      const wrapper = target.querySelector(`.${Translator.KISS_CLASS.warpper}`);
      const inner = wrapper.querySelector(`.${Translator.KISS_CLASS.inner}`);

      // 悬浮临时还原原文（此时 inner 被隐藏，原文可见）
      inner.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      jest.advanceTimersByTime(300);
      expect(inner.style.display).toBe("none");
      expect(target.textContent).toContain("Hello native world");

      // 悬浮态中变更收藏词：不应将原文再次隐藏导致原文与译文同时不可见
      document.dispatchEvent(
        new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
          detail: { word: "native", isFavorite: true },
        })
      );
      expect(inner.style.display).toBe("none");
      expect(
        target
          .querySelector(`.${Translator.KISS_CLASS.highlight}`)
          ?.hasAttribute("data-kiss-hidden")
      ).toBe(false);

      // 悬浮态中切换 wrapOriginal：原文应继续保持可见
      translator.updateRule({ wrapOriginal: "true" });
      await flushAsync();
      const origWrapper = target.querySelector(
        `.${Translator.KISS_CLASS.original}`
      );
      expect(origWrapper).not.toBeNull();
      expect(origWrapper.hasAttribute("data-kiss-hidden")).toBe(false);

      // 悬浮态中关闭/重建译文后，mouseout 不应死锁后续悬浮还原
      translator.disable();
      expect(target.textContent).toBe("Hello native world");
      document.body.dispatchEvent(
        new MouseEvent("mouseout", {
          bubbles: true,
          relatedTarget: document.body,
        })
      );

      translator.enable();
      await flushMutations();
      const nextInner = target.querySelector(`.${Translator.KISS_CLASS.inner}`);
      nextInner.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      jest.advanceTimersByTime(300);
      expect(nextInner.style.display).toBe("none");
      expect(
        target
          .querySelector(`.${Translator.KISS_CLASS.original}`)
          ?.hasAttribute("data-kiss-hidden")
      ).toBe(false);
    });

    test("injects hidden-original CSS into shadow roots and avoids head style injection when idle", async () => {
      document.body.innerHTML = '<main id="root"><div id="host"></div></main>';
      const idle = createTranslator({ transOpen: "false" }, { preInit: false });
      expect(
        document.head.querySelector('style[data-emotion="kiss-text"]')
      ).toBeNull();
      idle.stop();

      const host = document.getElementById("host");
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = "<p>Shadow <strong>original</strong> text</p>";
      apiTranslate.mockResolvedValue({ trText: "影子译文" });
      // 触发 <style> 回退路径以便直接断言注入的 CSS 文本
      global.CSSStyleSheet = undefined;

      createTranslator({ hasShadowroot: "true", transOnly: "true" });
      await flushMutations();

      const shadowStyle = shadow.querySelector("style");
      expect(shadowStyle?.textContent).toContain(
        '[data-kiss-hidden="true"] { display: none !important; }'
      );
      expect(
        shadow.querySelector("strong")?.getAttribute("data-kiss-hidden")
      ).toBe("true");
    });

    test.each(["original-first", "translation-first"])(
      "recovers hidden Text nodes after parent.normalize() and ancestor.normalize() without rescan or blank restore (%s)",
      async (transOrder) => {
        document.body.innerHTML =
          '<main id="root"><p id="mixed">Hello <strong>bold</strong> world</p><p id="plain">Plain paragraph</p></main>';
        const root = document.getElementById("root");
        const mixed = document.getElementById("mixed");
        const plain = document.getElementById("plain");
        const [firstText, strong, lastText] = [...mixed.childNodes];
        const plainText = plain.firstChild;
        apiTranslate.mockImplementation(async ({ text }) => ({
          trText: `ZH:${text}`,
        }));

        const translator = createTranslator({
          transOnly: "true",
          transOrder,
        });
        await flushMutations();

        const mixedWrapper = mixed.querySelector(
          `.${Translator.KISS_CLASS.warpper}`
        );
        const plainWrapper = plain.querySelector(
          `.${Translator.KISS_CLASS.warpper}`
        );
        expect(mixedWrapper).not.toBeNull();
        expect(plainWrapper).not.toBeNull();
        apiTranslate.mockClear();

        // 宿主调用 parent.normalize() 会移除置空的 Text 节点；扩展应将其按原位重挂且不触发重扫
        mixed.normalize();
        plain.normalize();
        await flushMutations();

        expect(apiTranslate).not.toHaveBeenCalled();
        expect(mixed.contains(mixedWrapper)).toBe(true);
        expect(plain.contains(plainWrapper)).toBe(true);
        expect(firstText.parentNode).toBe(mixed);
        expect(lastText.parentNode).toBe(mixed);
        expect(plainText.parentNode).toBe(plain);
        expect(firstText.nodeValue).toBe("");
        expect(lastText.nodeValue).toBe("");
        expect(plainText.nodeValue).toBe("");
        const expectedMixedOrder =
          transOrder === "translation-first"
            ? [mixedWrapper, firstText, strong, lastText]
            : [firstText, strong, lastText, mixedWrapper];
        expect([...mixed.childNodes]).toEqual(expectedMixedOrder);

        // 切回双语应完整恢复原文顺序与内容
        translator.updateRule({ transOnly: "false" });
        await flushMutations();
        expect(firstText.nodeValue).toBe("Hello ");
        expect(lastText.nodeValue).toBe(" world");
        expect(plainText.nodeValue).toBe("Plain paragraph");
        expect(mixed.textContent).toContain("Hello bold world");
        expect(plain.textContent).toContain("Plain paragraph");

        // 再次切回仅译文并由祖先容器触发 normalize()，关闭翻译后仍应完整恢复
        translator.updateRule({ transOnly: "true" });
        await flushMutations();
        apiTranslate.mockClear();
        root.normalize();
        await flushMutations();
        expect(apiTranslate).not.toHaveBeenCalled();
        expect(plainText.parentNode).toBe(plain);

        translator.disable();
        expect(mixed.textContent).toBe("Hello bold world");
        expect([...mixed.childNodes]).toEqual([firstText, strong, lastText]);
        expect(plain.textContent).toBe("Plain paragraph");
        expect([...plain.childNodes]).toEqual([plainText]);
      }
    );

    test("restores original text when toggled, disabled, hovered, or rescanned right after parent.normalize()", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Hello <em>inline</em> world</p></main>';
      const target = document.getElementById("target");
      const [firstText, em, lastText] = [...target.childNodes];
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `ZH:${text}`,
      }));

      const translator = createTranslator({
        transOnly: "true",
        transOnlyRevert: "true",
        transOnlyRevertDelay: "0.3",
      });
      await flushMutations();
      apiTranslate.mockClear();

      // 1. normalize() 后在 MutationObserver 触发前切回双语（经 #reIOViewNodes 调度），应完整恢复且不重扫
      target.normalize();
      expect(firstText.parentNode).toBeNull();
      expect(lastText.parentNode).toBeNull();
      translator.updateRule({ transOnly: "false" });
      await flushMutations();
      expect(firstText.parentNode).toBe(target);
      expect(lastText.parentNode).toBe(target);
      expect(firstText.nodeValue).toBe("Hello ");
      expect(lastText.nodeValue).toBe(" world");
      expect(apiTranslate).not.toHaveBeenCalled();

      // 2. 切回仅译文后同步 normalize() + 悬浮临时还原（同步触发 #restoreOriginal），原文不得留白
      translator.updateRule({ transOnly: "true" });
      await flushMutations();
      apiTranslate.mockClear();
      const inner = target.querySelector(`.${Translator.KISS_CLASS.inner}`);
      inner.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      target.normalize();
      expect(firstText.parentNode).toBeNull();
      jest.advanceTimersByTime(300);
      expect(firstText.parentNode).toBe(target);
      expect(lastText.parentNode).toBe(target);
      expect(firstText.nodeValue).toBe("Hello ");
      expect(lastText.nodeValue).toBe(" world");
      expect(inner.style.display).toBe("none");
      document.body.dispatchEvent(
        new MouseEvent("mouseout", {
          bubbles: true,
          relatedTarget: document.body,
        })
      );
      await flushMutations();
      expect(apiTranslate).not.toHaveBeenCalled();

      // 3. 同步 normalize() + rescan()（同步触发 #restoreOriginal），原文不得丢失且可重新翻译
      target.normalize();
      expect(firstText.parentNode).toBeNull();
      translator.rescan();
      await flushMutations();
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(
        target.querySelector(`.${Translator.KISS_CLASS.inner}`)?.textContent
      ).toContain("ZH:");

      // 4. 同步 normalize() + disable()（同步触发 #restoreOriginal），不得留下空白容器
      target.normalize();
      expect(firstText.parentNode).toBeNull();
      expect(lastText.parentNode).toBeNull();
      translator.disable();
      expect(target.textContent).toBe("Hello inline world");
      expect([...target.childNodes]).toEqual([firstText, em, lastText]);
    });

    test("preserves hidden original text when a real DOM edit and parent.normalize() occur in the same turn", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="target">Hello</p></main>';
      const target = document.getElementById("target");
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `ZH:${text}`,
      }));

      const translator = createTranslator({ transOnly: "true" });
      await flushMutations();
      const wrapper = target.querySelector(`.${Translator.KISS_CLASS.warpper}`);
      apiTranslate.mockClear();

      target.insertBefore(document.createTextNode(" world"), wrapper);
      target.normalize();
      await flushMutations();

      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe("Hello world");
      expect(
        target.querySelector(`.${Translator.KISS_CLASS.inner}`)?.textContent
      ).toBe("ZH:Hello world");

      translator.disable();
      expect(target.textContent).toBe("Hello world");
    });

    test("distinguishes intentional framework Text removal from parent.normalize()", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="single">Conditional message</p><p id="mixed">Prefix <strong>bold</strong></p><p id="sync">Sync removed</p></main>';
      const single = document.getElementById("single");
      const mixed = document.getElementById("mixed");
      const sync = document.getElementById("sync");
      const singleText = single.firstChild;
      const mixedFirstText = mixed.firstChild;
      const syncText = sync.firstChild;
      apiTranslate.mockImplementation(async ({ text }) => ({
        trText: `ZH:${text}`,
      }));

      const translator = createTranslator({ transOnly: "true" });
      await flushMutations();
      apiTranslate.mockClear();

      // 1. 框架主动 removeChild 移除单文本节点：哨兵仍在 wrapper 内，应触发重扫移除过期译文且不复活文本
      single.removeChild(singleText);
      // 2. 框架主动移除混合段落中的前缀文本：仅重译剩余 <strong>，不复活 Prefix
      mixed.removeChild(mixedFirstText);
      await flushMutations();

      expect(
        single.querySelector(`.${Translator.KISS_CLASS.warpper}`)
      ).toBeNull();
      expect(single.textContent).toBe("");
      expect(apiTranslate).toHaveBeenCalledTimes(1);
      expect(apiTranslate.mock.calls[0][0].text).toBe("bold");
      expect(
        mixed.querySelector(`.${Translator.KISS_CLASS.inner}`)?.textContent
      ).toBe("ZH:bold");

      // 3. 框架主动 removeChild 后立即同步 disable()：也不得复活被移除文本
      sync.removeChild(syncText);
      translator.disable();
      expect(single.textContent).toBe("");
      expect(mixed.textContent).toBe("bold");
      expect(sync.textContent).toBe("");
    });

    test("does not resurrect text when framework clears hidden Text to empty string and calls normalize() in the same turn", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="err">Invalid input message</p></main>';
      const p = document.getElementById("err");
      const textNode = p.firstChild;
      apiTranslate.mockResolvedValue({ trText: "无效输入提示" });

      const translator = createTranslator({ transOnly: "true" });
      await flushMutations();

      textNode.nodeValue = "";
      p.normalize();
      await flushMutations();

      expect(p.querySelector(`.${Translator.KISS_CLASS.warpper}`)).toBeNull();
      translator.disable();
      expect(p.textContent).toBe("");
    });

    test("avoids infinite loop when a page MutationObserver repeatedly calls normalize() and still restores original on disable", async () => {
      document.body.innerHTML =
        '<main id="root"><p id="loop">Guarded text</p></main>';
      const p = document.getElementById("loop");
      apiTranslate.mockResolvedValue({ trText: "受保护译文" });

      const translator = createTranslator({ transOnly: "true" });
      await flushMutations();
      apiTranslate.mockClear();

      let normalizeCalls = 0;
      const hostileObserver = new MutationObserver(() => {
        if (normalizeCalls < 20) {
          normalizeCalls += 1;
          p.normalize();
        }
      });
      hostileObserver.observe(p, { childList: true });
      try {
        p.normalize();
        await flushMutations();

        expect(normalizeCalls).toBeLessThan(10);
        expect(apiTranslate).not.toHaveBeenCalled();
        expect(
          p.querySelector(`.${Translator.KISS_CLASS.inner}`)?.textContent
        ).toBe("受保护译文");
      } finally {
        hostileObserver.disconnect();
      }

      translator.disable();
      expect(p.textContent).toBe("Guarded text");
    });
  });
});
