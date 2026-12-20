import { runPaddleOcrAsync } from "./paddleocrAsync";

test("runPaddleOcrAsync submits, polls, and extracts markdown text", async () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const calls = [];
  let deadlineSet = null;
  const ctx = {
    setDeadline: (ts) => {
      deadlineSet = ts;
    },
    assets: {
      get: () => ({
        size: bytes.byteLength,
        type: "image/png",
        arrayBuffer: async () => bytes.buffer,
      }),
    },
    http: {
      request: async (req) => {
        calls.push(req);
        if (calls.length === 1) {
          return {
            status: 200,
            body: JSON.stringify({ code: 0, data: { jobId: "job-123" } }),
          };
        }
        if (calls.length === 2) {
          return {
            status: 200,
            body: JSON.stringify({
              code: 0,
              data: {
                state: "done",
                resultUrl: {
                  jsonUrl: "https://paddleocr.example/result.jsonl",
                },
              },
            }),
          };
        }
        return {
          status: 200,
          body: JSON.stringify({
            result: {
              layoutParsingResults: [
                {
                  markdown: { text: "# Title\nHello OCR" },
                  prunedResult: { parsing_res_list: [] },
                },
              ],
            },
          }),
        };
      },
    },
  };

  const result = await runPaddleOcrAsync(
    "parseImage",
    {
      baseUrl: "https://paddleocr.example/api/v2/ocr/jobs",
      model: "PaddleOCR-VL-1.5",
    },
    { image: { assetId: "img-1", mimeType: "image/png" } },
    ctx
  );
  expect(calls).toHaveLength(3);
  expect(typeof deadlineSet).toBe("number");
  expect(deadlineSet).toBeGreaterThan(Date.now());
  expect(result.text).toBe("# Title\nHello OCR");
  expect(result.format).toBe("markdown");
});
