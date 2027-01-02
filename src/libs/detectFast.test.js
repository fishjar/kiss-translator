jest.mock("./browser", () => ({
  browser: {
    i18n: {
      detectLanguage: jest.fn(),
    },
  },
}));

const { browser } = require("./browser");
const {
  detectLangFast,
  detectPageLangFast,
  isPureNumberText,
  normalizeZhLang,
} = require("./detectFast");

describe("isPureNumberText", () => {
  test("accepts plain numbers of any length", () => {
    expect(isPureNumberText("12345")).toBe(true);
    expect(isPureNumberText("42")).toBe(true);
  });

  test("accepts numbers with separators and whitespace", () => {
    expect(isPureNumberText("3.14")).toBe(true);
    expect(isPureNumberText("1,000,000")).toBe(true);
    expect(isPureNumberText("2024-07-31")).toBe(true);
    expect(isPureNumberText("50%")).toBe(true);
    expect(isPureNumberText(" 123 ")).toBe(true);
  });

  test("rejects mixed content", () => {
    expect(isPureNumberText("abc123")).toBe(false);
    expect(isPureNumberText("2024年")).toBe(false);
    expect(isPureNumberText("")).toBe(false);
    expect(isPureNumberText("   ")).toBe(false);
  });
});

describe("normalizeZhLang", () => {
  test("merges simplified and traditional Chinese", () => {
    expect(normalizeZhLang("zh-CN")).toBe("zh");
    expect(normalizeZhLang("zh-TW")).toBe("zh");
    expect(normalizeZhLang("zh")).toBe("zh");
  });

  test("keeps other languages unchanged", () => {
    expect(normalizeZhLang("en")).toBe("en");
    expect(normalizeZhLang("ja")).toBe("ja");
  });

  test("handles empty input", () => {
    expect(normalizeZhLang("")).toBe("");
    expect(normalizeZhLang(null)).toBe("");
    expect(normalizeZhLang(undefined)).toBe("");
  });
});

describe("detectLangFast", () => {
  test("detects simplified Chinese by charset", async () => {
    expect(
      await detectLangFast("这是一个用于测试划词翻译功能的中文句子。")
    ).toBe("zh-CN");
  });

  test("detects traditional Chinese by charset", async () => {
    expect(
      await detectLangFast("這是一個用於測試劃詞翻譯功能的繁體中文句子。")
    ).toBe("zh-TW");
  });

  test("detects Japanese by kana presence", async () => {
    expect(
      await detectLangFast("これは翻訳機能をテストするための日本語の文章です。")
    ).toBe("ja");
  });

  test("detects Korean by hangul", async () => {
    expect(
      await detectLangFast(
        "이것은 번역 기능을 테스트하기 위한 한국어 문장입니다."
      )
    ).toBe("ko");
  });

  test("detects Russian by cyrillic", async () => {
    expect(
      await detectLangFast("Это русское предложение для тестирования перевода.")
    ).toBe("ru");
  });

  test("returns empty string for empty or short input", async () => {
    expect(await detectLangFast("")).toBe("");
    expect(await detectLangFast("   ")).toBe("");
    expect(await detectLangFast(null)).toBe("");
  });
});

describe("detectPageLangFast", () => {
  beforeEach(() => {
    browser.i18n.detectLanguage.mockReset();
    browser.i18n.detectLanguage.mockResolvedValue({
      isReliable: false,
      languages: [],
    });
  });

  test("fast-paths unambiguous non-Latin scripts without calling browser.i18n", async () => {
    expect(
      await detectPageLangFast(
        "京东商城官方旗舰店 苹果笔记本电脑 现货顺丰包邮 全国联保"
      )
    ).toBe("zh-CN");
    expect(
      await detectPageLangFast(
        "這是一個用於測試繁體中文網頁自動翻譯功能的範例頁面"
      )
    ).toBe("zh-TW");
    expect(
      await detectPageLangFast(
        "これはウェブページの自動翻訳機能をテストするための日本語テキストです。"
      )
    ).toBe("ja");
    expect(
      await detectPageLangFast(
        "이것은 웹 페이지 자동 번역 기능을 테스트하기 위한 한국어 문장입니다."
      )
    ).toBe("ko");
    expect(browser.i18n.detectLanguage).not.toHaveBeenCalled();
  });

  test("prefers browser.i18n.detectLanguage for Latin and Cyrillic so pt/it/vi/uk/bg are not misclassified", async () => {
    browser.i18n.detectLanguage
      .mockResolvedValueOnce({
        isReliable: true,
        languages: [{ language: "pt", percentage: 99 }],
      })
      .mockResolvedValueOnce({
        isReliable: true,
        languages: [{ language: "uk", percentage: 99 }],
      })
      .mockResolvedValueOnce({
        isReliable: true,
        languages: [{ language: "vi", percentage: 99 }],
      });

    expect(
      await detectPageLangFast(
        "Este guia mostra como configurar a extensão de tradução no navegador."
      )
    ).toBe("pt");
    expect(
      await detectPageLangFast(
        "Це українська сторінка для перевірки автоматичного перекладу тексту."
      )
    ).toBe("uk");
    expect(
      await detectPageLangFast(
        "Hướng dẫn cài đặt tiện ích dịch tự động trên trình duyệt hiện đại."
      )
    ).toBe("vi");
    expect(browser.i18n.detectLanguage).toHaveBeenCalledTimes(3);
  });

  test("consults browser.i18n before heuristics for mixed English pages with CJK links/brackets and html[lang=en]", async () => {
    browser.i18n.detectLanguage
      .mockResolvedValueOnce({
        isReliable: true,
        languages: [{ language: "en", percentage: 82 }],
      })
      .mockResolvedValueOnce({
        isReliable: true,
        languages: [{ language: "en", percentage: 78 }],
      });

    // 含 >= 20% CJK 字符（括号文档链接 / 导航栏语言切换项）的短英文页不应抢先短判为中文
    expect(
      await detectPageLangFast(
        "Docs [中文文档 / 简体中文] — Quick start guide",
        { docLang: "en" }
      )
    ).toBe("en");
    expect(
      await detectPageLangFast("Sign in · 中文（简体） · 繁體中文 · Docs", {
        docLang: "en",
      })
    ).toBe("en");
    expect(browser.i18n.detectLanguage).toHaveBeenCalledTimes(2);
  });

  test("keeps English pages with CJK links/brackets and html[lang=en] as English when browser.i18n is unavailable or unreliable", async () => {
    // 即使 CLD3 给出不可靠的 zh 猜测，也不应覆盖回退逻辑
    browser.i18n.detectLanguage.mockResolvedValueOnce({
      isReliable: false,
      languages: [{ language: "zh", percentage: 52 }],
    });
    expect(
      await detectPageLangFast(
        "The guide to the app [中文文档 / 简体中文] for developers",
        { docLang: "en" }
      )
    ).toBe("en");

    // 缺少英文停用词但拉丁字母占多数且 html[lang=en] 时，回退应尊重 html[lang=en]
    expect(
      await detectPageLangFast("Home · 中文（简体） · Docs", { docLang: "en" })
    ).toBe("en");
    expect(browser.i18n.detectLanguage).toHaveBeenCalledTimes(2);
  });

  test("resists navbar language-switcher noise and keeps mixed e-commerce CJK fallback when browser.i18n is unavailable", async () => {
    expect(
      await detectPageLangFast(
        "中文 GitHub Documentation: The complete guide for developers building browser extensions and testing them in Chromium."
      )
    ).toBe("en");
    expect(
      await detectPageLangFast(
        "优衣库の官方旗舰店 2026新款纯棉短袖T恤男装女装宽松百搭休闲上衣现货顺丰包邮"
      )
    ).toBe("zh-CN");
    expect(
      await detectPageLangFast(
        "Apple MacBook Pro M4 Max 36GB 1TB 苹果笔记本电脑官方旗舰店现货顺丰包邮"
      )
    ).toBe("zh-CN");
    // 混排品牌名样本先咨询 CLD3，低置信度时由 0.2 阈值兜底返回 zh-CN
    expect(browser.i18n.detectLanguage).toHaveBeenCalledWith(
      "Apple MacBook Pro M4 Max 36GB 1TB 苹果笔记本电脑官方旗舰店现货顺丰包邮"
    );
  });

  test("falls back cleanly to Latin/Cyrillic heuristics and docLang when browser.i18n is unavailable", async () => {
    expect(
      await detectPageLangFast(
        "La guía rápida para entender cómo funciona el sistema de traducción automática en el navegador."
      )
    ).toBe("es");
    expect(
      await detectPageLangFast(
        "Це українська сторінка для перевірки автоматичного перекладу тексту.",
        { docLang: "uk" }
      )
    ).toBe("uk");
    // 简繁中性汉字借助 docLang 消歧
    expect(
      await detectPageLangFast("日本東京大阪旅行指南", { docLang: "zh-Hant" })
    ).toBe("zh-TW");
    // 油猴环境下非启发式文字借助 docLang 兜底
    expect(
      await detectPageLangFast("مرحبا بكم في صفحة الاختبار", { docLang: "ar" })
    ).toBe("ar");
  });

  test("counts non-listed Unicode scripts (e.g. Arabic) in total so a few CJK chars do not trigger the zh fast path", async () => {
    const arabicWithCjkFooter =
      "مرحبا بكم في دليل إعداد الإضافة للترجمة التلقائية في المتصفح · 中文简体";

    browser.i18n.detectLanguage.mockResolvedValueOnce({
      isReliable: true,
      languages: [{ language: "ar", percentage: 95 }],
    });
    expect(
      await detectPageLangFast(arabicWithCjkFooter, { docLang: "ar" })
    ).toBe("ar");
    expect(browser.i18n.detectLanguage).toHaveBeenCalledWith(
      arabicWithCjkFooter
    );

    // 即使浏览器本地检测不可用或不可靠，也不应被 0.2 回退阈值误判为中文
    expect(
      await detectPageLangFast(arabicWithCjkFooter, { docLang: "ar" })
    ).toBe("ar");
  });
});
