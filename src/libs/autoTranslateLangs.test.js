jest.mock("./browser", () => ({
  browser: {
    i18n: {
      detectLanguage: jest.fn(),
    },
  },
}));
jest.mock("./subRules", () => ({ loadOrFetchSubRules: jest.fn() }));
jest.mock("./sync", () => ({ trySyncRules: jest.fn() }));

const { browser } = require("./browser");
const { GLOBAL_KEY, GLOBLA_RULE, DEFAULT_SETTING } = require("../config");
const { deriveRuleContext } = require("./rules");
const {
  canAutoTranslatePage,
  samplePageText,
  shouldAutoTranslatePage,
} = require("./autoTranslateLangs");

describe("samplePageText", () => {
  beforeEach(() => {
    document.title = "";
    document.documentElement.innerHTML = "<head></head><body></body>";
  });

  test("samples title and visible body text while ignoring non-content, notranslate, and hidden ancestors without mutating DOM", () => {
    document.title = "京东商品详情";
    document.body.innerHTML = `
      <script>var ignored = "should not appear";</script>
      <style>.hidden { color: red; }</style>
      <div hidden>隐藏区块</div>
      <span aria-hidden="true">辅助隐藏</span>
      <div style="display: none"><p>祖先隐藏文本</p></div>
      <div class="notranslate">不翻译区块</div>
      <span translate="no">NoTranslateTag</span>
      <main><p>苹果笔记本电脑官方旗舰店现货顺丰包邮。</p></main>
    `;
    const beforeHtml = document.body.innerHTML;
    const sample = samplePageText(document);

    expect(sample).toContain("京东商品详情");
    expect(sample).toContain("苹果笔记本电脑官方旗舰店现货顺丰包邮。");
    expect(sample).not.toContain("should not appear");
    expect(sample).not.toContain("隐藏区块");
    expect(sample).not.toContain("辅助隐藏");
    expect(sample).not.toContain("祖先隐藏文本");
    expect(sample).not.toContain("不翻译区块");
    expect(sample).not.toContain("NoTranslateTag");
    expect(document.body.innerHTML).toBe(beforeHtml);
  });

  test("caps sample length for large documents", () => {
    document.title = "Title";
    document.body.innerHTML = `<p>${"这是一个很长的中文段落。".repeat(200)}</p>`;
    const sample = samplePageText(document, 120);
    expect(sample.length).toBeLessThanOrEqual(125);
  });
});

describe("shouldAutoTranslatePage rule precedence", () => {
  const href = "https://item.jd.com/100012345.html";
  const zhDoc = () => {
    document.title = "京东商品详情页";
    document.body.innerHTML =
      "<main><p>苹果笔记本电脑官方旗舰店，现货顺丰包邮，支持七天无理由退货。</p></main>";
    return document;
  };
  const enDoc = () => {
    document.title = "Product Overview";
    document.body.innerHTML =
      "<main><p>The complete technical specification and user manual for this laptop model.</p></main>";
    return document;
  };

  beforeEach(() => {
    document.title = "";
    document.documentElement.lang = "";
    document.documentElement.innerHTML = "<head></head><body></body>";
    browser.i18n.detectLanguage.mockReset();
    browser.i18n.detectLanguage.mockResolvedValue({
      isReliable: false,
      languages: [],
    });
  });

  test("auto-translates when global transOpen is false and detected language is in autoTranslateLangs", async () => {
    const { effective: rule } = deriveRuleContext(href, {
      personalRules: [{ ...GLOBLA_RULE, transOpen: "false", toLang: "en" }],
    });
    expect(rule.transOpen).toBe("false");
    expect(rule.transOpenExplicit).toBe(false);
    expect(
      canAutoTranslatePage(rule, {
        ...DEFAULT_SETTING,
        autoTranslateLangs: ["zh-CN"],
      })
    ).toBe(true);

    const shouldTranslate = await shouldAutoTranslatePage({
      rule,
      setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
      doc: zhDoc(),
    });
    expect(shouldTranslate).toBe(true);
  });

  test("auto-translates when a site rule exists only for selectors and inherits global transOpen (*)", async () => {
    const { effective: rule } = deriveRuleContext(href, {
      personalRules: [
        {
          pattern: "item.jd.com",
          selector: ".sku-name",
          transOpen: GLOBAL_KEY,
        },
        { ...GLOBLA_RULE, transOpen: "false", toLang: "en" },
      ],
    });
    expect(rule.transOpen).toBe("false");
    expect(rule.transOpenExplicit).toBe(false);

    const shouldTranslate = await shouldAutoTranslatePage({
      rule,
      setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
      doc: zhDoc(),
    });
    expect(shouldTranslate).toBe(true);
  });

  test("respects an explicit personal site rule with transOpen: false", async () => {
    const { effective: rule } = deriveRuleContext(href, {
      personalRules: [
        { pattern: "item.jd.com", transOpen: "false" },
        { ...GLOBLA_RULE, transOpen: "false", toLang: "en" },
      ],
    });
    expect(rule.transOpen).toBe("false");
    expect(rule.transOpenExplicit).toBe(true);
    expect(
      canAutoTranslatePage(rule, {
        ...DEFAULT_SETTING,
        autoTranslateLangs: ["zh-CN"],
      })
    ).toBe(false);

    const shouldTranslate = await shouldAutoTranslatePage({
      rule,
      setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
      doc: zhDoc(),
    });
    expect(shouldTranslate).toBe(false);
  });

  test("respects an explicit subscription site rule with transOpen: false", async () => {
    const { effective: rule } = deriveRuleContext(href, {
      personalRules: [{ ...GLOBLA_RULE, transOpen: "false", toLang: "en" }],
      subRules: [{ pattern: "item.jd.com", transOpen: "false" }],
    });
    expect(rule.transOpen).toBe("false");
    expect(rule.transOpenExplicit).toBe(true);

    const shouldTranslate = await shouldAutoTranslatePage({
      rule,
      setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
      doc: zhDoc(),
    });
    expect(shouldTranslate).toBe(false);
  });

  test("does not auto-translate non-matching English or Spanish pages", async () => {
    const { effective: rule } = deriveRuleContext(href, {
      personalRules: [{ ...GLOBLA_RULE, transOpen: "false", toLang: "en" }],
    });

    expect(
      await shouldAutoTranslatePage({
        rule,
        setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
        doc: enDoc(),
      })
    ).toBe(false);

    document.title = "Guía de usuario";
    document.body.innerHTML =
      "<main><p>Este documento explica cómo configurar la extensión en el navegador paso a paso.</p></main>";
    expect(
      await shouldAutoTranslatePage({
        rule,
        setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
        doc: document,
      })
    ).toBe(false);
  });

  test("does not auto-translate English pages with CJK switcher links/brackets and html[lang=en]", async () => {
    const { effective: rule } = deriveRuleContext(href, {
      personalRules: [{ ...GLOBLA_RULE, transOpen: "false", toLang: "en" }],
    });
    document.documentElement.lang = "en";
    document.title = "Docs [中文文档 / 简体中文]";
    document.body.innerHTML =
      "<nav><a>中文（简体）</a><a>Docs</a></nav><main><p>Quick start guide</p></main>";

    browser.i18n.detectLanguage.mockResolvedValueOnce({
      isReliable: true,
      languages: [{ language: "en", percentage: 84 }],
    });
    expect(
      await shouldAutoTranslatePage({
        rule,
        setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
        doc: document,
      })
    ).toBe(false);
    expect(browser.i18n.detectLanguage).toHaveBeenCalledTimes(1);

    // 无可用 CLD3 时仍由 html[lang=en] 与拉丁启发式兜底，不误触发中文自动翻译
    expect(
      await shouldAutoTranslatePage({
        rule,
        setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
        doc: document,
      })
    ).toBe(false);
  });

  test("respects skipLangs, target language match, and empty default autoTranslateLangs", async () => {
    const { effective: rule } = deriveRuleContext(href, {
      personalRules: [{ ...GLOBLA_RULE, transOpen: "false", toLang: "en" }],
    });

    // 默认空列表保持完全向后兼容
    expect(
      await shouldAutoTranslatePage({
        rule,
        setting: { ...DEFAULT_SETTING, autoTranslateLangs: [] },
        doc: zhDoc(),
      })
    ).toBe(false);

    // 若该语言同时在 skipLangs 中则不自动翻译
    expect(
      await shouldAutoTranslatePage({
        rule,
        setting: {
          ...DEFAULT_SETTING,
          skipLangs: ["zh-CN"],
          autoTranslateLangs: ["zh-CN"],
        },
        doc: zhDoc(),
      })
    ).toBe(false);

    // 页面语言与目标语言相同时不自动翻译
    expect(
      await shouldAutoTranslatePage({
        rule: { ...rule, toLang: "zh-CN" },
        setting: { ...DEFAULT_SETTING, autoTranslateLangs: ["zh-CN"] },
        doc: zhDoc(),
      })
    ).toBe(false);
  });
});
