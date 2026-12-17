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
import { DEFAULT_API_LIST, OPT_TRANS_OPENAI } from "../config";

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

describe("standalone placeholder lines in the default system prompt", () => {
  test("{{tone}} expands to the full tone instruction, not the bare value", async () => {
    const system = await systemMessage({ tone: "formal" });
    expect(system).toContain(
      "Note that the translation style must strictly conform to [formal]."
    );
    expect(system).not.toMatch(/\n\s*formal\s*$/);
  });

  test("empty standalone placeholder lines do not leave blank lines behind", async () => {
    const system = await systemMessage({ tone: "formal" });
    expect(system).not.toMatch(/\n\n\n/);
  });
});
