function findPlainTextBreakIndex(text, limit) {
  let breakIndex = -1;
  const naturalBreakRegex = /(?:[。！？]+|[.?!]+(?=\s+|$)|\n+)/g;
  let match;

  while ((match = naturalBreakRegex.exec(text)) !== null) {
    const candidate = match.index + match[0].length;
    if (candidate > 0 && candidate <= limit) {
      breakIndex = candidate;
    }
  }

  if (breakIndex > Math.floor(limit * 0.4)) {
    return breakIndex;
  }

  for (let i = limit; i > Math.floor(limit * 0.4); i--) {
    if (/\s/.test(text[i - 1])) {
      return i;
    }
  }

  return limit;
}

function readPlainTextNewline(source, offset) {
  let count = 0;
  let nextOffset = offset;

  while (nextOffset < source.length) {
    const char = source[nextOffset];
    if (char === "\r") {
      count++;
      nextOffset += source[nextOffset + 1] === "\n" ? 2 : 1;
    } else if (char === "\n") {
      count++;
      nextOffset++;
    } else {
      break;
    }
  }

  return count ? { count, nextOffset } : null;
}

function findPlainTextLineEnd(source, offset, limit) {
  // One extra character distinguishes a period inside a word from a sentence end.
  const scanEnd = Math.min(source.length, offset + limit + 1);
  let cursor = offset;

  while (cursor < scanEnd) {
    const char = source[cursor];
    if (char === "\r" || char === "\n") break;
    cursor++;
  }

  return cursor;
}

export function readNextPlainTextChunk(source, offset, limit) {
  if (offset >= source.length) return null;

  const newline = readPlainTextNewline(source, offset);
  if (newline) {
    return {
      type: "break",
      // The first newline ends the current line. Only extra newlines add blank lines.
      count: Math.max(0, newline.count - 1),
      nextOffset: newline.nextOffset,
    };
  }

  const lineEnd = findPlainTextLineEnd(source, offset, limit);
  const lineLength = lineEnd - offset;

  if (lineLength <= limit) {
    return {
      type: "text",
      value: source.slice(offset, lineEnd),
      nextOffset: lineEnd,
    };
  }

  const splitIndex = findPlainTextBreakIndex(
    source.slice(offset, lineEnd),
    limit
  );

  return {
    type: "text",
    value: source.slice(offset, offset + splitIndex),
    nextOffset: offset + splitIndex,
  };
}
