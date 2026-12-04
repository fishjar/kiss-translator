// 安全 CSS 编译解析器：把用户草稿按卡片作用域编译（& 嵌套展开为作用域
// 后代选择器）；括号不配对等语法无效 → { css: "", valid: false } 优雅
// 降级（is-invalid 形态），绝不抛错崩页面。StylesSetting 卡片演示与
// Rules 下拉的 custom 项预览共用同一校验口径。
// 校验边界契约：只拦两类形态——①浏览器同样拒绝且静默丢弃、用户得不到
// 任何反馈的结构残稿（未闭合括号/字符串/注释、尾组合符、& 与类型选择器
// 直接复合）；②预览作用域策略不接受的结构（选择器列表、伪类函数参数内
// 的 &，判 unsupported 可保存不预览）。词法级残渣（CDO/CDATA、块内
// at-rule、声明值中的非常规 token、纯 NBSP 草稿等）按原文透传交浏览器
// 裁决，不为该层加闸——本契约是校验面的收口线，后续新校验仅限「浏览器
// 静默丢弃且用户无反馈」新形态的等价识别。
// 掩码 NUL 占位的 at-rule 头判据：以字符串拼接构造正则，避免字面量中的
// 控制字符触发 no-control-regex（CI 构建将警告升级为错误）；语义同
// /^[\u0000 \t\r\n\f]*@/，仅空白/注释占位后紧跟 @ 才视作 at-rule 头。
const AT_RULE_HEAD_RE = new RegExp(
  `^[${String.fromCharCode(0)} \\t\\r\\n\\f]*@`
);
// 顶层逗号检测：仅括号深度为 0 的逗号才是选择器列表分隔符。括号内的
// 逗号是函数式伪类参数（":not(.a, .b)" 展开后整体仍挂在作用域前缀下，
// 非逃逸），不判无效。杂散 ")" 经 clamp 不下探负深度；未闭合 "(" 的残稿
// 中逗号按括号内处理（不判顶层）——该场景由预扫描终检（parenDepth 非零
// 整份无效）兜住，本函数只见平衡输入，clamp 仅为防御性兜底。输入为掩码
// 副本，字符串内逗号已置零。
// 纯函数：& 与类型选择器直接复合（&span / &/*c*/x）判定——浏览器静默
// 丢弃此类规则，须在每条候选路径置 syntax 旗标。平铺决策另行限顶层，
// 本函数不关心深度。selStart/openIdx 为 & 后至 `{` 前的切片边界。
function isAmpCompoundHead(masked, stripped, selStart, openIdx) {
  const sel = stripped.slice(selStart, openIdx);
  const afterAmp = sel.replace(/^(?:\/\*\*\/)+/, "");
  let memberCompound = false;
  let memberOffset = 0;
  const maskedSel = masked.slice(selStart, openIdx);
  let depth = 0;
  let partStart = 0;
  for (let p = 0; p <= maskedSel.length; p += 1) {
    if (p < maskedSel.length && maskedSel[p] === "(") depth += 1;
    else if (p < maskedSel.length && maskedSel[p] === ")")
      depth = Math.max(0, depth - 1);
    if (p === maskedSel.length || (maskedSel[p] === "," && depth === 0)) {
      const part = maskedSel.slice(partStart, p);
      const member = sel
        .slice(memberOffset, memberOffset + part.length)
        .replace(/\/\*\*\//g, "")
        .replace(/^[ \t\n\r\f]+/, "");
      memberOffset += part.length + 1;
      if (/^&[A-Za-z0-9_\u0080-\uffff\\*-]/.test(member)) {
        memberCompound = true;
        break;
      }
      partStart = p + 1;
    }
  }
  // 逐 & token 检查每个结构性 &：sel 内任一字面 & 紧邻类型起始符即复合
  // 死头（含逗号成员中部与首个 & 之后的结构性 &），浏览器静默丢弃，须置
  // syntax——祖先前缀只决定平铺资格（调用方另以 isMidSelectorAmp 判定），
  // 不豁免语法检查。仅认 masked 字面 &——串内/url 内容在 masked 中是 \u0000、
  // 转义对是 \u0001，天然排除；反斜杠 run 奇数时该 & 本身是被转义的文本。
  let tokenCompound = false;
  let parenDepth = 0;
  for (let k = 0; k < sel.length; k += 1) {
    const depthCh = maskedSel[k];
    if (depthCh === "(") {
      parenDepth += 1;
      continue;
    }
    if (depthCh === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    const ch = sel[k];
    if (ch !== "&" || parenDepth > 0 || masked[selStart + k] !== "&") continue;
    let backslashes = 0;
    for (let b = k - 1; b >= 0 && sel[b] === "\\"; b -= 1) backslashes += 1;
    if (backslashes % 2 === 1) continue;
    let next = k + 1;
    // 只越过紧邻的注释占位（stripped 中为 /**/）：注释不是组合符，&/**/span
    // 与 &span 同属复合；遇真实 CSS 空白即停，&/**/ span 是后代组合符
    while (sel.startsWith("/**/", next)) next += 4;
    if (/^[A-Za-z0-9_\u0080-\uffff\\*-]/.test(sel[next] ?? "")) {
      tokenCompound = true;
      break;
    }
  }
  const headCompound =
    /^[A-Za-z0-9_\u0080-\uffff\\*-]/.test(afterAmp) || memberCompound;
  return headCompound || tokenCompound;
}

// 括号栈内是否存在仍有效的伪类语境：自顶向底扫描——true=函数式伪类括号、
// false=声明值括号、null=未知函数括号。null 既非语境也不阻断，继续向外层找；
// 遇 false 即停：声明值域是硬边界，不可穿透到外层选择器函数。
function inPseudoFnContext(stack) {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i] === false) return false;
    if (stack[i] === true) return true;
  }
  return false;
}

// 选择器是否含顶层兄弟组合符 + / ~：括号/方括号内的组合符是伪类参数或
// 属性选择器文本，不算；字符串/注释位由 masked 的 NUL 屏蔽；转义的
// + / ~ 是选择器文本。用于保守拒绝预览前缀化后会落到演示区外的规则。
function hasTopLevelSibling(sel, masked) {
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < sel.length; i += 1) {
    if (masked[i] === "\u0000" || masked[i] === ESCAPED_CHAR_MASK) continue;
    const ch = sel[i];
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (
      (ch === "+" || ch === "~") &&
      parenDepth === 0 &&
      bracketDepth === 0
    ) {
      return true;
    }
  }
  return false;
}

// 规则头首个有效 token 为裸 + / ~ 时，原生 CSS Nesting 会把它解释为相对
// 作用域根的兄弟选择器，前缀化后落到演示区外。仅拦首成员，避免误伤 a + b；
// 成员边界取括号深度感知的顶层逗号（与尾组合符逐成员判定同口径），
// :has(> a, + b) 这类函数参数内的组合符不构成相对兄弟头。
function hasLeadingSiblingSelector(masked, start, end) {
  let parenDepth = 0;
  let memberStart = start;
  for (let i = start; i < end; i += 1) {
    const ch = masked[i];
    if (ch === "," && parenDepth === 0) {
      if (firstSignificantIsSibling(masked, memberStart, i)) return true;
      memberStart = i + 1;
    } else if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
    }
  }
  return firstSignificantIsSibling(masked, memberStart, end);
}

function firstSignificantIsSibling(masked, start, end) {
  for (let i = start; i < end; i += 1) {
    const c = masked[i];
    // 转义标识符字符是有效名字的一部分：规则头以其起即不构成裸组合符头，
    // 其后裸 + / ~ 属选择器中部、由成员级核查处理，不在本判据误判。
    if (c === ESCAPED_CHAR_MASK) return false;
    if (
      c === "\u0000" ||
      c === " " ||
      c === "\t" ||
      c === "\n" ||
      c === "\r" ||
      c === "\f"
    ) {
      continue;
    }
    return c === "+" || c === "~";
  }
  return false;
}

function hasTopLevelComma(sel) {
  let parenDepth = 0;
  for (let i = 0; i < sel.length; i += 1) {
    const ch = sel[i];
    if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === "," && parenDepth === 0) {
      return true;
    }
  }
  return false;
}

// 尾组合符判定：选择器（剥注释占位后）以 > + ~ 收尾即无右操作数的结构级
// 无效——发射形态会被浏览器静默丢弃而 valid 仍放行，用户拿不到任何无效
// 反馈。尾部空白按 CSS 空白集裁剪（U+00A0 非 CSS 空白、属 ident 字符，
// 保留供右操作数判定）；属性串值以引号收尾，不构成组合符结尾。
function hasTrailingCombinator(sel) {
  const trimmed = sel.replace(/\/\*\*\//g, "").replace(/[ \t\n\r\f]+$/, "");
  if (!trimmed) return false;
  const last = trimmed[trimmed.length - 1];
  if (last !== ">" && last !== "+" && last !== "~") return false;
  // 转义感知：末字符前紧跟奇数个反斜杠说明该字符被转义（.tag\+ 是选择器
  // 文本），不构成组合符；偶数个（含 0）则末字符为裸结构字符。
  let backslashes = 0;
  for (let i = trimmed.length - 2; i >= 0 && trimmed[i] === "\\"; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 0;
}

function hasEmptySelectorMember(masked, stripped, start, end) {
  let parenDepth = 0;
  let memberStart = start;
  for (let i = start; i < end; i += 1) {
    const ch = masked[i];
    if (ch === "," && parenDepth === 0) {
      if (!trimCssWs(stripped.slice(memberStart, i).replace(/\/\*\*\//g, ""))) {
        return true;
      }
      memberStart = i + 1;
    } else if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
    }
  }
  return !trimCssWs(stripped.slice(memberStart, end).replace(/\/\*\*\//g, ""));
}

// 逐成员尾组合符判定：选择器列表按括号深度感知的顶层逗号拆分后，任一
// 成员以 > + ~ 收尾即整规则被浏览器静默丢弃——整段判定只看列表末字符，
// "& >, body" 形态的成员级死头会漏判。成员边界取掩码副本顶层逗号坐标
//（字符串内逗号已置零、括号内逗号按深度跳过，":not(.a,.b)" 不被误拆），
// 成员文本取 stripped 同位切片交既有 hasTrailingCombinator 评估。
function hasTrailingCombinatorMember(masked, stripped, start, end) {
  let parenDepth = 0;
  let memberStart = start;
  for (let i = start; i < end; i += 1) {
    const ch = masked[i];
    if (ch === "," && parenDepth === 0) {
      if (hasTrailingCombinator(stripped.slice(memberStart, i))) {
        return true;
      }
      memberStart = i + 1;
    } else if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
    }
  }
  return hasTrailingCombinator(stripped.slice(memberStart, end));
}

// 无效返回统一出口：reason 区分「syntax」＝真语法错误（浏览器同样拒绝）
// 与「unsupported」＝合法 CSS 但预览器作用域策略不接受的结构（选择器列表、
// 函数式伪类参数内的 & 等）——消费点按 reason 选文案，避免把合法结构误
// 报成语法错误。
function invalidCss(reason = "syntax") {
  return { css: "", valid: false, reason };
}

// 字符串外转义对的掩码哨兵：非空白、非任何结构字符——& 的中缀判定向左
// 扫描遇之即停（转义标点是选择器内容，& 据此保留祖先条件），区别于注释/
// 字符串内容的 \u0000 占位（占位与空白同权可越过）。
const ESCAPED_CHAR_MASK = "\u0001";

// 作用域类名 slug 净化：[A-Za-z0-9_-] 逐字符恒等（既有夹具类名
// kt-scope-custom-a 等不受影响），其余字符按码点 uXXXX 编码。编码不提供
// 任意 slug 间的无歧义单射——构造含字面 uXXXX 文本的 slug 可与另一含
// 不安全字符的 slug 编码出同串（如 "::" 与 ":u003a"）；生产 slug 由
// custom_<uuid> 生成、全为安全字符恒等透传，碰撞仅存在于伪造输入，超出
// 预览作用域隔离的威胁模型（防御目标是逗号/空白不得进入选择器生成选择
// 器列表逃逸）。
export function sanitizeScopeSlug(slug) {
  return String(slug).replace(
    /[^A-Za-z0-9_-]/g,
    (ch) => `u${ch.codePointAt(0).toString(16).padStart(4, "0")}`
  );
}

// 判定 & 匹配是否为"选择器中缀 &"（& 前有祖先选择器文本，如
// "html.dark &"）：在掩码副本上从 & 位置（index）-1 向左跳过空白与注释/
// 字符串占位（\u0000），先遇 { 或 } 或文本起点 → 规则边界，按顶层规则
// 提取；先遇其他非空白字符 → 中缀 &，不提取（整条随后续切片并入 rest，
// 由原生 CSS 嵌套解析 & = 父选择器，祖先条件保留且永不逃出作用域）。;
// 视为前一条声明结束/新规则开始的边界（与 } 同权）：声明后跟随的 &
//（如 "color: red; &:hover"）是新规则起点，按顶层规则平铺提取。字符串
// 内容置 \u0000 占位可被越过，但字符串两侧引号字符保留在掩码中，扫描
// 遇引号即停（字符串邻接的 & 判中缀，保守安全；字符串内的 ; 不会被
// 越过字符串边界的扫描触及）；注释已置 NUL 占位。字符串外转义对置非
// 空白哨兵（\u0001），扫描遇之即停——转义标点（\* 等）是选择器内容，
// 其后的 & 不得误判顶层起点平铺成无条件规则。
function isMidSelectorAmp(masked, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    const ch = masked[i];
    if (
      ch !== " " &&
      ch !== "\t" &&
      ch !== "\n" &&
      ch !== "\r" &&
      ch !== "\f" &&
      ch !== "\u0000"
    ) {
      return ch !== "{" && ch !== "}" && ch !== ";";
    }
  }
  return false;
}

// CSS 空白（url token 起始空白与 bad-url 判定用）
function isCssWs(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

// 正向取下一个 token 起点（跳过 CSS 空白与注释占位）：自定义属性冒号判定
// 用 raw 坐标，与 parseCssIdent 正向解码出的属性名结束位置衔接，不再逆扫
// 原始拼写（\2d\2d x 这类转义名解码后即为 --x）。未闭合注释返回文本长度，
// 调用点比对本就不会命中，且该形态已被主扫描器整份判无效。
function nextCssToken(raw, start) {
  let pos = start;
  while (pos < raw.length) {
    if (isCssWs(raw[pos])) {
      pos += 1;
      continue;
    }
    if (!raw.startsWith("/*", pos)) break;
    const end = raw.indexOf("*/", pos + 2);
    if (end < 0) return raw.length;
    pos = end + 2;
  }
  return pos;
}

// 两端裁剪只认 CSS 空白集：U+00A0 非 CSS 空白（属 ident 字符），声明值
// 边缘的 NBSP 是值的一部分，不得剥离。头部空白无转义面可整段 replace；
// 尾部转义感知——反斜杠转义的尾部空白（如 red\<TAB>）是 token 内容，
// 剥掉会留悬空反斜杠并令反斜杠改义到输出拼接的后续字符
export function trimCssWs(s) {
  return trimCssWsTail(s.replace(/^[ \t\n\r\f]+/, ""));
}

// 转义感知尾部裁剪：逐字符回退并按紧邻反斜杠 run 的奇偶判定空白归属，
// 只剥未转义的尾部 CSS 空白（与选择器平铺路径同一口径）
function trimCssWsTail(s) {
  let end = s.length;
  while (end > 0 && /[ \t\n\r\f]/.test(s[end - 1])) {
    let backslashes = 0;
    for (let b = end - 2; b >= 0 && s[b] === "\\"; b -= 1) {
      backslashes += 1;
    }
    if (backslashes % 2 === 1) break;
    end -= 1;
  }
  return s.slice(0, end);
}

// 解析 CSS ident（支持 \hex{1,6}+可选空白 与 \单字符 转义并解码）；\ 后接
// 换行/换页或 EOF 属非法转义，返回 null——调用方保守判整份无效。返回
// { value, end }，end 指向 ident 结束索引（不含）。
function parseCssIdent(raw, i) {
  let value = "";
  let j = i;
  while (j < raw.length) {
    const c = raw[j];
    if (/[A-Za-z0-9_\u0080-\uffff-]/.test(c)) {
      value += c;
      j += 1;
      continue;
    }
    if (c === "\\") {
      const hexMatch = /^[0-9a-fA-F]{1,6}/.exec(raw.slice(j + 1, j + 8));
      if (hexMatch) {
        let k = j + 1 + hexMatch[0].length;
        if (raw[k] === "\r" && raw[k + 1] === "\n") k += 2;
        else if (raw[k] && isCssWs(raw[k])) k += 1;
        // 超界/非法码点（0、代理区、>0x10FFFF）不崩：fromCodePoint 对
        // 0x110000 类输入抛 RangeError，统一以 U+FFFD 替代
        const cp = parseInt(hexMatch[0], 16);
        const safeCp =
          cp === 0 || (cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff
            ? 0xfffd
            : cp;
        value += String.fromCodePoint(safeCp);
        j = k;
        continue;
      }
      const nxt = raw[j + 1];
      // 仅 EOF 或换行类字符致非法转义；\ + 空格/tab 是合法转义（与 url
      // 分支 bad-url 判定同口径）
      if (nxt === undefined || nxt === "\n" || nxt === "\r" || nxt === "\f") {
        return null;
      }
      value += nxt;
      j += 2;
      continue;
    }
    break;
  }
  return { value, end: j };
}

// 函数式伪类括号判定：`(` 左侧紧邻 ident（含转义拼写）且 ident 前一字元为
// `:`（:has( / :is( / :not( / :where( / ::part( / :-webkit-any( / :matches(
// 等及转义拼写 :i\73(）→ 选择器语境的伪类函数括号。不靠已知名集合穷举：
// 私有与历史函数式伪类名繁多且随版本增删，漏一个即让括号内结构性 & 逃出
// 作用域；凡 `:ident(` 形态一律按函数式伪类括号处理，从根源消除漏网。
// 声明值语境（自定义属性值、普通声明值）的括号在压栈处已记 false 硬边界，
// 不经本判定；冒号与 ident 之间、ident 与 ( 之间的真分隔由反向扫描在 ident
// 边界截断，`:ist  (`（双空白）不命中。
function isPseudoFnParen(source, parenIndex, commentSpans = []) {
  let j = parenIndex - 1;
  // 反向逐 token 回退：hex 转义的终止空白属转义体（与 parseCssIdent 解码
  // 同口径），须连同转义体一起跳过后继续取 ident——连续转义链（\69 \73）
  // 逐一链式回退，双空白才是真分隔符；普通 ident 字符与反斜杠逐个消费
  while (j >= 0) {
    // CRLF 是一个 CSS 空白 token：终止空白起点须退到 \r 再验 hex 后缀；
    // 每次只看有界尾切片（'\' + 至多 6 位 hex = 7 字符），避免整份前缀
    // slice 带来的 O(n²) 复制（N 个 "ident (" 累计二次退化）
    if (isCssWs(source[j])) {
      const wsStart =
        source[j] === "\n" && j > 0 && source[j - 1] === "\r" ? j - 1 : j;
      if (
        /\\[0-9a-fA-F]{1,6}$/.test(
          source.slice(Math.max(0, wsStart - 7), wsStart)
        )
      ) {
        j = wsStart - 1;
        continue;
      }
      // 非 hex 转义终止空白不可越过：普通 "ident (" 在空白处截断，
      // 与 parseCssIdent 的 ident 边界一致
      break;
    }
    if (!/[A-Za-z0-9_\u0080-\uffff\\-]/.test(source[j])) break;
    j -= 1;
  }
  if (j === parenIndex - 1) return false;
  const identStart = j + 1;
  // 注释在 CSS token 化中不产生 token：冒号与伪类名之间的 /*…*/ 不切断函数
  // token（body:/*c*/has( 等价 body:has(），须整体跳过后再找冒号。函数名与
  // `(` 之间的注释则切断函数 token（has/*c*/( 的 ident 与 ( 不邻接）——该
  // 形态在入口处即因 j === parenIndex - 1 返回 false，此循环不会触及；循环
  // 只跳紧邻注释，遇真实空白即停（空白是 ident 边界，不越过）。
  let spanCursor = commentSpans.length - 1;
  while (j >= 1 && source[j] === "/" && source[j - 1] === "*") {
    // 回跳取主扫描器登记的注释区间：注释体内的 `/*`（如 `/*x/*y*/`
    // 的内层）不是 token 起点，lastIndexOf 回跳会把它当真起点而丢
    // `:` 判定。回跳向左单调，游标索引只降不升，总成本
    // O(区间数＋闭点数)；无匹配登记区间时保守终止
    while (spanCursor >= 0 && commentSpans[spanCursor][1] - 1 !== j) {
      spanCursor -= 1;
    }
    if (spanCursor < 0) break;
    j = commentSpans[spanCursor][0] - 1;
  }
  if (j < 0 || source[j] !== ":") return false;
  const ident = parseCssIdent(source, identStart);
  if (!ident || ident.end !== parenIndex) return false;
  return true;
}

export function compileCss(scopeClass, raw) {
  // 非字符串闸：导入/同步通道可能注入非字符串 styleCode（如 123），
  // raw.trim() 会抛 TypeError 崩页面——非字符串整份判无效，空/纯空白
  // 字符串保持 valid:true 的既有语义。
  if (typeof raw !== "string") return invalidCss();
  // 空草稿判断只认 CSS 空白集：纯 NBSP 等非 CSS 空白内容不是空草稿
  if (!raw || /^[ \t\n\r\f]*$/.test(raw)) return { css: "", valid: true };
  // 预处理单遍扫描：剥注释、跟踪字符串与转义状态，同时做花括号深度计数。
  // 字符串/注释内的花括号不参与深度计数，也不得被 & 规则正则误捕——否则
  // 扫描计数与真实解析器的块结构错位（content: "{" / "}"、/* & x { } */
  // 会造成误判无效或把注释当规则发射）。产出两份等长文本：
  //   stripped — 注释以空注释占位保留（token 分隔；字符串原样保留，输出
  //   拼装基于它）
  //   masked   — 字符串内部字符替换为 \u0000 的掩码副本（& 规则正则在它
  //              上跑，命中索引可直接映射回 stripped 取真实 sel/body）
  // 无法安全处理的输入（注释/字符串未闭合）整份判无效，作用域闸不缺口。
  // 圆括号深度同遍跟踪，并按开启语境记录括号性质：函数式伪类参数内
  //（( 前紧邻 ident 且 ident 前一字元为 :，如 body:has(&)）的结构 & 登
  // 记旗标交末闸统一裁决（此处不早退，预扫描先完成全部结构校验）——
  // 交原生嵌套解析后作用域前缀化语义不可预测，浏览器支持不一且可能
  // 静默失效无预览反馈；声明值/顶层声明内的括号非伪类函数括号，其内
  // & 非结构引用，放行。
  let depth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  // 已消费注释区间（raw 坐标 [start, end)）按序登记：isPseudoFnParen
  // 的回跳按区间边界定位注释真起点——注释体内的 `/*` 不是 token 起点
  const commentSpans = [];
  // 括号性质栈与 parenDepth 严格镜像：计数增减的每个位点同点入栈/出栈
  const parenFnStack = [];
  // 定界符交叉配对栈：{ ( [ 逐个压栈，闭括号须与栈顶同类，交叉闭合
  // （{ [ } ] / ([)]）即判无效——三独立计数器对交叉形恰好归零会漏判
  const delimStack = [];
  // 伪类函数括号内 & 旗标：预扫描不早退，先完成全部结构校验，末闸统一裁决
  let hasPseudoFnAmp = false;
  // 顶层兄弟组合符旗标：命中判 unsupported（可保存不预览）。
  let hasAmpSiblingCombinator = false;
  // 无 & 的相对嵌套兄弟选择器同样会穿透演示区作用域。
  let hasRelativeSiblingSelector = false;
  // 结构性 & 与花括号位置登记（字符串/注释/url 内容/转义对均被掩码或
  // 消费，不会进入本登记）：平铺提取据此单调遍历，替代逐 & 正则重扫
  const ampPositions = [];
  // 每个 & 所属规则头起点（stripped/masked 系）：顶层逗号须从整段规则头
  // 检查，& 之前的列表逗号（"a, &:hover"）才算顶层列表，不能只从 & 起查。
  const ampHeadStarts = [];
  // 伪类函数参数内的 &（:is(&span, …)）：其复合形态属受限语义而非语法死头，
  // reason 应由 unsupported 承载，不得被 isAmpCompoundHead 的 syntax 旗标覆盖。
  const ampInPseudoFn = [];
  const braceMarks = [];
  let stripped = "";
  let masked = "";
  let quote = "";
  // A custom property ends at a semicolon or closing brace at its own depth.
  let valueDepth = -1;
  let ruleHeadStart = 0;
  // 自定义属性名起点与其后首个 token（应为冒号）的 raw 坐标：仅当正向解码
  // 名以 -- 起始、且冒号只隔 CSS 空白/注释时记为该声明的属性冒号；遇别的
  // 有效 token（属性名后接别的标识符等）自然不命中，不误认伪类冒号。
  let nameStart = nextCssToken(raw, 0);
  let propertyColon = -1;
  // 普通声明冒号消歧的单槽记忆：上一冒号的首个结构性终止符坐标与结论。
  // 终止符在其区间内全局唯一，区间内的后续冒号直接复用结论，长选择器
  // 上的密集冒号不再逐个重扫至文末
  let colonVerdictFrom = -1;
  let colonVerdictEnd = -1;
  let colonVerdict = "";
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i];
    const inDeclarationValue = valueDepth !== -1;
    if (quote) {
      // 字符串内部：原文保留、掩码置零；转义对（\" 等）整体保留
      if (ch === "\\") {
        // 完整 CSS hex 转义（\26 等）：1-6 位 hex + 可选终止空白（含
        // LF/CRLF 换页）随转义体整体保留——只消费 1 字符会让终止空白残留
        // 命中未转义换行闸，合法 \26 <LF> 形态被整份误判 bad-string
        const hexMatch = /^[0-9a-fA-F]{1,6}/.exec(raw.slice(i + 1, i + 8));
        if (hexMatch) {
          const hexEnd = i + 1 + hexMatch[0].length;
          let end = hexEnd;
          if (raw[end] === "\r" && raw[end + 1] === "\n") end += 2;
          else if (raw[end] && isCssWs(raw[end])) end += 1;
          stripped += raw.slice(i, end);
          masked += "\u0000".repeat(end - i);
          i = end;
          continue;
        }
        stripped += ch;
        masked += "\u0000";
        if (i + 1 < raw.length) {
          stripped += raw[i + 1];
          masked += "\u0000";
          i += 2;
          // CRLF 源文件中 \<CR><LF> 是单个续行 token：转义对已消费 \r，紧随
          // 的 \n 一并按续行保留（基对前进 2 + 追加前进 1，合计 3），否则裸
          // \n 残留命中下方无效闸，CRLF 文件的合法续行被整份误判无效
          if (raw[i - 1] === "\r" && raw[i] === "\n") {
            stripped += raw[i];
            masked += "\u0000";
            i += 1;
          }
        } else {
          i += 1;
        }
        continue;
      }
      stripped += ch;
      masked += "\u0000";
      if (ch === quote) {
        quote = "";
        i += 1;
        continue;
      }
      // CSS 字符串不允许未转义的换行/回车/换页（规范 bad-string token）：
      // 原样保留会发射跨行字符串值的非法 CSS，整份判无效（与未闭合字符串
      // 同口径）。转义续行（\<newline>）已在上方转义对分支整体保留，不受
      // 本闸影响。
      if (ch === "\n" || ch === "\r" || ch === "\f") {
        return invalidCss();
      }
      i += 1;
      continue;
    }
    if (ch === "/" && raw[i + 1] === "*") {
      // 注释按 token 分隔符落位：stripped 保留空注释（/**/）隔断相邻
      // token（整段移除会把 u/*c*/rl(x) 并成 url(x)、&/*c*/x 并成 &x，
      // 预扫描与浏览器 token 化错位）；masked 同位写等长 NUL，维持
      // masked↔stripped 等长索引映射（NUL 非空白，& 判中缀，与字符串
      // 掩码口径一致且保守安全）。未闭合注释仍整份判无效。
      // raw 坐标区间按序登记，供 isPseudoFnParen 回跳定位注释真起点
      const end = raw.indexOf("*/", i + 2);
      if (end === -1) return invalidCss();
      commentSpans.push([i, end + 2]);
      stripped += "/**/";
      masked += "\u0000\u0000\u0000\u0000";
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      stripped += ch;
      masked += ch;
      i += 1;
      continue;
    }
    // 无引号 url token 识别：紧贴 ( 的 ident 解码后等于 url（大小写不敏感，
    // 转义标识符经解码识别）时，浏览器把 ( 到 ) 之间的内容（含花括号/
    // 分号/&）作为 url/bad-url token 消费——预扫描若按结构性括号计数会与
    // 真实块结构错位（"url({) } body { … }" 的 body 规则会逃逸为顶层规则）。
    // url 内容在掩码副本中置零（对深度计数与 & 规则提取透明），stripped
    // 原样保留；起始空白后遇引号交回字符串状态（带引号 url 由既有字符串
    // 口径掩码）；未转义引号/空白/非法转义 → bad-url，吞至最近 ) 为止；
    // EOF 仍未闭合判无效。
    if (/[A-Za-z0-9_\u0080-\uffff-]/.test(ch) || ch === "\\") {
      const ident = parseCssIdent(raw, i);
      if (ident === null) return invalidCss();
      // 声明起点处正向解码名以 -- 起始时，记其后首个 token 位置；冒号判定
      // 据此只认紧邻冒号（仅隔 CSS 空白/注释），不解码不重写输出拼写
      if (i === nameStart && ident.value.startsWith("--")) {
        propertyColon = nextCssToken(raw, ident.end);
      }
      // hash token 起点（前一字符为未转义 #）不派发 url 函数：#url(...)
      // 在浏览器词法里是 hash token + `(` 块，按 url token 吞掉会让掩码
      // 结构与真实块结构错位（实参内的引号逃过字符串状态机，bad-string
      // 撕裂后续块结构）。转义感知：奇数反斜杠 run 的 # 是被转义文本
      let hashTokenStart = false;
      if (raw[i - 1] === "#") {
        let backslashes = 0;
        for (let b = i - 2; b >= 0 && raw[b] === "\\"; b -= 1) {
          backslashes += 1;
        }
        hashTokenStart = backslashes % 2 === 0;
      }
      const isUrlFn =
        raw[ident.end] === "(" &&
        ident.value.toLowerCase() === "url" &&
        !hashTokenStart;
      if (isUrlFn) {
        stripped += raw.slice(i, ident.end + 1);
        masked += raw.slice(i, ident.end + 1);
        i = ident.end + 1;
        while (i < raw.length && isCssWs(raw[i])) {
          stripped += raw[i];
          masked += "\u0000";
          i += 1;
        }
        if (raw[i] === '"' || raw[i] === "'") {
          // 带引号 url：交回主循环字符串状态处理。url( 的开括号在此计入
          // parenDepth——闭括号将经默认路径递减，计数须对称（无引号路径
          // 的闭括号由 url 分支直写、不经默认路径，故两侧均不计）。否则
          // body:has(url("a"), &) 类输入的中间态深度提前归零，函数式伪类
          // 参数内的 & 闸（parenDepth > 0）被击穿。
          parenDepth += 1;
          delimStack.push("(");
          // 括号性质栈与计数镜像：同点按同一判据压栈。选择器语境的带
          // 引号 url 帧继承外层有效伪类语境（url 非 `:ident(` 伪类函数
          // 形式，硬 false 会在未来帧消费点阻断向外层 :has/:is 查找）；
          // 声明值语境维持 false 硬边界
          parenFnStack.push(
            !inDeclarationValue &&
              (isPseudoFnParen(raw, i - 1, commentSpans) ||
                inPseudoFnContext(parenFnStack))
          );
          continue;
        }
        let bad = false;
        while (i < raw.length) {
          const c = raw[i];
          if (c === ")") {
            break;
          }
          if (c === "\\") {
            const nxt = raw[i + 1];
            // 仅 EOF 或换行类字符致非法转义；\ + 空格/tab 是合法转义
            if (
              nxt === undefined ||
              nxt === "\n" ||
              nxt === "\r" ||
              nxt === "\f"
            ) {
              bad = true;
              break;
            }
            stripped += c + nxt;
            masked += "\u0000\u0000";
            i += 2;
            continue;
          }
          if (isCssWs(c) || c === '"' || c === "'") {
            bad = true;
            break;
          }
          stripped += c;
          masked += "\u0000";
          i += 1;
        }
        if (bad) {
          while (i < raw.length && raw[i] !== ")") {
            if (raw[i] === "\\" && i + 1 < raw.length) {
              // 转义对整体消费：\) 不得把 ) 当普通字符写入后越过边界
              stripped += raw[i] + raw[i + 1];
              masked += "\u0000\u0000";
              i += 2;
              continue;
            }
            stripped += raw[i];
            masked += "\u0000";
            i += 1;
          }
        }
        if (i >= raw.length) return invalidCss();
        stripped += ")";
        masked += ")";
        i += 1;
        continue;
      }
      // 非 url 函数：无转义 ident 整段直写（ident 字符无结构含义，等价于
      // 逐字符路径且免去长 ident 的重复解析）；含转义 ident 一次遍历到
      // ident.end——逐字符回退会让主循环在每个位置重新解析重叠后缀，长
      // 转义 ident 呈二次扫描开销。普通字符原样写入 stripped 与 masked，
      // 转义序列按既有逐字符口径保留原文并写入双 NUL 掩码（parseCssIdent
      // 已整段验证转义合法性，非法形态在入口处整份判无效）
      if (raw.slice(i, ident.end) === ident.value) {
        stripped += raw.slice(i, ident.end);
        masked += raw.slice(i, ident.end);
        i = ident.end;
        continue;
      }
      while (i < ident.end) {
        const c = raw[i];
        if (c === "\\") {
          stripped += c + raw[i + 1];
          masked += ESCAPED_CHAR_MASK + ESCAPED_CHAR_MASK;
          i += 2;
        } else {
          stripped += c;
          masked += c;
          i += 1;
        }
      }
      continue;
    }
    if (ch === "{") {
      if (valueDepth === -1 && parenDepth === 0 && bracketDepth === 0) {
        const end = stripped.length;
        // At-rule preludes aren't selectors. Comments in the mask are NULs.
        if (
          !AT_RULE_HEAD_RE.test(masked.slice(ruleHeadStart, end)) &&
          ((hasTopLevelComma(masked.slice(ruleHeadStart, end)) &&
            hasEmptySelectorMember(masked, stripped, ruleHeadStart, end)) ||
            hasTrailingCombinatorMember(masked, stripped, ruleHeadStart, end))
        ) {
          return invalidCss();
        }
        // 相对兄弟头在任意深度都解释为「相对作用域根的兄弟」：顶层头同样
        // 要查，否则 `+ * {}` 会随 rest 落进 `.kt-style-demo { ... }` 块内，
        // 被 CSS Nesting 解释为 `& + *` 而穿透到演示区兄弟节点。
        if (
          !AT_RULE_HEAD_RE.test(masked.slice(ruleHeadStart, end)) &&
          hasLeadingSiblingSelector(masked, ruleHeadStart, end)
        ) {
          hasRelativeSiblingSelector = true;
        }
        ruleHeadStart = end + 1;
        nameStart = nextCssToken(raw, i + 1);
        propertyColon = -1;
      }
      depth += 1;
      delimStack.push("{");
    } else if (ch === "}") {
      depth -= 1;
      if (valueDepth === delimStack.length) valueDepth = -1;
      if (valueDepth === -1 && parenDepth === 0 && bracketDepth === 0) {
        ruleHeadStart = stripped.length + 1;
        nameStart = nextCssToken(raw, i + 1);
        propertyColon = -1;
      }
      if (delimStack[delimStack.length - 1] !== "{") return invalidCss();
      delimStack.pop();
      if (depth < 0) return invalidCss();
    } else if (ch === "(") {
      parenDepth += 1;
      delimStack.push("(");
      // 未知函数括号记 null：既非伪类语境也不阻断向外层伪类查找；
      // 声明值语境下的所有括号记 false（硬边界，& 非结构引用）
      parenFnStack.push(
        inDeclarationValue
          ? false
          : isPseudoFnParen(raw, i, commentSpans) || null
      );
    } else if (ch === ")") {
      // 多余的闭括号即判无效（与花括号"中途变负已即判"同口径）：钳制在 0 会
      // 让 a { b: c } ) 类残稿经终检漏判为 valid，违反预扫描保守契约
      parenDepth -= 1;
      if (delimStack[delimStack.length - 1] !== "(") return invalidCss();
      delimStack.pop();
      parenFnStack.pop();
      if (parenDepth < 0) return invalidCss();
    } else if (ch === "[") {
      bracketDepth += 1;
      delimStack.push("[");
    } else if (ch === "]") {
      // 属性选择器深度：中途变负即判（多余 ]）——与圆括号同口径
      bracketDepth -= 1;
      if (delimStack[delimStack.length - 1] !== "[") return invalidCss();
      delimStack.pop();
      if (bracketDepth < 0) return invalidCss();
    } else if (
      ch === "&" &&
      parenDepth > 0 &&
      inPseudoFnContext(parenFnStack)
    ) {
      // 函数式伪类参数内的 &（body:has(&) / :is(body, &) / body:not(&)）：
      // 交原生嵌套解析后作用域前缀化语义不可预测，浏览器支持不一且可能
      // 静默失效无预览反馈——此处只登记旗标不早退：预扫描必须继续完成
      // 全部结构校验，未闭合花括号等结构残稿须判 syntax 而非 unsupported
      //（unsupported 仅表达"可保存但语义受限"，不得短路结构契约）；
      // 旗标在提取阶段后的末闸统一裁决。该 & 仍经下方默认登记进入
      // ampPositions，提取阶段 isMidSelectorAmp 保证此类 & 永不被平铺，
      // 无发射面。声明值/顶层声明内的括号（非伪类函数括号）中的 & 非
      // 结构引用，放行。到达默认路径的 & 必为结构字符（字符串/注释/url
      // 内容/转义对均已被上游分支掩码或消费），无误报面。
      // at-rule 前导豁免：@supports selector(:has(&)) / @media (min-width:0)
      // 之类的 prelude 里的 & 由浏览器原生条件查询解释（selector() 只判
      // 语法合法性、不实际匹配），不生成用户可见样式；本分支若一视同仁
      // 置 unsupported 会把合法条件查询整体拒在预览外。样式规则头起点
      // 由 ruleHeadStart 追踪（花括号/分号即推进），与 hasTopLevelSibling
      // 的 at-rule 判定同一坐标域，判据保持同源。
      if (!AT_RULE_HEAD_RE.test(masked.slice(ruleHeadStart, stripped.length))) {
        hasPseudoFnAmp = true;
      }
    }
    // 高优先级括号/转义等 token 已在上方分支 continue，落到此处的是普通
    // 结构字符与文本：按声明值上下文更新值态并登记候选坐标。
    // `:` 在方括号（属性选择器）或圆括号（函数参数）内不构成声明分隔符。
    if (
      ch === ":" &&
      !inDeclarationValue &&
      bracketDepth === 0 &&
      parenDepth === 0
    ) {
      if (i === propertyColon) {
        valueDepth = delimStack.length;
      } else {
        // 普通声明的冒号消歧，坐标域一律取 masked 系：`:` 处理点位于
        // `masked += ch` 之前，冒号的 masked 下标即当时 masked.length。
        // 注释是唯一变长消费（n 个 raw 字符 → 4 个占位符），masked 与
        // raw 由此错位，raw 下标直索 masked 会越过真实首个终止符——
        // memo 三槽与复用比较全部 masked 域同域进行
        const colonAt = masked.length;
        if (colonVerdictFrom !== -1 && colonAt < colonVerdictEnd) {
          if (colonVerdict !== "{") valueDepth = delimStack.length;
        } else {
          // masked 在本处理点仅含已消费前缀，前向扫描在 raw 上推进、坐标
          // 换算回 masked 域：跳过注释/字符串/转义对/裸 url 内容（掩码对
          // 四者置零，其中不存在结构性 { ; }）；圆括号/方括号跨度内的
          // `;`/`{`/`}` 不判定（与主循环 `;` 分支的 parenDepth/bracketDepth
          // 守卫同口径）。投影坐标仅注释 n→4 变长、其余逐字符 1:1，逐段
          // 累计缺口即可换算。先遇 ; 或 } 是声明冒号（值延伸到其前，置值
          // 态与自定义属性同口径），先遇 { 是选择器内伪类冒号不置值态，
          // 与浏览器"声明优先、否则按嵌套规则"消歧一致；扫描到文末无
          // 终止符时按声明冒号处理
          let k = i + 1;
          let deficit = 0;
          let scanParenDepth = 0;
          let scanBracketDepth = 0;
          let verdictChar = "";
          let verdictRawAt = -1;
          while (k < raw.length) {
            const ck = raw[k];
            if (ck === "/" && raw[k + 1] === "*") {
              const end = raw.indexOf("*/", k + 2);
              if (end === -1) {
                k = raw.length;
                break;
              }
              deficit += end + 2 - k - 4;
              k = end + 2;
              continue;
            }
            if (ck === '"' || ck === "'") {
              const quoteChar = ck;
              k += 1;
              while (k < raw.length && raw[k] !== quoteChar) {
                if (raw[k] === "\\") k += 1;
                k += 1;
              }
              k += 1;
              continue;
            }
            if (ck === "\\") {
              k += 2;
              continue;
            }
            if (/[A-Za-z0-9_\u0080-\uffff-]/.test(ck)) {
              const ident = parseCssIdent(raw, k);
              let hashTokenStart = false;
              if (raw[k - 1] === "#") {
                let backslashes = 0;
                for (let b = k - 2; b >= 0 && raw[b] === "\\"; b -= 1) {
                  backslashes += 1;
                }
                hashTokenStart = backslashes % 2 === 0;
              }
              if (
                ident !== null &&
                ident.value.toLowerCase() === "url" &&
                raw[ident.end] === "(" &&
                !hashTokenStart
              ) {
                // 裸 url token 与主循环 url 分支同判据：内容掩码置零，
                // 跳过至收口 )；# 前缀是 hash token，括号结构性在场不跳
                k = ident.end + 1;
                while (k < raw.length && isCssWs(raw[k])) k += 1;
                if (raw[k] !== '"' && raw[k] !== "'") {
                  while (k < raw.length && raw[k] !== ")") {
                    if (raw[k] === "\\") k += 1;
                    k += 1;
                  }
                  k += 1;
                }
                continue;
              }
              k = ident === null ? k + 1 : ident.end;
              continue;
            }
            if (ck === "(") {
              scanParenDepth += 1;
            } else if (ck === ")") {
              scanParenDepth = Math.max(0, scanParenDepth - 1);
            } else if (ck === "[") {
              scanBracketDepth += 1;
            } else if (ck === "]") {
              scanBracketDepth = Math.max(0, scanBracketDepth - 1);
            } else if (
              (ck === "{" || ck === ";" || ck === "}") &&
              scanParenDepth === 0 &&
              scanBracketDepth === 0
            ) {
              verdictChar = ck;
              verdictRawAt = k;
              break;
            }
            k += 1;
          }
          if (verdictChar !== "") {
            colonVerdictFrom = colonAt;
            colonVerdictEnd = colonAt + (verdictRawAt - i) - deficit;
            colonVerdict = verdictChar;
          } else {
            colonVerdictFrom = -1;
          }
          if (verdictChar !== "{") {
            valueDepth = delimStack.length;
          }
        }
      }
    } else if (ch === ";" && bracketDepth === 0 && parenDepth === 0) {
      if (valueDepth === delimStack.length) valueDepth = -1;
      if (valueDepth === -1) {
        ruleHeadStart = stripped.length + 1;
        nameStart = nextCssToken(raw, i + 1);
        propertyColon = -1;
      }
    }
    // 登记坐标取 stripped/masked 系（与平铺提取的切片索引一致）：注释是
    // 唯一变长消费（n 个 raw 字符 → 4 个占位符），raw 下标在此错位
    if (ch === "&" && !inDeclarationValue) {
      ampPositions.push(stripped.length);
      ampHeadStarts.push(
        ruleHeadStart <= stripped.length ? ruleHeadStart : stripped.length
      );
      // 与上方伪类 & 分支同判据：复合形态的 syntax 旗标不得压过 unsupported
      ampInPseudoFn.push(parenDepth > 0 && inPseudoFnContext(parenFnStack));
    } else if (ch === "{" || ch === "}") {
      braceMarks.push({ index: stripped.length, open: ch === "{" });
    }
    stripped += ch;
    masked += ch;
    i += 1;
  }
  // 字符串未闭合、花括号深度非零（中途变负已即判）、圆括号未闭合
  // （parenDepth 非零——残稿以 valid 形态外泄会被浏览器 CSS 解析器静默
  // 丢弃，且残稿中逗号会被 hasTopLevelComma 按"括号内逗号"误判）、属性
  // 选择器方括号未闭合（bracketDepth 非零，[foo { 残稿同口径）均无效
  if (
    quote ||
    depth !== 0 ||
    parenDepth !== 0 ||
    bracketDepth !== 0 ||
    delimStack.length !== 0
  ) {
    return invalidCss();
  }
  try {
    const out = [];
    // 选择器列表（逗号）会让作用域前缀只加在第一段，逗号后的成员（如
    // "&, body" → ".scope .kt-style-demo, body"）脱离卡片作用域成为全局
    // 选择器。发现即整份草稿判无效、不输出任何规则；只检查选择器 sel
    // （在掩码副本上查——字符串里的逗号不是列表分隔符），声明值里的逗号
    // （渐变 / rgb / 字体族等）位于 body / rest，不受影响。
    let hasSelectorList = false;
    // 空选择器成员（"&, {" / "span, {"）是浏览器静默丢弃的语法残稿；
    // 非空选择器列表仍按 unsupported 处理，两者 reason 必须分开。
    let hasInvalidSelectorMember = false;
    // 尾组合符（无右操作数，任意深度的 & 规则均纳入判定）与选择器列表
    // 同粒度整份判无效：残稿以 valid 外泄会经保存闸落库，浏览器静默丢弃
    // 后用户得不到任何无效反馈
    let hasTrailingCombinatorSel = false;
    // & 与类型选择器无实空白/组合符直接复合（&x 形态，注释占位间隔同
    // 判——注释不是组合符）：& 不能与类型选择器复合，发射会被浏览器
    // 静默丢弃
    let hasInvalidAmpCompound = false;
    // 候选边界均由预扫描登记（& 位置与花括号位置）：& 与首个 { 之间不得
    // 跨越规则边界——形如 "{ & a } body { color:blue }" 的输入中 & 后首
    // 个花括号是 }，候选即被跳过，sel 不会吞进边界上的 }、发射出的游离 }
    // 不会提前闭合作用域块。只有花括号深度为 0 的顶层 & 规则才被提取展
    // 开；位于媒体查询或其他规则块内的嵌套 & 规则若被提取会丢失外层上
    // 下文，故原样留在 rest（连同其所在块），作为嵌套规则放进作用域块
    // 内，由原生 CSS 嵌套解析为后代（& 解析为作用域选择器），永不逃出
    // 作用域。失败形态（& 后无花括号、先遇 }）整体跳过：旧 ruleRe.exec
    // 形态在此类 & 密集草稿下每次失败 +1 前进并重扫段尾，呈 O(k·n) 二次
    // 开销（32K & 草稿实测 2.4s），登记遍历为 O(& 数＋括号数)。
    let rest = "";
    let cursor = 0;
    // 掩码副本中字符串内括号已置零、注释已置 NUL 占位、预扫描保证全文深度非负，
    // 故逐字符累计花括号深度即真实块结构深度；候选自带的成对括号净深度
    // 为零，扫描游标越过整个候选即可。
    let depth = 0;
    let scanPos = 0;
    let ampIdx = 0;
    let braceIdx = 0;
    // 嵌套 & 的复合死头判定以「规则头起点 → 自身开括号」为界（无自身开括号
    // 则沿用规则体边界），每个选择器头只判定一次（按 headStart:headEnd 去重），
    // 不再对每个嵌套 & 重扫整段规则体（旧实现随 & 数二次增长）。
    let headBraceIdx = 0;
    let matchEnd = 0;
    const checkedNestedHeads = new Set();
    while (ampIdx < ampPositions.length) {
      const ampStart = ampPositions[ampIdx];
      const headStart = ampHeadStarts[ampIdx];
      const inPseudoFn = ampInPseudoFn[ampIdx];
      ampIdx += 1;
      if (ampStart < matchEnd) {
        if (!inPseudoFn) {
          while (
            headBraceIdx < braceMarks.length &&
            braceMarks[headBraceIdx].index <= ampStart
          ) {
            headBraceIdx += 1;
          }
          const ownOpenIdx =
            headBraceIdx < braceMarks.length && braceMarks[headBraceIdx].open
              ? braceMarks[headBraceIdx].index
              : -1;
          const nestedEnd = ownOpenIdx >= 0 ? ownOpenIdx : matchEnd;
          const headKey = `${headStart}:${nestedEnd}`;
          if (!checkedNestedHeads.has(headKey)) {
            checkedNestedHeads.add(headKey);
            // 扫描止于自身开括号，不再越过规则体。切片起点与平铺路径同口径：
            // 中缀 &（祖先文本在前）自 & 后起切，祖先文本不参与复合判定；
            // 规则头起点的 & 保持头起点切片，& 后类型选择器复合仍由成员级
            // 与 token 级核查兜住
            if (
              isAmpCompoundHead(
                masked,
                stripped,
                isMidSelectorAmp(masked, ampStart) ? ampStart + 1 : headStart,
                nestedEnd
              )
            ) {
              hasInvalidAmpCompound = true;
            }
          }
        }
        continue;
      }
      while (
        braceIdx < braceMarks.length &&
        braceMarks[braceIdx].index < ampStart + 1
      ) {
        braceIdx += 1;
      }
      if (braceIdx >= braceMarks.length || !braceMarks[braceIdx].open) {
        // & 后无花括号（EOF）或先遇 }：不构成规则候选，文本随 rest 透传
        continue;
      }
      const openIdx = braceMarks[braceIdx].index;
      braceIdx += 1;
      while (
        braceIdx < braceMarks.length &&
        braceMarks[braceIdx].index < openIdx + 1
      ) {
        braceIdx += 1;
      }
      if (braceIdx >= braceMarks.length || braceMarks[braceIdx].open) {
        // { 后无 }（EOF）或又遇 {：候选不闭合，文本随 rest 透传——head
        // 文本不进入下方逐成员闸，顶层逗号与尾组合符评估须就地补跑，否则
        // unclosed 候选（如 "&, body { a { b } }"、"& > { a { b } }"）绕过
        // 闸门以 valid 外泄
        if (hasTopLevelComma(masked.slice(headStart, openIdx))) {
          hasSelectorList = true;
          if (hasEmptySelectorMember(masked, stripped, headStart, openIdx)) {
            hasInvalidSelectorMember = true;
          }
        }
        if (hasTrailingCombinatorMember(masked, stripped, headStart, openIdx)) {
          hasTrailingCombinatorSel = true;
        }
        if (
          !AT_RULE_HEAD_RE.test(masked.slice(headStart, openIdx)) &&
          hasTopLevelSibling(
            stripped.slice(ampStart + 1, openIdx),
            masked.slice(ampStart + 1, openIdx)
          )
        ) {
          hasAmpSiblingCombinator = true;
        }
        if (
          !inPseudoFn &&
          isAmpCompoundHead(masked, stripped, ampStart + 1, openIdx)
        ) {
          hasInvalidAmpCompound = true;
        }
        continue;
      }
      const bodyEnd = braceMarks[braceIdx].index;
      for (let j = scanPos; j < ampStart; j += 1) {
        if (masked[j] === "{") depth += 1;
        else if (masked[j] === "}") depth -= 1;
      }
      scanPos = bodyEnd + 1;
      matchEnd = bodyEnd + 1;
      // 逗号闸对任意深度的 & 规则均生效：嵌套的 "&, body" 经原生解析后
      // body 同样会脱离卡片作用域；只认选择器顶层逗号（见 hasTopLevelComma）
      const headLen = openIdx - ampStart - 1;
      const bodyLen = bodyEnd - openIdx - 1;
      const selStart = ampStart + 1;
      const bodyStart = openIdx + 1;
      const sel = stripped.slice(selStart, selStart + headLen);
      // 兄弟组合符闸对任意深度的 & 规则均生效：嵌套 `a{& + i{...}}` 的
      // & 规则走 rest 路径不经过平铺发射分支，旗标须在此公共路径登记。
      // sel 与 masked 同索引（selStart=ampStart+1，注释/字符串在两副本
      // 同位占位），按 ampStart+1 偏移取 masked 切片逐字对齐。
      if (
        !AT_RULE_HEAD_RE.test(masked.slice(headStart, openIdx)) &&
        hasTopLevelSibling(
          sel,
          masked.slice(ampStart + 1, ampStart + 1 + sel.length)
        )
      ) {
        hasAmpSiblingCombinator = true;
      }
      const hasCandidateList = hasTopLevelComma(
        masked.slice(headStart, openIdx)
      );
      if (hasCandidateList) {
        hasSelectorList = true;
        if (hasEmptySelectorMember(masked, stripped, headStart, openIdx)) {
          hasInvalidSelectorMember = true;
        }
      }
      // 尾组合符评估独立于逗号闸且逐成员进行：选择器列表任一成员以组合
      // 符收尾（"& >" 或 ", body >" 形态）同样是无右操作数的结构级无效
      // ——链式短路会在逗号命中时跳过本判定，浏览器对无效选择器列表整
      // 规则静默丢弃而保存闸放行。成员起点与逗号闸、`{` 终检同用规则头
      // 起点：自 ampStart+1 局部起扫会丢先导括号（parenDepth 自 0 起算），
      // 伪类参数内的逗号被误当顶层成员分隔，":is(& >, .sample)" 被误判
      // syntax 而非 unsupported
      if (hasTrailingCombinatorMember(masked, stripped, headStart, openIdx)) {
        hasTrailingCombinatorSel = true;
      }
      const isCompoundCandidate =
        !inPseudoFn && isAmpCompoundHead(masked, stripped, selStart, openIdx);
      if (isCompoundCandidate) {
        hasInvalidAmpCompound = true;
      }
      if (
        depth === 0 &&
        !hasCandidateList &&
        !isCompoundCandidate &&
        !isMidSelectorAmp(masked, ampStart)
      ) {
        const body = stripped.slice(bodyStart, bodyStart + bodyLen);
        // 先冲刷该规则之前累积的 rest 片段（同选择器基块），再输出本条
        // & 规则——输出顺序与源码一致：同特异性规则按书写顺序参与级联，
        // 整体置顶会颠倒用户声明的先后优先级。
        rest += stripped.slice(cursor, ampStart);
        const flushed = trimCssWs(rest);
        if (flushed) {
          out.push(`.${scopeClass} .kt-style-demo { ${flushed} }`);
          rest = "";
        }
        // 仅裁剪 sel 末尾 CSS 空白：& 后的前导空格是后代组合符——
        // "& *" / "& x" 须生成 ".kt-style-demo *" / ".kt-style-demo x"，
        // trim() 会拼出 ".kt-style-demo*"（无效选择器，规则被丢弃），
        // 且 JS trim 会剥 U+00A0（非 CSS 空白）造成窄误放行
        // sel 内残余的结构性 & 替换为 :is(作用域选择器) 保留嵌套语义：
        // 字面 & 进入样式表会被浏览器丢弃；\& 按反斜杠 run 奇偶保护原样
        // 保留；属性串值内的 & 是字符串文本（masked 置零位）而非结构性
        // 嵌套引用，原样保留不改写
        const scopedAmp = `:is(.${scopeClass} .kt-style-demo)`;
        let flatSel = "";
        for (let k = 0; k < sel.length; k += 1) {
          if (sel[k] === "&") {
            let backslashes = 0;
            for (let b = k - 1; b >= 0 && sel[b] === "\\"; b -= 1) {
              backslashes += 1;
            }
            flatSel +=
              backslashes % 2 === 1 || masked[ampStart + 1 + k] === "\u0000"
                ? "&"
                : scopedAmp;
          } else {
            flatSel += sel[k];
          }
        }
        // 转义感知尾部裁剪：只剥未转义的尾部 CSS 空白；被反斜杠转义的空白
        // （如 x\<TAB>）是 ident 内容，不得剥成悬空反斜杠
        flatSel = trimCssWsTail(flatSel);
        out.push(
          `.${scopeClass} .kt-style-demo${flatSel} { ${trimCssWs(body)} }`
        );
        // 仅顶层规则推进游标；嵌套匹配不推进——其文本随后续切片并入 rest
        cursor = bodyEnd + 1;
      }
    }
    rest += stripped.slice(cursor);
    // 末闸 syntax 先行：结构残损（尾随组合器/非法 & 复合）属"不可保存"
    // 语义且优先级高于 unsupported——同稿两旗并存（如 "&, body > { ... }"）
    // 时返回 syntax，与终检路径对结构残稿的口径一致；unsupported 仅留给
    // 结构完整但语义受限的输入。
    if (
      hasTrailingCombinatorSel ||
      hasInvalidAmpCompound ||
      hasInvalidSelectorMember
    ) {
      return invalidCss();
    }
    if (
      hasSelectorList ||
      hasPseudoFnAmp ||
      hasAmpSiblingCombinator ||
      hasRelativeSiblingSelector
    ) {
      return invalidCss("unsupported");
    }
    const flushedRest = trimCssWs(rest);
    if (flushedRest) {
      out.push(`.${scopeClass} .kt-style-demo { ${flushedRest} }`);
    }
    return { css: out.join("\n"), valid: true };
  } catch {
    return invalidCss();
  }
}
