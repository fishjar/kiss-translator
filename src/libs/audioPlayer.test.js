import {
  createAudioSession,
  createWebAudioContext,
  dataUrlToArrayBuffer,
  sourceToArrayBuffer,
} from "./audioPlayer";

function createMockAudioContext({
  initialState = "running",
  duration = 5,
  decodeError = null,
} = {}) {
  const nodes = [];
  const ctx = {
    state: initialState,
    currentTime: 0,
    destination: { id: "dest" },
    resume: jest.fn(async () => {
      ctx.state = "running";
    }),
    close: jest.fn(async () => {
      ctx.state = "closed";
    }),
    decodeAudioData: jest.fn(async () => {
      if (decodeError) throw decodeError;
      return { duration };
    }),
    createBufferSource: jest.fn(() => {
      const node = {
        buffer: null,
        onended: null,
        connect: jest.fn(),
        disconnect: jest.fn(),
        start: jest.fn(),
        stop: jest.fn(() => {
          // 模拟真实 Web Audio：若调用方未先清空 onended，stop() 会触发 onended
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

describe("audioPlayer", () => {
  const originalAudioContext = globalThis.AudioContext;
  const originalAudio = globalThis.Audio;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    globalThis.AudioContext = originalAudioContext;
    globalThis.Audio = originalAudio;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  test("dataUrlToArrayBuffer decodes base64 and URL-encoded data URLs without fetch", () => {
    const base64Buf = dataUrlToArrayBuffer(
      `data:audio/wav;base64,${btoa("RIFF")}`
    );
    expect(Array.from(new Uint8Array(base64Buf))).toEqual([82, 73, 70, 70]);

    const textBuf = dataUrlToArrayBuffer("data:text/plain,AB%43");
    expect(Array.from(new Uint8Array(textBuf))).toEqual([65, 66, 67]);

    expect(() => dataUrlToArrayBuffer("not-a-data-url")).toThrow(
      "Invalid data URL"
    );
  });

  test("sourceToArrayBuffer supports ArrayBuffer, Uint8Array slice, Blob, and data URL", async () => {
    const raw = new Uint8Array([1, 2, 3, 4]);
    expect(
      Array.from(new Uint8Array(await sourceToArrayBuffer(raw.buffer)))
    ).toEqual([1, 2, 3, 4]);
    expect(
      Array.from(new Uint8Array(await sourceToArrayBuffer(raw.subarray(1, 3))))
    ).toEqual([2, 3]);

    const blob = new Blob([new Uint8Array([9, 8, 7])], { type: "audio/wav" });
    expect(Array.from(new Uint8Array(await sourceToArrayBuffer(blob)))).toEqual(
      [9, 8, 7]
    );

    const dataBuf = await sourceToArrayBuffer(
      `data:audio/mpeg;base64,${btoa("MP3")}`
    );
    expect(Array.from(new Uint8Array(dataBuf))).toEqual([77, 80, 51]);
  });

  test("plays via Web Audio API with resume, pause/resume offset, stop, and dispose", async () => {
    const mockCtx = createMockAudioContext({
      initialState: "suspended",
      duration: 10,
    });
    globalThis.AudioContext = jest.fn(() => mockCtx);
    const audioCtorSpy = jest.fn();
    globalThis.Audio = audioCtorSpy;
    const createUrlSpy = jest.fn(() => "blob:unused");
    URL.createObjectURL = createUrlSpy;

    const onEnded = jest.fn();
    const preUnlockedCtx = createWebAudioContext();
    const session = createAudioSession(
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/wav" }),
      { audioContext: preUnlockedCtx, onEnded }
    );

    await session.play();
    expect(mockCtx.decodeAudioData).toHaveBeenCalledTimes(1);
    expect(mockCtx.resume).toHaveBeenCalledTimes(1);
    expect(mockCtx.nodes).toHaveLength(1);
    expect(mockCtx.nodes[0].start).toHaveBeenCalledWith(0, 0);
    // 全程不触碰 HTMLAudioElement 与 blob: URL
    expect(audioCtorSpy).not.toHaveBeenCalled();
    expect(createUrlSpy).not.toHaveBeenCalled();

    // 播放 2.5 秒后暂停，不应误触发 onEnded
    mockCtx.currentTime = 2.5;
    session.pause();
    expect(mockCtx.nodes[0].stop).toHaveBeenCalledTimes(1);
    expect(onEnded).not.toHaveBeenCalled();

    // 再次播放应从 2.5 秒处续播，且复用已解码的 AudioBuffer
    mockCtx.currentTime = 6.0;
    await session.play();
    expect(mockCtx.decodeAudioData).toHaveBeenCalledTimes(1);
    expect(mockCtx.nodes).toHaveLength(2);
    expect(mockCtx.nodes[1].start).toHaveBeenCalledWith(0, 2.5);

    // 自然播放结束触发 onEnded，再次播放应从头开始
    mockCtx.nodes[1].onended();
    expect(onEnded).toHaveBeenCalledTimes(1);

    await session.play();
    expect(mockCtx.nodes[2].start).toHaveBeenCalledWith(0, 0);

    // 主动 stop 不应触发 onEnded
    session.stop();
    expect(onEnded).toHaveBeenCalledTimes(1);

    // dispose 关闭 AudioContext
    session.dispose();
    expect(mockCtx.close).toHaveBeenCalledTimes(1);
  });

  test("falls back to HTMLAudioElement when decodeAudioData fails and revokes object URL on dispose", async () => {
    const mockCtx = createMockAudioContext({
      decodeError: new Error("Unsupported codec"),
    });
    globalThis.AudioContext = jest.fn(() => mockCtx);

    const mockAudioInstance = {
      play: jest.fn(async () => {}),
      pause: jest.fn(),
      removeAttribute: jest.fn(),
      onended: null,
      onerror: null,
      currentTime: 0,
    };
    globalThis.Audio = jest.fn(() => mockAudioInstance);
    URL.createObjectURL = jest.fn(() => "blob:fallback-audio");
    URL.revokeObjectURL = jest.fn();

    const onEnded = jest.fn();
    const session = createAudioSession(
      new Blob([new Uint8Array([1, 2])], { type: "audio/ogg" }),
      { onEnded }
    );

    await session.play();
    expect(mockCtx.close).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(globalThis.Audio).toHaveBeenCalledWith("blob:fallback-audio");
    expect(mockAudioInstance.play).toHaveBeenCalledTimes(1);

    mockAudioInstance.onended();
    expect(onEnded).toHaveBeenCalledTimes(1);

    session.dispose();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fallback-audio");
  });

  test("does not start playback when paused while decodeAudioData or resume is pending", async () => {
    let resolveDecode;
    let resolveResume;
    const mockCtx = createMockAudioContext({ initialState: "suspended" });
    mockCtx.decodeAudioData = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveDecode = resolve;
        })
    );
    mockCtx.resume = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveResume = () => {
            mockCtx.state = "running";
            resolve();
          };
        })
    );
    globalThis.AudioContext = jest.fn(() => mockCtx);

    const session = createAudioSession(`data:audio/wav;base64,${btoa("RIFF")}`);

    // 首次解码期间点击暂停：解码完成后不得启动节点
    const firstPlay = session.play();
    await Promise.resolve();
    session.pause();
    resolveDecode({ duration: 3 });
    await firstPlay;
    expect(mockCtx.nodes).toHaveLength(0);

    // resume 期间点击暂停：resume 完成后不得启动节点
    const secondPlay = session.play();
    await Promise.resolve();
    session.pause();
    resolveResume();
    await secondPlay;
    expect(mockCtx.nodes).toHaveLength(0);

    // 再次点击播放：复用已解码缓冲并正常启动
    await session.play();
    expect(mockCtx.decodeAudioData).toHaveBeenCalledTimes(1);
    expect(mockCtx.nodes).toHaveLength(1);
    expect(mockCtx.nodes[0].start).toHaveBeenCalledWith(0, 0);

    session.dispose();
  });

  test("treats throwing AudioContext constructor as unavailable and falls back to HTMLAudioElement", async () => {
    globalThis.AudioContext = jest.fn(() => {
      throw new DOMException("Context limit reached", "NotSupportedError");
    });
    expect(createWebAudioContext()).toBeNull();

    const mockAudioInstance = {
      play: jest.fn(async () => {}),
      pause: jest.fn(),
      removeAttribute: jest.fn(),
      onended: null,
      onerror: null,
      currentTime: 0,
    };
    globalThis.Audio = jest.fn(() => mockAudioInstance);
    URL.createObjectURL = jest.fn(() => "blob:ctor-fallback");
    URL.revokeObjectURL = jest.fn();

    const session = createAudioSession(
      new Blob([new Uint8Array([1, 2])], { type: "audio/wav" })
    );
    await session.play();
    expect(globalThis.Audio).toHaveBeenCalledWith("blob:ctor-fallback");
    expect(mockAudioInstance.play).toHaveBeenCalledTimes(1);

    session.dispose();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:ctor-fallback");
  });

  test.each(["reject", "resolve"])(
    "ignores stale fallback audio.play() %s after pause and immediate replay",
    async (staleOutcome) => {
      globalThis.AudioContext = undefined;

      const pendingPlays = [];
      const mockAudioInstance = {
        play: jest.fn(
          () =>
            new Promise((resolve, reject) => {
              pendingPlays.push({ resolve, reject });
            })
        ),
        pause: jest.fn(),
        removeAttribute: jest.fn(),
        onended: null,
        onerror: null,
        currentTime: 0,
      };
      globalThis.Audio = jest.fn(() => mockAudioInstance);

      const settleStale = (entry) => {
        if (staleOutcome === "reject") {
          entry.reject(
            new DOMException("The play() request was interrupted", "AbortError")
          );
        } else {
          entry.resolve();
        }
      };

      const session = createAudioSession(
        `data:audio/mpeg;base64,${btoa("AUDIO")}`
      );

      // 1. 降级 play() 尚未完成时点击暂停，旧请求后续无论 reject 或 resolve 都不应抛错
      const p1 = session.play();
      await Promise.resolve();
      expect(pendingPlays).toHaveLength(1);
      session.pause();
      expect(mockAudioInstance.pause).toHaveBeenCalledTimes(1);
      settleStale(pendingPlays[0]);
      await expect(p1).resolves.toBeUndefined();
      // 非播放态下旧请求迟到 resolve 会兜底确保暂停，reject 则不再调用 pause
      const pauseCountAfterFirst = mockAudioInstance.pause.mock.calls.length;
      expect(pauseCountAfterFirst).toBe(staleOutcome === "resolve" ? 2 : 1);

      // 2. 暂停后立即重播：旧请求迟到 reject 或 resolve 均不得破坏新播放状态或误调用 pause()
      const p2 = session.play();
      session.pause();
      const pauseCountBeforeReplay = pauseCountAfterFirst + 1;
      expect(mockAudioInstance.pause).toHaveBeenCalledTimes(
        pauseCountBeforeReplay
      );
      const p3 = session.play();

      settleStale(pendingPlays[1]);
      await expect(p2).resolves.toBeUndefined();
      expect(mockAudioInstance.pause).toHaveBeenCalledTimes(
        pauseCountBeforeReplay
      );

      pendingPlays[2].resolve();
      await expect(p3).resolves.toBeUndefined();
      expect(mockAudioInstance.pause).toHaveBeenCalledTimes(
        pauseCountBeforeReplay
      );

      // 新播放仍处于 playing 态，下一次 pause() 必须正常生效
      session.pause();
      expect(mockAudioInstance.pause).toHaveBeenCalledTimes(
        pauseCountBeforeReplay + 1
      );

      session.dispose();
    }
  );
});
