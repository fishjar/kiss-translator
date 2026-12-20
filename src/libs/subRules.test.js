import { apiFetch } from "../apis";
import { setSubRules } from "./storage";
import { syncSubRules } from "./subRules";

jest.mock("../apis", () => ({ apiFetch: jest.fn() }));
jest.mock("./storage", () => ({ setSubRules: jest.fn() }));

const url = "https://example.com/rules.json";

test("filters global patterns and legacy hooks before caching subscriptions", async () => {
  apiFetch.mockResolvedValueOnce([
    { pattern: " * " },
    { pattern: "***" },
    {
      pattern: " *.example.com ",
      selector: ".first",
      injectJs: "legacy",
      transStartHook: "legacy",
      transEndHook: "legacy",
    },
    { pattern: "*.example.com", selector: ".second" },
  ]);

  const rules = await syncSubRules(url);

  expect(rules).toMatchObject([
    { pattern: "*.example.com", selector: ".first" },
  ]);
  expect(rules[0]).not.toHaveProperty("injectJs");
  expect(rules[0]).not.toHaveProperty("transStartHook");
  expect(rules[0]).not.toHaveProperty("transEndHook");
  expect(setSubRules).toHaveBeenCalledWith(url, rules);
});

test("leaves the cache intact when a subscription only contains global rules", async () => {
  apiFetch.mockResolvedValueOnce([{ pattern: "*" }]);

  await expect(syncSubRules(url)).resolves.toEqual([]);
  expect(setSubRules).not.toHaveBeenCalled();
});
