import {
  compilePlaceholderConfig,
  resolvePlaceholderSettings,
} from "./placeholderConfig";

function getConfig(settings) {
  return compilePlaceholderConfig(resolvePlaceholderSettings(settings));
}

test.each([
  undefined,
  { placeholder: "", placetag: "", placetagFormat: "" },
  { placetag: [] },
  { placetag: ["", "a"] },
  { placetag: [42] },
])("uses the default delimiters and compact tag for %j", (settings) => {
  const config = getConfig(settings);
  expect(config).toMatchObject({
    startDelimiter: "{{",
    endDelimiter: "}}",
    tagName: "i",
    format: "compact",
    safeTag: "span",
  });
  expect("{{12}} {{x}} {{3}}".match(config.placeholderRegex)).toEqual([
    "{{12}}",
    "{{3}}",
  ]);
});

test.each([
  ["compact", "<A12>outer<a3>inner</a3></A12>"],
  ["attribute", "<A i=12>outer<a i=3>inner</a></A>"],
])(
  "matches legacy and string tags identically in %s format",
  (format, text) => {
    const settings = { placeholder: "[[ ]]", placetagFormat: format };
    const config = getConfig({ ...settings, placetag: ["a", "b"] });
    expect(config).toEqual(getConfig({ ...settings, placetag: "a" }));
    expect(
      text.replace(config.openRegex, "[$1]").replace(config.closeRegex, "[/]")
    ).toBe("[12]outer[3]inner[/][/]");
    expect("[[12]] [3] {{4}} [[abc]]".match(config.placeholderRegex)).toEqual([
      "[[12]]",
    ]);
  }
);
