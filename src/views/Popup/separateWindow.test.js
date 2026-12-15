import { SEPARATE_WINDOW_CONTENT_WIDTH } from "../../config/app";
import { POPUP_STYLES } from "./styles";

describe("separate window content width", () => {
  test("uses full-width fluid layout inside the CSS panel", () => {
    expect(POPUP_STYLES).toMatch(
      /\.kt-popup-shell--window \.kt-popup-text-panel,\s*\.kt-popup-shell--window \.kt-popup-loading\s*\{[^}]*width:\s*100%;/
    );
  });

  test("keeps initial default width wide enough for comfortable reading", () => {
    expect(SEPARATE_WINDOW_CONTENT_WIDTH).toBeGreaterThanOrEqual(560);
  });
});
