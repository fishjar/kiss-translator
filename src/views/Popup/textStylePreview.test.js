import { act } from "react";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot } from "react-dom/client";
import {
  cachedCompileCss,
  previewCompileCache,
  PREVIEW_COMPILE_CACHE_LIMIT,
  styleScopeClass,
  textStyleOptionLabel,
  textStyleEntryPreview,
} from "./textStylePreview";

// 卸载注册表：断言中途失败跳过显式 cleanup 时，afterEach 兜底卸载仍会
// 执行（组件清理回调不因提前失败而丢失）
const mountedRoots = [];

function renderNode(node) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedRoots.push(root);
  act(() => root.render(node));
  return {
    container,
    cleanup() {
      act(() => root.unmount());
      const idx = mountedRoots.indexOf(root);
      if (idx !== -1) mountedRoots.splice(idx, 1);
      container.remove();
    },
  };
}

const i18n = (key) => `i18n:${key}`;

// 沙箱激活锁：预览根盒必须脱离 inline 语境（contain:paint 对 inline 盒
// 不生效——弹窗入口为普通 block 容器，inline 预览曾致样式 CSS 裸奔）
// 装饰带预算锁：块轴固定 32px 容得下行盒 16px + 下划装饰下探（underline
// offset 3.9px + 厚度至 2px + 波浪余量 2.5px 估算），居中带最紧行余量 2.6px。
// 块轴固定而非最小值：用户 CSS 的 line-height/font-size 不得撑高预览盒
// 进而撑爆 48px 菜单行或入口触发框，越缘内容由 contain:paint 裁剪
function expectSandboxBox(view) {
  const box = view.container.querySelector('span[aria-hidden="true"]');
  expect(box).toBeTruthy();
  expect(getComputedStyle(box).display).toBe("inline-flex");
  expect(getComputedStyle(box).contain).toContain("paint");
  expect(getComputedStyle(box).height).toBe("32px");
  // 反向校验：块轴不得回落为最小值形态（jsdom 对未设属性返回空串，
  // 断言 min-height 不再是 32px 最小驱动）
  expect(getComputedStyle(box).minHeight).not.toBe("32px");
  // 装饰带让位锁：预览盒以内容宽缘为 contain:paint 裁切边，text-shadow/
  // box-shadow 横向出血须经 padding 2px 6px + margin -2px -6px 负让位带
  // 承载（与样式卡 .kt-style-card__demo 同口径）——无让位带时内置辉光
  // 阴影横缘被切断，同一 styleCode 在卡内与下拉预览两貌漂移
  expect(getComputedStyle(box).paddingTop).toBe("2px");
  expect(getComputedStyle(box).paddingLeft).toBe("6px");
  expect(getComputedStyle(box).marginTop).toBe("-2px");
  expect(getComputedStyle(box).marginLeft).toBe("-6px");
  return box;
}

describe("textStylePreview compile cache", () => {
  beforeEach(() => {
    previewCompileCache.clear();
  });

  afterEach(() => {
    previewCompileCache.clear();
  });

  test("reuses the cached result for identical inputs", () => {
    const first = cachedCompileCss("kt-scope-a", "color: red");
    const second = cachedCompileCss("kt-scope-a", "color: red");
    expect(second).toBe(first);
    expect(previewCompileCache.size).toBe(1);
  });

  test("keeps distinct inputs apart with correct compiled output", () => {
    cachedCompileCss("kt-scope-a", "color: red");
    cachedCompileCss("kt-scope-a", "color: blue");
    expect(previewCompileCache.size).toBe(2);
    expect(previewCompileCache.get("kt-scope-a\u0000color: red")).toEqual({
      css: ".kt-scope-a .kt-style-demo { color: red }",
      valid: true,
      reason: undefined,
    });
    // invalid 判定同样被缓存且键变即重编，语义与直连编译一致；
    // reason 随编译结果缓存（选择器列表属作用域策略拒绝 → unsupported）
    const invalid = cachedCompileCss("kt-scope-a", "&, body { color: red }");
    expect(invalid).toEqual({
      css: "",
      valid: false,
      reason: "unsupported",
    });
    expect(
      previewCompileCache.get("kt-scope-a\u0000&, body { color: red }")
    ).toEqual({ css: "", valid: false, reason: "unsupported" });
  });

  test("bypasses the preview cache for non-string styleCode values", () => {
    // 非字符串 styleCode（导入可达）不构造缓存键：模板串会把数字 123 与
    // 字符串 "123" 折叠成同键——invalid 与 valid 的编译结果在缓存中错配。
    // 非字符串直连 compileCss（内部判 invalid）、不读写缓存
    previewCompileCache.clear();
    const nonString = cachedCompileCss("kt-scope-a", 123);
    expect(nonString).toEqual({
      css: "",
      valid: false,
      reason: "syntax",
    });
    expect(previewCompileCache.size).toBe(0);
    const str = cachedCompileCss("kt-scope-a", "123");
    expect(str.valid).toBe(true);
    expect(previewCompileCache.size).toBe(1);
    expect(cachedCompileCss("kt-scope-a", 123).valid).toBe(false);
    expect(previewCompileCache.size).toBe(1);
  });

  test("evicts the least recently used entry beyond the limit", () => {
    expect(PREVIEW_COMPILE_CACHE_LIMIT).toBe(100);
    for (let i = 0; i < PREVIEW_COMPILE_CACHE_LIMIT; i += 1) {
      cachedCompileCss(`kt-scope-k${i}`, "color: red");
    }
    expect(previewCompileCache.size).toBe(PREVIEW_COMPILE_CACHE_LIMIT);
    // 命中刷新最近使用权：再次访问最旧条目后，下一次淘汰必须牺牲未被
    // 访问的次旧条目——固定插入序淘汰会让活跃工作集在第 2 轮起整轮 miss
    cachedCompileCss("kt-scope-k0", "color: red");
    cachedCompileCss("kt-scope-new", "color: red");
    expect(previewCompileCache.size).toBe(PREVIEW_COMPILE_CACHE_LIMIT);
    expect(previewCompileCache.has("kt-scope-k0\u0000color: red")).toBe(true);
    expect(previewCompileCache.has("kt-scope-k1\u0000color: red")).toBe(false);
  });

  test("keeps the working set stable across repeated sweeps beyond the limit", () => {
    // 淘汰压力命中锁：工作集必须严格小于容量，且每轮先重访工作集（续期到
    // 最近使用端）再灌入冷键把总访问量推过上限——原形态工作集恒等于容量、
    // 零冷键插入，size 永不超过 PREVIEW_COMPILE_CACHE_LIMIT
    // （textStylePreview.js:37），淘汰腿根本不执行，命中续期（:29-32）被改
    // 成固定插入序也不会变红。断言用对象同一性（toBe）：命中必返原对象。
    previewCompileCache.clear();
    const hotKeys = Array.from(
      { length: PREVIEW_COMPILE_CACHE_LIMIT / 5 },
      (_, i) => `kt-scope-hot${i}`
    );
    const coldPerRound = PREVIEW_COMPILE_CACHE_LIMIT - hotKeys.length;
    const hotResults = hotKeys.map((scope) =>
      cachedCompileCss(scope, "color: red")
    );
    for (let round = 0; round < 3; round += 1) {
      hotKeys.forEach((scope, i) => {
        expect(cachedCompileCss(scope, "color: red")).toBe(hotResults[i]);
      });
      for (let i = 0; i < coldPerRound; i += 1) {
        cachedCompileCss(`kt-scope-cold${round}-${i}`, "color: red");
      }
      expect(previewCompileCache.size).toBe(PREVIEW_COMPILE_CACHE_LIMIT);
    }
    hotKeys.forEach((scope, i) => {
      expect(previewCompileCache.has(`${scope}\u0000color: red`)).toBe(true);
      expect(cachedCompileCss(scope, "color: red")).toBe(hotResults[i]);
    });
  });
});

describe("textStylePreview preview scope class", () => {
  beforeEach(() => {
    previewCompileCache.clear();
  });

  afterEach(() => {
    mountedRoots.forEach((root) => {
      act(() => root.unmount());
    });
    mountedRoots.length = 0;
    document.body.innerHTML = "";
    previewCompileCache.clear();
  });

  test("derives a stable DOM-safe scope class for each surface", () => {
    // 作用域类由 slug 与 surface 同源派生：卡片草稿与下拉/入口预览不得共用
    // 类名；未知 surface 维持原有基础类，非安全 slug 只产生一个类名段。
    expect(styleScopeClass("custom_abc", "preview")).toBe(
      "kt-scope-custom_abc-preview"
    );
    expect(styleScopeClass("custom_abc", "card")).toBe(
      "kt-scope-custom_abc-card"
    );
    expect(styleScopeClass("custom_abc", undefined)).toBe(
      "kt-scope-custom_abc"
    );
    expect(styleScopeClass("custom_abc", "unknown")).toBe(
      "kt-scope-custom_abc"
    );
    for (const surface of ["preview", "card", undefined, "unknown"]) {
      const scopeClass = styleScopeClass("x, body", surface);
      expect(scopeClass).not.toMatch(/\s/);
      expect(scopeClass).not.toMatch(/,/);
    }
  });

  test("uses the preview scope for DOM, cache key, and compiled selector", () => {
    // DOM class、缓存键与 compileCss 作用域必须取同一派生值：任一处退回
    // 基础类都会让卡片草稿与预览共用规则、相互覆盖。
    const item = {
      styleSlug: "custom_abc",
      styleName: "My Style",
      styleCode: "color: red",
      source: "custom",
      isBuiltin: false,
    };
    const first = renderNode(textStyleEntryPreview(item, i18n));
    const preview = first.container.querySelector('span[aria-hidden="true"]');
    expect(preview?.className).toContain("kt-scope-custom_abc-preview");
    const styleTag = first.container.querySelector("style");
    expect(styleTag.textContent).toContain(
      ".kt-scope-custom_abc-preview .kt-style-demo"
    );
    const key = "kt-scope-custom_abc-preview\u0000color: red";
    expect(previewCompileCache.has(key)).toBe(true);
    const firstResult = previewCompileCache.get(key);
    const cacheSize = previewCompileCache.size;
    first.cleanup();

    const second = renderNode(textStyleOptionLabel(item, i18n));
    expect(second.container.querySelector("style").textContent).toContain(
      ".kt-scope-custom_abc-preview .kt-style-demo"
    );
    expect(previewCompileCache.has(key)).toBe(true);
    expect(previewCompileCache.get(key)).toBe(firstResult);
    expect(previewCompileCache.size).toBe(cacheSize);
    second.cleanup();
  });
});

describe("textStyleOptionLabel", () => {
  afterEach(() => {
    mountedRoots.forEach((root) => {
      act(() => root.unmount());
    });
    mountedRoots.length = 0;
    document.body.innerHTML = "";
  });

  test("builtin style renders the name plus PopupStylePreview with full code", () => {
    const view = renderNode(
      textStyleOptionLabel(
        {
          styleSlug: "testStyle",
          styleName: "Test Style",
          styleCode: "color: red",
          source: "builtin",
          isBuiltin: true,
        },
        i18n
      )
    );
    expect(view.container.textContent).toContain("Test Style");
    expect(view.container.textContent).toContain("i18n:translated_text");
    // 预览区不进可访问名称
    expect(
      view.container.querySelector('span[aria-hidden="true"]')
    ).toBeTruthy();
    expectSandboxBox(view);
    // 颜色规则实际生效：emotion 注入样式参与 jsdom 级联，样本计算色
    // 锁定「styleCode 真实作用于预览文本」而非仅预览节点在场。jsdom
    // 的 cssstyle 对关键字色保留原词序列化（red ≠ rgb(255,0,0)），
    // 期望值按该事实落；默认未命中形态（空串/rgba 透明黑）均不等于它
    const demo = view.container.querySelector(
      'span[aria-hidden="true"] > span'
    );
    expect(getComputedStyle(demo).color).toBe("red");
    view.cleanup();
  });

  test("custom style with valid css renders the scoped compiled demo", () => {
    const view = renderNode(
      textStyleOptionLabel(
        {
          styleSlug: "custom_abc",
          styleName: "My Style",
          styleCode: "color: red",
          source: "custom",
          isBuiltin: false,
        },
        i18n
      )
    );
    const preview = view.container.querySelector('span[aria-hidden="true"]');
    expect(preview?.className).toContain("kt-scope-custom_abc-preview");
    expect(view.container.querySelector(".kt-style-demo")).toBeTruthy();
    expect(view.container.querySelector("style")).toBeTruthy();
    expect(view.container.textContent).not.toContain("i18n:css_invalid");
    // style 元素内容断言：作用域前缀与声明真实进入输出（仅节点在场时
    // 「空 style 元素」形态漏检）
    const styleTag = view.container.querySelector("style");
    expect(styleTag.textContent).toContain(
      ".kt-scope-custom_abc-preview .kt-style-demo"
    );
    expect(styleTag.textContent).toContain("color: red");
    view.cleanup();
  });

  test("custom style with invalid css renders the hint outside the aria-hidden preview without style injection", () => {
    const view = renderNode(
      textStyleOptionLabel(
        {
          styleSlug: "custom_bad",
          styleName: "Bad Style",
          styleCode: "&, body { color: red }",
          source: "custom",
          isBuiltin: false,
        },
        i18n
      )
    );
    const preview = view.container.querySelector('span[aria-hidden="true"]');
    // 编译失败项以提示原位替换演示盒：aria-hidden 预览根不渲染，无样式
    // 文本不会被误认成样式的真实效果
    expect(preview).toBeNull();
    expect(view.container.querySelector("style")).toBeNull();
    // 选择器列表属作用域策略拒绝 → unsupported 文案
    expect(view.container.textContent).toContain("i18n:css_unsupported");
    expect(view.container.querySelector(".kt-style-demo")).toBeNull();
    // 提示不在 aria-hidden 祖先内：读屏必须可达编译失败状态
    const hint = view.container.querySelector(".kt-style-preview-hint");
    expect(hint).toBeTruthy();
    expect(hint.closest('[aria-hidden="true"]')).toBeNull();
    view.cleanup();
  });

  test("custom style with a syntax error keeps the css_invalid wording outside the aria-hidden preview", () => {
    const view = renderNode(
      textStyleOptionLabel(
        {
          styleSlug: "custom_err",
          styleName: "Err Style",
          styleCode: "& + { color: red }",
          source: "custom",
          isBuiltin: false,
        },
        i18n
      )
    );
    // 真语法错误（浏览器同样拒绝）保留 css_invalid 文案；提示同样读屏可达
    expect(view.container.textContent).toContain("i18n:css_invalid");
    const hint = view.container.querySelector(".kt-style-preview-hint");
    expect(hint.closest('[aria-hidden="true"]')).toBeNull();
    view.cleanup();
  });

  test("replaces the preview box with a wrappable hint when css is invalid", () => {
    // 提示原位替换演示盒且允许换行：窄菜单行中提示折行，名称列保持
    // ellipsis 让位口径不被挤压至不可见
    const view = renderNode(
      textStyleOptionLabel(
        {
          styleSlug: "custom_bad",
          styleName: "Bad Style",
          styleCode: "&, body { color: red }",
          source: "custom",
          isBuiltin: false,
        },
        i18n
      )
    );
    expect(view.container.querySelector('span[aria-hidden="true"]')).toBeNull();
    const hint = view.container.querySelector(".kt-style-preview-hint");
    expect(hint).toBeTruthy();
    // 正向锁：提示显式声明 whiteSpace:normal（jsdom 对未设属性返回
    // 空串，反向排除 nowrap 的旧断言对「未声明」形态不可判）
    expect(getComputedStyle(hint).whiteSpace).toBe("normal");
    view.cleanup();
  });

  test("caps the preview box at 45% beside the name column", () => {
    // 双栏行（名称左 + 预览右）：预览盒 45% 上限为名称列 ellipsis 让位
    const view = renderNode(
      textStyleOptionLabel(
        {
          styleSlug: "testStyle",
          styleName: "Test Style",
          styleCode: "color: red",
          source: "builtin",
          isBuiltin: true,
        },
        i18n
      )
    );
    const box = expectSandboxBox(view);
    expect(getComputedStyle(box).maxWidth).toBe("45%");
    view.cleanup();
  });
});

describe("textStyleEntryPreview", () => {
  afterEach(() => {
    mountedRoots.forEach((root) => {
      act(() => root.unmount());
    });
    mountedRoots.length = 0;
    document.body.innerHTML = "";
  });

  test("builtin style renders the preview-only demo without the name", () => {
    const view = renderNode(
      textStyleEntryPreview(
        {
          styleSlug: "testStyle",
          styleName: "Test Style",
          styleCode: "color: red",
          source: "builtin",
          isBuiltin: true,
        },
        i18n
      )
    );
    expect(view.container.textContent).toContain("i18n:translated_text");
    expect(view.container.textContent).not.toContain("Test Style");
    expectSandboxBox(view);
    view.cleanup();
  });

  test("unlocks the preview box width for the entry path (no name column)", () => {
    // 入口预览是唯一内容（无名称栏同框）：预览盒上限应放全宽（100%）；
    // 45% 是 option 双栏（名称左+预览右）的让位口径，入口复用即右侧空置
    const view = renderNode(
      textStyleEntryPreview(
        {
          styleSlug: "testStyle",
          styleName: "Test Style",
          styleCode: "color: red",
          source: "builtin",
          isBuiltin: true,
        },
        i18n
      )
    );
    const box = expectSandboxBox(view);
    expect(getComputedStyle(box).maxWidth).toBe("100%");
    view.cleanup();
  });

  test("custom style with valid css renders the scoped compiled demo", () => {
    const view = renderNode(
      textStyleEntryPreview(
        {
          styleSlug: "custom_abc",
          styleName: "My Style",
          styleCode: "color: red",
          source: "custom",
          isBuiltin: false,
        },
        i18n
      )
    );
    expect(
      view.container.querySelector(
        'span.kt-scope-custom_abc-preview[aria-hidden="true"]'
      )
    ).toBeTruthy();
    expect(view.container.querySelector(".kt-style-demo")).toBeTruthy();
    expect(view.container.textContent).not.toContain("My Style");
    view.cleanup();
  });

  test("custom style with invalid css renders the hint outside the aria-hidden preview", () => {
    const view = renderNode(
      textStyleEntryPreview(
        {
          styleSlug: "custom_bad",
          styleName: "Bad Style",
          styleCode: "&, body { color: red }",
          source: "custom",
          isBuiltin: false,
        },
        i18n
      )
    );
    expect(view.container.textContent).toContain("i18n:css_unsupported");
    const hint = view.container.querySelector(".kt-style-preview-hint");
    expect(hint.closest('[aria-hidden="true"]')).toBeNull();
    view.cleanup();
  });
});

describe("preview style remote url sanitization", () => {
  afterEach(() => {
    mountedRoots.forEach((root) => {
      act(() => root.unmount());
    });
    mountedRoots.length = 0;
    document.body.innerHTML = "";
    previewCompileCache.clear();
  });

  const renderCustomStyle = (styleCode) =>
    renderNode(
      textStyleOptionLabel(
        {
          styleSlug: "custom_net",
          styleName: "Net Style",
          styleCode,
          source: "custom",
          isBuiltin: false,
        },
        i18n
      )
    );

  test("strips remote url references from the injected preview css", () => {
    // 预览宿主注入面不可发起第三方网络请求：下拉未选项也真实渲染
    // <style>，远程图片/字体引用须在注入前清洗——ip/referer 泄露与
    // 跟踪像素落地面消除；compileCss 的 url 透传契约不受影响（清洗
    // 仅作用于预览口径）
    const view = renderCustomStyle(
      "color: red; background-image: url(https://tracker.example/pixel.png); list-style-image: url('http://cdn.example/font.svg')"
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag).toBeTruthy();
    expect(styleTag.textContent).not.toContain("tracker.example");
    expect(styleTag.textContent).not.toContain("cdn.example");
    expect(styleTag.textContent).toContain("none");
    view.cleanup();
  });

  test("blocks escaped remote url spellings in the injected preview css", () => {
    // 反斜杠转义还原识别：url(\68ttps://…) 经反转义后仍是远程引用，同口径
    // 阻断，不留逃逸面
    const view = renderCustomStyle(
      "background-image: url(\\68 ttps://tracker.example/pixel.png)"
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag).toBeTruthy();
    expect(styleTag.textContent).not.toContain("tracker.example");
    view.cleanup();
  });

  test("blocks data and relative url references at the preview injection face", () => {
    // 资源能力闸一视同仁：data: 内联与相对路径同样引用一份可加载资源，注入前
    // 一并剔除，相邻的合法颜色声明保留。
    const view = renderCustomStyle(
      "color: red; background-image: url(data:image/png;base64,AAAA); list-style-image: url(./local.png)"
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag).toBeTruthy();
    expect(styleTag.textContent).toContain("color: red");
    expect(styleTag.textContent).not.toContain("data:image/png;base64,AAAA");
    expect(styleTag.textContent).not.toContain("./local.png");
    expect(styleTag.textContent).toContain("none");
    view.cleanup();
  });

  test("strips remote references nested in image-set()", () => {
    // 嵌套资源函数须递归清洗：image-set 既接受 url() 也接受裸字符串 URL，
    // 两形在打开下拉时对未选项逐项发起第三方请求（协议仅管 script-src/
    // object-src，拦不住子资源）；外层匹配吞掉首个右括号会让内层 url()
    // 漏判，故须按括号配对递归 + 裸字符串同口径阻断
    const view = renderCustomStyle(
      'background-image: image-set(url(https://tracker.example/a.png) 1x, "https://tracker.example/b.png" 2x)'
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag.textContent).not.toContain("tracker.example");
    expect(styleTag.textContent).toContain("none");
    view.cleanup();
  });

  test("strips a remote url spelled with an escaped function name", () => {
    // 转义函数名 \75 rl( 解码后仍是 url(：命名逃逸不得留远程引用
    const view = renderCustomStyle(
      "background-image: \\75 rl(https://tracker.example/pixel.png)"
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag.textContent).not.toContain("tracker.example");
    expect(styleTag.textContent).toContain("none");
    view.cleanup();
  });

  test("does not rewrite url() text inside a quoted content value", () => {
    // 资源引用 vs 字面文本：content 字符串里的 url(...) 是普通文本，不得
    // 当远程资源清洗——误杀即改写用户可见文案
    const view = renderCustomStyle(
      'content: "url(https://example.invalid/x.png)"'
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag.textContent).toContain(
      "url(https://example.invalid/x.png)"
    );
    expect(styleTag.textContent).not.toContain("none");
    view.cleanup();
  });

  test("blocks remote URLs resolved through browser URL semantics", () => {
    // `\\host/x` 与 `https:host/x` 都不带协议相对 `//` 前缀，浏览器仍按
    // 预览宿主解析为远程资源；清洗器须用 URL 语义判远程，不能只查前缀。
    for (const styleCode of [
      "background-image: url(\\\\tracker.example/x.png)",
      "background-image: url(https:tracker.example/x.png)",
    ]) {
      const view = renderCustomStyle(styleCode);
      const styleTag = view.container.querySelector("style");
      expect(styleTag).toBeTruthy();
      expect(styleTag.textContent).not.toContain("tracker.example");
      expect(styleTag.textContent).toContain("none");
      view.cleanup();
    }
  });

  test("fails closed on pathologically deep nesting without crashing", () => {
    // 资源中和锁：calc() 括号嵌套不触发花括号深度预算，该用例锁定的是
    // 资源声明在中和路径下的省略行为——不得把未检查的 CSS 原样注入
    // 预览；渲染仍不抛错。三条判据分别锁死「病态值原样注入/
    // 无条件清空/过度中和」三类退化形态
    const depth = 40;
    const deep =
      "background: " +
      "calc(".repeat(depth) +
      "url(https://tracker.example/x.png)" +
      ")".repeat(depth);
    const view = renderCustomStyle(deep);
    const styleTag = view.container.querySelector("style");
    expect(styleTag).toBeTruthy();
    expect(styleTag.textContent).not.toContain("tracker.example");
    // 一、病态值整体不进输出（原样注入形态在此变红）
    expect(styleTag.textContent).not.toContain("calc(");
    // 二、相邻合法声明不受病态段牵连（无条件清空形态在此变红）
    const mixed = renderCustomStyle(
      "color: red; " +
        "background: " +
        "calc(".repeat(depth) +
        "url(https://tracker.example/x.png)" +
        ")".repeat(depth)
    );
    expect(mixed.container.querySelector("style").textContent).toContain(
      "color: red"
    );
    mixed.cleanup();
    // 三、未超限且无资源的同结构输入原样保留（过度中和形态在此变红）
    const harmless = renderCustomStyle(
      "background: " + "calc(".repeat(depth) + "red" + ")".repeat(depth)
    );
    expect(harmless.container.querySelector("style").textContent).toContain(
      "calc("
    );
    harmless.cleanup();
    view.cleanup();
  });

  test("preserves whitespace between an at-rule keyword and its feature block", () => {
    // 函数 token 判定锁：CSS 词法中 ident 紧邻 ( 才构成函数 token；标识符与
    // 左括号之间的空白是媒体查询/条件组语法的一部分（and (min-width:…) 的
    // 特性块、@supports (display:grid)）。清洗器若把它折叠成 and(、@media(，
    // 浏览器按未知函数 token 处理、整条 at-rule 静默丢弃——预览里用户的响应
    // 式样式无声消失，而生产渲染路径不经清洗仍生效，同一 styleCode 两貌漂移
    const view = renderCustomStyle(
      "@media screen and (min-width: 100px) { & a { color: red } }"
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag).toBeTruthy();
    expect(styleTag.textContent).toContain("screen and (min-width: 100px)");
    view.cleanup();
  });

  test("blocks a remote reference whose scheme contains a tab", () => {
    // WHATWG URL 解析先行剥除输入中的 ASCII 制表符与换行：
    // "ht<TAB>tps://…" 在浏览器侧就是 https://…，清洗器不得因 scheme
    // 正则不中就当本地引用透传（泄露 ip/referer）。
    const view = renderCustomStyle(
      'background-image: url("ht\ttps://tracker.example/pixel.png")'
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag.textContent).not.toContain("tracker.example");
    view.cleanup();
  });

  test("blocks remote url across plain, space- and CRLF-terminated hex escapes", () => {
    // 三形对照（\75rl / \75 rl / \75<CRLF>rl）：CSS 词法里 CRLF 是一个
    // 换行 token，转义终止空白须整体消费——与 compileCss.js:196-197 同口径。
    for (const styleCode of [
      "background-image: \\75rl(https://tracker.example/a.png)",
      "background-image: \\75 rl(https://tracker.example/b.png)",
      "background-image: \\75\r\nrl(https://tracker.example/c.png)",
    ]) {
      const view = renderCustomStyle(styleCode);
      const styleTag = view.container.querySelector("style");
      expect(styleTag).toBeTruthy();
      expect(styleTag.textContent).not.toContain("tracker.example");
      view.cleanup();
    }
  });

  test("drops a malformed url declaration and keeps later declarations", () => {
    const unquoted = renderCustomStyle(
      'background: url(a"b) center; color: red'
    );
    const unquotedCss = unquoted.container.querySelector("style").textContent;
    expect(unquotedCss).not.toContain("background:");
    expect(unquotedCss).toContain("color: red");
    unquoted.cleanup();

    const quoted = renderCustomStyle('background: url("a" junk); color: blue');
    const quotedCss = quoted.container.querySelector("style").textContent;
    expect(quotedCss).not.toContain("background:");
    expect(quotedCss).toContain("color: blue");
    quoted.cleanup();
  });

  test("blocks a relative url even when spelled with trailing whitespace", () => {
    // 相对路径引用一份可加载资源，无论括号内是否留白都不得进入注入面；
    // 相邻合法声明保留。
    const trailing = renderCustomStyle("background-image: url( ./local.png )");
    expect(trailing.container.querySelector("style").textContent).not.toContain(
      "./local.png"
    );
    expect(trailing.container.querySelector("style").textContent).toContain(
      "none"
    );
    trailing.cleanup();

    const embedded = renderCustomStyle(
      "background-image: url( ./local image.png); color: green"
    );
    const embeddedCss = embedded.container.querySelector("style").textContent;
    expect(embeddedCss).not.toContain("background-image:");
    expect(embeddedCss).toContain("color: green");
    embedded.cleanup();
  });

  test("keeps earlier declaration tokens when a later bad url is skipped", () => {
    const view = renderCustomStyle(
      'content: "a;b"; --x: {a;b}; /* ; */ background: url(x"y); color: blue'
    );
    const css = view.container.querySelector("style").textContent;
    expect(css).not.toContain("background:");
    expect(css).toContain("color: blue");
    expect(css).toContain('content: "a;b"');
    expect(css).toContain("--x: {a;b}");
    view.cleanup();
  });

  test.each([
    "--x: a\\;b url(foo bar);",
    "--x: url(foo bar) a\\;b;",
    "--x: { a; url(foo bar) };",
  ])("keeps independent declarations around %s", (bad) => {
    const view = renderCustomStyle(`color: red; ${bad} color: blue`);
    const css = view.container.querySelector("style").textContent;
    expect(css).toMatch(/\{\s*color: red;\s*color: blue\s*\}$/);
    view.cleanup();
  });

  test.each(["url(foo bar)", 'url(foo"bar)'])(
    "collapses image-set to none when a bad url leaves no resource candidate %s",
    (bad) => {
      // 资源闸下每个候选本就退化为 none；bad url 也不得泄漏原稿路径。
      // 相邻合法声明保留。
      const view = renderCustomStyle(
        `background-image: image-set(${bad} 1x, "/local.png" 2x); color: blue`
      );
      const css = view.container.querySelector("style").textContent;
      expect(css).toContain("background-image: none");
      expect(css).not.toContain("/local.png");
      expect(css).toContain("color: blue");
      view.cleanup();
    }
  );

  test("collapses an image-set whose every candidate is a resource reference", () => {
    // 资源能力闸：image-set 的每个候选都引用可加载资源（远程或本地路径），
    // 整组清空后整个 image-set() 退化为 none；相邻合法声明保留。
    const mixed = renderCustomStyle(
      'background-image: image-set(url("https://tracker.example/a.png") 1x, "/local.png" 2x); color: blue'
    );
    const mixedStyle = mixed.container.querySelector("style");
    expect(mixedStyle.textContent).not.toContain("tracker.example");
    expect(mixedStyle.textContent).not.toContain("/local.png");
    expect(mixedStyle.textContent).toContain("background-image: none");
    expect(mixedStyle.textContent).toContain("color: blue");
    mixed.cleanup();
    // 全本地候选同样退化
    const local = renderCustomStyle(
      'background-image: image-set("/a.png" 1x, "/b.png" 2x)'
    );
    expect(local.container.querySelector("style").textContent).toContain(
      "none"
    );
    expect(local.container.querySelector("style").textContent).not.toContain(
      "/b.png"
    );
    local.cleanup();
  });

  test("blocks a relative url spelled through a hex-escape terminating space", () => {
    // 资源闸一视同仁：url(a\62 b.png) 解码为 abc.png 仍是相对资源、整条置
    // none；scheme 转义形（url(\68 ttps://…)）同口径阻断。
    const local = renderCustomStyle("background-image: url(a\\62 b.png)");
    expect(local.container.querySelector("style").textContent).not.toContain(
      "b.png"
    );
    expect(local.container.querySelector("style").textContent).toContain(
      "none"
    );
    local.cleanup();
    const remote = renderCustomStyle(
      "background-image: url(\\68 ttps://tracker.example/x.png)"
    );
    expect(remote.container.querySelector("style").textContent).not.toContain(
      "tracker.example"
    );
    remote.cleanup();
  });

  test("collapses an image-set candidate with an exponent-form resolution", () => {
    // 指数形态描述符不再保留本地候选：每个候选都是资源引用，整组退化。
    const view = renderCustomStyle(
      'background-image: image-set(url("https://tracker.example/a.png") 1e0x, "/local.png" 2x); color: red'
    );
    const styleTag = view.container.querySelector("style");
    expect(styleTag.textContent).not.toContain("tracker.example");
    expect(styleTag.textContent).not.toContain("/local.png");
    expect(styleTag.textContent).toContain("background-image: none");
    expect(styleTag.textContent).toContain("color: red");
    view.cleanup();
  });

  test("collapses an image-set candidate with an escaped resolution unit", () => {
    // 转义单位 1\\78 即 1x：候选仍是资源引用，整组退化、不漏原稿。
    const view = renderCustomStyle(
      String.raw`background-image: image-set(url("https://tracker.example/a.png") 1\78, "/local.png" 2x); color: red`
    );
    const css = view.container.querySelector("style").textContent;
    expect(css).not.toContain("tracker.example");
    expect(css).not.toContain("/local.png");
    expect(css).toContain("background-image: none");
    expect(css).toContain("color: red");
    view.cleanup();
  });

  test("drops a declaration with a bad url in a nested value function", () => {
    // 普通嵌套函数里的 bad url 应回传失效状态，由声明层丢弃整条声明，
    // 相邻合法声明不受牵连；image-set 内候选全部退化。
    const view = renderCustomStyle(
      'filter: blur(url(foo bar)); color: red; background-image: image-set(url("https://tracker.example/a.png") 1x, "/local.png" 2x)'
    );
    const css = view.container.querySelector("style").textContent;
    expect(css).not.toContain("filter:");
    expect(css).toContain("color: red");
    expect(css).not.toContain("tracker.example");
    expect(css).not.toContain("/local.png");
    view.cleanup();
  });

  test("collapses a resource image-set even when a sibling candidate nests a bad url", () => {
    // 候选层的嵌套 bad url 不回滚整段 args；资源闸下候选全部退化为 none，
    // 相邻合法声明保留、原稿路径不外泄。
    const view = renderCustomStyle(
      'background-image: image-set(nested(url(foo bar)) 1x, "/local.png" 2x); color: blue'
    );
    const css = view.container.querySelector("style").textContent;
    expect(css).not.toContain("foo bar");
    expect(css).not.toContain("/local.png");
    expect(css).toContain("background-image: none");
    expect(css).toContain("color: blue");
    view.cleanup();
  });
});
