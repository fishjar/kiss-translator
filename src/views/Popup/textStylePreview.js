import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import PopupStylePreview from "./PopupStylePreview";
import { compileCss, sanitizeScopeSlug } from "../../libs/compileCss";
import { sanitizeCssResources } from "../../libs/cssResourcePolicy";
import { STYLE_SOURCE_CUSTOM } from "../../config/styles";

// 译文样式下拉选项的共享预览构建（Options 与 Popup 弹窗共用单一实现）。
// 名称左 + 样式预览右的行内两栏。custom 项的原始 styleCode 禁止未经校验
// 直进 emotion（"&, body" 类选择器列表会泄漏全局规则），必须先经
// compileCss 作用域编译与校验（与 StylesSetting 卡片演示同口径），校验
// 失败回退无样式纯文本并显式提示。
// 预览编译结果有界缓存：键 = scopeClass + \u0000 + styleCode（键即全部
// 输入，无失效难题），容量上限 100、LRU 淘汰（命中重插表尾刷新最近使用
// 权——固定插入序淘汰会让活跃工作集在逐出轮替中整轮 miss，第 2 轮起
// 0% 命中、每次渲染全量重编）。每次渲染对全部 custom 项重跑 compileCss
// 的开销由此吸收；invalid 判定同样被缓存——键变化即重编，语义与直连编
// 译一致。导出供测试锁定命中/淘汰语义。
export const PREVIEW_COMPILE_CACHE_LIMIT = 100;
export const previewCompileCache = new Map();

export function styleScopeClass(styleSlug, surface) {
  const base = `kt-scope-${sanitizeScopeSlug(styleSlug)}`;
  if (surface === "preview") return `${base}-preview`;
  if (surface === "card") return `${base}-card`;
  return base;
}

export function cachedCompileCss(scopeClass, styleCode) {
  // 非字符串 styleCode（导入可达，StylesSetting 同口径注释）不构造缓存键：
  // 模板串会把数字 123 与字符串 "123" 折叠成同键——invalid 与 valid 的编译
  // 结果在缓存中错配。非字符串直连 compileCss（内部判 invalid）、不读写缓存
  if (typeof styleCode !== "string") {
    return compileCss(scopeClass, styleCode);
  }
  const key = `${scopeClass}\u0000${styleCode}`;
  const cached = previewCompileCache.get(key);
  if (cached) {
    previewCompileCache.delete(key);
    previewCompileCache.set(key, cached);
    return cached;
  }
  const result = compileCss(scopeClass, styleCode);
  const safe = { ...result, css: sanitizeCssResources(result.css) };
  previewCompileCache.set(key, safe);
  if (previewCompileCache.size > PREVIEW_COMPILE_CACHE_LIMIT) {
    previewCompileCache.delete(previewCompileCache.keys().next().value);
  }
  return safe;
}

function stylePreviewContent(item) {
  const isCustom = item.source === STYLE_SOURCE_CUSTOM;
  const scopeClass = styleScopeClass(item.styleSlug, "preview");
  const compiled = isCustom
    ? cachedCompileCss(scopeClass, item.styleCode)
    : null;
  return { isCustom, scopeClass, compiled };
}

// 预览区公共结构：aria-hidden（预览及其 translated_text 不进可访问名
// 称，朗读只保留样式名）+ contain:paint 沙箱（预览根 span 直接承载用户
// styleCode（含 position:fixed/inset/z-index 类危险声明），裸挂会把预览
// 撑成视口覆盖层——外层 contain:paint 使其成为 fixed 后代包含块并裁剪
// 越缘，与 StylesSetting .kt-style-card__demo 沙箱同口径）
// 装饰带预算：块轴固定 32px 容得下居中行盒 16px + 下划装饰下探实测
// （underline offset 3.9px、厚度至 2px、波浪余量 2.5px 估算），32px 时
// 最紧行余量 2.6px。块轴固定而非最小值：用户 CSS 的 line-height/font-size
// 不得撑高预览盒进而撑爆 48px 菜单行或入口触发框，越缘内容由 contain
// paint 裁剪；共享消费点注记：src/views/Options/Rules.js 与
// Popup 弹窗共用同一预览组件，32px 固定块轴同步作用于 Options 样式库演示
// 预览，属有意共享行为
function stylePreviewBox(
  scopeClass,
  isCustom,
  compiled,
  item,
  i18n,
  maxWidth = "45%",
  hintId
) {
  // 编译失败项：错误提示原位替换演示盒——提示允许换行（窄菜单行不压样
  // 式名至不可见），位于 aria-hidden 之外读屏可达；演示盒不渲染，无样式
  // 文本不会被误认成样式的真实效果
  if (isCustom && !compiled.valid) {
    return (
      <Typography
        component="span"
        id={hintId}
        className="kt-style-preview-hint"
        // 提示允许换行（窄菜单行不压样式名至不可见）：显式声明覆盖
        // 菜单行的 nowrap 语境；jsdom 对未设属性返回空串，测试正向
        // 断言以本声明值为锚
        sx={{ minWidth: 0, whiteSpace: "normal" }}
      >
        {i18n(
          compiled.reason === "unsupported" ? "css_unsupported" : "css_invalid"
        )}
      </Typography>
    );
  }
  return (
    <Box
      component="span"
      aria-hidden="true"
      className={isCustom ? scopeClass : undefined}
      sx={{
        // inline-flex 而非默认 inline：contain:paint 对 inline 盒不生效，
        // 无 flex 语境的宿主（弹窗入口）会失去绘制沙箱，样式声明裸奔
        display: "inline-flex",
        alignItems: "center",
        contain: "paint",
        minWidth: 0,
        flexShrink: 0,
        // 装饰带让位：text-shadow/box-shadow 横向出血经 padding 2px 6px +
        // margin -2px -6px 负让位带承载（与样式卡 .kt-style-card__demo 同
        // 口径）——contain:paint 以内容宽缘为裁切边，无让位带时内置辉光
        // 阴影横缘被切断，同一 styleCode 卡内与预览两貌漂移
        padding: "2px 6px",
        margin: "-2px -6px",
        // 缺省 45%＝option 双栏（名称左+预览右）的让位口径；入口预览
        // （无名称栏同框）由调用方放全宽
        maxWidth,
        height: 32,
      }}
    >
      {isCustom ? (
        <>
          <style>{compiled.css}</style>
          <span className="kt-style-demo">{i18n("translated_text")}</span>
        </>
      ) : (
        <PopupStylePreview
          styleSlug={item.styleSlug}
          previewCode={item.styleCode}
          label={i18n("translated_text")}
        />
      )}
    </Box>
  );
}

export function textStyleOptionLabel(item, i18n) {
  const { isCustom, scopeClass, compiled } = stylePreviewContent(item);
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 1,
        minWidth: 0,
        width: "100%",
      }}
    >
      <Typography
        component="span"
        sx={{
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {item.styleName}
      </Typography>
      {stylePreviewBox(scopeClass, isCustom, compiled, item, i18n)}
    </Box>
  );
}

// 入口预览：仅渲染预览部分（不渲染名称 Typography），供弹窗触发框显示
// 当前样式的"译文"预览——预览自描述，完整名称呈现在菜单行内
export function textStyleEntryPreview(item, i18n, hintId) {
  const { isCustom, scopeClass, compiled } = stylePreviewContent(item);
  // 入口预览是唯一内容（无名称栏同框）：放全宽，45% 让位口径仅属双栏行
  return stylePreviewBox(
    scopeClass,
    isCustom,
    compiled,
    item,
    i18n,
    "100%",
    hintId
  );
}

// 入口可及描述判定：活动 custom 样式编译失败时返回提示文案键——触发
// 按钮以 aria-describedby 关联失败状态，读屏可感知（aria-label 只有样式
// 名，可见提示文本不进可及名计算）
export function textStylePreviewStatus(item) {
  const { isCustom, compiled } = stylePreviewContent(item);
  if (!isCustom || compiled.valid) return null;
  return compiled.reason === "unsupported" ? "css_unsupported" : "css_invalid";
}
