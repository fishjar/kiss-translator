// 从待发送的占位符文本中切分片段。超长外壳留在本地拼接，
// 避免修改原页面 DOM 或向服务发送只打开一半的标签。
export function splitRichText(text, { tagRegex, placeholderRegex }, limit) {
  const parts = [];
  const root = { children: [] };
  const stack = [root];
  let cursor = 0;

  for (const { 0: tag, index } of text.matchAll(tagRegex)) {
    const parent = stack.at(-1);
    if (cursor < index) parent.children.push({ start: cursor, end: index });
    cursor = index + tag.length;
    if (tag.startsWith("</")) {
      parent.closeStart = index;
      parent.end = cursor;
      stack.pop();
    } else {
      const child = { start: index, openEnd: cursor, children: [] };
      parent.children.push(child);
      stack.push(child);
    }
  }
  if (cursor < text.length)
    root.children.push({ start: cursor, end: text.length });

  const append = (text, translate = true) => {
    if (!text) return;
    const hasText = text
      .replace(tagRegex, "")
      .replace(placeholderRegex, "")
      .trim();
    parts.push({ text, translate: translate && Boolean(hasText) });
  };

  const partition = (children) => {
    let pending = "";
    const flush = () => {
      append(pending);
      pending = "";
    };
    for (const child of children) {
      const value = text.slice(child.start, child.end);
      if (value.length > limit) {
        flush();
        if (child.children) {
          append(text.slice(child.start, child.openEnd), false);
          partition(child.children);
          append(text.slice(child.closeStart, child.end), false);
        } else {
          for (const piece of splitText(value, placeholderRegex, limit)) {
            append(piece);
          }
        }
      } else {
        if (pending.length + value.length > limit) flush();
        pending += value;
      }
    }
    flush();
  };

  partition(root.children);
  return parts;
}

// 超长文本节点优先在空白或标点后切分，保留转义实体、术语占位符及 Unicode 字符。
function* splitText(text, placeholderRegex, limit) {
  const tokenRegex = new RegExp(
    `${placeholderRegex.source}|&(?:#\\d+|#x[\\da-fA-F]+|[a-zA-Z]+);|.`,
    "gsu"
  );
  let start = 0;
  let preferred = 0;
  for (const { 0: token, index } of text.matchAll(tokenRegex)) {
    if (index + token.length - start > limit && index > start) {
      const cut = preferred > start ? preferred : index;
      yield text.slice(start, cut);
      start = cut;
      if (index + token.length - start > limit && index > start) {
        yield text.slice(start, index);
        start = index;
      }
    }
    if (/^[\s.!?。！？]$/u.test(token)) preferred = index + token.length;
  }
  if (start < text.length) yield text.slice(start);
}
