import { GLOBLA_RULE } from "../config/rules";
import { checkRules } from "./ruleValidation";

test("keeps the first rule per trimmed pattern and skips invalid entries", () => {
  const input = [
    null,
    "invalid",
    {},
    { pattern: 42 },
    {
      pattern: " example.com ",
      selector: ".first",
      termsList: ["one", 2, "one", "two"],
    },
    { pattern: "example.com", selector: ".second" },
    { pattern: " * " },
  ];

  expect(checkRules(JSON.stringify(input))).toMatchObject([
    { pattern: "example.com", selector: ".first", termsList: ["one", "two"] },
    { pattern: "*" },
  ]);
});

test("preserves JSON syntax errors and rejects non-array data", () => {
  expect(() => checkRules("[")).toThrow(SyntaxError);
  expect(() => checkRules("{}")).toThrow("data error");
  expect(() => checkRules(null)).toThrow("data error");
});

test("preserves and normalizes image translation rule fields", () => {
  const rules = checkRules([
    {
      pattern: "gallery.example.com",
      imageTransOpen: "false",
      imageSelector: ".manga img",
      imageIgnoreSelector: ".ad img",
      imageMinWidth: "200",
      imageMinHeight: 150,
    },
    {
      pattern: "invalid.example.com",
      imageTransOpen: true,
      imageSelector: null,
      imageIgnoreSelector: 123,
      imageMinWidth: 0,
      imageMinHeight: "bad",
    },
    {
      pattern: "inherit.example.com",
      imageTransOpen: "*",
      imageMinWidth: "*",
      imageMinHeight: "*",
    },
    {
      pattern: "*",
    },
  ]);

  expect(rules).toMatchObject([
    {
      pattern: "gallery.example.com",
      imageTransOpen: "false",
      imageSelector: ".manga img",
      imageIgnoreSelector: ".ad img",
      imageMinWidth: 200,
      imageMinHeight: 150,
    },
    {
      pattern: "invalid.example.com",
      imageTransOpen: "*",
      imageSelector: "",
      imageIgnoreSelector: "",
      imageMinWidth: "*",
      imageMinHeight: "*",
    },
    {
      pattern: "inherit.example.com",
      imageTransOpen: "*",
      imageMinWidth: "*",
      imageMinHeight: "*",
    },
    {
      pattern: "*",
      imageTransOpen: GLOBLA_RULE.imageTransOpen,
      imageSelector: GLOBLA_RULE.imageSelector,
      imageIgnoreSelector: GLOBLA_RULE.imageIgnoreSelector,
      imageMinWidth: GLOBLA_RULE.imageMinWidth,
      imageMinHeight: GLOBLA_RULE.imageMinHeight,
    },
  ]);

  expect(
    checkRules([
      {
        pattern: "*",
        imageTransOpen: "*",
        imageMinWidth: "*",
        imageMinHeight: "*",
      },
    ])
  ).toMatchObject([
    {
      pattern: "*",
      imageTransOpen: GLOBLA_RULE.imageTransOpen,
      imageMinWidth: GLOBLA_RULE.imageMinWidth,
      imageMinHeight: GLOBLA_RULE.imageMinHeight,
    },
  ]);
});
