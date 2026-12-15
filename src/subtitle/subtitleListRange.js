/**
 * Find the last row starting at or before the offset, or -1 for an empty list.
 * The final prefix sum is the total height, so it cannot be a row index.
 */
export function findSubtitleIndexByOffset(offsets, offset) {
  const count = offsets.length - 1;
  if (count <= 0) return -1;

  let left = 0;
  let right = count - 1;
  let best = 0;
  while (left <= right) {
    const mid = (left + right) >> 1;
    if (offsets[mid] <= offset) {
      best = mid;
      left = mid + 1;
    } else {
      right = mid - 1;
    }
  }
  return best;
}

/** Return the half-open range [start, end) to render, including overscan. */
export function getSubtitleListRange({
  offsets,
  scrollTop,
  clientHeight,
  topPadding,
  overscan,
}) {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };

  const viewportTop = Math.max(0, scrollTop - topPadding);
  const viewportBottom = viewportTop + clientHeight;
  const first = findSubtitleIndexByOffset(offsets, viewportTop);
  // Include the row at the bottom edge even when it starts exactly there.
  const last = findSubtitleIndexByOffset(offsets, viewportBottom);
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, last + overscan + 1),
  };
}
