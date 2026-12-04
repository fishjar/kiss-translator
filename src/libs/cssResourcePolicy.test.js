import {
  RESOURCE_SCAN_BUDGET_EXCEEDED,
  RESOURCE_SCAN_PARSE_FAILED,
  sanitizeCssResources,
  findResourceReferences,
  splitTopLevelStatements,
  classifyRuleTree,
  isVarInImageSlot,
} from "./cssResourcePolicy";

function styleRule(selector, declarations, cssRules = []) {
  const style = {
    length: declarations.length,
    ...Object.fromEntries(declarations.map(([prop], i) => [i, prop])),
    getPropertyValue(prop) {
      return declarations.find(([name]) => name === prop)?.[1] ?? "";
    },
  };
  return { selectorText: selector, style, cssRules };
}

describe("splitTopLevelStatements (pure statement splitter)", () => {
  test("keeps a clean multi-declaration fragment byte for byte", () => {
    const css =
      "color:red; background: linear-gradient(red, blue); padding:1px";
    const parts = splitTopLevelStatements(css);
    expect(parts.map((part) => part.text).join("")).toBe(css);
  });

  test("locates a url declaration as its own statement", () => {
    const parts = splitTopLevelStatements(
      "color:red; background:url(x); padding:1px"
    );
    expect(parts).toHaveLength(3);
    expect(parts[0].text).toBe("color:red;");
    expect(parts[1].text).toBe(" background:url(x);");
    expect(parts[2].text).toBe(" padding:1px");
  });

  test("keeps a nested rule block as one statement", () => {
    const css = "color:red; &:hover{background:red} padding:1px";
    const parts = splitTopLevelStatements(css);
    expect(parts).toHaveLength(3);
    expect(parts[0].text).toBe("color:red;");
    expect(parts[1].text).toBe(" &:hover{background:red}");
    expect(parts[2].text).toBe(" padding:1px");
  });

  test("splits an @import rule into its own statement", () => {
    const parts = splitTopLevelStatements('@import "a.css"; color:red');
    expect(parts[0].text).toContain("@import");
    expect(parts[0].text).not.toContain("color:red");
  });

  test("does not split on semicolons inside strings or comments", () => {
    const css = 'content:"a;b"; /* ; */ color:red';
    const parts = splitTopLevelStatements(css);
    expect(parts).toHaveLength(2);
    expect(parts[0].text).toBe('content:"a;b";');
    expect(parts[1].text).toBe(" /* ; */ color:red");
  });

  test("does not add a closing brace to an unclosed block", () => {
    const parts = splitTopLevelStatements("a{background:url(x)");
    expect(parts).toHaveLength(1);
    expect(parts[0].closed).toBe(false);
    expect(parts[0].text).toBe("a{background:url(x)");
  });
});

describe("isVarInImageSlot (pure var slot classification)", () => {
  test("blocks a host var injected into an image slot", () => {
    expect(isVarInImageSlot("background-image", "var(--evil)")).toBe(true);
  });

  test("allows a var inside a gradient color stop", () => {
    expect(
      isVarInImageSlot("background-image", "linear-gradient(var(--c),red)")
    ).toBe(false);
  });

  test("blocks a var inside image-set", () => {
    expect(isVarInImageSlot("background-image", "image-set(var(--img))")).toBe(
      true
    );
  });

  test("allows a var in a non-image property", () => {
    expect(isVarInImageSlot("background-color", "var(--x)")).toBe(false);
  });

  test("blocks a var in content", () => {
    expect(isVarInImageSlot("content", "var(--c)")).toBe(true);
  });

  test("blocks vars in backdrop/filter/reflection image slots", () => {
    for (const prop of [
      "backdrop-filter",
      "-webkit-backdrop-filter",
      "-webkit-box-reflect",
      "-webkit-border-image",
    ]) {
      expect(isVarInImageSlot(prop, "var(--evil)")).toBe(true);
    }
  });

  test("ignores var( inside comments in a gradient", () => {
    expect(
      isVarInImageSlot(
        "background-image",
        "linear-gradient(red,blue) /* var(--c) */"
      )
    ).toBe(false);
  });

  test("allows vars inside numeric and geometric filter/clip functions", () => {
    // 滤镜与裁剪函数只产出数值/几何、不承载资源：其内 var 是数值候选
    expect(isVarInImageSlot("backdrop-filter", "blur(var(--blur, 4px))")).toBe(
      false
    );
    expect(isVarInImageSlot("filter", "brightness(var(--b))")).toBe(false);
    expect(isVarInImageSlot("filter", "drop-shadow(0 0 2px var(--c))")).toBe(
      false
    );
    expect(isVarInImageSlot("clip-path", "inset(var(--r))")).toBe(false);
    expect(isVarInImageSlot("shape-outside", "circle(var(--r))")).toBe(false);
    expect(isVarInImageSlot("clip-path", "path(var(--p))")).toBe(false);
    expect(isVarInImageSlot("clip-path", "rect(var(--r))")).toBe(false);
    expect(isVarInImageSlot("clip-path", "xywh(var(--x) 0 10px 10px)")).toBe(
      false
    );
  });

  test("walks through math functions to the enclosing color function", () => {
    // calc/min/max/clamp 只产出数值：向上穿透数学帧后命中颜色/渐变函数即安全
    expect(
      isVarInImageSlot(
        "background",
        "linear-gradient(90deg, rgba(0,0,0, calc(var(--a) * 0.5)), transparent)"
      )
    ).toBe(false);
    expect(isVarInImageSlot("filter", "brightness(calc(var(--b) * 1))")).toBe(
      false
    );
  });

  test("still blocks a bare var and a math-only chain in an image slot", () => {
    // 图像槽顶层裸 var、以及数学函数包裹到底无数学外安全帧，保守判危险
    expect(isVarInImageSlot("background", "var(--x)")).toBe(true);
    expect(isVarInImageSlot("background", "calc(var(--x))")).toBe(true);
    expect(isVarInImageSlot("filter", "var(--f)")).toBe(true);
  });

  test("still blocks a var directly inside url/image-set", () => {
    // 穿透数学帧不得让 url/image-set 的 var 误判安全
    expect(isVarInImageSlot("background", "url(calc(var(--u)))")).toBe(true);
    expect(isVarInImageSlot("background", "image-set(var(--i))")).toBe(true);
    // paint() 可引用图像资源（mask-image: paint(var(--m))），不得入安全集
    expect(isVarInImageSlot("mask-image", "paint(var(--m))")).toBe(true);
  });
});

describe("background shorthand color vars", () => {
  // background 简写只取颜色分量：整值为单个 var() 时改写为 background-color，
  // 宿主把变量覆盖成 url() 会在计算值阶段失效，不产生资源请求。
  test("rewrites a bare background var to a color-only longhand", () => {
    const css = "--accent: #fcc; background: var(--accent)";
    expect(sanitizeCssResources(css)).toBe(
      "--accent: #fcc; background-color: var(--accent)"
    );
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("keeps the !important suffix and the escaped property spelling", () => {
    expect(sanitizeCssResources("background: var(--accent) !important")).toBe(
      "background-color: var(--accent) !important"
    );
    expect(sanitizeCssResources("\\62 ackground: var(--accent)")).toBe(
      "background-color: var(--accent)"
    );
  });

  test("keeps a color fallback inside the rewritten longhand", () => {
    expect(sanitizeCssResources("background: var(--accent, #fcc)")).toBe(
      "background-color: var(--accent, #fcc)"
    );
  });

  test("still neutralizes a background var mixed with other tokens", () => {
    const css = "background: var(--accent) no-repeat";
    expect(sanitizeCssResources(css)).toBe("background: none");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("still neutralizes a var whose fallback carries a literal resource", () => {
    const css = "background: var(--accent, url(x.png))";
    expect(sanitizeCssResources(css)).toBe("background: none");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("keeps image longhands fail-closed", () => {
    const css = "background-image: var(--accent)";
    expect(sanitizeCssResources(css)).toBe("background-image: none");
    expect(findResourceReferences(css)).toEqual(["background-image"]);
  });

  test("rewrites a var with an interleaved comment before important", () => {
    // 注释落在 var 与 !important 之间：剥注释后仍是整值单 var，只换属性名，
    // 原文的注释与 !important 逐字保留。
    const css = "background: var(--accent) /*c*/ !important";
    expect(sanitizeCssResources(css)).toBe(
      "background-color: var(--accent) /*c*/ !important"
    );
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("neutralizes a var whose fallback carries an image-set candidate", () => {
    // 回退里写 image-set 引号图像候选：命中图像槽判定，仍按资源中和为 none，
    // 不放行改写——资源第一不变量优先于纯色兼容。
    const css = 'background: var(--accent, image-set("x.png" 1x))';
    expect(sanitizeCssResources(css)).toBe("background: none");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });
});

describe("classifyRuleTree (pure rule-tree classification)", () => {
  test("labels a declaration whose normalized value contains url(", () => {
    expect(
      classifyRuleTree([styleRule("a", [["background", 'url("x.png")']])])
    ).toEqual(["background"]);
  });

  test("labels a var in an image slot but not a gradient color var", () => {
    expect(
      classifyRuleTree([
        styleRule("a", [
          ["background-image", "var(--evil)"],
          ["background", "linear-gradient(var(--c),red)"],
        ]),
      ])
    ).toEqual(["background-image"]);
  });

  test("labels a custom property carrying a url", () => {
    expect(classifyRuleTree([styleRule("a", [["--x", "url(x.png)"]])])).toEqual(
      ["--x"]
    );
  });

  test("walks nested rule trees", () => {
    const nested = styleRule(
      "a",
      [],
      [styleRule("&:hover", [["src", "url(f)"]])]
    );
    expect(classifyRuleTree([nested])).toEqual(["src"]);
  });
});

describe("CSSOM gate wiring (browser normalization is verified by the probe)", () => {
  test("keeps a clean complex fragment byte for byte", () => {
    const css = "a{color:red; & b{color:blue} }";
    expect(sanitizeCssResources(css)).toBe(css);
  });

  test("drops an @import statement without leaving an @import: none artifact", () => {
    const out = sanitizeCssResources("@import url(a); color:red");
    expect(out).not.toContain("@import");
    expect(out).not.toContain("none");
    expect(out).toContain("color:red");
    expect(findResourceReferences("@import url(a); color:red")).toContain(
      "@import"
    );
  });

  test("neutralizes a resource declaration and keeps its sibling", () => {
    const css = "color:red; background:url(x)";
    expect(sanitizeCssResources(css)).toBe("color:red; background: none");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("preserves an unclosed block without inventing a closing brace", () => {
    expect(sanitizeCssResources("a{background:url(x)")).toBe(
      "a{background: none"
    );
  });

  test("does not treat a deep function nesting as a scan-budget overflow", () => {
    const deep =
      "background: " + "image-set(".repeat(40) + '"/a.png" 1x' + ")".repeat(40);
    expect(findResourceReferences(deep)).toEqual(["background"]);
  });

  test("fails closed on deep block structure", () => {
    const deep = "a{".repeat(40) + "color:red" + "}".repeat(40);
    expect(findResourceReferences(deep)).toEqual([
      RESOURCE_SCAN_BUDGET_EXCEEDED,
    ]);
  });

  test("passes non-string input through and returns an empty label list", () => {
    expect(sanitizeCssResources(123)).toBe(123);
    expect(findResourceReferences(null)).toEqual([]);
  });
});

describe("adversarial resource-gate regressions", () => {
  test("rejects an @import after a stray top-level closing brace", () => {
    const css = "} @import url(a); color:red";
    expect(sanitizeCssResources(css)).not.toContain("@import");
    expect(sanitizeCssResources(css)).toContain("color:red");
    expect(findResourceReferences(css)).toEqual(["@import"]);
  });

  test("rejects an @import after a closed rule and a stray brace", () => {
    const css = "a{color:red}} @import url(a);";
    expect(sanitizeCssResources(css)).not.toContain("@import");
    expect(sanitizeCssResources(css)).toContain("a{color:red}");
    expect(findResourceReferences(css)).toEqual(["@import"]);
  });

  test("reports the declaration label without a leading stray brace", () => {
    expect(findResourceReferences("} background:url(x)")).toEqual([
      "background",
    ]);
  });

  test("rejects escaped and trivia-prefixed @import variants", () => {
    for (const css of [
      '@im\\70 ort "https://evil/x.css"; p{color:red}',
      '<!-- @import "https://evil/x.css"; p{color:red}',
      '\uFEFF-->/*c*/@import "https://evil/x.css"; p{color:red}',
    ]) {
      expect(sanitizeCssResources(css)).not.toContain("evil/x.css");
      expect(sanitizeCssResources(css)).toContain("p{color:red}");
      expect(findResourceReferences(css)).toEqual(["@import"]);
    }
  });

  test("treats var() as case-insensitive in image slots", () => {
    expect(isVarInImageSlot("background-image", "VAR(--evil)")).toBe(true);
    expect(isVarInImageSlot("background-image", "Var(--evil)")).toBe(true);
    expect(
      isVarInImageSlot("background-image", "linear-gradient(VAR(--c),red)")
    ).toBe(false);
  });

  test("blocks vars in the remaining image-capable property family", () => {
    for (const prop of [
      "shape-outside",
      "clip-path",
      "offset-path",
      "mask-border",
      "mask-border-source",
      "-webkit-mask-box-image",
    ]) {
      expect(isVarInImageSlot(prop, "var(--evil)")).toBe(true);
    }
  });

  test("does not neutralize a same-property sibling declaration", () => {
    const css = "a{background:url(x); & b{background:blue}}";
    expect(sanitizeCssResources(css)).toBe(
      "a{background: none; & b{background:blue}}"
    );
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("drops a bad-url declaration and reports it instead of failing silently", () => {
    const css = 'background: url(a"b) center; color:red';
    const out = sanitizeCssResources(css);
    expect(out).not.toContain("background");
    expect(out).toContain("color:red");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("treats an NBSP-only url argument as a resource", () => {
    const out = sanitizeCssResources("background: url(\u00a0); color:red");
    expect(out).toContain("background: none");
    expect(out).toContain("color:red");
  });

  test("detects a url separated from its parenthesis by a comment", () => {
    expect(sanitizeCssResources("background: url/**/(a.png)")).toBe(
      "background: none"
    );
    expect(findResourceReferences("background: url/**/(a.png)")).toEqual([
      "background",
    ]);
  });

  test("does not treat hash or dimension tokens as url functions", () => {
    expect(sanitizeCssResources("#url(icon)")).toBe("#url(icon)");
    expect(sanitizeCssResources("background: 10url(icon); color:red")).toBe(
      "background: 10url(icon); color:red"
    );
    expect(findResourceReferences("#url(icon)")).toEqual([]);
    expect(findResourceReferences("background: 10url(icon)")).toEqual([]);
  });

  test("preserves url() text inside a quoted content value", () => {
    const css = 'content: "url(https://example.invalid/x.png)"';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("preserves an unpaired url() spelling inside a quoted content value", () => {
    const css = 'content: "url(x"; color:red';
    expect(sanitizeCssResources(css)).toBe(css);
  });

  test("preserves an escaped type() descriptor in image-set", () => {
    const css = 'background: image-set("" t\\79 pe("image/png") 1x)';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("preserves an empty url() argument", () => {
    const css = "a{background:url()}";
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
    const commented = 'a{background:url("" /*c*/)}';
    expect(sanitizeCssResources(commented)).toBe(commented);
    expect(findResourceReferences(commented)).toEqual([]);
  });

  test("does not neutralize an outer clean sibling when the resource is nested", () => {
    const css = "a{background:blue; & b{background:url(x)}}";
    expect(sanitizeCssResources(css)).toBe(
      "a{background:blue; & b{background: none}}"
    );
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("does not neutralize a clean same-property declaration before the resource", () => {
    const css = "a{background:blue; background:url(x)}";
    expect(sanitizeCssResources(css)).toBe(
      "a{background:blue; background: none}"
    );
  });

  test("keeps a clean same-property declaration after a dropped bad-url", () => {
    const out = sanitizeCssResources('a{background:url(a"b); background:blue}');
    expect(out).toContain("background:blue");
    expect(out).not.toContain("url(");
  });

  test("blocks vars in mask-box-image longhand properties", () => {
    for (const prop of [
      "mask-box-image",
      "mask-box-image-source",
      "-webkit-mask-box-image-source",
    ]) {
      expect(isVarInImageSlot(prop, "var(--evil)")).toBe(true);
    }
  });

  test("detects a bare url containing a comment opener", () => {
    const css = "background-image: url(image/*icon.svg)";
    expect(sanitizeCssResources(css)).toBe("background-image: none");
    expect(findResourceReferences(css)).toEqual(["background-image"]);
    const nested = "background-image: image-set(url(a/*b.png) 1x)";
    expect(sanitizeCssResources(nested)).toBe("background-image: none");
    expect(findResourceReferences(nested)).toEqual(["background-image"]);
  });

  test("preserves empty statements byte for byte", () => {
    expect(sanitizeCssResources("color:red;;")).toBe("color:red;;");
    expect(sanitizeCssResources(";")).toBe(";");
  });

  test("does not treat image-set( inside a quoted string as a resource", () => {
    const css = 'content: "image-set("';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("decodes escaped image-set function names before judging", () => {
    const css = 'background: im\\61 ge-set("a.png" 1x)';
    expect(sanitizeCssResources(css)).toBe("background: none");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("neutralizes -webkit-image-set with the same resource handling", () => {
    const css = 'background-image: -webkit-image-set("a.png" 1x)';
    expect(sanitizeCssResources(css)).toBe("background-image: none");
    expect(findResourceReferences(css)).toEqual(["background-image"]);
  });

  test("neutralizes escaped -webkit-image-set spelling", () => {
    const css = 'background-image: -webkit-im\\61 ge-set("a.png" 1x)';
    expect(sanitizeCssResources(css)).toBe("background-image: none");
    expect(findResourceReferences(css)).toEqual(["background-image"]);
  });

  test("decodes escaped image-slot property names before judging", () => {
    const imageSet = 'backg\\72 ound-image: image-set("a.png" 1x)';
    expect(sanitizeCssResources(imageSet)).toBe("backg\\72 ound-image: none");
    expect(findResourceReferences(imageSet)).toEqual(["background-image"]);
    const hostVar = "backg\\72 ound-image: var(--evil)";
    expect(sanitizeCssResources(hostVar)).toBe("backg\\72 ound-image: none");
    expect(findResourceReferences(hostVar)).toEqual(["background-image"]);
  });

  test("keeps a trailing NBSP on the declaration property name", () => {
    const css = "background\u00a0: url(x.png); color:red";
    // NBSP 是 ident 字符（非 CSS 空白）：修后属性名保留为 `background\u00a0`
    // 独立标签，不与合法图像槽 `background` 混淆。值仍按资源中和为 none。
    expect(findResourceReferences(css)).toEqual(["background\u00a0"]);
    expect(sanitizeCssResources(css)).toBe("background\u00a0: none; color:red");
  });

  test("preserves a trailing semicolon after a closed rule", () => {
    expect(sanitizeCssResources("a{color:red};")).toBe("a{color:red};");
    expect(sanitizeCssResources("a{color:red}; color:blue")).toBe(
      "a{color:red}; color:blue"
    );
  });

  test("does not split a custom-property value block on its inner semicolons", () => {
    const css = "--p: {a; url(evil.png)}";
    expect(sanitizeCssResources(css)).toBe("--p: none");
    expect(findResourceReferences(css)).toEqual(["--p"]);
  });

  test("accepts a custom property name longer than the legacy scan window", () => {
    // 固定窗口判定会把超长属性名的冒号挡在窗外——值块被当规则块切开
    // 递归，块内 url 以内层属性名义登记/中和，宿主属性标签与值块完整性
    // 双双失守
    const longName = `--${"a".repeat(600)}`;
    const css = `${longName}: { background: url(icon.png) }; color: blue`;
    expect(findResourceReferences(css)).toEqual([longName]);
    expect(sanitizeCssResources(css)).toBe(`${longName}: none; color: blue`);
  });

  test("treats an escaped-space url as a resource, not a bad-url", () => {
    const css = "background: url(a\\ b.png); color:red";
    expect(sanitizeCssResources(css)).toBe("background: none; color:red");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("drops a bad-url with an escaped closing paren inside the token", () => {
    const css = 'background: url(a"b\\)c;d); color:red';
    expect(sanitizeCssResources(css)).toBe(" color:red");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("drops a bad-url whose function name is hex-escaped", () => {
    const backslash = String.fromCharCode(92);
    const css = `background:${backslash}75 rl(a b); color:red`;
    expect(sanitizeCssResources(css)).toBe(" color:red");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("registers a label for a bracket-wrapped declaration whose colon sits inside bracket depth", () => {
    // 冒号在方括号深度 1 被 findTopLevelColon 吞掉——仅标签登记走剥壳
    // 回退；输出不改写、语句切分不变（sanitize 逐字保持原样）
    const css = "[background:url(x)]; color:red";
    expect(findResourceReferences(css)).toEqual(["background"]);
    expect(sanitizeCssResources(css)).toBe("[background:url(x)]; color:red");
  });

  test("keeps a url containing a closing brace inside its token", () => {
    const css = "a{background:url(x}y); color:red}";
    expect(sanitizeCssResources(css)).toBe("a{background: none; color:red}");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("shapes a garbage-prefixed declaration label to its property token", () => {
    // 孤立 `]` 让 bracketDepth 被 Math.max 托底钳零，冒号前文本带垃圾
    // 前缀——标签须整形为尾段合法属性 token；sanitize 输出逐字不变
    //（改写只由值侧承担，标签整形不改输出重组）
    const css = "] background:url(x); color:red";
    expect(findResourceReferences(css)).toEqual(["background"]);
    expect(sanitizeCssResources(css)).toBe("] background: none; color:red");
  });

  test("uses CSSOM longhand labels to neutralize a raw shorthand declaration", () => {
    // 本桩只覆盖无 replaceSync 的 fallback 分支；真实 CSSOM 归一行为
    // 依赖浏览器实现，jsdom 环境不可断言。
    const Original = globalThis.CSSStyleSheet;
    class FakeSheet {
      replaceSync() {
        this.cssRules = [
          {
            style: {
              length: 1,
              0: "background-image",
              getPropertyValue: () => "url(x)",
            },
            cssRules: [],
          },
        ];
      }
    }
    globalThis.CSSStyleSheet = FakeSheet;
    try {
      expect(sanitizeCssResources("a{background:blue}")).toBe(
        "a{background: none}"
      );
      expect(findResourceReferences("a{background:blue}")).toEqual([
        "background-image",
      ]);
    } finally {
      globalThis.CSSStyleSheet = Original;
    }
  });

  test("keeps scanning after an escaped CRLF inside a string", () => {
    const css = 'content: "a\\\r\nb"; background: url(evil.png)';
    expect(sanitizeCssResources(css)).toBe(
      'content: "a\\\r\nb"; background: none'
    );
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("does not rescan a fully decoded value across string boundaries", () => {
    // 字符串内转义引号解码会破坏字符串边界：废除全量解码重扫后，
    // 转义引号后半段的 url( 属字符串内容，逐字保留、不命中
    const css = 'content:"\\"; background:url(evil); x"';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("still detects a resource url spelled with a hex-escaped function name", () => {
    // 转义函数名按原始词法整 token 提取解码（\75 + 终止空白 + rl），
    // 检出能力保留（本条为回归锁：现实现经全量解码重扫命中）
    const css = "background:\\75 rl(x.png); color:red";
    expect(findResourceReferences(css)).toEqual(["background"]);
    expect(sanitizeCssResources(css)).toBe("background: none; color:red");
  });

  test("keeps a literal url( string content as a plain string", () => {
    const css = 'content:"url(foo)"';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("treats symbols image-set bare strings as resources", () => {
    const css = "symbols: image-set('a.png' 1x)";
    expect(sanitizeCssResources(css)).toBe("symbols: none");
    expect(findResourceReferences(css)).toEqual(["symbols"]);
  });

  test("does not treat a string or a commented name as an image-set call", () => {
    // 检测与候选提取统一同一份词法：注释中的 image-set( 不触发门控，
    // 调用外的无关引号串不进候选——content 逐字保留
    const css = 'content:"hello"/*image-set(*/';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("still flags a quoted candidate inside a real image-set call", () => {
    // 真实调用的实参跨度内剥 type() 描述符后引号候选仍命中（回归锁）
    const css = 'background:image-set("a.png" type("image/png"), red)';
    expect(findResourceReferences(css)).toEqual(["background"]);
    expect(sanitizeCssResources(css)).toBe("background: none");
  });

  test("scans every image-set call in a layered value for a quoted candidate", () => {
    // 多图层值：首个 image-set 调用无引号候选不判资源，后续调用的引号
    // 串候选仍须命中——首跨度即返回会漏检（真浏览器 CSSOM 兜底可接住，
    // jsdom 无兜底路径属检测缺口）
    const css = 'background-image: image-set(red) 1x, image-set("b.png") 2x';
    expect(findResourceReferences(css)).toEqual(["background-image"]);
    expect(sanitizeCssResources(css)).toBe("background-image: none");
  });

  test("ignores quoted strings outside a real image-set call", () => {
    // 注释里的 image-set( 不构成调用：调用外的引号串无跨度可归，
    // 不得当资源候选
    const css = 'background: "x.png" /* image-set( */';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("treats a quoted space url argument as a resource", () => {
    const css = 'background: url(" "); color:red';
    expect(sanitizeCssResources(css)).toBe("background: none; color:red");
    expect(findResourceReferences(css)).toEqual(["background"]);
  });

  test("preserves !important when neutralizing a resource declaration", () => {
    const css = "background: url(x) !important; color:red";
    expect(sanitizeCssResources(css)).toBe(
      "background: none !important; color:red"
    );
  });

  test("keeps the bang through a comment-separated important when neutralizing", () => {
    // `!` 在注释外、注释隔开 `!` 与 important：浏览器按 !important 消费，
    // 中和输出须保留原文形态的后缀（match[0].trim() 原样输出）
    const css = "background:url(x)!/**/important";
    expect(sanitizeCssResources(css)).toBe("background: none !/**/important");
  });

  test("keeps the bang when a comment trails the important suffix", () => {
    // 尾部注释形态：注释是 token 分隔符，!important 后跟注释语法成立——
    // 尾锚只认 \s* 会判成无后缀，中和输出丢失 !important 而被浏览器降级
    const css = "background: url(x) !important /**/";
    expect(sanitizeCssResources(css)).toBe("background: none !important /**/");
  });

  test("skips comments when pairing image-set call parens", () => {
    // 注释内的 ) 不得参与配对：跨度截断会让其后引号实参漏检泄漏
    const css = 'background-image: image-set(/*)*/ "a.png")';
    expect(findResourceReferences(css)).toEqual(["background-image"]);
    expect(sanitizeCssResources(css)).toBe("background-image: none");
  });

  test("keeps !important after a bad url that coexists with image-set", () => {
    // 裸 url 内未配对的 `(` 是 bad-url；当同值含 image-set( 时整声明不 drop，
    // importantSuffix 必须跳过 url token，才能识别其后的顶层 !important。
    const out = sanitizeCssResources(
      'body{background-image:image-set("x.png"),url(a(b) !important}'
    );
    expect(out).toBe("body{background-image: none !important}");
    expect(out).toContain("none !important");
    expect(out).not.toContain("url(");
    expect(out).not.toContain("image-set");
  });

  test("keeps the bang through an escaped important spelling", () => {
    // 浏览器按 CSS Syntax 解码后视作 !important：token 级识别经解码命中，
    // 输出保留原文拼写（hex 终止空白由转义单元整体消费）
    const css = "background: url(x) !\\69 mportant";
    expect(sanitizeCssResources(css)).toBe("background: none !\\69 mportant");
  });

  test("adds the declaration boundary after a rewritten custom property block", () => {
    // 声明值延伸到 `;`：重写后的自定义属性块与后续声明之间缺边界会把
    // 用户声明吞进重写后的值
    const css = "--x: {a; background: url(b.png)} color: red;";
    expect(sanitizeCssResources(css)).toBe("--x: none; color: red;");
  });

  test("keeps an unrewritten custom property block verbatim", () => {
    // 未发生重写的干净自定义属性值按原文透传：不补边界，浏览器对其值的
    // 切分语义与输入一致
    expect(sanitizeCssResources("--x: {a} color: red;")).toBe(
      "--x: {a} color: red;"
    );
    expect(sanitizeCssResources("--x: {a}{b};")).toBe("--x: {a}{b};");
  });

  test("keeps custom-property block splitting linear over a long property name", () => {
    // 同 start 的每个 { 不得全量重扫属性名：记忆化后 O(名)。两档递增块数
    // 对齐 90KB 病态实测形态（600 字符属性名 × 约 45KB 与 90KB），第二档
    // 耗时受与 compileCss 既有计时用例相同的 1.5s 上限口径约束
    const name = `--${"x".repeat(600)}: `;
    const small = `${name}${"{a}".repeat(15000)};`;
    const large = `${name}${"{a}".repeat(30000)};`;
    sanitizeCssResources(small);
    const start = Date.now();
    sanitizeCssResources(large);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  test("keeps scanning after a hex escape followed by CRLF inside a string", () => {
    const css = 'content: "\\41\r\n"; background-image: var(--evil)';
    expect(sanitizeCssResources(css)).toBe(
      'content: "\\41\r\n"; background-image: none'
    );
    expect(findResourceReferences(css)).toEqual(["background-image"]);
  });

  test("keeps scanning inside a block after a hex escape and CRLF", () => {
    const css = 'a{content:"\\41\r\n";background-image:image-set("a.png" 1x)}';
    expect(sanitizeCssResources(css)).toBe(
      'a{content:"\\41\r\n";background-image: none}'
    );
    expect(findResourceReferences(css)).toEqual(["background-image"]);
  });

  test("fails closed on over-budget block structure", () => {
    const deep = "a{".repeat(40) + "color:red" + "}".repeat(40);
    expect(sanitizeCssResources(deep)).toBe("");
    expect(findResourceReferences(deep)).toEqual([
      RESOURCE_SCAN_BUDGET_EXCEEDED,
    ]);
  });

  test("propagates the budget from a custom-property value block", () => {
    const deep = "--p:" + "{".repeat(40) + "x" + "}".repeat(40);
    expect(sanitizeCssResources(deep)).toBe("");
    expect(findResourceReferences(deep)).toEqual([
      RESOURCE_SCAN_BUDGET_EXCEEDED,
    ]);
  });

  test("uses a distinct sentinel when CSSOM parsing throws", () => {
    const Original = globalThis.CSSStyleSheet;
    class ThrowingSheet {
      replaceSync() {
        throw new Error("boom");
      }
    }
    globalThis.CSSStyleSheet = ThrowingSheet;
    try {
      expect(sanitizeCssResources("a{color:red}")).toBe("");
      expect(findResourceReferences("a{color:red}")).toEqual([
        RESOURCE_SCAN_PARSE_FAILED,
      ]);
    } finally {
      globalThis.CSSStyleSheet = Original;
    }
  });

  test("degrades to the raw scan when constructing a stylesheet throws", () => {
    // 受限沙箱/非 HTML 文档下 new CSSStyleSheet() 抛错属"环境无该能力"，
    // 不得与 replaceSync 的 CSS 解析失败混同而清空整份合法样式：返回 null
    // 降级原文兜底扫描，干净样式原样保留、资源样式仍由原文路径中和
    const Original = globalThis.CSSStyleSheet;
    class NoConstructSheet {
      constructor() {
        throw new Error("constructable stylesheet unavailable");
      }
      replaceSync() {}
    }
    globalThis.CSSStyleSheet = NoConstructSheet;
    try {
      expect(sanitizeCssResources("a{color:red}")).toBe("a{color:red}");
      expect(findResourceReferences("a{color:red}")).toEqual([]);
      expect(sanitizeCssResources("a{background:url(x)}")).toBe(
        "a{background: none}"
      );
      expect(findResourceReferences("a{background:url(x)}")).toEqual([
        "background",
      ]);
    } finally {
      globalThis.CSSStyleSheet = Original;
    }
  });

  test("keeps the parse-failure sentinel when replaceSync throws", () => {
    // 回归锁：replaceSync 抛错（CSS 解析级失败）仍 fail-closed，与构造失败区分
    const Original = globalThis.CSSStyleSheet;
    class ThrowingSheet {
      replaceSync() {
        throw new Error("boom");
      }
    }
    globalThis.CSSStyleSheet = ThrowingSheet;
    try {
      expect(sanitizeCssResources("a{color:red}")).toBe("");
      expect(findResourceReferences("a{color:red}")).toEqual([
        RESOURCE_SCAN_PARSE_FAILED,
      ]);
    } finally {
      globalThis.CSSStyleSheet = Original;
    }
  });

  test("preserves a comment containing comment markers when rewriting a color var", () => {
    // 属性名与冒号间注释体内含 `/*`：CSS 注释不嵌套，`/* a /* b */` 是单个
    // 完整注释 token。跨度裁剪须保留整段注释，改写属性名后不得把注释切残
    // （旧反向 lastIndexOf 定位到内层 `/*`，丢 `/* a `、产出 `/* b */` 残注释）
    const css = "background /* a /* b */ : var(--accent); color: red";
    const out = sanitizeCssResources(css);
    expect(out).toContain("background-color");
    expect(out).toContain("/* a /* b */");
    expect(out).toContain("color: red");
  });

  test("preserves an invalid nested @import inside a block", () => {
    const css = "@media screen{@import url(x); a{color:red}}";
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("rejects @import after multiple CDO/CDC trivia tokens", () => {
    for (const css of [
      "<!-- -->@import url(a); color:red",
      "--> <!-- @import url(a); color:red",
      "<!--<!-- -->-->@import url(a); color:red",
    ]) {
      expect(sanitizeCssResources(css)).not.toContain("@import");
      expect(sanitizeCssResources(css)).toContain("color:red");
      expect(findResourceReferences(css)).toEqual(["@import"]);
    }
  });

  test("ignores image-set( inside a comment", () => {
    const css = 'background: red /* image-set("x.png" 1x) */';
    expect(sanitizeCssResources(css)).toBe(css);
    expect(findResourceReferences(css)).toEqual([]);
  });

  test("detects resources inside @media and @font-face blocks", () => {
    const media = "@media screen{ a{background:url(x)} }";
    expect(findResourceReferences(media)).toEqual(["background"]);
    expect(sanitizeCssResources(media)).toBe(
      "@media screen{ a{background: none} }"
    );
    const font = "@font-face{font-family:x;src:url(f.woff)}";
    expect(findResourceReferences(font)).toEqual(["src"]);
    expect(sanitizeCssResources(font)).toBe(
      "@font-face{font-family:x;src: none}"
    );
  });

  test("tracks square-bracket depth when splitting statements", () => {
    // 方括号内裸分号是深度跟踪的直接观测量：旧夹具的分号藏在字符串里
    //（skipString 保护、与方括号深度无关），恒真 join 断言测不出深度
    // 跟踪；改用裸分号夹具 + 逐段断言
    const css = "--tokens: [a;b]; color: blue";
    const parts = splitTopLevelStatements(css);
    expect(parts).toHaveLength(2);
    expect(parts[0].text).toBe("--tokens: [a;b];");
    expect(parts[1].text).toBe(" color: blue");
    expect(sanitizeCssResources(css)).toBe(css);
  });

  test("tracks square-bracket depth in raw label collection and neutralization", () => {
    // 分号藏在方括号内时不得切段：只跟 parenDepth 会把 [a;b] 内的 ; 当
    // 语句边界——url(icon.png) 与属性名被切散，标签漏登且漏中和（jsdom
    // 无 CSSOM 兜底路径）
    const css = "--tokens: [a;b] url(icon.png); color: blue";
    expect(findResourceReferences(css)).toEqual(["--tokens"]);
    expect(sanitizeCssResources(css)).toBe("--tokens: none; color: blue");
  });

  test("rewrites an escaped custom-property value block as a custom declaration", () => {
    // 源码 CSS：\2d\2d x: { background: url(icon.png) }
    const out = sanitizeCssResources(
      "\\2d\\2d x: { background: url(icon.png) }"
    );
    expect(out).not.toContain("icon.png");
    // 识别为自定义属性 → 值块重写为 `none` 并保留转义属性名拼写；
    // 若仍按规则块分支处理，则产出 “…x: { background: none }”，不含 “x: none”
    expect(out).toContain("x: none");
  });

  test("does not treat an escaped selector-with-colon as a custom declaration", () => {
    const out = sanitizeCssResources("a:hover { background: url(x.png) }");
    expect(out).not.toContain("url(x.png)");
    expect(out).toContain("a:hover");
  });

  test("preserves !important after a rewritten custom-property value block", () => {
    const out = sanitizeCssResources(
      "--x: {a; background: url(b.png)} !important; color: red"
    );
    expect(out).not.toContain("url(b.png)");
    expect(out).toContain("none !important");
    expect(out).not.toContain("; !important");
    expect(out).toContain("color: red");
  });

  test("preserves a comment between a custom-property block and !important", () => {
    const out = sanitizeCssResources(
      "--x: {a; background: url(b.png)} /*keep*/ !important; color: red"
    );
    expect(out).not.toContain("url(b.png)");
    expect(out).toContain("none /*keep*/ !important");
    expect(out).toContain("color: red");
  });

  test("keeps an image-set filename spelled like type() as a resource candidate", () => {
    expect(
      findResourceReferences('background-image: image-set("type(foo)" 1x)')
    ).toEqual(["background-image"]);
    expect(
      sanitizeCssResources('background-image: image-set("type(foo)" 1x)')
    ).toBe("background-image: none");
  });
  test("recognizes an escaped-spelling image-set filename candidate", () => {
    expect(
      findResourceReferences(
        String.raw`background-image: image-set("t\79 pe(icon)" 1x)`
      )
    ).toEqual(["background-image"]);
  });
  test("still excludes a type() MIME descriptor as a candidate", () => {
    expect(
      findResourceReferences(
        'background-image: image-set("a.png" type("image/png"))'
      )
    ).toEqual(["background-image"]);
  });
  test("does not treat an empty-only image-set as a candidate", () => {
    expect(
      findResourceReferences('background: image-set("" type("image/png") 1x)')
    ).toEqual([]);
  });
});
