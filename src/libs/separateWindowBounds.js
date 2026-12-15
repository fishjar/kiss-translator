import { SEPARATE_WINDOW_CONTENT_WIDTH } from "../config/app";

// Leave room for browser chrome until the popup measures its rendered content.
const SEPARATE_WINDOW_CHROME_ALLOWANCE = 24;
const DEFAULT_BOUNDS = {
  left: 100,
  top: 100,
  width: SEPARATE_WINDOW_CONTENT_WIDTH + SEPARATE_WINDOW_CHROME_ALLOWANCE,
  height: 720,
};

export function roundWindowBounds({ left, top, width, height }) {
  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    height: Math.round(height),
  };
}

export function initialSeparateWindowBounds(saved, focused) {
  const bounds = { ...DEFAULT_BOUNDS, ...saved };
  // The service worker has no screen object. Use the focused window to choose
  // a monitor only on first open. Even partial saved bounds take precedence.
  if (
    !saved &&
    focused &&
    typeof focused.left === "number" &&
    typeof focused.top === "number" &&
    typeof focused.width === "number" &&
    typeof focused.height === "number"
  ) {
    bounds.left = focused.left + (focused.width - bounds.width) / 2;
    bounds.top = focused.top + (focused.height - bounds.height) / 2;
  }
  return roundWindowBounds(bounds);
}

const HORIZONTAL_MARGIN = 20;
const VERTICAL_MARGIN = 40;

function clampAndRound(value, minimum, maximum) {
  // Preserve the minimum even when the available area is too small.
  return Math.round(Math.max(minimum, Math.min(value, maximum)));
}

function fitDimension(size, available, minimum, margin) {
  const maximum = Number.isFinite(available)
    ? available - 2 * margin
    : Infinity;
  return clampAndRound(size, minimum, maximum);
}

// The popup must measure wrapped text at the same width the background applies.
export function fitSeparateWindowWidth(width, availWidth) {
  return fitDimension(width, availWidth, 360, HORIZONTAL_MARGIN);
}

export function fittedSeparateWindowBounds(win, measurement) {
  const { width, height, availWidth, availHeight, availLeft, availTop } =
    measurement;
  const bounds = {
    width: fitSeparateWindowWidth(width, availWidth),
    height: fitDimension(height, availHeight, 320, VERTICAL_MARGIN),
  };

  // Screen origins can be negative. Omit each coordinate whose range is unknown
  // so the browser preserves the current position on that axis.
  if (Number.isFinite(availLeft) && Number.isFinite(availWidth)) {
    bounds.left = clampAndRound(
      win.left,
      availLeft + HORIZONTAL_MARGIN,
      availLeft + availWidth - bounds.width - HORIZONTAL_MARGIN
    );
  }
  if (Number.isFinite(availTop) && Number.isFinite(availHeight)) {
    bounds.top = clampAndRound(
      win.top,
      availTop + VERTICAL_MARGIN,
      availTop + availHeight - bounds.height - VERTICAL_MARGIN
    );
  }
  return bounds;
}
