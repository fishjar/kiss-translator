import { SEPARATE_WINDOW_CONTENT_WIDTH } from "../config/app";
import {
  fittedSeparateWindowBounds,
  initialSeparateWindowBounds,
} from "./separateWindowBounds";

test("reserves space for the form before the popup measures its content", () => {
  expect(initialSeparateWindowBounds()).toEqual({
    left: 100,
    top: 100,
    width: SEPARATE_WINDOW_CONTENT_WIDTH + 24,
    height: 720,
  });
});

test("centers over a focused window with a negative screen origin", () => {
  const focused = { left: -1600, top: -900, width: 1281, height: 901 };
  expect(initialSeparateWindowBounds(null, focused)).toMatchObject({
    left: -1331,
    top: -809,
  });
});

test("only restores geometry from saved window data", () => {
  const saved = { left: 0, top: -20, width: 900, height: 450 };
  expect(
    initialSeparateWindowBounds({ ...saved, id: 5, focused: false })
  ).toEqual(saved);
});

test("keeps minimum dimensions and leading margins on a small screen", () => {
  const bounds = fittedSeparateWindowBounds(
    { left: 0, top: 0 },
    {
      width: 744,
      height: 450,
      availLeft: 0,
      availTop: 0,
      availWidth: 320,
      availHeight: 300,
    }
  );
  expect(bounds).toEqual({ left: 20, top: 40, width: 360, height: 320 });
});

test("only repositions axes with a known origin and extent", () => {
  const win = { left: -500, top: 200 };
  const size = { width: 601.5, height: 450.4 };
  expect(
    fittedSeparateWindowBounds(win, {
      ...size,
      availLeft: -1280,
      availWidth: 1280,
      availHeight: 500,
    })
  ).toStrictEqual({ left: -622, width: 602, height: 420 });
  expect(
    fittedSeparateWindowBounds(win, {
      ...size,
      availLeft: 0,
      availWidth: NaN,
      availTop: 0,
      availHeight: 900,
    })
  ).toStrictEqual({ top: 200, width: 602, height: 450 });
});
