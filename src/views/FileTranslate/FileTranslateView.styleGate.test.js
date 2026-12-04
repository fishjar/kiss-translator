// 文件译文资源能力闸：FileTranslateView 的样式解析汇点（getTextStyleClass /
// getRawStyleCode）须与网页译文、设置卡预览共用同一清洗策略——含 url()/image-set()
// 的自定义译文样式先清洗再注入 Emotion 类、EPUB `<style>` 与导出 textStyleCode；
// 内置样式不在清洗面。解析汇点抽在独立模块 textStyleCode.js，避免把 EPUB 重依赖
// 拖进纯逻辑断言；来源标记常量取自零依赖叶子 config/styles，本套件不再引入
// Setting→Storage 链。

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { getTextStyleClass, getRawStyleCode } from "./textStyleCode";
import { builtinStylesMap } from "../../libs/style";
import { markCustomStyleSources } from "./State";

describe("file-translation style resource gate", () => {
  // 按类名过滤规则体：全稿级断言会被其他套件注入的同值声明穿透，也可能在
  // 本类规则根本未注入时因别的规则而假通过；传 cls 时只认本类自身的规则。
  const emotionRules = (cls) =>
    Array.from(document.head.querySelectorAll("style[data-emotion]"))
      .flatMap((tag) =>
        Array.from(tag.sheet?.cssRules || []).map((r) => r.cssText)
      )
      .filter((text) => !cls || text.includes(`.${cls}`))
      .join("\n");

  const customStyle = {
    styleSlug: "custom_net",
    styleName: "Net",
    styleCode:
      "color: red; background-image: url(https://tracker.example/x.png); list-style-image: url(./local.png)",
    source: "custom",
    isBuiltin: false,
  };
  const allStyles = [
    customStyle,
    {
      styleSlug: "builtin_demo",
      styleName: "Builtin",
      styleCode: "text-decoration: underline url(http://keep.example/x.png)",
      source: "builtin",
      isBuiltin: true,
    },
  ];

  test("getRawStyleCode strips resource declarations from a custom style", () => {
    const out = getRawStyleCode("custom_net", allStyles);
    expect(out).toContain("color: red");
    expect(out).not.toContain("tracker.example");
    expect(out).not.toContain("./local.png");
    expect(out).toContain("none");
  });

  test("getRawStyleCode keeps a bare background color var as a longhand", () => {
    // 文件译文与网页译文共用同一清洗策略：整值为 var() 的 background 简写
    // 改写为颜色 longhand，纯色变量照常生效，导出与渲染都不含资源请求面。
    const bgVarStyles = [
      {
        styleSlug: "custom_bgvar",
        styleName: "BgVar",
        styleCode: "color: red; background: var(--accent)",
        source: "custom",
        isBuiltin: false,
      },
    ];
    const out = getRawStyleCode("custom_bgvar", bgVarStyles);
    expect(out).toContain("color: red");
    expect(out).toContain("background-color: var(--accent)");
    expect(out).not.toContain("background: none");
  });

  test("getTextStyleClass injects the sanitized result and drops the resource reference", () => {
    const cls = getTextStyleClass("custom_net", allStyles);
    expect(typeof cls).toBe("string");
    expect(cls).toBeTruthy();
    const rules = emotionRules(cls);
    expect(rules).toContain(`.${cls}`);
    expect(rules).toContain("color: red");
    expect(rules).not.toContain("tracker.example");
    expect(rules).not.toContain("./local.png");
  });

  test("builtin styles are returned verbatim (never sanitized)", () => {
    expect(getRawStyleCode("builtin_demo", allStyles)).toBe(
      "text-decoration: underline url(http://keep.example/x.png)"
    );
  });

  test("style_none resolves to no injected style", () => {
    expect(getRawStyleCode("style_none", allStyles)).toBe("");
    expect(getTextStyleClass("style_none", allStyles)).toBe("");
  });

  test("custom style absent from the list falls back to the builtin map verbatim", () => {
    // 未知 slug 命中不到 allTextStyles 项时回退 builtinStylesMap——内置数据不受清洗，
    // 与既有「found 缺失即回退内置」语义一致；本仓库内置表无此键 → 空串。
    expect(getRawStyleCode("no_such_slug_zzz", [])).toBe("");
    expect(getRawStyleCode("under_line", [])).toBe(builtinStylesMap.under_line);
  });

  test("object styleCode is skipped instead of reaching Emotion", () => {
    const objectStyle = {
      styleSlug: "custom_obj",
      styleName: "Obj",
      styleCode: { backgroundImage: "url(https://evil.example/x.png)" },
      source: "custom",
      isBuiltin: false,
    };
    const styles = [objectStyle];
    expect(getRawStyleCode("custom_obj", styles)).toBe("");
    expect(getTextStyleClass("custom_obj", styles)).toBe("");
    expect(emotionRules()).not.toContain("evil.example");
  });

  test("custom styles from the backend assembly are marked for the resource gate", () => {
    // backend getContext 的 styles[] 只含 slug/name/code 三字段（无 source），
    // 本域聚合须补自定义来源，否则资源能力闸不生效、URL 原样进入注入面。
    const picked = [
      {
        styleSlug: "custom_picked",
        styleName: "Picked",
        styleCode:
          "color:red; background-image:url(https://evil.example/x.png)",
      },
    ];
    const marked = markCustomStyleSources(picked);
    expect(marked[0].source).toBe("custom");
    const out = getRawStyleCode("custom_picked", marked);
    expect(out).toContain("color:red");
    expect(out).not.toContain("evil.example");
  });
});
