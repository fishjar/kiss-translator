import { css } from "@emotion/css";
import { builtinStylesMap } from "../../libs/style";
import { sanitizeCssResources } from "../../libs/cssResourcePolicy";
import { STYLE_SOURCE_CUSTOM } from "../../config/styles";

// 文件译文渲染注入用户自定义译文样式时，须与网页译文、设置卡预览共用同一资源
// 能力闸：含 url()/image-set() 的声明先清洗再注入，Emotion 文档样式、EPUB
// `<style>` 注入面与导出 textStyleCode 三条消费点都落在已清洗结果上（本模块
// 的两个解析函数是这三条面的单一汇点）。内置样式经工程审计、无外部资源引用，
// 不在清洗面，原样保留以维持既有渲染逐字一致。

export function resolveStyleCode(styleSlug, allTextStyles) {
  const found = allTextStyles?.find((s) => s.styleSlug === styleSlug);
  const rawCode = found?.styleCode || builtinStylesMap[styleSlug] || "";
  if (typeof rawCode !== "string") return "";
  // 命中条目且标记为自定义时才清洗：空 styleCode 沿用原「回退内置表」语义，
  // 清洗只作用于真正落到用户自定义内容上的资源引用。
  return found?.source === STYLE_SOURCE_CUSTOM
    ? sanitizeCssResources(rawCode)
    : rawCode;
}

export function getTextStyleClass(styleSlug, allTextStyles) {
  if (!styleSlug || styleSlug === "style_none") return "";
  const rawCode = resolveStyleCode(styleSlug, allTextStyles);
  if (!rawCode) return "";
  try {
    return css`
      ${rawCode}
    `;
  } catch {
    return "";
  }
}

export function getRawStyleCode(styleSlug, allTextStyles) {
  if (!styleSlug || styleSlug === "style_none") return "";
  return resolveStyleCode(styleSlug, allTextStyles);
}
