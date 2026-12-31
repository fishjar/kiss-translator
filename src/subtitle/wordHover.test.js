import { apiMicrosoftDict, apiTranslate } from "../apis/index.js";
import { WordTooltipController, wrapWordsWithSpans } from "./wordHover";
import { normalizeHoverLookupCloseDelay } from "./modes";
import { KISS_UI_SELECTOR } from "../libs/kissUi";

jest.mock("../apis/index.js", () => ({
  apiMicrosoftDict: jest.fn(),
  apiTranslate: jest.fn(),
}));
jest.mock("./favoriteWords.js", () => ({
  saveFavoriteWordIfMissing: jest.fn(async () => {}),
  createFavoriteButton: () => {
    const button = global.document.createElement("button");
    button.className = "test-favorite";
    button.textContent = "Favorite";
    return button;
  },
}));

const controllers = [];
const result = { trs: [{ pos: "n.", def: "A definition" }] };
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
const pointer = (node, type, relatedTarget = null) =>
  node.dispatchEvent(new MouseEvent(type, { relatedTarget }));
const advance = async (ms) => {
  jest.advanceTimersByTime(ms);
  await flush();
};
const setup = (options = {}) => {
  document.body.innerHTML =
    '<div id="words"><span class="kiss-subtitle-word" data-word="hello">hello</span> <span class="kiss-subtitle-word" data-word="world">world</span></div>';
  const onClose = jest.fn();
  const controller = new WordTooltipController({ onClose, ...options });
  controllers.push(controller);
  controller.attachSpanListeners(document.querySelector("#words"));
  return {
    controller,
    onClose,
    words: Array.from(document.querySelectorAll("span")),
  };
};
const open = async (word) => {
  pointer(word, "pointerenter");
  await advance(300);
};

beforeEach(() => {
  jest.useFakeTimers();
  apiMicrosoftDict.mockReset().mockResolvedValue(result);
  apiTranslate.mockReset().mockResolvedValue({ trText: "hola" });
});
afterEach(() => {
  controllers.splice(0).forEach((c) => c.destroy());
  jest.useRealTimers();
  document.body.innerHTML = "";
});

test.each([undefined, null, -1, 31, 1.5, NaN, Infinity, "5"])(
  "invalid or legacy delay %s uses two seconds",
  (value) => {
    expect(normalizeHoverLookupCloseDelay(value)).toBe(2);
  }
);

test("opens after 300ms, then closes two seconds after leaving a word", async () => {
  const { controller, onClose, words } = setup();
  pointer(words[0], "pointerenter");
  await advance(299);
  expect(apiMicrosoftDict).not.toHaveBeenCalled();
  await advance(1);
  expect(controller.isOpen).toBe(true);
  pointer(words[0], "pointerleave");
  await advance(1999);
  expect(controller.isOpen).toBe(true);
  await advance(1);
  expect(controller.isOpen).toBe(false);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test.each([0, 5, 30])(
  "uses the configured %s second delay",
  async (closeDelay) => {
    const { controller, words } = setup({ closeDelay });
    await open(words[0]);
    pointer(words[0], "pointerleave");
    if (closeDelay) {
      await advance(closeDelay * 1000 - 1);
      expect(controller.isOpen).toBe(true);
      await advance(1);
    }
    expect(controller.isOpen).toBe(false);
  }
);

test("entering the panel cancels dismissal and panel operations keep it open; leaving closes immediately", async () => {
  const { controller, words } = setup();
  await open(words[0]);
  const panel = controller.tooltipEl;
  expect(panel.matches(KISS_UI_SELECTOR)).toBe(true);
  pointer(words[0], "pointerleave");
  await advance(1500);
  pointer(panel, "pointerenter");
  panel.dispatchEvent(new Event("scroll"));
  panel.querySelector(".test-favorite").click();
  const selection = window.getSelection();
  selection.selectAllChildren(panel.querySelector(".kiss-word-definition"));
  expect(selection.toString()).toContain("A definition");
  await advance(30000);
  expect(controller.tooltipEl).toBe(panel);
  pointer(panel, "pointerleave");
  expect(controller.isOpen).toBe(false);
});

test("a direct transition to the panel survives even with zero delay", async () => {
  const { controller, words } = setup({ closeDelay: 0 });
  await open(words[0]);
  const panel = controller.tooltipEl;
  pointer(words[0], "pointerleave", panel);
  pointer(panel, "pointerenter");
  await advance(5000);
  expect(controller.isOpen).toBe(true);
});

test("returning to the same word cancels closing without another lookup", async () => {
  const { controller, words } = setup();
  await open(words[0]);
  const panel = controller.tooltipEl;
  pointer(words[0], "pointerleave");
  await advance(1000);
  pointer(words[0], "pointerenter");
  await advance(5000);
  expect(controller.tooltipEl).toBe(panel);
  expect(apiMicrosoftDict).toHaveBeenCalledTimes(1);
});

test("old dictionary responses cannot overwrite the next word", async () => {
  let resolveOld;
  apiMicrosoftDict.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  const { controller, words } = setup();
  await open(words[0]);
  pointer(words[0], "pointerleave");
  await open(words[1]);
  resolveOld({ trs: [{ def: "OLD RESPONSE" }] });
  await flush();
  expect(controller.tooltipEl.textContent).toContain("world");
  expect(controller.tooltipEl.textContent).not.toContain("OLD RESPONSE");
});

test("a late response after closing or destroying cannot recreate the panel", async () => {
  let resolve;
  apiMicrosoftDict.mockImplementationOnce(
    () =>
      new Promise((finish) => {
        resolve = finish;
      })
  );
  const { controller, onClose, words } = setup();
  await open(words[0]);
  controller.tooltipEl.querySelector(".kiss-word-tooltip-close").click();
  expect(onClose).toHaveBeenCalledTimes(1);
  controller.destroy();
  resolve(result);
  await advance(10000);
  pointer(words[0], "pointerenter");
  await advance(300);
  expect(controller.isOpen).toBe(false);
  expect(apiMicrosoftDict).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test.each([null, new Error("offline"), result])(
  "all result states use the controlled close button",
  async (value) => {
    if (value instanceof Error) apiMicrosoftDict.mockRejectedValueOnce(value);
    else apiMicrosoftDict.mockResolvedValueOnce(value);
    const { controller, onClose, words } = setup();
    await open(words[0]);
    pointer(words[0], "pointerleave");
    controller.tooltipEl.querySelector(".kiss-word-tooltip-close").click();
    await advance(3000);
    expect(controller.tooltipEl).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  }
);

test("wrapWordsWithSpans keeps combining marks and accents intact while skipping CJK", () => {
  expect(wrapWordsWithSpans("مَرْحَبًا")).toBe(
    '<span class="kiss-subtitle-word" data-word="مَرْحَبًا">مَرْحَبًا</span>'
  );
  const nfdSpanish = "canción".normalize("NFD");
  expect(wrapWordsWithSpans(nfdSpanish)).toBe(
    `<span class="kiss-subtitle-word" data-word="${nfdSpanish}">${nfdSpanish}</span>`
  );
  expect(wrapWordsWithSpans("你好世界")).toBe("你好世界");
  expect(wrapWordsWithSpans("hello 你好 español")).toBe(
    '<span class="kiss-subtitle-word" data-word="hello">hello</span> 你好 <span class="kiss-subtitle-word" data-word="español">español</span>'
  );
});

test("routes non-Chinese hover lookups through apiTranslate with AbortSignal and RTL output", async () => {
  const apiSetting = { apiSlug: "google", apiType: "Google" };
  const { controller, words } = setup({
    getTranslationConfig: () => ({
      apiSetting,
      fromLang: "en",
      toLang: "ar",
      translateVariants: true,
    }),
  });
  apiTranslate.mockResolvedValueOnce({ trText: "مرحبا" });
  await open(words[0]);

  expect(apiMicrosoftDict).not.toHaveBeenCalled();
  expect(apiTranslate).toHaveBeenCalledWith(
    expect.objectContaining({
      text: "hello",
      fromLang: "en",
      toLang: "ar",
      apiSetting,
      signal: expect.any(AbortSignal),
    })
  );
  const body = controller.tooltipEl.querySelector(".kiss-word-translation");
  expect(body.dir).toBe("auto");
  expect(body.textContent).toBe("مرحبا");
});

test("flips direction when hovering the translated line with known fromLang", async () => {
  document.body.innerHTML =
    '<div id="words" data-kiss-line="translation"><span class="kiss-subtitle-word" data-word="hola">hola</span></div>';
  const controller = new WordTooltipController({
    getTranslationConfig: () => ({
      apiSetting: { apiSlug: "google", apiType: "Google" },
      fromLang: "en",
      toLang: "es",
      translateVariants: true,
    }),
  });
  controllers.push(controller);
  controller.attachSpanListeners(document.querySelector("#words"));
  apiTranslate.mockResolvedValueOnce({ trText: "hello" });

  await open(document.querySelector("span"));
  expect(apiTranslate).toHaveBeenCalledWith(
    expect.objectContaining({
      text: "hola",
      fromLang: "es",
      toLang: "en",
    })
  );
  expect(controller.tooltipEl.textContent).toContain("es → en");
});

test("does not issue same-language lookup on translated line when fromLang is auto", async () => {
  document.body.innerHTML =
    '<div id="words" data-kiss-line="translation"><span class="kiss-subtitle-word" data-word="hola">hola</span></div>';
  const controller = new WordTooltipController({
    getTranslationConfig: () => ({
      apiSetting: { apiSlug: "google", apiType: "Google" },
      fromLang: "auto",
      toLang: "es",
    }),
  });
  controllers.push(controller);
  controller.attachSpanListeners(document.querySelector("#words"));

  await open(document.querySelector("span"));
  expect(apiTranslate).not.toHaveBeenCalled();
  expect(apiMicrosoftDict).not.toHaveBeenCalled();
  expect(controller.tooltipEl.textContent).toContain(
    "Source language unavailable"
  );
});

test("guards missing apiSetting for non-Chinese target languages", async () => {
  const { controller, words } = setup({
    getTranslationConfig: () => ({
      apiSetting: null,
      fromLang: "en",
      toLang: "es",
    }),
  });

  await open(words[0]);
  expect(apiTranslate).not.toHaveBeenCalled();
  expect(apiMicrosoftDict).not.toHaveBeenCalled();
  expect(controller.tooltipEl.textContent).toContain(
    "Translation service unavailable"
  );
});

test("aborts in-flight apiTranslate request when hiding or starting a new hover", async () => {
  let capturedSignal;
  apiTranslate.mockImplementationOnce(({ signal }) => {
    capturedSignal = signal;
    return new Promise(() => {});
  });
  const { controller, words } = setup({
    getTranslationConfig: () => ({
      apiSetting: { apiSlug: "google", apiType: "Google" },
      fromLang: "en",
      toLang: "es",
    }),
  });

  await open(words[0]);
  expect(capturedSignal.aborted).toBe(false);
  controller.hideWordTooltip();
  expect(capturedSignal.aborted).toBe(true);
});

test("repositions tooltip after dictionary lookup expands height", async () => {
  const { controller, words } = setup();
  words[0].getBoundingClientRect = () => ({
    left: 200,
    top: 300,
    bottom: 320,
    width: 60,
    height: 20,
  });
  let height = 40;
  const origAppend = document.body.appendChild.bind(document.body);
  const appendSpy = jest
    .spyOn(document.body, "appendChild")
    .mockImplementation((node) => {
      const res = origAppend(node);
      if (node.classList?.contains("kiss-word-tooltip")) {
        node.getBoundingClientRect = () => ({
          left: 0,
          top: 0,
          width: 240,
          height,
        });
      }
      return res;
    });
  apiMicrosoftDict.mockImplementationOnce(async () => {
    height = 180;
    return result;
  });

  try {
    await open(words[0]);
    expect(controller.tooltipEl.style.top).toBe("110px");
  } finally {
    appendSpy.mockRestore();
  }
});

test("includes the subtitle sentence as the first example and source on word hover", async () => {
  apiMicrosoftDict.mockResolvedValueOnce({
    aus: [{ key: "美", phonetic: "/həˈloʊ/" }],
    trs: [{ pos: "int.", def: "你好" }],
    sentences: [{ eng: "Hello from dictionary.", chs: "词典例句。" }],
  });
  const addWordHandler = jest.fn();
  document.addEventListener("kiss-add-word", addWordHandler);
  const { controller, words } = setup({
    getTimestamp: () => 12000,
    getSubtitleContext: () => ({
      text: "Hello world from subtitle.",
      translation: "来自字幕的你好世界。",
      start: 12000,
      url: "https://www.youtube.com/watch?v=abc&t=12s",
    }),
  });

  await open(words[0]);

  expect(addWordHandler).toHaveBeenCalledWith(
    expect.objectContaining({
      detail: expect.objectContaining({
        word: "hello",
        timestamp: 12000,
        examples: [
          { eng: "Hello world from subtitle.", chs: "来自字幕的你好世界。" },
          { eng: "Hello from dictionary.", chs: "词典例句。" },
        ],
        source: {
          sentence: "Hello world from subtitle.",
          url: "https://www.youtube.com/watch?v=abc&t=12s",
        },
      }),
    })
  );
  expect(controller.tooltipEl.textContent).toContain("字幕例句");
  expect(controller.tooltipEl.textContent).toContain(
    "Hello world from subtitle."
  );
  expect(controller.tooltipEl.textContent).toContain("来自字幕的你好世界。");

  document.removeEventListener("kiss-add-word", addWordHandler);
});

test("includes subtitle sentence example and source for non-Chinese target language lookups", async () => {
  const apiSetting = { apiSlug: "google", apiType: "Google" };
  const addWordHandler = jest.fn();
  document.addEventListener("kiss-add-word", addWordHandler);
  const { controller, words } = setup({
    getTranslationConfig: () => ({
      apiSetting,
      fromLang: "en",
      toLang: "es",
      translateVariants: true,
    }),
    getTimestamp: () => 18000,
    getSubtitleContext: () => ({
      text: "Hello world from subtitle.",
      translation: "Hola mundo desde los subtítulos.",
      start: 18000,
      url: "https://www.youtube.com/watch?v=abc&t=18s",
    }),
  });
  apiTranslate.mockResolvedValueOnce({ trText: "hola" });

  await open(words[0]);

  expect(addWordHandler).toHaveBeenCalledWith(
    expect.objectContaining({
      detail: expect.objectContaining({
        word: "hello",
        definition: "hola",
        examples: [
          {
            eng: "Hello world from subtitle.",
            chs: "Hola mundo desde los subtítulos.",
          },
        ],
        source: {
          sentence: "Hello world from subtitle.",
          url: "https://www.youtube.com/watch?v=abc&t=18s",
        },
      }),
    })
  );
  expect(controller.tooltipEl.textContent).toContain("字幕例句");
  expect(controller.tooltipEl.textContent).toContain(
    "Hello world from subtitle."
  );
  expect(controller.tooltipEl.textContent).toContain(
    "Hola mundo desde los subtítulos."
  );

  document.removeEventListener("kiss-add-word", addWordHandler);
});

test("looks up a drag-selected phrase with translation fallback and subtitle example", async () => {
  const { saveFavoriteWordIfMissing } = require("./favoriteWords.js");
  saveFavoriteWordIfMissing.mockClear();
  apiMicrosoftDict.mockResolvedValueOnce(null);
  const translatePhrase = jest.fn().mockResolvedValue("你好世界");
  const addWordHandler = jest.fn();
  document.addEventListener("kiss-add-word", addWordHandler);

  const { controller, words } = setup({
    autoFavWord: true,
    translatePhrase,
    getTimestamp: () => 5000,
    getSubtitleContext: () => ({
      text: "hello world today",
      translation: "今天的你好世界",
      start: 5000,
      url: "https://www.youtube.com/watch?v=abc&t=5s",
    }),
  });

  // Primary mouse button held down during drag should not schedule single-word hover.
  words[0].dispatchEvent(new MouseEvent("pointerenter", { buttons: 1 }));
  await advance(400);
  expect(apiMicrosoftDict).not.toHaveBeenCalled();

  const root = document.querySelector("#words");
  const range = document.createRange();
  range.setStartBefore(words[0]);
  range.setEndAfter(words[1]);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);

  root.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await flush();

  expect(apiMicrosoftDict).toHaveBeenCalledWith("hello world");
  expect(translatePhrase).toHaveBeenCalledWith(
    "hello world",
    expect.objectContaining({ text: "hello world today" }),
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  );
  expect(addWordHandler).toHaveBeenCalledWith(
    expect.objectContaining({
      detail: expect.objectContaining({
        word: "hello world",
        definition: "你好世界",
        examples: [{ eng: "hello world today", chs: "今天的你好世界" }],
      }),
    })
  );
  expect(saveFavoriteWordIfMissing).toHaveBeenCalledWith(
    "hello world",
    expect.objectContaining({
      definition: "你好世界",
      examples: [{ eng: "hello world today", chs: "今天的你好世界" }],
    })
  );
  expect(controller.tooltipEl.textContent).toContain("hello world");
  expect(controller.tooltipEl.textContent).toContain("你好世界");
  expect(controller.tooltipEl.textContent).toContain("hello world today");

  selection.removeAllRanges();
  document.removeEventListener("kiss-add-word", addWordHandler);
});

test("does not fall back to translatePhrase when non-Chinese apiTranslate fails for a phrase", async () => {
  const translatePhrase = jest.fn().mockResolvedValue("should not be used");
  const { controller } = setup({
    translatePhrase,
    getTranslationConfig: () => ({
      apiSetting: { apiSlug: "google", apiType: "Google" },
      fromLang: "en",
      toLang: "es",
      translateVariants: true,
    }),
  });
  apiTranslate.mockRejectedValueOnce(new Error("network down"));

  controller.lookupPhrase("buenos dias", {
    timestamp: 9000,
    lineRole: "translation",
    subtitleContext: {
      text: "Good morning everyone.",
      translation: "Buenos dias a todos.",
      start: 9000,
    },
  });
  await flush();

  expect(apiTranslate).toHaveBeenCalledWith(
    expect.objectContaining({
      text: "buenos dias",
      fromLang: "es",
      toLang: "en",
    })
  );
  expect(translatePhrase).not.toHaveBeenCalled();
  expect(controller.tooltipEl.textContent).toContain(
    "Failed to load definition"
  );
  expect(controller.tooltipEl.textContent).toContain("Good morning everyone.");
});

test("derives lineRole from selected span rather than multi-line container root on phrase selection", async () => {
  document.body.innerHTML =
    '<div id="multi"><p data-kiss-line="origin"><span class="kiss-subtitle-word" data-word="good">good</span> <span class="kiss-subtitle-word" data-word="morning">morning</span></p><p data-kiss-line="translation"><span class="kiss-subtitle-word" data-word="buenos">buenos</span> <span class="kiss-subtitle-word" data-word="dias">dias</span></p></div>';
  const controller = new WordTooltipController({
    getTranslationConfig: () => ({
      apiSetting: { apiSlug: "google", apiType: "Google" },
      fromLang: "en",
      toLang: "es",
      translateVariants: true,
    }),
  });
  controllers.push(controller);
  const root = document.querySelector("#multi");
  controller.attachSpanListeners(root);
  apiTranslate.mockResolvedValueOnce({ trText: "good morning" });

  const translatedWords = Array.from(
    root.querySelectorAll('[data-kiss-line="translation"] .kiss-subtitle-word')
  );
  const range = document.createRange();
  range.setStartBefore(translatedWords[0]);
  range.setEndAfter(translatedWords[1]);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);

  root.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await flush();

  expect(apiTranslate).toHaveBeenCalledWith(
    expect.objectContaining({
      text: "buenos dias",
      fromLang: "es",
      toLang: "en",
    })
  );
  expect(controller.tooltipEl.textContent).toContain("es → en");
  expect(controller.tooltipEl.textContent).toContain("good morning");

  selection.removeAllRanges();
});

test("refreshes tooltip examples and source when hovering the same word in another subtitle line", async () => {
  document.body.innerHTML =
    '<div id="line1" data-kiss-line="origin"><span class="kiss-subtitle-word" data-word="up">up</span></div>' +
    '<div id="line2" data-kiss-line="origin"><span class="kiss-subtitle-word" data-word="up">up</span></div>';
  const addWordHandler = jest.fn();
  document.addEventListener("kiss-add-word", addWordHandler);
  const controller = new WordTooltipController({});
  controllers.push(controller);

  const line1 = document.querySelector("#line1");
  const line2 = document.querySelector("#line2");
  controller.attachSpanListeners(
    line1,
    () => 1000,
    () => ({
      text: "Never give up.",
      translation: "永不放弃。",
      start: 1000,
      url: "https://www.youtube.com/watch?v=abc&t=1s",
    })
  );
  controller.attachSpanListeners(
    line2,
    () => 9000,
    () => ({
      text: "Look up the word.",
      translation: "查一下这个词。",
      start: 9000,
      url: "https://www.youtube.com/watch?v=abc&t=9s",
    })
  );

  await open(line1.querySelector("span"));
  expect(controller.tooltipEl.textContent).toContain("Never give up.");

  // 气泡仍处于打开状态时直接移到另一行字幕中的同一个单词
  await open(line2.querySelector("span"));
  expect(apiMicrosoftDict).toHaveBeenCalledTimes(2);
  expect(controller.tooltipEl.textContent).toContain("Look up the word.");
  expect(controller.tooltipEl.textContent).not.toContain("Never give up.");
  expect(addWordHandler).toHaveBeenLastCalledWith(
    expect.objectContaining({
      detail: expect.objectContaining({
        word: "up",
        timestamp: 9000,
        examples: [{ eng: "Look up the word.", chs: "查一下这个词。" }],
        source: {
          sentence: "Look up the word.",
          url: "https://www.youtube.com/watch?v=abc&t=9s",
        },
      }),
    })
  );

  document.removeEventListener("kiss-add-word", addWordHandler);
});

test("refreshes tooltip when moving across origin and translation lines for the same word", async () => {
  document.body.innerHTML =
    '<div id="origin" data-kiss-line="origin"><span class="kiss-subtitle-word" data-word="taxi">taxi</span></div>' +
    '<div id="translation" data-kiss-line="translation"><span class="kiss-subtitle-word" data-word="taxi">taxi</span></div>';
  const controller = new WordTooltipController({
    getTranslationConfig: () => ({
      apiSetting: { apiSlug: "google", apiType: "Google" },
      fromLang: "en",
      toLang: "es",
      translateVariants: true,
    }),
  });
  controllers.push(controller);

  const sharedContext = () => ({
    text: "Call a taxi.",
    translation: "Llama a un taxi.",
    start: 4000,
    url: "https://www.youtube.com/watch?v=abc&t=4s",
  });
  controller.attachSpanListeners(
    document.querySelector("#origin"),
    () => 4000,
    sharedContext
  );
  controller.attachSpanListeners(
    document.querySelector("#translation"),
    () => 4000,
    sharedContext
  );

  apiTranslate
    .mockResolvedValueOnce({ trText: "el taxi" })
    .mockResolvedValueOnce({ trText: "cab" });

  await open(document.querySelector("#origin span"));
  expect(controller.tooltipEl.textContent).toContain("en → es");
  expect(controller.tooltipEl.textContent).toContain("el taxi");

  await open(document.querySelector("#translation span"));
  expect(apiTranslate).toHaveBeenCalledTimes(2);
  expect(apiTranslate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      text: "taxi",
      fromLang: "es",
      toLang: "en",
    })
  );
  expect(controller.tooltipEl.textContent).toContain("es → en");
  expect(controller.tooltipEl.textContent).toContain("cab");
});

test("aborts in-flight translatePhrase fallback signal when closing or switching words", async () => {
  let capturedSignal;
  apiMicrosoftDict.mockResolvedValueOnce(null);
  const translatePhrase = jest.fn((_word, _ctx, { signal } = {}) => {
    capturedSignal = signal;
    return new Promise((_resolve, reject) => {
      signal?.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true }
      );
    });
  });
  const addWordHandler = jest.fn();
  document.addEventListener("kiss-add-word", addWordHandler);

  const { controller, words } = setup({ translatePhrase });
  controller.lookupPhrase("give up", {
    timestamp: 3000,
    subtitleContext: {
      text: "Never give up.",
      translation: "永不放弃。",
      start: 3000,
    },
  });
  await flush();

  expect(capturedSignal).toBeInstanceOf(AbortSignal);
  expect(capturedSignal.aborted).toBe(false);

  controller.hideWordTooltip();
  await flush();
  expect(capturedSignal.aborted).toBe(true);
  expect(addWordHandler).not.toHaveBeenCalled();

  // 切换到新词同样应中止上一个在途短语回退请求
  let secondSignal;
  apiMicrosoftDict.mockResolvedValueOnce(null).mockResolvedValueOnce(result);
  translatePhrase.mockImplementationOnce((_word, _ctx, { signal } = {}) => {
    secondSignal = signal;
    return new Promise(() => {});
  });
  controller.lookupPhrase("look up", {
    timestamp: 6000,
    subtitleContext: {
      text: "Look up here.",
      translation: "看这里。",
      start: 6000,
    },
  });
  await flush();
  expect(secondSignal.aborted).toBe(false);

  await open(words[0]);
  expect(secondSignal.aborted).toBe(true);
  expect(controller.tooltipEl.textContent).toContain("hello");

  document.removeEventListener("kiss-add-word", addWordHandler);
});
