import { repairBackground } from "./repairBackground";

const rectangle = (x, y, r, b) => [
  [x, y],
  [r, y],
  [r, b],
  [x, b],
];

// 只给修补器带字的像素，测试端独立保留无字底图。
function repair(width, height, background, ink, poly) {
  const original = new Uint8ClampedArray(4 * width * height);
  const data = new Uint8ClampedArray(original.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      original.set(background(x, y), i);
      data.set(ink(x, y) || background(x, y), i);
    }
  const ctx = {
    canvas: { width, height },
    getImageData(x, y, w, h) {
      const patch = new Uint8ClampedArray(4 * w * h);
      for (let row = 0; row < h; row++) {
        const start = 4 * ((y + row) * width + x);
        patch.set(data.subarray(start, start + w * 4), row * w * 4);
      }
      return { data: patch, width: w, height: h };
    },
    putImageData(patch, x, y) {
      const stride = patch.width * 4;
      for (let row = 0; row < patch.height; row++) {
        data.set(
          patch.data.subarray(row * stride, (row + 1) * stride),
          4 * ((y + row) * width + x)
        );
      }
    },
  };
  const xs = poly.map((p) => p[0]),
    ys = poly.map((p) => p[1]);
  const style = repairBackground(ctx, poly, {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  });
  const error = (x, y) =>
    Math.max(
      ...[0, 1, 2, 3].map((c) =>
        Math.abs(
          data[4 * (y * width + x) + c] - original[4 * (y * width + x) + c]
        )
      )
    );
  return { data, original, style, error };
}

test("restores a two-axis gradient through an antialiased stroke without a flat rectangle", () => {
  const { data, original } = repair(
    60,
    32,
    (x, y) => [180 + x, 182 + y, 160 + x + y, 255],
    (x, y) =>
      y >= 9 &&
      y <= 21 &&
      (x === 20
        ? [175, 164, 155, 255]
        : x > 20 && x <= 26
          ? [10, 22, 30, 255]
          : null),
    rectangle(10, 6, 50, 26)
  );
  expect(data).toEqual(original);
});

test("keeps a fine background stripe between and under letters", () => {
  const { error } = repair(
    64,
    40,
    (x, y) => [y >= 18 && y <= 21 ? 185 : 225, 230, 235, 255],
    (x, y) => y > 10 && y < 30 && (x === 15 || x === 40) && [22, 9, 11, 255],
    rectangle(8, 8, 54, 32)
  );
  expect(error(15, 19)).toBeLessThan(5);
  expect(error(28, 19)).toBe(0);
});

test("removes the faint rim around bright lettering on a dark panel", () => {
  const { data, original, style } = repair(
    58,
    30,
    () => [50, 50, 50, 255],
    (x, y) =>
      x >= 12 &&
      x <= 45 &&
      y >= 7 &&
      y <= 22 &&
      (x >= 15 && x <= 42 && y >= 10 && y <= 19
        ? [255, 255, 255, 255]
        : [28, 28, 28, 255]),
    rectangle(9, 5, 50, 25)
  );
  expect(data).toEqual(original);
  expect(style.brightness).toBeLessThan(128);
});

test("follows a continuous outline when the background changes its contrast", () => {
  const { error } = repair(
    65,
    30,
    (x) => [42 + x * 2, 42 + x * 2, 42 + x * 2, 255],
    (x, y) =>
      x >= 8 &&
      x <= 56 &&
      y >= 7 &&
      y <= 22 &&
      (x >= 11 && x <= 53 && y >= 10 && y <= 19
        ? [255, 255, 255, 255]
        : [30, 30, 30, 255]),
    rectangle(6, 5, 60, 25)
  );
  expect(error(9, 15)).toBeLessThan(2);
  expect(error(20, 15)).toBeLessThan(2);
});

test("handles vertical writing at the image edge and preserves transparent pixels", () => {
  const { data, original, style } = repair(
    25,
    57,
    () => [0, 0, 0, 0],
    (x, y) => x < 8 && y >= 16 && y <= 25 && [15, 15, 15, 255],
    rectangle(0, 8, 12, 46)
  );
  expect(data).toEqual(original);
  expect(style.outline).toBe(true);
});

test("leaves artwork in a tilted box's outer corners unchanged", () => {
  const { error } = repair(
    68,
    46,
    (x, y) => (x >= 45 && y <= 13 ? [0, 120, 30, 255] : [240, 240, 240, 255]),
    (x, y) => x === 30 && y >= 20 && y <= 25 && [25, 25, 25, 255],
    [
      [6, 5],
      [60, 25],
      [60, 39],
      [6, 19],
    ]
  );
  expect(error(52, 10)).toBe(0);
  expect(error(30, 22)).toBe(0);
});
