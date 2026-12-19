/**
 * @file ImageTranslate.test.js
 * @description 网页图片翻译视图组件单元测试。
 */
/* eslint-disable testing-library/no-unnecessary-act -- These tests use React DOM directly, which requires act. */

import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_ICON_COLOR, setIconColorSnapshot } from "../../styles/m3";
import DualActionButton from "./DualActionButton";
import ImageTranslateContent from "./ImageTranslateContent";
import ImageTranslateTitleBar, {
  ImageTranslateSettings as ImageTranslateHeader,
} from "./ImageTranslateHeader";
import ImageTranslateActions from "./ImageTranslateActions";
import ImageLayoutOverlay from "./ImageLayoutOverlay";
import { newI18n } from "../../config/i18n";
import { KISS_UI_SELECTOR } from "../../libs/kissUi";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("DualActionButton", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test.each([
    ["100px", "108px"],
    [100, "108px"],
    ["clamp(8px, 50vw, 800px)", "clamp(8px, 50vw, 800px)"],
    ["calc(100% - 40px)", "calc(100% - 40px)"],
  ])("keeps boundary correction valid for left=%s", (left, expected) => {
    const bounds = jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ left: 0, right: 100, width: 100 });
    const leftSetter = jest.spyOn(CSSStyleDeclaration.prototype, "left", "set");
    try {
      act(() => root.render(<DualActionButton style={{ left }} />));
      expect(bounds).toHaveBeenCalled();
      // Inspect assignments even when jsdom does not parse CSS expressions.
      expect(leftSetter).toHaveBeenLastCalledWith(expected);
      expect(
        leftSetter.mock.calls.some(([value]) => String(value).includes("NaN"))
      ).toBe(false);
    } finally {
      bounds.mockRestore();
      leftSetter.mockRestore();
    }
  });

  test("renders menu, layout, and translate buttons and dispatches clicks", () => {
    const onMenuClick = jest.fn();
    const onLayoutClick = jest.fn();
    const onTranslateClick = jest.fn();

    act(() => {
      root.render(
        <DualActionButton
          visible={true}
          onMenuClick={onMenuClick}
          onLayoutClick={onLayoutClick}
          onTranslateClick={onTranslateClick}
        />
      );
    });

    const buttons = container.querySelectorAll("button");
    expect(buttons).toHaveLength(3);

    act(() => {
      buttons[0].click();
    });
    expect(onMenuClick).toHaveBeenCalledTimes(1);

    act(() => {
      buttons[1].click();
    });
    expect(onLayoutClick).toHaveBeenCalledWith("start");

    act(() => {
      buttons[2].click();
    });
    expect(onTranslateClick).toHaveBeenCalledTimes(1);
  });

  test("renders cancel button when onCancelClick provided", () => {
    const onCancelClick = jest.fn();
    act(() => {
      root.render(
        <DualActionButton visible={true} onCancelClick={onCancelClick} />
      );
    });

    const buttons = container.querySelectorAll("button");
    expect(buttons).toHaveLength(4); // Menu, Layout, Translate, Cancel

    act(() => {
      buttons[3].click();
    });
    expect(onCancelClick).toHaveBeenCalledTimes(1);
  });

  test("handles layout multi-state clicks (cancel & toggle)", () => {
    const onLayoutClick = jest.fn();

    // 1. Loading 态点击取消
    act(() => {
      root.render(
        <DualActionButton
          visible={true}
          layoutState="loading"
          onLayoutClick={onLayoutClick}
        />
      );
    });
    const loadingBtn = container.querySelectorAll("button")[1];
    act(() => {
      loadingBtn.click();
    });
    expect(onLayoutClick).toHaveBeenLastCalledWith("cancel");

    // 2. Active 态点击切换显示/隐藏
    act(() => {
      root.render(
        <DualActionButton
          visible={true}
          layoutState="active"
          showLayoutOverlay={true}
          onLayoutClick={onLayoutClick}
        />
      );
    });
    const activeBtn = container.querySelectorAll("button")[1];
    act(() => {
      activeBtn.click();
    });
    expect(onLayoutClick).toHaveBeenLastCalledWith("toggle");
  });

  test("does not render when visible is false", () => {
    act(() => {
      root.render(<DualActionButton visible={false} />);
    });
    expect(container.firstChild).toBeNull();
  });

  test("downloads separately from translation and prevents repeated clicks until completion", async () => {
    let finish;
    const onDownloadClick = jest.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const onTranslateClick = jest.fn();
    const onCancelClick = jest.fn();
    act(() =>
      root.render(
        <DualActionButton
          onDownloadClick={onDownloadClick}
          onTranslateClick={onTranslateClick}
          onCancelClick={onCancelClick}
        />
      )
    );
    const buttons = container.querySelectorAll("button");
    expect(buttons).toHaveLength(5);
    expect(buttons[3].getAttribute("aria-label")).toBe("下载图片");
    act(() => {
      buttons[3].click();
      buttons[3].click();
    });
    expect(onDownloadClick).toHaveBeenCalledTimes(1);
    expect(buttons[3].disabled).toBe(true);
    expect(onTranslateClick).not.toHaveBeenCalled();
    expect(onCancelClick).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(buttons[3].disabled).toBe(false);
  });

  test("overlay accent follows the icon color snapshot instead of a hardcoded blue", () => {
    act(() => setIconColorSnapshot("#ba9090"));
    try {
      act(() => {
        root.render(<DualActionButton visible={true} />);
      });
      // hue 0 恒浅口径家族主色 + 白字（calculateAdaptivePrimaryFamily(0,
      // "light") 契约推导）；序列化形态由浏览器决定，hex 与 rgb 皆可。
      const translate = container.querySelector(
        ".kt-image-dual-btn--translate"
      );
      expect(translate.style.background).toMatch(/#723b3b|114, 59, 59/);
      expect(translate.style.color).toMatch(/#FFFFFF|#ffffff|255, 255, 255/);
      // 未激活布局钮保持透明，不被 accent 污染。
      const layout = container.querySelector(".kt-image-dual-btn--layout");
      expect(layout.style.background).toBe("transparent");
      // 激活态布局钮走 accent 深调主色。
      act(() => {
        root.render(<DualActionButton visible={true} layoutState="active" />);
      });
      expect(
        container.querySelector(".kt-image-dual-btn--layout").style.background
      ).toMatch(/#723b3b|114, 59, 59/);
      // hover 深化档：进入 hsl(0,32,28)（#5e3131），离开回主色。
      const hoverTarget = container.querySelector(
        ".kt-image-dual-btn--translate"
      );
      act(() => {
        hoverTarget.dispatchEvent(
          new MouseEvent("mouseover", { bubbles: true })
        );
      });
      expect(hoverTarget.style.backgroundColor).toMatch(/#5e3131|94, 49, 49/);
      act(() => {
        hoverTarget.dispatchEvent(
          new MouseEvent("mouseout", { bubbles: true })
        );
      });
      expect(hoverTarget.style.backgroundColor).toMatch(/#723b3b|114, 59, 59/);
    } finally {
      act(() => setIconColorSnapshot(DEFAULT_ICON_COLOR));
    }
  });

  test("layout overlay stroke, fill and badge follow the snapshot accent", () => {
    act(() => setIconColorSnapshot("#ba9090"));
    try {
      act(() => {
        root.render(
          <ImageLayoutOverlay
            visible={true}
            imageRect={{ left: 0, top: 0, width: 100, height: 100 }}
            regions={[
              {
                polygon: [
                  [0, 0],
                  [50, 0],
                  [50, 40],
                ],
                type: "text",
              },
            ]}
          />
        );
      });
      // enabled 态渲染两枚 polygon：首枚为双层描边衬底垫层（fill="none"），
      // 次枚为主色内核——断言锚定内核层。
      const polygons = container.querySelectorAll("polygon");
      expect(polygons).toHaveLength(2);
      expect(polygons[0].getAttribute("fill")).toBe("none");
      const polygon = polygons[1];
      // 主色内核 0.14 透明度填充：序列化形态由实现决定（8 位 Hex 尾缀 24 与
      // MUI alpha() 的 rgba 同值异形）；深调描边与徽章实色两侧同为纯 hex 实色。
      expect(polygon.getAttribute("fill")).toMatch(
        /#723b3b24|rgba\(114, 59, 59, 0?\.14\)/
      );
      expect(polygon.getAttribute("stroke")).toBe("#723b3b");
      expect(container.querySelector("rect").getAttribute("fill")).toBe(
        "#723b3b"
      );
    } finally {
      act(() => setIconColorSnapshot(DEFAULT_ICON_COLOR));
    }
  });
});

describe("ImageLayoutOverlay", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test("renders interactive polygons and toggles region on click", () => {
    const onToggleRegion = jest.fn();
    const sampleRegions = [
      {
        bbox: [10, 10, 100, 50],
        polygon: [
          [10, 10],
          [100, 10],
          [100, 50],
          [10, 50],
        ],
        enabled: true,
      },
    ];

    act(() => {
      root.render(
        <ImageLayoutOverlay
          regions={sampleRegions}
          imageRect={{ left: 0, top: 0, width: 200, height: 100 }}
          naturalWidth={200}
          naturalHeight={100}
          onToggleRegion={onToggleRegion}
        />
      );
    });

    const polygon = container.querySelector("polygon");
    expect(polygon).not.toBeNull();

    act(() => {
      polygon
        .closest("g")
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onToggleRegion).toHaveBeenCalledWith(0);
  });
});

describe("ImageTranslateContent", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const sampleItems = [
    { original: "Hello world", translation: "你好世界" },
    { original: "Image translation", translation: "图片翻译" },
  ];

  test("marks the copy tooltip portal as plugin UI outside the panel", () => {
    jest.useFakeTimers();
    try {
      act(() => root.render(<ImageTranslateContent items={sampleItems} />));
      const button = container.querySelector(".MuiIconButton-root");
      act(() => {
        button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        jest.advanceTimersByTime(1000);
      });
      const tooltip = document.querySelector(".MuiTooltip-popper");
      expect(tooltip).not.toBeNull();
      expect(container.contains(tooltip)).toBe(false);
      expect(tooltip.matches(KISS_UI_SELECTOR)).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  test("translation-only content disables source views and copies only translated content", () => {
    act(() =>
      root.render(
        <ImageTranslateContent
          items={[{ original: "", translation: "Translated document" }]}
          viewMode="target"
        />
      )
    );
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs[0].disabled).toBe(true);
    expect(tabs[1].disabled).toBe(true);
    expect(tabs[2].disabled).toBe(false);
    expect(container.textContent).toContain("Translated document");
  });

  test("renders bilingual segments by default", () => {
    act(() => {
      root.render(
        <ImageTranslateContent items={sampleItems} viewMode="bilingual" />
      );
    });

    expect(container.textContent).toContain("Hello world");
    expect(container.textContent).toContain("你好世界");
    expect(container.textContent).toContain("Image translation");
    expect(container.textContent).toContain("图片翻译");
  });

  test("shows failed recognition region numbers without discarding successful translations", () => {
    act(() =>
      root.render(
        <ImageTranslateContent
          items={sampleItems}
          recognitionErrors={[
            { order: 2, error: "RPC timed out" },
            { order: 3, error: "empty output" },
          ]}
        />
      )
    );
    expect(container.textContent).toContain("部分分区识别失败");
    expect(container.textContent).toContain("#3: RPC timed out");
    expect(container.textContent).toContain("#4: empty output");
    expect(container.textContent).toContain("你好世界");
    expect(container.textContent).toContain("图片翻译");
  });

  test("renders prompt to start translation when configured but idle", () => {
    act(() => {
      root.render(
        <ImageTranslateContent
          items={[]}
          hasRecognitionService={true}
          hasExecuted={false}
        />
      );
    });

    expect(container.textContent).toContain("点击上方「翻译」开始识别与翻译");
  });

  test("renders prompt when recognition service is not configured", () => {
    act(() => {
      root.render(
        <ImageTranslateContent
          items={[]}
          hasRecognitionService={false}
          hasExecuted={false}
        />
      );
    });

    expect(container.textContent).toContain("未配置识别服务");
  });

  test("renders no text detected after execution with empty items", () => {
    act(() => {
      root.render(
        <ImageTranslateContent
          items={[]}
          hasRecognitionService={true}
          hasExecuted={true}
        />
      );
    });

    expect(container.textContent).toContain("未在图片中识别到文本");
  });

  test("renders error message and retry button when error occurs", () => {
    const onRetry = jest.fn();
    act(() => {
      root.render(
        <ImageTranslateContent
          items={[]}
          error="Network error"
          onRetry={onRetry}
        />
      );
    });

    expect(container.textContent).toContain("Network error");
    const buttons = Array.from(container.querySelectorAll("button"));
    const retryBtn = buttons.find((btn) => btn.textContent.includes("重试"));
    expect(retryBtn).not.toBeNull();
    act(() => {
      retryBtn.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test("renders item-level error message and retry button when single segment translation fails", () => {
    const onRetryItem = jest.fn();
    const itemsWithError = [
      { original: "Item success", translation: "项目成功" },
      {
        original: "Item failed",
        translation: "",
        error: "Rate limit exceeded",
      },
    ];

    act(() => {
      root.render(
        <ImageTranslateContent
          items={itemsWithError}
          hasExecuted={true}
          onRetryItem={onRetryItem}
        />
      );
    });

    expect(container.textContent).toContain("Item failed");
    expect(container.textContent).toContain("Rate limit exceeded");
    // 条目级错误底的字面量须令牌化：emotion speedy 模式经 insertRule 注入，
    // 样式文本只能从 style.sheet.cssRules 读取（textContent 恒空）。
    const emotionCss = [...document.querySelectorAll("style")]
      .flatMap((node) => Array.from(node.sheet?.cssRules ?? []))
      .map((rule) => rule.cssText)
      .join("");
    // MUI error 色 Button 边框合法使用 rgba(211,47,47,.5)/.04（不在整改面），
    // 故禁断言收窄到错误底精确字面量 0.08，避免误伤合法消费者。
    expect(emotionCss.trim()).not.toBe("");
    expect(emotionCss).not.toContain("rgba(211, 47, 47, 0.08)");
    expect(emotionCss).toContain("background-color: var(--kt-errc)");
    const buttons = Array.from(container.querySelectorAll("button"));
    const retryItemBtn = buttons.find((btn) =>
      btn.textContent.includes("重试")
    );
    expect(retryItemBtn).not.toBeNull();
    act(() => {
      retryItemBtn.click();
    });
    expect(onRetryItem).toHaveBeenCalledWith(1);
  });
});

describe("ImageTranslateHeader", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    container.className = "kt-m3-root";
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test("localizes recognition controls without mounting the file translation page", () => {
    act(() => root.render(<ImageTranslateHeader i18n={newI18n("en")} />));
    const labels = [...container.querySelectorAll("label")].map(
      (label) => label.textContent
    );
    expect(labels).toContain("Text Recognition");
    expect(labels).not.toContain("文本识别");
  });

  test("keeps the title and close button separate from scrollable settings", () => {
    const onRunAction = jest.fn();
    const onClose = jest.fn();

    act(() => {
      root.render(
        <>
          <ImageTranslateTitleBar onClose={onClose} />
          <ImageTranslateHeader
            scene={{
              fromLang: "auto",
              toLang: "zh-CN",
              recognitionService: {
                apiSlug: "mock_ocr",
                capability: "recognizeText",
              },
            }}
            apis={[
              {
                apiSlug: "mock_ocr",
                apiName: "Mock OCR",
                provider: { apiVersion: 1 },
                capabilities: ["recognizeText"],
              },
            ]}
            onRunAction={onRunAction}
            onClose={onClose}
          />
        </>
      );
    });

    expect(container.textContent).toContain("图片翻译");
    const translateBtn = container.querySelector("button");
    expect(translateBtn).not.toBeNull();
    act(() => translateBtn.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("disables select controls when busy is true", () => {
    act(() => {
      root.render(
        <ImageTranslateHeader
          scene={{
            fromLang: "auto",
            toLang: "zh-CN",
            recognitionService: {
              apiSlug: "mock_ocr",
              capability: "recognizeText",
            },
          }}
          apis={[
            {
              apiSlug: "mock_ocr",
              apiName: "Mock OCR",
              provider: { apiVersion: 1 },
              capabilities: ["recognizeText"],
            },
          ]}
          busy={true}
          stage="translating"
        />
      );
    });

    const selects = container.querySelectorAll(".MuiSelect-select");
    expect(selects.length).toBeGreaterThan(0);
    // MUI Select with disabled=true has aria-disabled="true" or has Mui-disabled class on parent
    selects.forEach((select) => {
      const isDisabled =
        select.getAttribute("aria-disabled") === "true" ||
        select.classList.contains("Mui-disabled") ||
        select.closest(".Mui-disabled") !== null;
      expect(isDisabled).toBe(true);
    });
  });

  test("displays the disabled layout choice initially, after selecting it, and after reopening", () => {
    const onSettingChange = jest.fn();
    const apis = [
      {
        apiSlug: "layout",
        apiName: "Layout service",
        provider: {
          apiVersion: 1,
          implementation: { kind: "native" },
          capabilities: { analyzeLayout: { coordinates: true } },
        },
      },
    ];
    const mountHeader = (layoutApiSlug) =>
      act(() =>
        root.render(
          <ImageTranslateHeader
            scene={{ layoutApiSlug }}
            apis={apis}
            onSettingChange={onSettingChange}
          />
        )
      );
    const control = () =>
      [...container.querySelectorAll(".MuiFormControl-root")].find(
        (node) => node.querySelector("label")?.textContent === "布局分析"
      );
    const select = () => control().querySelector(".MuiSelect-select");
    const choose = (value) => {
      act(() =>
        select().dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0 })
        )
      );
      act(() =>
        container
          .querySelector(`[role="option"][data-value="${value}"]`)
          .click()
      );
    };
    mountHeader("");
    expect(select().textContent).toBe("不调用独立界面分析服务");
    expect(control().querySelector("label").getAttribute("data-shrink")).toBe(
      "true"
    );
    mountHeader("layout");
    expect(select().textContent).toBe("Layout service");
    choose("");
    expect(onSettingChange).toHaveBeenLastCalledWith({ layoutApiSlug: "" });
    mountHeader("");
    expect(select().textContent).toBe("不调用独立界面分析服务");
    act(() => root.render(null));
    mountHeader("");
    expect(select().textContent).toBe("不调用独立界面分析服务");
    choose("layout");
    expect(onSettingChange).toHaveBeenLastCalledWith({
      layoutApiSlug: "layout",
    });
    mountHeader("layout");
    expect(select().textContent).toBe("Layout service");
  });

  test("offers separate layout, recognition, and translation actions", () => {
    const onRunAction = jest.fn();
    const renderHeader = () =>
      root.render(
        <ImageTranslateActions
          scene={{
            layoutApiSlug: "layout",
            recognitionService: { apiSlug: "ocr", capability: "recognizeText" },
          }}
          apis={[
            {
              apiSlug: "layout",
              provider: {
                apiVersion: 1,
                implementation: { kind: "native" },
                capabilities: { analyzeLayout: { coordinates: true } },
              },
            },
          ]}
          onRunAction={onRunAction}
          hasRecognizedText
        />
      );
    act(renderHeader);
    const openMenu = () => {
      const button = container.querySelector(
        '[aria-label="select merge action"]'
      );
      button.getBoundingClientRect = () => ({
        top: 10,
        left: 10,
        bottom: 40,
        right: 40,
        width: 30,
        height: 30,
      });
      act(() => button.click());
    };
    openMenu();
    let actions = container.querySelectorAll('[role="menu"] [role="menuitem"]');
    expect(Array.from(actions, (item) => item.textContent)).toEqual([
      "布局分析",
      "重新解析图片",
      "补译缺失内容",
    ]);
    act(() => actions[0].click());
    expect(onRunAction).toHaveBeenLastCalledWith("layout");
    openMenu();
    actions = container.querySelectorAll('[role="menu"] [role="menuitem"]');
    act(() => actions[1].click());
    expect(onRunAction).toHaveBeenLastCalledWith("recognize");
  });

  test("renders a VLM prompt select when VLM recognition service is active", () => {
    act(() => {
      root.render(
        <ImageTranslateHeader
          scene={{
            fromLang: "auto",
            toLang: "zh-CN",
            recognitionService: {
              apiSlug: "mock_vlm",
              capability: "parseImage",
            },
          }}
          apis={[
            {
              apiSlug: "mock_vlm",
              apiName: "Mock VLM",
              provider: { apiVersion: 1 },
              capabilities: ["parseImage"],
            },
          ]}
          prompts={[
            {
              slug: "vlm-prompt-1",
              name: "Custom VLM Prompt",
              category: "vlm prompt",
            },
          ]}
        />
      );
    });

    expect(container.textContent).toContain("视觉解析提示词");
  });
});

describe.each(["document", "shadow"])("image menus in %s", (scope) => {
  let host;
  let themeRoot;
  let clippedPanel;
  let root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    const target =
      scope === "shadow" ? host.attachShadow({ mode: "open" }) : host;
    themeRoot = document.createElement("div");
    themeRoot.className = "kt-m3-root";
    target.appendChild(themeRoot);
    clippedPanel = document.createElement("div");
    clippedPanel.style.overflow = "hidden";
    themeRoot.appendChild(clippedPanel);
    root = createRoot(clippedPanel);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  test("keeps language options outside the clipped panel and selects a language", () => {
    const onSettingChange = jest.fn();
    act(() =>
      root.render(<ImageTranslateHeader onSettingChange={onSettingChange} />)
    );
    const select = clippedPanel.querySelector(".MuiSelect-select");
    select.getBoundingClientRect = () => ({
      top: 20,
      left: 20,
      bottom: 60,
      right: 180,
      width: 160,
      height: 40,
    });
    act(() =>
      select.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0 })
      )
    );
    const menu = themeRoot.querySelector('[role="listbox"]');
    expect(menu).not.toBeNull();
    expect(clippedPanel.contains(menu)).toBe(false);
    expect(menu.closest(".MuiPopover-root").parentElement).toBe(themeRoot);
    act(() => menu.querySelector('[data-value="en"]').click());
    expect(onSettingChange).toHaveBeenCalledWith({ fromLang: "en" });
  });

  test("keeps action options outside the clipped panel and dispatches an action", () => {
    const onRunAction = jest.fn();
    act(() =>
      root.render(
        <ImageTranslateActions hasRecognizedText onRunAction={onRunAction} />
      )
    );
    const button = clippedPanel.querySelector('[aria-haspopup="menu"]');
    button.getBoundingClientRect = () => ({
      top: 20,
      left: 300,
      bottom: 60,
      right: 340,
      width: 40,
      height: 40,
    });
    act(() => button.click());
    const menu = themeRoot.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(clippedPanel.contains(menu)).toBe(false);
    expect(menu.closest(".MuiPopover-root").parentElement).toBe(themeRoot);
    act(() => menu.querySelectorAll('[role="menuitem"]')[2].click());
    expect(onRunAction).toHaveBeenCalledWith("translate");
  });
});
