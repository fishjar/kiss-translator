import {
  checkRules,
  deriveRuleContext,
  matchesRulePattern,
  matchRule,
  saveRule,
} from "./rules";
import { getDomainOptions, toSiteRulePattern } from "./url";
import { getDisabledSubRules, getRulesWithDefault, saveEdit } from "./storage";
import { loadOrFetchSubRules } from "./subRules";
import { BUILTIN_RULES, GLOBLA_RULE } from "../config/rules";
import { OPT_TRANS_MICROSOFT, OPT_TRANS_TENCENT } from "../config/api";
import { DEFAULT_API_SETTING } from "../config";

jest.mock("./storage", () => ({
  getRulesWithDefault: jest.fn(),
  saveEdit: jest.fn(),
  getDisabledSubRules: jest.fn(),
}));

jest.mock("./subRules", () => ({
  loadOrFetchSubRules: jest.fn(),
}));

jest.mock("./sync", () => ({
  trySyncRules: jest.fn(),
}));

jest.mock("./log", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      kissLog: jest.fn(),
      LogLevel: {
        INFO: { value: 3 },
      },
    }))()
  )
);

// Translator 链路集成测试所需的替身（与 translator.test.js 相同的模式）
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

test("uses Microsoft as the default webpage translator", () => {
  expect(GLOBLA_RULE.apiSlug).toBe(OPT_TRANS_MICROSOFT);
});

describe("official rule URL boundaries", () => {
  test.each([
    ["http://github.com/jackc/pgx", true],
    ["https://github.com/jackc/pgx", true],
    ["https://pkg.go.dev/github.com/jackc/pgx/v5#section-readme", false],
    ["https://docs.github.com/en", false],
    ["https://github.com.example.org/", false],
  ])("GitHub rule matches %s: %s", (href, expected) => {
    const githubRule = BUILTIN_RULES.find((rule) =>
      matchesRulePattern("https://github.com/jackc/pgx", rule.pattern)
    );
    expect(githubRule.autoScan).toBe("false");
    expect(matchesRulePattern(href, githubRule.pattern)).toBe(expected);
  });

  test.each([
    ["https://twitter.com/user", "://twitter.com/, https://x.com/", true],
    ["https://x.com/user", "://twitter.com/, https://x.com/", true],
    ["http://x.com/user", "://twitter.com/, https://x.com/", false],
    [
      "https://example.org/twitter.com/user",
      "://twitter.com/, https://x.com/",
      false,
    ],
    ["https://go.dev/doc/install", "://go.dev/doc/", true],
    ["https://go.dev/tour/", "://go.dev/doc/", false],
    ["https://example.org/go.dev/doc/install", "://go.dev/doc/", false],
    ["https://github.com:8443/project", "://github.com/", true],
    ["https://example.org/path/https://github.com/", "://github.com/", false],
    ["https://example.org/?next=https://github.com/", "://github.com/", false],
    ["https://github.com@example.org/", "://github.com/", false],
    ["ftp://github.com/", "://github.com/", false],
    ["https://team.notion.site/page", "://*.notion.site/", true],
    ["https://notion.site/page", "://*.notion.site/", false],
    ["https://team.notion.site.example.org/", "://*.notion.site/", false],
    [
      "https://example.org/?next=https://team.notion.site/",
      "://*.notion.site/",
      false,
    ],
    ["http://localhost:3000/page", "://localhost:3000/", true],
    ["http://localhost:3001/page", "://localhost:3000/", false],
    ["http://localhost/page", "://localhost:80/", true],
    ["http://localhost:3001/page", "://localhost:*/", true],
    ["http://localhost/page", "://localhost:*/", false],
    ["http://[::1]:3000/page", "://[::1]:3000/", true],
    ["https://bugs.example.org/show_bug.cgi?id=1", "/show_bug.cgi", true],
  ])("matches %s against %s: %s", (href, pattern, expected) => {
    expect(matchesRulePattern(href, pattern)).toBe(expected);
  });

  test.each([
    ["https://pkg.go.dev/github.com/jackc/pgx/v5#section-readme", "true"],
    ["https://github.com/jackc/pgx", "false"],
  ])("resolves autoScan for %s to %s", (href, autoScan) => {
    const context = deriveRuleContext(href, {
      personalRules: [{ ...GLOBLA_RULE, autoScan: "true" }],
      subRules: BUILTIN_RULES,
    });
    expect(context.effective.autoScan).toBe(autoScan);
  });
});

describe("Telegram client rules", () => {
  const effectiveRule = (href) =>
    deriveRuleContext(href, {
      personalRules: [GLOBLA_RULE],
      subRules: BUILTIN_RULES,
    }).effective;

  afterEach(() => {
    document.body.innerHTML = "";
  });

  test.each([
    "https://web.telegram.org/k/",
    "https://web.telegram.org/k/#@telegram",
  ])(
    "selects Web K message bodies without duplicate outer messages: %s",
    (href) => {
      document.body.innerHTML = `
      <aside><span class="translatable-message" id="sidebar">Chat preview</span></aside>
      <main class="bubbles">
        <div class="message"><span class="translatable-message" id="incoming">Hello <b>world</b></span><span class="time">12:00</span></div>
        <div class="message" id="outgoing">Plain outgoing message<span class="time">12:01</span><reactions-element>1</reactions-element><button>Reply</button></div>
        <div class="message"><span class="translatable-message" id="caption">Photo caption</span></div>
      </main>`;
      const rule = effectiveRule(href);
      expect(rule.autoScan).toBe("false");
      expect(document.querySelector(rule.rootsSelector)).toBe(document.body);
      expect(
        Array.from(document.querySelectorAll(rule.selector), (el) => el.id)
      ).toEqual(["incoming", "outgoing", "caption"]);
      expect(document.querySelector(".time").matches(rule.ignoreSelector)).toBe(
        true
      );
      expect(
        document.querySelector("reactions-element").matches(rule.ignoreSelector)
      ).toBe(true);
      expect(
        document.querySelector("button").matches(rule.ignoreSelector)
      ).toBe(true);
    }
  );

  test("retains Web A roots and message selectors", () => {
    const rule = effectiveRule("https://web.telegram.org/a/#@telegram");
    expect(rule.rootsSelector).toBe(".Transition");
    expect(rule.selector).toBe(".text-content, .embedded-text-wrapper");
  });
});

test("keeps an explicitly stored Tencent global rule", async () => {
  getDisabledSubRules.mockResolvedValue([]);
  getRulesWithDefault.mockResolvedValue([
    { pattern: "*", apiSlug: OPT_TRANS_TENCENT },
  ]);

  const rule = await matchRule("https://example.com", {
    injectRules: false,
    subrulesList: [],
  });

  expect(rule.apiSlug).toBe(OPT_TRANS_TENCENT);
});

describe("rules enabled state", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getDisabledSubRules.mockResolvedValue([]);
    loadOrFetchSubRules.mockResolvedValue([]);
    saveEdit.mockImplementation(async (_key, update) => ({
      value: update(await getRulesWithDefault()),
      changed: true,
    }));
  });

  test("matches legacy personal rules without enabled field", async () => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        selector: "article",
      },
      {
        pattern: "*",
        selector: "p",
        transOpen: "false",
      },
    ]);

    const rule = await matchRule("https://example.com/post", {
      injectRules: false,
      subrulesList: [],
    });

    expect(rule.pattern).toBe("example.com");
    expect(rule.selector).toBe("article");
  });

  test("skips disabled personal rules and falls back to subscription rules", async () => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        enabled: false,
        selector: "article",
      },
      {
        pattern: "*",
        selector: "p",
        transOpen: "false",
      },
    ]);
    loadOrFetchSubRules.mockResolvedValue([
      {
        pattern: "example.com",
        selector: ".sub-rule",
      },
    ]);

    const rule = await matchRule("https://example.com/post", {
      injectRules: true,
      subrulesList: [
        { url: "https://rules.example/main.json", selected: true },
      ],
    });

    expect(rule.pattern).toBe("example.com");
    expect(rule.selector).toBe(".sub-rule");
  });

  test("skips disabled personal rules and falls back to global rules", async () => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        enabled: false,
        selector: "article",
      },
      {
        pattern: "*",
        selector: "p",
        transOpen: "false",
      },
    ]);

    const rule = await matchRule("https://example.com/post", {
      injectRules: false,
      subrulesList: [],
    });

    expect(rule.pattern).toBe("*");
    expect(rule.selector).toBe("p");
  });

  test.each([
    ["inherits the global setting", "true", "*", "true"],
    ["overrides the global setting on", "false", "true", "true"],
    ["overrides the global setting off", "true", "false", "false"],
  ])("%s", async (_, globalValue, siteValue, expectedValue) => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        selector: "article",
        isPlainText: siteValue,
      },
      {
        pattern: "*",
        selector: "p",
        isPlainText: globalValue,
      },
    ]);

    const rule = await matchRule("https://example.com/post", {
      injectRules: false,
      subrulesList: [],
    });

    expect(rule.isPlainText).toBe(expectedValue);
  });

  test.each([
    [
      "inherits original wrapping and style",
      "true",
      "blockquote",
      "*",
      "*",
      "true",
      "blockquote",
    ],
    [
      "overrides original wrapping and style",
      "false",
      "style_none",
      "true",
      "highlight",
      "true",
      "highlight",
    ],
  ])(
    "%s",
    async (
      _,
      globalWrap,
      globalStyle,
      siteWrap,
      siteStyle,
      expectedWrap,
      expectedStyle
    ) => {
      getRulesWithDefault.mockResolvedValue([
        {
          pattern: "example.com",
          selector: "article",
          wrapOriginal: siteWrap,
          originalTextStyle: siteStyle,
        },
        {
          pattern: "*",
          selector: "p",
          wrapOriginal: globalWrap,
          originalTextStyle: globalStyle,
        },
      ]);

      const rule = await matchRule("https://example.com/post", {
        injectRules: false,
        subrulesList: [],
      });

      expect(rule.wrapOriginal).toBe(expectedWrap);
      expect(rule.originalTextStyle).toBe(expectedStyle);
    }
  );

  test("rebases a popup intent without mutating the latest rules or request", async () => {
    const existing = Object.freeze({
      pattern: "example.com",
      selector: "article",
      transOpen: "false",
    });
    const other = Object.freeze({ pattern: "other.example", selector: "main" });
    const latest = Object.freeze([
      other,
      existing,
      Object.freeze({ ...GLOBLA_RULE }),
    ]);
    const request = Object.freeze({
      pattern: "example.com",
      transOpen: "true",
    });
    getRulesWithDefault.mockResolvedValue(latest);
    await saveRule(request);
    const result = (await saveEdit.mock.results[0].value).value;
    expect(result[0]).toMatchObject({
      pattern: "example.com",
      selector: "article",
      transOpen: "true",
    });
    expect(result[1]).toBe(other);
    expect(latest).toEqual([other, existing, GLOBLA_RULE]);
  });

  test("saves a site rule ahead of broader legacy rules and updates it by exact pattern", async () => {
    const pattern = "://github.com/";
    const legacy = { pattern: "github.com", transOpen: "false" };
    const wildcard = { pattern: "*.com", transOpen: "false" };
    const href = "https://github.com/project";
    getRulesWithDefault.mockResolvedValue([wildcard, legacy, GLOBLA_RULE]);

    await saveRule({ pattern, transOpen: "true" });
    const firstSave = (await saveEdit.mock.results[0].value).value;
    expect(firstSave[0]).toMatchObject({ pattern, transOpen: "true" });
    expect(firstSave.slice(1)).toEqual([wildcard, legacy, GLOBLA_RULE]);
    expect(
      deriveRuleContext(href, { personalRules: firstSave }).site.pattern
    ).toBe(pattern);

    getRulesWithDefault.mockResolvedValue([
      wildcard,
      { ...firstSave[0], selector: "article" },
      legacy,
      GLOBLA_RULE,
    ]);
    await saveRule({ pattern, toLang: "zh-CN" });
    const secondSave = (await saveEdit.mock.results[1].value).value;
    expect(secondSave[0]).toMatchObject({ pattern, selector: "article" });
    expect(secondSave.slice(1)).toEqual([wildcard, legacy, GLOBLA_RULE]);
  });

  test.each([
    ["https://example.com/page", ["://example.com/"]],
    [
      "https://docs.example.com/page",
      ["://docs.example.com/", "://*.example.com/"],
    ],
    [
      "https://a.b.example.com/page",
      ["://a.b.example.com/", "://*.b.example.com/"],
    ],
    [
      "http://localhost:3000/page",
      ["://localhost:3000/", "://localhost:*/", "://localhost/"],
    ],
    ["http://[::1]:3000/page", ["://[::1]:3000/", "://[::1]:*/", "://[::1]/"]],
    [
      "file:///C:/docs/my%20notes.html",
      ["/C:/docs/my%20notes.html", "/C:/docs/*", "*.html", "my%20notes.html"],
    ],
  ])(
    "every generated site rule option matches its source page: %s",
    (href, expectedPatterns) => {
      const patterns = getDomainOptions(href).map((scope) =>
        toSiteRulePattern(href, scope)
      );
      expect(patterns).toEqual(expectedPatterns);
      for (const pattern of patterns) {
        expect(matchesRulePattern(href, pattern)).toBe(true);
      }
    }
  );

  test("preserves subscription selectors when a popup saves a new site rule", async () => {
    const pattern = "://github.com/";
    const href = "https://github.com/project";
    const subRules = [
      { pattern: "://github.com/", selector: ".markdown-body" },
    ];
    getRulesWithDefault.mockResolvedValue([GLOBLA_RULE]);

    await saveRule({ pattern, href, toLang: "zh-CN" });
    const savedRules = (await saveEdit.mock.results[0].value).value;
    expect(savedRules[0].selector).toBe("");
    expect(
      deriveRuleContext(href, { personalRules: savedRules, subRules }).effective
    ).toMatchObject({
      selector: ".markdown-body",
      toLang: "zh-CN",
    });
  });

  test("inherits advanced fields and selector patches from an existing legacy personal rule without mutating it", async () => {
    const pattern = "://example.com/";
    const href = "https://example.com/post";
    const legacy = {
      pattern: "example.com",
      selector: "+.article",
      keepSelector: ".keep",
      terms: "foo=bar",
    };
    const subRules = [{ pattern: "://example.com/", selector: ".sub-main" }];
    getRulesWithDefault.mockResolvedValue([legacy, GLOBLA_RULE]);

    await saveRule({ pattern, href, toLang: "ja" });
    const savedRules = (await saveEdit.mock.results[0].value).value;
    expect(savedRules[0]).toMatchObject({
      pattern,
      selector: "+.article",
      keepSelector: ".keep",
      terms: "foo=bar",
      toLang: "ja",
    });
    expect(savedRules[0]).not.toHaveProperty("href");
    expect(savedRules.slice(1)).toEqual([legacy, GLOBLA_RULE]);
    expect(
      deriveRuleContext(href, { personalRules: savedRules, subRules }).effective
    ).toMatchObject({
      selector: ".sub-main, .article",
      keepSelector: ".keep",
      terms: "foo=bar",
      toLang: "ja",
    });
  });

  test.each([
    ["://docs.example.com/", "zh-CN"],
    ["://*.example.com/", "ja"],
  ])(
    "does not leak narrower path selectors into broader saved site rule %s",
    async (pattern, shopToLang) => {
      const href = "https://docs.example.com/guide/intro";
      const guideRule = {
        pattern: "docs.example.com/guide/",
        selector: ".guide",
      };
      const subRules = [
        { pattern: "://docs.example.com/", selector: ".docs-default" },
        { pattern: "://shop.example.com/", selector: ".shop-default" },
      ];
      getRulesWithDefault.mockResolvedValue([guideRule, GLOBLA_RULE]);

      await saveRule({ pattern, href, toLang: "ja" });
      const savedRules = (await saveEdit.mock.results[0].value).value;
      expect(savedRules.map((item) => item.pattern)).toEqual([
        guideRule.pattern,
        pattern,
        "*",
      ]);
      expect(savedRules[1].selector).toBe("");

      expect(
        deriveRuleContext(href, { personalRules: savedRules, subRules })
          .effective
      ).toMatchObject({
        selector: ".guide",
      });
      expect(
        deriveRuleContext("https://docs.example.com/account", {
          personalRules: savedRules,
          subRules,
        }).effective
      ).toMatchObject({
        selector: ".docs-default",
        toLang: "ja",
      });
      expect(
        deriveRuleContext("https://shop.example.com/", {
          personalRules: savedRules,
          subRules,
        }).effective
      ).toMatchObject({
        selector: ".shop-default",
        toLang: shopToLang,
      });

      // 从同站其他路径重复保存同一宽规则时应原位更新，不遮蔽原路径规则。
      getRulesWithDefault.mockResolvedValue(savedRules);
      await saveRule({
        pattern,
        href: "https://docs.example.com/account",
        toLang: "fr",
      });
      const updatedRules = (await saveEdit.mock.results[1].value).value;
      expect(updatedRules.map((item) => item.pattern)).toEqual([
        guideRule.pattern,
        pattern,
        "*",
      ]);
      expect(
        deriveRuleContext(href, { personalRules: updatedRules, subRules })
          .effective.selector
      ).toBe(".guide");
      expect(
        deriveRuleContext("https://docs.example.com/account", {
          personalRules: updatedRules,
          subRules,
        }).effective.toLang
      ).toBe("fr");
    }
  );

  test("keeps narrower sibling hostname rules ahead when saving a wildcard site rule from another subdomain", async () => {
    const shopRule = {
      pattern: "hostname:shop.example.com",
      selector: ".shop-only",
    };
    getRulesWithDefault.mockResolvedValue([shopRule, GLOBLA_RULE]);

    await saveRule({
      pattern: "://*.example.com/",
      href: "https://docs.example.com/page",
      toLang: "ja",
    });
    const savedRules = (await saveEdit.mock.results[0].value).value;
    expect(savedRules.map((item) => item.pattern)).toEqual([
      shopRule.pattern,
      "://*.example.com/",
      "*",
    ]);
    expect(savedRules[1].selector).toBe("");
    expect(
      deriveRuleContext("https://shop.example.com/", {
        personalRules: savedRules,
      }).effective.selector
    ).toBe(".shop-only");
    expect(
      deriveRuleContext("https://docs.example.com/page", {
        personalRules: savedRules,
      }).effective.toLang
    ).toBe("ja");
  });

  test("does not inherit an inactive uppercase legacy host rule when saving a site rule", async () => {
    const uppercaseLegacy = {
      pattern: "DOCS.EXAMPLE.COM",
      selector: ".upper-only",
    };
    getRulesWithDefault.mockResolvedValue([uppercaseLegacy, GLOBLA_RULE]);

    await saveRule({
      pattern: "://docs.example.com/",
      href: "https://docs.example.com/page",
      toLang: "ja",
    });
    const savedRules = (await saveEdit.mock.results[0].value).value;
    expect(savedRules[0]).toMatchObject({
      pattern: "://docs.example.com/",
      selector: "",
      toLang: "ja",
    });
    expect(
      deriveRuleContext("https://docs.example.com/page", {
        personalRules: savedRules,
      }).effective.selector
    ).not.toContain(".upper-only");
  });

  test("inherits broader legacy personal rule while keeping narrower path rule ahead", async () => {
    const href = "https://docs.example.com/guide/intro";
    const guideRule = {
      pattern: "docs.example.com/guide/",
      selector: ".guide",
    };
    const legacyBroad = {
      pattern: "example.com",
      selector: "+.article",
      keepSelector: ".keep",
    };
    const subRules = [
      { pattern: "://docs.example.com/", selector: ".docs-default" },
    ];
    getRulesWithDefault.mockResolvedValue([
      guideRule,
      legacyBroad,
      GLOBLA_RULE,
    ]);

    await saveRule({ pattern: "://docs.example.com/", href, toLang: "ja" });
    const savedRules = (await saveEdit.mock.results[0].value).value;
    expect(savedRules.map((item) => item.pattern)).toEqual([
      guideRule.pattern,
      "://docs.example.com/",
      legacyBroad.pattern,
      "*",
    ]);
    expect(savedRules[1]).toMatchObject({
      selector: "+.article",
      keepSelector: ".keep",
      toLang: "ja",
    });
    expect(savedRules[2]).toEqual(legacyBroad);
    expect(
      deriveRuleContext(href, { personalRules: savedRules, subRules }).effective
        .selector
    ).toBe(".guide");
    expect(
      deriveRuleContext("https://docs.example.com/account", {
        personalRules: savedRules,
        subRules,
      }).effective
    ).toMatchObject({
      selector: ".docs-default, .article",
      keepSelector: ".keep",
      toLang: "ja",
    });
  });

  test.each([
    ["enabled", "false", true, "true"],
    ["disabled", "true", false, "false"],
  ])(
    "persists an explicit plain text setting from the popup when %s",
    async (_, globalValue, popupValue, expectedValue) => {
      getRulesWithDefault.mockResolvedValue([
        { pattern: "*", selector: "p", isPlainText: globalValue },
      ]);

      await saveRule({ pattern: "example.com", isPlainText: popupValue });

      expect((await saveEdit.mock.results[0].value).value).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            pattern: "example.com",
            isPlainText: expectedValue,
          }),
        ])
      );
    }
  );

  test("normalizes enabled field when checking imported rules", () => {
    const rules = checkRules([
      {
        pattern: "disabled.example",
        enabled: false,
      },
      {
        pattern: "invalid.example",
        enabled: "false",
      },
      {
        pattern: "legacy.example",
      },
    ]);

    expect(rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pattern: "disabled.example",
          enabled: false,
        }),
        expect.objectContaining({
          pattern: "invalid.example",
          enabled: true,
        }),
        expect.objectContaining({
          pattern: "legacy.example",
          enabled: true,
        }),
      ])
    );
  });

  test("normalizes original wrapping fields in imported and legacy rules", () => {
    const rules = checkRules([
      {
        pattern: "valid.example",
        wrapOriginal: "true",
        originalTextStyle: "custom_original",
      },
      {
        pattern: "invalid.example",
        wrapOriginal: true,
        originalTextStyle: null,
      },
      {
        pattern: "legacy.example",
      },
      {
        pattern: "*",
      },
    ]);

    expect(rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pattern: "valid.example",
          wrapOriginal: "true",
          originalTextStyle: "custom_original",
        }),
        expect.objectContaining({
          pattern: "invalid.example",
          wrapOriginal: "*",
          originalTextStyle: "*",
        }),
        expect.objectContaining({
          pattern: "legacy.example",
          wrapOriginal: "*",
          originalTextStyle: "*",
        }),
        expect.objectContaining({
          pattern: "*",
          wrapOriginal: "false",
          originalTextStyle: "style_none",
        }),
      ])
    );
  });
});

// ─── 术语规则链路集成测试 ─────────────────────────────────────────────────
// 覆盖完整链路：原始规则（含 terms/aiTerms）→ mergeRules（rules.js:121-139）
// → matchRule → Translator 构造消费 rule.terms（translator.js:872）
// → 占位符替换与还原。断言经规则合并后的 terms 在翻译器中产生正确替换。
describe("rules terms integration（规则链路：原始规则 → 合并 → Translator → 占位符还原）", () => {
  let originalIntersectionObserver;
  let originalCSSStyleSheet;
  let originalScrollBy;

  const { Translator } = require("./translator");
  const { apiTranslate } = require("../apis");
  const { tryDetectLang } = require("./detect");

  const flushAsync = async () => {
    jest.runOnlyPendingTimers();
    for (let frame = 0; frame < 2; frame++) {
      for (let i = 0; i < 8; i++) await Promise.resolve();
      jest.advanceTimersByTime(16);
    }
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };

  const createApiSetting = (apiSlug, isDisabled = false) => ({
    ...DEFAULT_API_SETTING,
    apiSlug,
    apiName: apiSlug,
    isDisabled,
  });

  const createTranslatorWithRule = (rule, text) => {
    document.body.innerHTML =
      '<main id="root"><span id="target"></span></main>';
    document.getElementById("target").textContent = text;
    return new Translator({
      rule: {
        transOpen: "true",
        rootsSelector: "#root",
        fromLang: "en",
        toLang: "zh-CN",
        autoScan: "false",
        selector: "#target",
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
        // 合并后的规则保留 GLOBLA_RULE 的 apiSlug（Microsoft），
        // 因此 transApis 需配置与该 apiSlug 一致的 API 设置才会真正发起翻译
        transApis: [
          {
            ...createApiSetting(rule.apiSlug || OPT_TRANS_MICROSOFT),
            placeholder: "[[ ]]",
          },
        ],
      },
      favWords: [],
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    document.documentElement.innerHTML = "<head></head><body></body>";
    getDisabledSubRules.mockResolvedValue([]);
    loadOrFetchSubRules.mockResolvedValue([]);
    tryDetectLang.mockResolvedValue("en");
    apiTranslate.mockImplementation(({ text }) =>
      Promise.resolve({ trText: text, isSame: false })
    );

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
  });

  afterEach(() => {
    global.IntersectionObserver = originalIntersectionObserver;
    global.CSSStyleSheet = originalCSSStyleSheet;
    window.scrollBy = originalScrollBy;
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  test("合并后的 terms 在翻译器中正确替换：API,接口;APIKey 不出现 接口Key", async () => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        selector: "article",
        transOpen: "true",
        terms: "API,接口;APIKey",
      },
      { pattern: GLOBLA_RULE.pattern, selector: "p" },
    ]);

    const rule = await matchRule("https://example.com/post", {
      injectRules: false,
      subrulesList: [],
    });
    expect(rule.terms).toBe("API,接口;APIKey");

    createTranslatorWithRule(rule, "APIKey and API");
    await flushAsync();

    const requestedText = apiTranslate.mock.calls[0][0].text;
    // 长词整体占位符保护，短词单独命中 → 不出现 "接口Key"
    expect(requestedText).toBe("[[1]] and [[2]]");
    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
    expect(inner.textContent).toBe("APIKey and 接口");
    expect(inner.textContent).not.toContain("接口Key");
  });

  test("个人规则 terms 覆盖全局规则，未覆盖的 aiTerms 保留", async () => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        selector: "article",
        transOpen: "true",
        terms: "GPT;GPTs,智能体集合",
      },
      {
        pattern: GLOBLA_RULE.pattern,
        selector: "p",
        terms: "API,接口;APIKey",
        aiTerms: "React,React",
      },
    ]);

    const rule = await matchRule("https://example.com/post", {
      injectRules: false,
      subrulesList: [],
    });
    // 高优先级非空则覆盖 terms（mergeRules 字符串字段合并规则）
    expect(rule.terms).toBe("GPT;GPTs,智能体集合");
    // 个人规则无 aiTerms → 继承全局的 aiTerms
    expect(rule.aiTerms).toBe("React,React");

    createTranslatorWithRule(rule, "GPTs and GPT");
    await flushAsync();

    const requestedText = apiTranslate.mock.calls[0][0].text;
    // 长词 GPTs 整体触发，短词 GPT 不抢占
    expect(requestedText).toBe("[[1]] and [[2]]");
    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
    expect(inner.textContent).toBe("智能体集合 and GPT");
  });

  test("aiTerms 与本地 terms 是两条独立链路：aiTerms 不进入本地占位符替换", async () => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        selector: "article",
        transOpen: "true",
        terms: "API,接口",
        aiTerms: "React,React",
      },
      { pattern: GLOBLA_RULE.pattern, selector: "p" },
    ]);

    const rule = await matchRule("https://example.com/post", {
      injectRules: false,
      subrulesList: [],
    });
    expect(rule.terms).toBe("API,接口");
    expect(rule.aiTerms).toBe("React,React");

    createTranslatorWithRule(rule, "API only");
    await flushAsync();

    const requestedText = apiTranslate.mock.calls[0][0].text;
    // aiTerms 只注入翻译 prompt（glossary 字段），不做本地替换 → 文本中仅 API 变占位符
    expect(requestedText).toBe("[[1]] only");
    const inner = document.querySelector(`.${Translator.KISS_CLASS.inner}`);
    expect(inner.textContent).toBe("接口 only");
  });

  test("inherits and overrides image translation rule properties", async () => {
    getRulesWithDefault.mockResolvedValue([
      {
        pattern: "example.com",
        imageTransOpen: "false",
        imageSelector: ".custom-img",
        imageIgnoreSelector: ".skip-img",
        imageMinWidth: 200,
        imageMinHeight: 150,
      },
      GLOBLA_RULE,
    ]);

    const rule = await matchRule("https://example.com/gallery", {
      injectRules: false,
      subrulesList: [],
    });
    expect(rule.imageTransOpen).toBe("false");
    expect(rule.imageSelector).toContain(".custom-img");
    expect(rule.imageIgnoreSelector).toContain(".skip-img");
    expect(rule.imageMinWidth).toBe(200);
    expect(rule.imageMinHeight).toBe(150);
  });
});
