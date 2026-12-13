import { act } from "react";
import { createRoot } from "react-dom/client";
import { useAudio } from "./Audio";
import { fetchData } from "../libs/fetch";

jest.mock("../libs/fetch", () => ({
  fetchData: jest.fn(),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function createMockAudioContext() {
  const nodes = [];
  const ctx = {
    state: "running",
    currentTime: 0,
    destination: {},
    resume: jest.fn(async () => {}),
    close: jest.fn(async () => {
      ctx.state = "closed";
    }),
    decodeAudioData: jest.fn(async () => ({ duration: 4 })),
    createBufferSource: jest.fn(() => {
      const node = {
        buffer: null,
        onended: null,
        connect: jest.fn(),
        disconnect: jest.fn(),
        start: jest.fn(),
        stop: jest.fn(() => {
          node.onended?.();
        }),
      };
      nodes.push(node);
      return node;
    }),
    nodes,
  };
  return ctx;
}

describe("useAudio", () => {
  const originalAudioContext = globalThis.AudioContext;

  afterEach(() => {
    globalThis.AudioContext = originalAudioContext;
    document.body.innerHTML = "";
  });

  test("fetches data URL, lazily creates AudioContext on play, supports pause and cleanup", async () => {
    const mockCtx = createMockAudioContext();
    const audioCtxCtor = jest.fn(() => mockCtx);
    globalThis.AudioContext = audioCtxCtor;
    fetchData.mockResolvedValue(`data:audio/mpeg;base64,${btoa("AUDIO")}`);

    let latestState;
    function Harness({ src }) {
      latestState = useAudio(src);
      return null;
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<Harness src="https://example.com/word.mp3" />);
    });

    expect(fetchData).toHaveBeenCalledWith(
      "https://example.com/word.mp3",
      {},
      { expect: "audio" }
    );
    expect(latestState.ready).toBe(true);
    expect(latestState.playing).toBe(false);
    expect(latestState.error).toBeNull();
    // 挂载加载阶段不得提前创建 AudioContext，避免触发自动播放告警
    expect(audioCtxCtor).not.toHaveBeenCalled();

    await act(async () => {
      await latestState.onPlay();
    });
    expect(audioCtxCtor).toHaveBeenCalledTimes(1);
    expect(latestState.playing).toBe(true);
    expect(mockCtx.nodes).toHaveLength(1);

    act(() => {
      mockCtx.currentTime = 1.2;
      latestState.onPause();
    });
    expect(latestState.playing).toBe(false);

    await act(async () => {
      await latestState.onPlay();
    });
    expect(latestState.playing).toBe(true);
    expect(mockCtx.nodes[1].start).toHaveBeenCalledWith(0, 1.2);

    act(() => {
      mockCtx.nodes[1].onended();
    });
    expect(latestState.playing).toBe(false);

    act(() => {
      root.unmount();
    });
    expect(mockCtx.close).toHaveBeenCalledTimes(1);
  });

  test("sets error state when fetching audio fails", async () => {
    fetchData.mockRejectedValue(new Error("Network error"));

    let latestState;
    function Harness({ src }) {
      latestState = useAudio(src);
      return null;
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<Harness src="https://example.com/fail.mp3" />);
    });

    expect(latestState.ready).toBe(false);
    expect(latestState.error).toBeInstanceOf(Error);
    expect(latestState.error.message).toBe("Network error");

    act(() => {
      root.unmount();
    });
  });
});
