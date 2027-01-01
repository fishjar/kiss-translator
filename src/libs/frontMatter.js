/**
 * 匹配文首的 YAML `---` 或 TOML `+++` front matter。
 * 第一个非空行须像键值对或注释，避免把分割线之间的正文当成元数据
 */
export const matchFrontMatter = (content) => {
  const match = content.match(
    /^(---|\+\+\+)[ \t]*\r?\n([\s\S]*?\n)??\1[ \t]*(?=\r?\n|$)/
  );
  if (!match) return null;
  const yaml = match[1] === "---";
  const startsLikeData = yaml
    ? /^(?:[ \t]*\r?\n)*(#|("[^"\n]*"|'[^'\n]*'|[\p{L}\p{N}_.-]+):([ \t]*\r?\n|[ \t]))/u
    : /^(?:[ \t]*\r?\n)*(#|\[|("[^"\n]*"|'[^'\n]*'|[\w.-]+)[ \t]*=)/;
  if (!startsLikeData.test(match[2] || "")) return null;
  return { raw: match[0], lang: yaml ? "yaml" : "toml" };
};
