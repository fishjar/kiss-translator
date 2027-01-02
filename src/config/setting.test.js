// This suite covers base web defaults; extension defaults have their own suite.
const originalClient = process.env.REACT_APP_CLIENT;
process.env.REACT_APP_CLIENT = "web";
afterAll(() => {
  if (originalClient === undefined) delete process.env.REACT_APP_CLIENT;
  else process.env.REACT_APP_CLIENT = originalClient;
});

const {
  DEFAULT_INPUT_RULE,
  DEFAULT_MOUSE_HOVER_SETTING,
  DEFAULT_SETTING,
  DEFAULT_SUBTITLE_SETTING,
  DEFAULT_TRANBOX_SETTING,
  DEFAULT_IMAGE_TRANSLATE_SETTING,
} = require("./setting");
const { DEFAULT_API_LIST, OPT_TRANS_MICROSOFT } = require("./api");
const { GLOBAL_KEY } = require("./rules");

describe("translation box defaults", () => {
  test("translates language variants by default", () => {
    expect(DEFAULT_SETTING.translateVariants).toBe(true);
  });

  test("does not convert LaTeX in translations by default", () => {
    expect(DEFAULT_SETTING.parseLatex).toBe(false);
  });

  test("does not read the clipboard automatically by default", () => {
    expect(DEFAULT_SETTING.autoTranslateClipboard).toBe(false);
  });

  test("does not enhance selection translation with context by default", () => {
    expect(DEFAULT_TRANBOX_SETTING.contextAwareTranslate).toBe(false);
  });

  test("uses Microsoft for every default translation entry point", () => {
    expect(DEFAULT_INPUT_RULE.apiSlug).toBe(OPT_TRANS_MICROSOFT);
    expect(DEFAULT_TRANBOX_SETTING.apiSlugs).toEqual([OPT_TRANS_MICROSOFT]);
    expect(DEFAULT_SUBTITLE_SETTING.apiSlug).toBe(OPT_TRANS_MICROSOFT);
  });

  test("does not ignore any language by default", () => {
    expect(DEFAULT_TRANBOX_SETTING.skipLangs).toEqual([]);
    expect(DEFAULT_SETTING.skipLangs).toEqual([]);
    expect(DEFAULT_SETTING.autoTranslateLangs).toEqual([]);
  });

  test("does not remember the subtitle position by default", () => {
    expect(DEFAULT_SUBTITLE_SETTING.rememberPosition).toBe(false);
    expect(DEFAULT_SUBTITLE_SETTING.positionRatio).toBe(0.05);
  });

  test("follows the current page rule for hover bubbles by default", () => {
    expect(DEFAULT_MOUSE_HOVER_SETTING.apiSlug).toBe(GLOBAL_KEY);
  });

  test("includes every current API without legacy deletion markers", () => {
    expect(DEFAULT_SETTING.transApis).toBe(DEFAULT_API_LIST);
    expect(DEFAULT_SETTING).not.toHaveProperty("deletedTransApiSlugs");
  });

  test("configures default image translation setting properly", () => {
    expect(DEFAULT_SETTING.imageTranslateSetting).toBe(
      DEFAULT_IMAGE_TRANSLATE_SETTING
    );
    expect(DEFAULT_IMAGE_TRANSLATE_SETTING.apiSlug).toBe(OPT_TRANS_MICROSOFT);
    expect(DEFAULT_IMAGE_TRANSLATE_SETTING.layoutApiSlug).toBe("");
    expect(DEFAULT_IMAGE_TRANSLATE_SETTING.recognitionService).toEqual({
      apiSlug: "LocalAI-OCR",
      capability: "recognizeText",
    });
  });

  test("ships lucide icons and soft KISS Blue by default", () => {
    expect(DEFAULT_SETTING.iconStyle).toBe("lucide");
    expect(DEFAULT_SETTING.iconColor).toBe("#66b1e4");
  });
});
