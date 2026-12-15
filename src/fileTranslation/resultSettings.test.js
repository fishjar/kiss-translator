import {
  canReuseImageRecognition,
  clearImageFallbackTranslations,
  fileTranslationKeyFor,
  imageRecognitionSettings,
} from "./resultSettings";

const scene = {
  fromLang: "auto",
  toLang: "zh-CN",
  recognitionService: { apiSlug: "vision", capability: "parseImage" },
  apiSlug: "text",
  promptSlug: "translate",
};
const vision = {
  apiSlug: "vision",
  recognitionSignature: "parser-v1",
  recognitionFeatures: { parseImage: { includesLayout: true } },
  vlmPromptSlug: "parse",
};
const text = { apiSlug: "text", translationSignature: "text-v1" };
const context = {
  services: [vision, text],
  prompts: [{ slug: "translate" }, { slug: "parse" }],
  visualSignatures: { image: "visual-terms" },
  terminologySignatures: { image: "text-terms" },
};
const file = { name: "page.png" };
const recognition = {
  file,
  ready: true,
  signature: imageRecognitionSettings(scene, context).signature,
};
const translationKey = fileTranslationKeyFor(scene, context);

test.each([
  ["fallback service", { apiSlug: "other" }, {}],
  ["translation prompt", { promptSlug: "other" }, {}],
  [
    "translation settings",
    {},
    { services: [vision, { ...text, translationSignature: "text-v2" }] },
  ],
  ["text glossary", {}, { terminologySignatures: { image: "edited" } }],
])("%s changes only invalidate fallback translations", (_, patch, updates) => {
  const next = { ...scene, ...patch };
  const snapshot = { ...context, ...updates };
  const { signature } = imageRecognitionSettings(next, snapshot);
  expect(canReuseImageRecognition(recognition, file, signature)).toBe(true);
  expect(fileTranslationKeyFor(next, snapshot)).not.toBe(translationKey);
});

test.each([{ toLang: "ja" }, { fromLang: "en" }, { termsList: ["new"] }])(
  "changing %j invalidates recognition and fallback translations",
  (patch) => {
    const next = { ...scene, ...patch };
    const { signature } = imageRecognitionSettings(next, context);
    expect(canReuseImageRecognition(recognition, file, signature)).toBe(false);
    expect(fileTranslationKeyFor(next, context)).not.toBe(translationKey);
  }
);

test("recognition tracks the effective visual prompt and ignores unused layout services", () => {
  const next = { ...scene, layoutApiSlug: "unused" };
  expect(imageRecognitionSettings(next, context).signature).toBe(
    recognition.signature
  );
  const edited = {
    ...context,
    prompts: [
      ...context.prompts.slice(0, 1),
      { slug: "parse", text: "edited" },
    ],
  };
  expect(imageRecognitionSettings(next, edited).signature).not.toBe(
    recognition.signature
  );
  expect(fileTranslationKeyFor(next, edited)).toBe(translationKey);
});

test("older hosts use the text glossary when no visual signature is available", () => {
  const legacy = { ...context, visualSignatures: undefined };
  const edited = { ...legacy, terminologySignatures: { image: "edited" } };
  expect(imageRecognitionSettings(scene, edited).signature).not.toBe(
    imageRecognitionSettings(scene, legacy).signature
  );
});

test("recognition must be complete and belong to the same file", () => {
  const { signature } = recognition;
  expect(
    canReuseImageRecognition({ ...recognition, ready: false }, file, signature)
  ).toBe(false);
  expect(canReuseImageRecognition(recognition, { ...file }, signature)).toBe(
    false
  );
});

test("clearing fallback results keeps direct translations, sources and selections", () => {
  const direct = {
    target: "直译",
    translated: true,
    translationFromImage: true,
  };
  const fallback = {
    source: "Original",
    enabled: false,
    target: "补译",
    translated: true,
    translationKey,
    error: "old error",
  };
  const [kept, cleared] = clearImageFallbackTranslations([direct, fallback]);
  expect(kept).toBe(direct);
  expect(cleared).toEqual({
    source: "Original",
    enabled: false,
    target: "",
    translated: false,
  });
});
