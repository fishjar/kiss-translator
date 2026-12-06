import { act } from "react";
import { createRoot } from "react-dom/client";
import AiDictCont from "./AiDictCont";
import { apiDict } from "../../apis";
import { speak } from "../../libs/speech";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// 真实 BrowserTtsBtn 会经 useAudio → fetch → @streamparser/json，后者是 ESM
// 包、CRA Jest 不转译；桩掉 useAudio 后不传 ttsApiSlug，走真实 NativeTtsBtn
// 渲染路径（带 ml:0.5，正是归零规则要覆盖的生产默认分支）。
jest.mock("../../hooks/Audio", () => ({
  useAudio: () => ({
    error: null,
    ready: true,
    playing: false,
    onPlay: jest.fn(),
    onPause: jest.fn(),
  }),
}));
jest.mock("query-string", () => ({ stringify: jest.fn(() => "") }));
jest.mock("../../libs/speech", () => ({
  canSpeak: () => true,
  speak: jest.fn(() => true),
  stopSpeech: jest.fn(),
  getSpeechVoices: jest.fn(async () => []),
}));

jest.mock("../../apis", () => ({
  apiDict: jest.fn(),
}));

jest.mock("../../hooks/I18n", () => ({
  useI18n: () => (key, fallback) => fallback || key,
}));

jest.mock("react-markdown", () => {
  const React = require("react");

  return ({ children, components = {} }) => {
    const H2 = components.h2 || "h2";

    return React.createElement(
      "div",
      null,
      React.createElement(H2, null, "library"),
      React.createElement(
        "ul",
        null,
        React.createElement("li", null, "book room")
      ),
      React.createElement("pre", null, children)
    );
  };
});

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
  });
}

function renderAiDictCont(props = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(
      <AiDictCont
        text="library"
        fromLang="en"
        toLang="zh-CN"
        context="The library is open."
        apiSetting={{
          apiSlug: "openai",
          apiType: "OpenAI",
          dictPrompt: "prompt",
        }}
        {...props}
      />
    );
  });

  return { container, root };
}

// gap 零守卫（确定性解析，非正则枚举非法形态）：定位完整属性名 gap（负向后顾排除
// column-gap 等 -gap 后缀）到声明边界（`;`/`}`）的值区段，要求其中出现的每个数字字符
// 都是 0——即所有间距分量都为零。天然覆盖小数、双值、带单位、属性名前缀等形态，
// 不再每遇新边界追加前瞻/后顾。与 styles 同一实现。
const gapIsZero = (cssText) => {
  const m = cssText.match(/(?<![-\w])gap:([^;}]+)/);
  if (!m) return false;
  const digits = m[1].match(/\d/g);
  return digits !== null && digits.every((d) => d === "0");
};
const MARGIN_LEFT_FREE = /margin-left:0(?![\d.])/;

describe("AiDictCont", () => {
  beforeEach(() => {
    apiDict.mockReset();
    speak.mockClear();
    document.body.innerHTML = "";
  });

  test("renders markdown returned from apiDict", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont();
    await flushEffects();

    expect(apiDict).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "library",
        context: "The library is open.",
      })
    );
    expect(container.querySelector("h2")?.textContent).toContain("library");
    expect(container.querySelector("li")?.textContent).toBe("book room");
    const speechButton = container.querySelector(
      "button[aria-label='read_aloud']"
    );
    expect(speechButton?.classList.contains("MuiIconButton-root")).toBe(true);
    expect(speechButton?.getAttribute("aria-label")).toBe("read_aloud");

    act(() => {
      root.unmount();
    });
  });

  test("uses detected language for speech when provided", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont({
      fromLang: "auto",
      speechLang: "ja",
    });
    await flushEffects();

    const speechButton = container.querySelector(
      "button[aria-label='read_aloud']"
    );
    expect(speechButton).not.toBeNull();
    // 真实朗读钮把原始 text 与 speechLang 传给 speak：锁住这两条入参，
    // 防止误把 markdown 或 fromLang 传给朗读组件。
    await act(async () => {
      speechButton.click();
    });
    expect(speak).toHaveBeenCalledWith(
      "library",
      "ja",
      expect.objectContaining({ onEnd: expect.any(Function) })
    );

    act(() => {
      root.unmount();
    });
  });

  test("renders copy button before speech button in dict actions", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont();
    await flushEffects();

    const copyButton = container.querySelector("button[aria-label='copy']");
    const speechButton = container.querySelector(
      "button[aria-label='read_aloud']"
    );

    expect(copyButton).not.toBeNull();
    expect(speechButton).not.toBeNull();
    expect(
      copyButton.compareDocumentPosition(speechButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    act(() => {
      root.unmount();
    });
  });

  test("does not render speech button without dictionary markdown", async () => {
    const { container, root } = renderAiDictCont({ text: "" });
    await flushEffects();

    expect(
      container.querySelector("button[aria-label='read_aloud']")
    ).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  test("does not render speech button while initial result is loading", () => {
    apiDict.mockReturnValueOnce(new Promise(() => {}));

    const { container, root } = renderAiDictCont({ text: "loading-library" });

    expect(
      container.querySelector("button[aria-label='read_aloud']")
    ).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  test("does not render speech button on dictionary error", async () => {
    apiDict.mockRejectedValueOnce(new Error("dictionary failed"));

    const { container, root } = renderAiDictCont();
    await flushEffects();

    expect(container.textContent).toContain("dictionary failed");
    expect(
      container.querySelector("button[aria-label='read_aloud']")
    ).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  test("dedupes the same pending dictionary request", async () => {
    let resolveRequest;
    apiDict.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );

    const { root } = renderAiDictCont();

    act(() => {
      root.render(
        <AiDictCont
          text="library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
        />
      );
    });

    expect(apiDict).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRequest("## library\n\n- book room");
      await Promise.resolve();
    });

    act(() => {
      root.unmount();
    });
  });

  test("retries a failed dictionary request when requestRevision increases", async () => {
    apiDict
      .mockRejectedValueOnce(new Error("Provider invocation timed out."))
      .mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont();
    await flushEffects();

    expect(container.textContent).toContain("Provider invocation timed out.");
    expect(apiDict).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <AiDictCont
          text="library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
          requestRevision={1}
        />
      );
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain(
      "Provider invocation timed out."
    );
    expect(container.querySelector("h2")?.textContent).toContain("library");

    act(() => {
      root.unmount();
    });
  });

  test("resends the request when the host requestRevision collides with the local retry counter", async () => {
    // 场景：请求失败 → 用户点本地重试（本地计数 0→1）→ 重试再次失败 →
    // 宿主提交链递增 requestRevision 至 1（与本地计数同值）。宿主同步
    // effect 必须让本地计数继续自增触发重试；若用宿主值直接赋值，
    // setState 同值无变化，请求 effect 不重跑，重试被吞。
    apiDict
      .mockRejectedValueOnce(new Error("Provider invocation timed out."))
      .mockRejectedValueOnce(new Error("Provider invocation timed out."))
      .mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont();
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Provider invocation timed out.");

    // 本地重试按钮：本地计数 0→1，重试再次失败。
    act(() => {
      container
        .querySelector('button[title="popup_text_retry"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Provider invocation timed out.");

    // 宿主 requestRevision 0→1，与本地计数同值：仍必须重发请求。
    act(() => {
      root.render(
        <AiDictCont
          text="library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
          requestRevision={1}
        />
      );
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(3);
    expect(container.textContent).not.toContain(
      "Provider invocation timed out."
    );
    expect(container.querySelector("h2")?.textContent).toContain("library");

    act(() => {
      root.unmount();
    });
  });

  test("does not disturb the pending dictionary request when requestRevision increases mid-flight", async () => {
    apiDict.mockReturnValueOnce(new Promise(() => {}));

    const { root } = renderAiDictCont({ text: "inflight-library" });

    act(() => {
      root.render(
        <AiDictCont
          text="inflight-library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
          requestRevision={1}
        />
      );
    });

    expect(apiDict).toHaveBeenCalledTimes(1);

    act(() => {
      root.unmount();
    });
  });

  test("does not resend the dictionary request when requestRevision is unchanged", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont({
      text: "unchanged-library",
    });
    await flushEffects();
    expect(apiDict).toHaveBeenCalledTimes(1);
    expect(container.querySelector("h2")?.textContent).toContain("library");

    act(() => {
      root.render(
        <AiDictCont
          text="unchanged-library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
        />
      );
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(1);

    act(() => {
      root.unmount();
    });
  });

  test("keeps partial streamed markdown and does not disturb the pending request when requestRevision increases mid-flight", async () => {
    apiDict.mockReturnValueOnce(new Promise(() => {}));

    const { container, root } = renderAiDictCont({
      text: "streamed-library",
    });

    await act(async () => {
      apiDict.mock.calls[0][0].onStreamChunk({
        markdown: "## partial library",
      });
    });
    expect(container.textContent).toContain("partial library");

    act(() => {
      root.render(
        <AiDictCont
          text="streamed-library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
          requestRevision={1}
        />
      );
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("partial library");
    expect(container.querySelector("h2")?.textContent).toContain("library");

    act(() => {
      root.unmount();
    });
  });

  test("stays silent after a successful dictionary request when requestRevision increases", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont({
      text: "silent-library",
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(1);
    expect(container.querySelector("h2")?.textContent).toContain("library");

    act(() => {
      root.render(
        <AiDictCont
          text="silent-library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
          requestRevision={1}
        />
      );
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(1);
    expect(container.querySelector("h2")?.textContent).toContain("library");
    expect(container.querySelector(".MuiCircularProgress-root")).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  test("keeps the retry gate closed after a successful retry", async () => {
    apiDict
      .mockRejectedValueOnce(new Error("Provider invocation timed out."))
      .mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont({
      text: "gated-library",
    });
    await flushEffects();

    expect(container.textContent).toContain("Provider invocation timed out.");
    expect(apiDict).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <AiDictCont
          text="gated-library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
          requestRevision={1}
        />
      );
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(2);
    expect(container.querySelector("h2")?.textContent).toContain("library");

    act(() => {
      root.render(
        <AiDictCont
          text="gated-library"
          fromLang="en"
          toLang="zh-CN"
          context="The library is open."
          apiSetting={{
            apiSlug: "openai",
            apiType: "OpenAI",
            dictPrompt: "prompt",
          }}
          requestRevision={2}
        />
      );
    });
    await flushEffects();

    expect(apiDict).toHaveBeenCalledTimes(2);
    expect(container.querySelector("h2")?.textContent).toContain("library");

    act(() => {
      root.unmount();
    });
  });

  test("does not resend the dictionary request when a failed request is followed by a new text submission", async () => {
    apiDict
      .mockRejectedValueOnce(new Error("Provider invocation timed out."))
      .mockResolvedValueOnce("## new library\n\n- book room");

    const { container, root } = renderAiDictCont({ text: "old-library" });
    await flushEffects();

    expect(container.textContent).toContain("Provider invocation timed out.");
    expect(apiDict).toHaveBeenCalledTimes(1);

    // Production-timing reproduction: text and requestRevision land in one
    // commit, the passive-effect flush and the re-render triggered by the
    // retry-sync bump are separate macrotasks, so a fast response settles and
    // deregisters itself from pendingRequests in between. act() would collapse
    // that gap, so this render deliberately runs outside it.
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    root.render(
      <AiDictCont
        text="new-library"
        fromLang="en"
        toLang="zh-CN"
        context="The library is open."
        apiSetting={{
          apiSlug: "openai",
          apiType: "OpenAI",
          dictPrompt: "prompt",
        }}
        requestRevision={1}
      />
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    expect(apiDict).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("new library");

    act(() => {
      root.unmount();
    });
  });

  test("keeps the dict action cluster on the row cluster's gap-free geometry", async () => {
    // AI 词典簇与原文/译文行簇同标尺：内部零间隙、簇内真实 MUI 按钮无前移边距，
    // 位于同一网格行的行末。参照侧三键由 TranslationPanel/styles.test.js 锁定。
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const collectRuleText = () =>
      Array.from(document.querySelectorAll("style[data-emotion]"))
        .flatMap((style) => [
          style.textContent,
          ...Array.from(style.sheet?.cssRules || []).map(
            (rule) => rule.cssText
          ),
        ])
        .join("\n")
        .replace(/\s+/g, "");
    const classRules = (element) =>
      Array.from(element.classList)
        .flatMap((cls) =>
          Array.from(
            collectRuleText().matchAll(
              new RegExp("\\." + cls + "[^{}]*\\{[^}]*\\}", "g")
            )
          ).map((match) => match[0])
        )
        .join("\n");

    const { container, root } = renderAiDictCont();
    try {
      await flushEffects();

      const panel = container.firstElementChild;
      const panelRules = classRules(panel);
      expect(panelRules).toContain("grid-template-columns:minmax(0,1fr)auto");
      expect(panelRules).toContain("column-gap:8px");

      const speechButton = container.querySelector(
        "button[aria-label='read_aloud']"
      );
      const copyButton = container.querySelector("button[aria-label='copy']");
      expect(speechButton?.classList.contains("MuiIconButton-root")).toBe(true);
      expect(copyButton?.classList.contains("MuiIconButton-root")).toBe(true);
      const actions = speechButton?.parentElement;
      expect(actions).not.toBeNull();
      const rules = classRules(actions);
      expect(rules).toContain("grid-column:2");
      expect(rules).toContain("grid-row:1");
      // gap 分量确定性判零；margin-left 为单值，保持边界口径。
      expect(gapIsZero(rules)).toBe(true);
      expect(rules).toMatch(MARGIN_LEFT_FREE);
      expect(classRules(panel.lastElementChild)).toContain("grid-row:1");
      expect(classRules(panel.lastElementChild)).not.toContain(
        "padding-inline-end"
      );
    } finally {
      act(() => {
        root.unmount();
      });
    }
  });

  test("gap guard rejects any non-zero gap component deterministically", () => {
    // 确定性解析（与真值断言共用 gapIsZero）：gap 值区段每个数字都必须为 0。
    // 0、0px、多分量全零放行；小数、双值、带单位双值、column-gap 后缀冒充判失败。
    expect(gapIsZero("gap: 0")).toBe(true);
    expect(gapIsZero("gap: 0px")).toBe(true);
    expect(gapIsZero("gap: 0 0px")).toBe(true);
    expect(gapIsZero("gap: 0.5px")).toBe(false);
    expect(gapIsZero("gap: 0 8px")).toBe(false);
    expect(gapIsZero("gap: 0px 8px")).toBe(false);
    expect(gapIsZero("column-gap: 0;gap: 8px")).toBe(false);
  });
});
