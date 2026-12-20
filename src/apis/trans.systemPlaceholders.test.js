jest.mock("../libs/msg", () => ({ sendBgMsg: jest.fn() }));
jest.mock("query-string", () => ({
  stringify: (obj) => new URLSearchParams(obj).toString(),
}));
jest.mock("../libs/fetch", () => ({
  fetchData: jest.fn(),
  fetchStream: jest.fn(),
}));
jest.mock("../libs/docInfo", () => ({
  getDocInfo: () => ({ title: "", description: "", summary: "" }),
}));
jest.mock("../libs/stream", () => ({
  parseStreamingSegments: jest.fn(),
  createStreamingJsonParser: jest.fn(),
  createStreamingSubtitleParser: jest.fn(),
  createRealtimeStreamParser: jest.fn(),
  detectStreamFormat: jest.fn(),
}));

import { genTransReq } from "./trans";
import {
  DEFAULT_API_LIST,
  OPT_TRANS_OPENAI,
  defaultNobatchPrompt,
} from "../config";

const api = {
  ...DEFAULT_API_LIST.find((a) => a.apiType === OPT_TRANS_OPENAI),
  url: "https://example.com/chat/completions",
  key: "test",
  useStream: false,
};

const systemMessage = async (extra) => {
  const [, init] = await genTransReq({
    ...api,
    useBatchFetch: true,
    batchProtocol: "json",
    texts: ["hello", "world"],
    from: "English",
    to: "Chinese",
    ...extra,
  });
  return JSON.parse(init.body).messages.find((m) => m.role === "system")
    .content;
};

describe("standalone placeholder lines in system prompts", () => {
  test("{{tone}} expands to the full tone instruction, not the bare value", async () => {
    const system = await systemMessage({ tone: "formal" });
    expect(system).toContain(
      "Note that the translation style must strictly conform to [formal]."
    );
    expect(system).not.toMatch(/\n\s*formal\s*$/);
  });

  test("a lone placeholder renders the same with or without a trailing newline", async () => {
    const bare = await systemMessage({
      systemPrompt: "{{tone}}",
      tone: "formal",
    });
    const withNewline = await systemMessage({
      systemPrompt: "{{tone}}\n",
      tone: "formal",
    });
    expect(bare).toBe(withNewline);
    expect(bare).toContain("strictly conform to [formal]");
  });

  test("empty standalone placeholder lines do not leave blank lines behind", async () => {
    const system = await systemMessage({ tone: "formal" });
    expect(system).not.toMatch(/\n\n\n/);
  });

  test.each([
    ["json", '[{"id":0,"text":"hello"},{"id":1,"text":"world"}]'],
    ["xml", '<root>\n  <t id="0">hello</t>\n  <t id="1">world</t>\n</root>'],
    ["line", "0 | hello\n1 | world"],
  ])(
    "{{segments}} is encoded for the %s batch protocol",
    async (batchProtocol, encoded) => {
      const system = await systemMessage({
        systemPrompt: "Segments:\n{{segments}}",
        batchProtocol,
      });
      expect(system).toContain(encoded);
    }
  );

  test.each([
    ["title", { title: "My Page" }, "Title: My Page"],
    ["description", { description: "About it" }, "Description: About it"],
    ["summary", { summary: "Short" }, "Summary: Short"],
    ["context", { context: "Nearby text" }, "Context: Nearby text"],
  ])(
    "standalone {{%s}} expands to its labelled block",
    async (key, docInfo, expected) => {
      const system = await systemMessage({
        systemPrompt: `Before\n{{${key}}}\nAfter`,
        docInfo,
      });
      expect(system).toBe(`Before\n${expected}\n\nAfter`);
    }
  );

  test("standalone {{glossary}} expands to the reference block", async () => {
    const system = await systemMessage({
      systemPrompt: "Before\n{{glossary}}\nAfter",
      glossary: { bank: "shore" },
    });
    expect(system).toBe(
      "Before\nReference the following translations:\nbank translates to shore\n\nAfter"
    );
  });

  test("inline placeholders are replaced by the bare trimmed value", async () => {
    const system = await systemMessage({
      systemPrompt: "Tone: {{tone}}; Title: {{title}}",
      tone: " formal ",
      docInfo: { title: " My Page " },
    });
    expect(system).toBe("Tone: formal; Title: My Page");
  });
});

describe("defaultNobatchPrompt", () => {
  const nobatch = (extra) =>
    systemMessage({
      useBatchFetch: false,
      nobatchPrompt: defaultNobatchPrompt,
      ...extra,
    });

  test("keeps the context fields and tone in one section", async () => {
    const system = await nobatch({
      tone: "formal",
      docInfo: {
        title: "My Page",
        description: "About it",
        summary: "Short",
        context: "Nearby text",
      },
    });
    expect(system).toContain(
      "# Context\nTitle: My Page\nDescription: About it\nSummary: Short\nContext: Nearby text\nTone: formal\n\n"
    );
  });

  test("renders the glossary once, without a duplicated header", async () => {
    const system = await nobatch({ glossary: { bank: "shore" } });
    expect(system).toContain(
      "\n\nReference the following translations:\nbank translates to shore"
    );
    expect(system).not.toContain("# Glossary");
    expect(system).not.toContain("- bank:");
  });

  test("omits the glossary block when there are no terms", async () => {
    const system = await nobatch({ aiTerms: "", glossary: {} });
    expect(system).not.toContain("Reference the following translations");
  });
});
