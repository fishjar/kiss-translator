import { act } from "react";
import { createRoot } from "react-dom/client";
import AiDictCont from "./AiDictCont";
import { apiDict } from "../../apis";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

jest.mock("./AudioBtn", () => {
  const React = require("react");

  return {
    BrowserTtsBtn: ({ text, lang }) =>
      React.createElement(
        "button",
        {
          type: "button",
          "data-testid": "browser-tts",
          "data-text": text,
          "data-lang": lang,
        },
        "speak"
      ),
  };
});

jest.mock("./CopyBtn", () => {
  const React = require("react");

  return ({ text }) =>
    React.createElement(
      "button",
      { type: "button", "data-copy-text": text },
      "copy"
    );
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

describe("AiDictCont", () => {
  beforeEach(() => {
    apiDict.mockReset();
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
    const speechButton = container.querySelector("[data-testid='browser-tts']");
    expect(speechButton?.getAttribute("data-text")).toBe("library");
    expect(speechButton?.getAttribute("data-lang")).toBe("en");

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

    const speechButton = container.querySelector("[data-testid='browser-tts']");
    expect(speechButton?.getAttribute("data-lang")).toBe("ja");

    act(() => {
      root.unmount();
    });
  });

  test("renders copy button before speech button in dict actions", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont();
    await flushEffects();

    const copyButton = container.querySelector("[data-copy-text]");
    const speechButton = container.querySelector("[data-testid='browser-tts']");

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

    expect(container.querySelector("[data-testid='browser-tts']")).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  test("does not render speech button while initial result is loading", () => {
    apiDict.mockReturnValueOnce(new Promise(() => {}));

    const { container, root } = renderAiDictCont({ text: "loading-library" });

    expect(container.querySelector("[data-testid='browser-tts']")).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  test("does not render speech button on dictionary error", async () => {
    apiDict.mockRejectedValueOnce(new Error("dictionary failed"));

    const { container, root } = renderAiDictCont();
    await flushEffects();

    expect(container.textContent).toContain("dictionary failed");
    expect(container.querySelector("[data-testid='browser-tts']")).toBeNull();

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

  test("keeps dict actions in flow without reserved padding when width is unmeasured", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    const { container, root } = renderAiDictCont();
    await flushEffects();

    const panel = container.firstElementChild;
    const actions = panel.querySelector("[data-testid='ai-dict-actions']");
    const typography = panel.lastElementChild;
    expect(actions).not.toBeNull();
    expect(typography).not.toBeNull();

    // Emotion injects via CSSOM (speedy) in this environment: the style tag's
    // textContent is empty and the rules live in style.sheet.cssRules. Read
    // both sources and strip whitespace, since cssText re-serializes with
    // spaces after colons while the sx contract is spacing-insensitive.
    const ruleText = Array.from(
      document.querySelectorAll("style[data-emotion]")
    )
      .flatMap((style) => [
        style.textContent,
        ...Array.from(style.sheet?.cssRules || []).map((rule) => rule.cssText),
      ])
      .join("\n")
      .replace(/\s+/g, "");
    const classRules = (element) =>
      Array.from(element.classList)
        .flatMap((cls) =>
          Array.from(
            ruleText.matchAll(
              new RegExp("\\." + cls + "[^{}]*\\{[^}]*\\}", "g")
            )
          ).map((match) => match[0])
        )
        .join("\n");

    const actionsRules = classRules(actions);
    const panelRules = classRules(panel);
    const typographyRules = classRules(typography);

    // 未测得态契约：操作区流内布局（relative，不绝对定位），Typography 不
    // 输出 end padding；jsdom 无 ResizeObserver，本用例恒走未测得分支。
    expect(actionsRules).toContain("position:relative");
    expect(actionsRules).not.toContain("position:absolute");
    expect(actionsRules).toContain("justify-self:end");
    expect(actionsRules).toContain("gap:8px");
    expect(panelRules).toContain("position:relative");
    expect(typographyRules).not.toContain("padding-inline-end");

    act(() => {
      root.unmount();
    });
  });

  test("reserves text end padding by measured actions width via ResizeObserver", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    let resizeCallback = null;
    const originalResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class {
      constructor(callback) {
        resizeCallback = callback;
      }
      observe() {}
      disconnect() {}
    };

    // container/root 须在 try 外声明：const 解构在 try 块内声明时
    // finally 块不可见（实测 ReferenceError）。
    let container, root;
    try {
      ({ container, root } = renderAiDictCont());
      await flushEffects();

      // 与「keeps dict actions in flow…」用例同构的元素获取：panel =
      // container.firstElementChild、actions = panel.querySelector(...)、
      // typography = panel.lastElementChild。
      const panel = container.firstElementChild;
      const actions = panel.querySelector("[data-testid='ai-dict-actions']");
      const typography = panel.lastElementChild;
      expect(actions).not.toBeNull();
      expect(typography).not.toBeNull();
      expect(resizeCallback).not.toBeNull();

      // Emotion speedy 模式：规则注入走 CSSOM，style 标签 textContent 为空，
      // 照同文件既有的 ruleText/classRules 管道读取并 strip 空白后匹配。
      // 规则文本在每次断言时现采：setActionsWidth 会注入新类规则，
      // 触发回调前快照的 ruleText 不含新规则（首跑实测踩坑）。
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

      // 模拟测量：操作区实测 64px 宽、40px 高（CopyBtn+BrowserTtsBtn 量级）。
      jest.spyOn(actions, "getBoundingClientRect").mockReturnValue({
        width: 64,
        height: 40,
      });
      await act(async () => {
        resizeCallback([{ target: actions }]);
      });

      // 文本与按钮不重叠的机器化口径：paddingInlineEnd = 实测宽度 + 8px 余量。
      expect(classRules(typography)).toContain("padding-inline-end:72px");
      // 垂直预留契约：操作区绝对定位脱离容器高度计算，容器以实测操作区
      // 高度兜底 minHeight——单行内容矮于操作区时操作区不溢出容器、
      // 不遮挡后续内容。
      expect(classRules(panel)).toContain("min-height:40px");
      // 已测得态契约：操作区切绝对定位贴逻辑行末，让出独立网格行。
      const measuredActionsRules = classRules(actions);
      expect(measuredActionsRules).toContain("position:absolute");
      // emotion 实测序列化为无单位 `inset-inline-end:0`。
      expect(measuredActionsRules).toContain("inset-inline-end:0");
      expect(measuredActionsRules).toContain("top:0");

      // 宽度变化（如 loading 圈出现/消失）跟随更新：缩回 40px 后收窄为 48px。
      jest.spyOn(actions, "getBoundingClientRect").mockReturnValue({
        width: 40,
        height: 40,
      });
      await act(async () => {
        resizeCallback([{ target: actions }]);
      });
      expect(classRules(typography)).toContain("padding-inline-end:48px");
    } finally {
      window.ResizeObserver = originalResizeObserver;
      if (root) {
        act(() => {
          root.unmount();
        });
      }
      if (container) {
        container.remove();
      }
    }
  });

  test("prefers borderBoxSize over getBoundingClientRect when the resize entry reports a layout box", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    let resizeCallback = null;
    const originalResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class {
      constructor(callback) {
        resizeCallback = callback;
      }
      observe() {}
      disconnect() {}
    };

    let container, root;
    try {
      ({ container, root } = renderAiDictCont());
      await flushEffects();

      const panel = container.firstElementChild;
      const actions = panel.querySelector("[data-testid='ai-dict-actions']");
      const typography = panel.lastElementChild;
      expect(actions).not.toBeNull();
      expect(typography).not.toBeNull();
      expect(resizeCallback).not.toBeNull();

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

      // borderBoxSize 是布局尺寸、不受祖先 transform 缩放影响，契约要求它
      // 优先于 getBoundingClientRect。两条来源故意报互相矛盾的值——rect 报
      // 200×100（模拟被放大的视觉尺寸），borderBoxSize 报 80×40——只有优先
      // 取 borderBoxSize 的实现才会得出 padding 88px 与 minHeight 40px，
      // 取 rect 回退会落成 208px / 100px 从而失败。
      jest.spyOn(actions, "getBoundingClientRect").mockReturnValue({
        width: 200,
        height: 100,
      });
      await act(async () => {
        resizeCallback([
          {
            target: actions,
            borderBoxSize: [{ inlineSize: 80, blockSize: 40 }],
          },
        ]);
      });

      expect(classRules(typography)).toContain("padding-inline-end:88px");
      expect(classRules(panel)).toContain("min-height:40px");
      expect(classRules(actions)).toContain("position:absolute");
    } finally {
      window.ResizeObserver = originalResizeObserver;
      if (root) {
        act(() => {
          root.unmount();
        });
      }
      if (container) {
        container.remove();
      }
    }
  });

  test("stays unmeasured when the resize callback carries no usable size", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    let resizeCallback = null;
    const originalResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class {
      constructor(callback) {
        resizeCallback = callback;
      }
      observe() {}
      disconnect() {}
    };

    let container, root;
    try {
      ({ container, root } = renderAiDictCont());
      await flushEffects();

      const panel = container.firstElementChild;
      const actions = panel.querySelector("[data-testid='ai-dict-actions']");
      const typography = panel.lastElementChild;
      expect(actions).not.toBeNull();
      expect(typography).not.toBeNull();
      expect(resizeCallback).not.toBeNull();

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

      // 退化输入一：空 entries 回调（无有效 entry 可读）不得写值。
      await act(async () => {
        resizeCallback([]);
      });
      expect(classRules(actions)).toContain("position:relative");
      expect(classRules(typography)).not.toContain("padding-inline-end");
      expect(classRules(panel)).not.toContain("min-height");

      // 退化输入二：非正实测值（detached 节点 getBoundingClientRect 返 0×0）
      // 必须归一到「未测得」，不得落 0——0 宽会让操作区绝对定位后与
      // paddingInlineEnd:8px 一起塌陷。
      jest.spyOn(actions, "getBoundingClientRect").mockReturnValue({
        width: 0,
        height: 0,
      });
      await act(async () => {
        resizeCallback([{ target: actions }]);
      });
      expect(classRules(actions)).toContain("position:relative");
      expect(classRules(actions)).not.toContain("position:absolute");
      expect(classRules(typography)).not.toContain("padding-inline-end");
      expect(classRules(panel)).not.toContain("min-height");
    } finally {
      window.ResizeObserver = originalResizeObserver;
      if (root) {
        act(() => {
          root.unmount();
        });
      }
      if (container) {
        container.remove();
      }
    }
  });

  test("disconnects the resize observer when the actions leave the tree", async () => {
    apiDict.mockResolvedValueOnce("## library\n\n- book room");

    let disconnectCount = 0;
    const originalResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class {
      constructor() {}
      observe() {}
      disconnect() {
        disconnectCount += 1;
      }
    };

    let container, root;
    try {
      ({ container, root } = renderAiDictCont());
      await flushEffects();

      const panel = container.firstElementChild;
      expect(
        panel.querySelector("[data-testid='ai-dict-actions']")
      ).not.toBeNull();
      // 挂载期不得断开仍在观察的观察器。
      expect(disconnectCount).toBe(0);
    } finally {
      window.ResizeObserver = originalResizeObserver;
      if (root) {
        // 卸载必须断开观察器，否则每次词典请求都泄漏一个仍在观察的观察器。
        act(() => {
          root.unmount();
        });
        root = null;
      }
      if (container) {
        container.remove();
      }
    }

    expect(disconnectCount).toBe(1);
  });

  test("does not reuse a previous request's measured size on a new actions node", async () => {
    // 覆盖「完成请求 → 新请求 → 首个流式片段」全周期：清理函数若不归零
    // 实测尺寸，新请求首个流式片段挂起的操作区会复用上一节点的宽高去抢占
    // 绝对定位与预留，正应落回未测得态（流内布局），待新观察器重新测得。
    apiDict
      .mockResolvedValueOnce("## first library\n\n- book room")
      .mockReturnValueOnce(new Promise(() => {}));

    let resizeCallback = null;
    let disconnectCount = 0;
    const originalResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class {
      constructor(callback) {
        resizeCallback = callback;
      }
      observe() {}
      disconnect() {
        disconnectCount += 1;
      }
    };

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

    let container, root;
    try {
      ({ container, root } = renderAiDictCont({ text: "first-library" }));
      await flushEffects();

      const firstActions = container.firstElementChild.querySelector(
        "[data-testid='ai-dict-actions']"
      );
      const firstTypography = container.firstElementChild.lastElementChild;
      expect(firstActions).not.toBeNull();

      // 首个请求测得 64×40：操作区切绝对定位、文本预留 72px、容器兜底 40px。
      jest.spyOn(firstActions, "getBoundingClientRect").mockReturnValue({
        width: 64,
        height: 40,
      });
      await act(async () => {
        resizeCallback([{ target: firstActions }]);
      });
      expect(classRules(firstActions)).toContain("position:absolute");
      expect(classRules(firstTypography)).toContain("padding-inline-end:72px");
      expect(classRules(container.firstElementChild)).toContain(
        "min-height:40px"
      );

      // 改 text 触发新请求：主 effect 先清空 markdown，操作区离开视图树，
      // 观察器清理必须把实测尺寸归零，不得留 64/40 给下一个节点复用。
      act(() => {
        root.render(
          <AiDictCont
            text="second-library"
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

      // 新请求的首个流式片段挂回操作区，但新观察器尚未测得。
      await act(async () => {
        apiDict.mock.calls[1][0].onStreamChunk({
          markdown: "## second library",
        });
      });

      // 请求切换已断开旧观察器一次（复位尺寸随该断开同闭包执行）。
      expect(disconnectCount).toBe(1);
      const secondPanel = container.firstElementChild;
      const secondActions = secondPanel.querySelector(
        "[data-testid='ai-dict-actions']"
      );
      const secondTypography = secondPanel.lastElementChild;
      expect(secondActions).not.toBeNull();
      // 回归核心：新节点不得复用旧 64×40——清理复位令其未测得，必须走
      // 流内布局、不预留 end padding、容器不兜底 minHeight。
      expect(classRules(secondActions)).toContain("position:relative");
      expect(classRules(secondActions)).not.toContain("position:absolute");
      expect(classRules(secondTypography)).not.toContain("padding-inline-end");
      expect(classRules(secondPanel)).not.toContain("min-height");

      // 新观察器测得异尺寸 40×32 后才切绝对定位，预留与兜底随新值收窄；
      // 宽高双异确保「重新测得」非复用旧值。
      jest.spyOn(secondActions, "getBoundingClientRect").mockReturnValue({
        width: 40,
        height: 32,
      });
      await act(async () => {
        resizeCallback([{ target: secondActions }]);
      });
      expect(classRules(secondActions)).toContain("position:absolute");
      expect(classRules(secondTypography)).toContain("padding-inline-end:48px");
      expect(classRules(secondPanel)).toContain("min-height:32px");
    } finally {
      window.ResizeObserver = originalResizeObserver;
      if (root) {
        act(() => {
          root.unmount();
        });
      }
      if (container) {
        container.remove();
      }
    }
  });
});
