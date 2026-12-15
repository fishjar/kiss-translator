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
