// 在 OCR 多边形内沿短轴扫描。两端在字框外取样，渐变用线性插值预测，
// 横跨色块边界时也认可任一端的本色，避免把分界线当作字的一部分。
function strokeMask({ data, width, height }, poly, margin) {
  const vertical = height > width;
  const points = vertical ? poly.map(([x, y]) => [y, x]) : poly;
  const length = vertical ? height : width;
  const depth = vertical ? width : height;
  const stride = vertical ? 1 : width;
  const score = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  let count = 0;
  for (let x = 0; x < length; x++) {
    const cuts = [];
    for (let i = 0; i < points.length; i++) {
      const [u, v] = points[i];
      const [s, t] = points[(i + 1) % points.length];
      if (x + 0.5 >= Math.min(u, s) && x + 0.5 < Math.max(u, s))
        cuts.push(v + ((x + 0.5 - u) * (t - v)) / (s - u));
    }
    cuts.sort((a, b) => a - b);
    const base = vertical ? x * width : x;
    for (let j = 1; j < cuts.length; j += 2) {
      const start = Math.max(0, Math.floor(cuts[j - 1]));
      const end = Math.min(depth, Math.ceil(cuts[j]));
      if (end <= start) continue;
      let lo = Math.max(0, start - margin);
      let hi = Math.min(depth - 1, end + margin - 1);
      // 贴着截图边界的字只有一侧能观察到背景。
      if (start === 0 && end < depth) lo = hi;
      if (end === depth && start > 0) hi = lo;
      const a = 4 * (base + lo * stride);
      const b = 4 * (base + hi * stride);
      for (let y = start; y < end; y++) {
        const p = base + y * stride;
        const ratio = lo === hi ? 0 : (y - lo) / (hi - lo);
        let left = 0,
          right = 0,
          linear = 0;
        for (let c = 0; c < 4; c++) {
          const value = data[p * 4 + c];
          const first = data[a + c],
            last = data[b + c];
          left = Math.max(left, Math.abs(value - first));
          right = Math.max(right, Math.abs(value - last));
          linear = Math.max(
            linear,
            Math.abs(value - first - ratio * (last - first))
          );
        }
        score[p] = Math.min(left, right, linear);
        histogram[score[p]]++;
        count++;
      }
    }
  }

  // 每行独立估计对比度。取高分位而非峰值作为笔画和描边的参考，
  // 避免把字间的底纹和细小的 JPEG 噪声一起抹掉。
  let contrast = 255,
    tail = 0;
  while (contrast > 0) {
    tail += histogram[contrast];
    if (tail >= count * 0.02) break;
    contrast--;
  }
  const threshold = Math.max(12, contrast * 0.32);
  const mask = new Uint8Array(score.length);
  // 笔画外扩一个像素，覆盖字体抗锯齿的半透明边缘；不再递归扩张到相邻图案。
  function cover(i) {
    const x = i % width;
    for (let dx = x ? -1 : 0; dx <= (x === width - 1 ? 0 : 1); dx++) {
      for (let p = i + dx - width; p <= i + dx + width; p += width) {
        if (p >= 0 && p < mask.length) mask[p] = 1;
      }
    }
  }
  for (let i = 0; i < score.length; i++) {
    if (score[i] >= threshold) cover(i);
  }

  // 白字黑边（或反色）在深色底上可能只有字芯达到阈值。检查紧贴字芯
  // 的一圈颜色；只有反复出现的描边色才允许继续向外修补。
  const colorKey = (i) =>
    ((data[4 * i] >> 4) << 8) |
    ((data[4 * i + 1] >> 4) << 4) |
    (data[4 * i + 2] >> 4);
  const colors = new Uint32Array(4096);
  let rim = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    if (score[i] < threshold) rim++;
    if (score[i] >= 8) colors[colorKey(i)]++;
  }
  const minimum = Math.max(4, rim * 0.32);
  for (let i = 0; i < mask.length; i++) {
    if (score[i] >= 8 && score[i] < threshold && colors[colorKey(i)] >= minimum)
      cover(i);
  }
  // 浏览器缩小图片时，原字边缘可能留下第二圈很淡的重采样光晕。
  // 仅在大面积平滑的底图上扩展一层，不让遮罩沿条纹或纹理蔓延。
  if (histogram[0] + histogram[1] + histogram[2] > count * 0.55) {
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] || score[i] < 3 || score[i] > 16) continue;
      const x = i % width;
      if (
        (x && mask[i - 1] === 1) ||
        (x + 1 < width && mask[i + 1] === 1) ||
        mask[i - width] === 1 ||
        mask[i + width] === 1
      )
        mask[i] = 2;
    }
  }
  return { mask, score };
}

const axes = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

// 沿每个方向只走一遍连续遮罩，两端取样始终来自原图。整块文字很密时
// 仍然是线性开销，不需要为每个像素分别找最近的未遮挡位置。
function fillStrokes({ data, width, height }, { mask, score }) {
  // 遮罩内的像素不会被当作端点，可以直接累积颜色，额外只存每个像素的权重。
  const weights = new Float32Array(mask.length);
  for (const [dx, dy] of axes) {
    const step = dy * width + dx;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const x = i % width;
      const before = dx && !x ? -1 : i - step;
      if (mask[before]) continue;
      const limit = dx ? width - x : height;
      let n = 1;
      while (n < limit && mask[i + n * step]) n++;
      const after = n === limit ? -1 : i + n * step;
      const left = mask[before] === 0,
        right = mask[after] === 0;
      if (!left && !right) continue;
      const a = left ? before : after,
        b = right ? after : before;
      let delta = 0;
      for (let c = 0; c < 4; c++)
        delta = Math.max(delta, Math.abs(data[4 * a + c] - data[4 * b + c]));
      // 优先延续两端颜色相近、跨距短的线条。若两端都有相似的细纹，
      // 增加该方向的权重，避免细纹与周围的平坦底色平均后消失。
      const span = n + 1;
      const detail = Math.min(score[a], score[b]);
      const weight =
        left && right
          ? ((5 + detail) / ((8 + delta) * span)) ** 2
          : 1e-9 / span;
      for (let j = 1; j < span; j++) {
        const pixel = i + (j - 1) * step;
        const k = pixel * 4;
        // 按预乘透明度混合，防止透明 PNG 的字周围出现黑边。
        const wa = (weight * (span - j) * data[4 * a + 3]) / span;
        const wb = (weight * j * data[4 * b + 3]) / span;
        const previous = weights[pixel] * data[k + 3];
        const alpha = previous + wa + wb;
        for (let c = 0; c < 3; c++)
          data[k + c] =
            (previous * data[k + c] +
              wa * data[4 * a + c] +
              wb * data[4 * b + c]) /
            (alpha || 1);
        weights[pixel] += weight;
        data[k + 3] = alpha / weights[pixel];
      }
    }
  }
}

// 只读写单行附近的像素，所有行修补完再排版，避免相邻行擦掉已绘制的译文。
export function repairBackground(ctx, poly, { minX, minY, maxX, maxY }) {
  const margin = Math.max(
    2,
    Math.min(6, Math.ceil(Math.min(maxX - minX, maxY - minY) * 0.09))
  );
  const x = Math.max(0, Math.floor(minX) - margin);
  const y = Math.max(0, Math.floor(minY) - margin);
  const w = Math.min(ctx.canvas.width, Math.ceil(maxX) + margin) - x;
  const h = Math.min(ctx.canvas.height, Math.ceil(maxY) + margin) - y;
  const patch = ctx.getImageData(x, y, w, h);
  const mask = strokeMask(
    patch,
    poly.map(([u, v]) => [u - x, v - y]),
    margin
  );
  fillStrokes(patch, mask);
  ctx.putImageData(patch, x, y);

  // 按修补后的底色选择译文颜色，透明或明暗反差大的背景另加细描边。
  const { data } = patch;
  let sum = 0,
    square = 0,
    transparent = false;
  for (let i = 0; i < data.length; i += 4) {
    const light =
      (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    sum += light;
    square += light * light;
    if (data[i + 3] < 180) transparent = true;
  }
  const brightness = sum / (w * h);
  return {
    brightness,
    outline: transparent || square / (w * h) - brightness ** 2 > 40 ** 2,
  };
}
