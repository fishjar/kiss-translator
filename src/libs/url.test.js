import { isInBlacklist } from "./blacklist";
import { getDomainOptions } from "./url";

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
