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
