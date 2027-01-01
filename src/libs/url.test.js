import { isInBlacklist } from "./blacklist";
import { getDomainOptions, toSiteRulePattern } from "./url";

describe("file URL options", () => {
  test.each([
    ["plain name", "file:///C:/docs/article.txt"],
    ["spaces", "file:///C:/My%20Docs/my%20notes.html"],
    ["Chinese name", new URL("file:///home/user/文档/笔记.html").href],
    ["Cyrillic name", new URL("file:///home/user/Отчет 2026.html").href],
  ])("every option matches the page it came from: %s", (_, href) => {
    const options = getDomainOptions(href);

    expect(options).toHaveLength(4);
    options.forEach((option) => {
      expect([option, isInBlacklist(href, option)]).toEqual([option, true]);
    });
  });
});

describe("toSiteRulePattern", () => {
  test("omits non-matching wildcard scope on apex domains", () => {
    expect(getDomainOptions("https://example.com/page")).toEqual([
      "example.com",
    ]);
    expect(getDomainOptions("https://docs.example.com/page")).toEqual([
      "docs.example.com",
      "*.example.com",
    ]);
  });

  test.each([
    ["https://example.com/page", "example.com", "://example.com/"],
    ["https://sub.example.com/page", "*.example.com", "://*.example.com/"],
    ["http://localhost:3000/page", "localhost:3000", "://localhost:3000/"],
    ["http://localhost:3000/page", "localhost:*", "://localhost:*/"],
    ["http://[::1]:3000/page", "[::1]:3000", "://[::1]:3000/"],
    [
      "file:///C:/docs/my%20notes.html",
      "/C:/docs/my%20notes.html",
      "/C:/docs/my%20notes.html",
    ],
    ["https://example.com/page", "", ""],
  ])("formats %s (%s) as %s", (href, scope, expected) => {
    expect(toSiteRulePattern(href, scope)).toBe(expected);
  });
});
