jest.mock("mp4box", () => {
  throw new Error("MP4 parsing should only start with a media task");
});

test("loading the ASR session does not evaluate the MP4 parser", () => {
  const { AsrVideoSession } = require("./videoSession");
  expect(AsrVideoSession).toBeInstanceOf(Function);
});
