import { fetchGM, fetchPatcher, normalizeHttpTimeout } from "./request";

jest.mock("./storage", () => ({
  getSettingWithDefault: jest.fn(() => Promise.resolve({ httpTimeout: 1000 })),
}));

jest.mock("../config", () => ({
  CLIENT_EXTS: [],
  CLIENT_FIREFOX: "firefox",
  CLIENT_USERSCRIPT: "userscript",
  CLIENT_WEB: "web",
  DEFAULT_HTTP_TIMEOUT: 30,
  MSG_FETCH: "kiss_fetch",
}));

jest.mock("./log", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      kissLog: jest.fn(),
    }))()
  )
);

const loadRequestWithClient = (clientMock) => {
  jest.resetModules();
  jest.doMock("./client", () => clientMock);
  jest.doMock("./storage", () => ({
    getSettingWithDefault: jest.fn(() =>
      Promise.resolve({ httpTimeout: 1000 })
    ),
  }));
  jest.doMock("../config", () => ({
    CLIENT_EXTS: [],
    CLIENT_FIREFOX: "firefox",
    CLIENT_USERSCRIPT: "userscript",
    CLIENT_WEB: "web",
    DEFAULT_HTTP_TIMEOUT: 30,
    MSG_FETCH: "kiss_fetch",
  }));
  jest.doMock("./log", () =>
    jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
      (() => ({
        kissLog: jest.fn(),
      }))()
    )
  );
  return require("./request");
};

const waitFor = async (condition) => {
  for (let i = 0; i < 5 && !condition(); i += 1) {
    await Promise.resolve();
  }
  expect(condition()).toBe(true);
};

describe("normalizeHttpTimeout", () => {
  test("converts second-based timeout values to milliseconds", () => {
    expect(normalizeHttpTimeout(30)).toBe(30000);
    expect(normalizeHttpTimeout(600)).toBe(600000);
  });

  test("keeps legacy millisecond timeout values unchanged", () => {
    expect(normalizeHttpTimeout(1000)).toBe(1000);
  });

  test("falls back to the default timeout in seconds", () => {
    expect(normalizeHttpTimeout()).toBe(30000);
    expect(normalizeHttpTimeout(0)).toBe(30000);
  });
});

describe("fetchPatcher", () => {
  afterEach(() => {
    delete window.KISS_GM;
    delete global.GM;
    jest.restoreAllMocks();
  });

  test.each([
    ["GM", 204],
    ["KISS_GM", 204],
    ["GM", 205],
    ["KISS_GM", 304],
  ])("accepts an empty %s response for HTTP %i", async (api, status) => {
    const { fetchPatcher: gmFetch } = loadRequestWithClient({ isGm: true });
    // The Jest fetch polyfill accepts invalid bodies and doesn't expose .body.
    const ResponseImpl = global.Response;
    const construct = jest
      .spyOn(global, "Response")
      .mockImplementation((...args) => new ResponseImpl(...args));
    window[api] = {
      xmlHttpRequest: ({ onload }) => onload({ status, response: "" }),
    };
    const response = await gmFetch("https://dav.example.invalid", {
      method: "PUT",
    });
    expect(response.status).toBe(status);
    expect(construct).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ status })
    );
  });

  test("passes external abort signal to native fetch", async () => {
    const controller = new AbortController();
    global.fetch = jest.fn(() =>
      Promise.resolve(new Response("{}", { status: 200 }))
    );

    await fetchPatcher(
      "https://example.test",
      {},
      { signal: controller.signal }
    );

    expect(global.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  test("merged signal aborts when external signal aborts", async () => {
    const controller = new AbortController();
    let capturedSignal;
    global.fetch = jest.fn((_, init) => {
      capturedSignal = init.signal;
      return new Promise(() => {});
    });

    fetchPatcher("https://example.test", {}, { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    expect(capturedSignal.aborted).toBe(true);
  });

  test("uses KISS_GM xmlHttpRequest bridge without passing signal", async () => {
    const { fetchPatcher: gmFetchPatcher } = loadRequestWithClient({
      isExt: false,
      isGm: true,
    });
    const abort = jest.fn();
    let requestDetails;
    window.KISS_GM = {
      fetch: jest.fn(),
      xmlHttpRequest: jest.fn((details) => {
        requestDetails = details;
        return { abort };
      }),
    };
    const controller = new AbortController();

    const request = gmFetchPatcher(
      "https://example.test/data",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"ok":true}',
      },
      { signal: controller.signal }
    );
    await waitFor(() => window.KISS_GM.xmlHttpRequest.mock.calls.length === 1);

    expect(window.KISS_GM.fetch).not.toHaveBeenCalled();
    expect(window.KISS_GM.xmlHttpRequest).toHaveBeenCalledTimes(1);
    expect(requestDetails).toMatchObject({
      method: "POST",
      url: "https://example.test/data",
      headers: { "content-type": "application/json" },
      data: '{"ok":true}',
      anonymous: true,
      timeout: 1000,
    });
    expect(requestDetails.signal).toBeUndefined();

    requestDetails.onload({
      response: '{"done":true}',
      responseHeaders: "x-test: yes",
      status: 201,
      statusText: "Created",
    });

    const response = await request;
    await expect(response.text()).resolves.toBe('{"done":true}');
    expect(response.status).toBe(201);
    expect(response.statusText).toBe("Created");
    expect(response.headers.get("x-test")).toBe("yes");
  });

  test("aborts KISS_GM xmlHttpRequest when external signal aborts", async () => {
    const { fetchPatcher: gmFetchPatcher } = loadRequestWithClient({
      isExt: false,
      isGm: true,
    });
    const abort = jest.fn();
    window.KISS_GM = {
      fetch: jest.fn(),
      xmlHttpRequest: jest.fn(() => ({ abort })),
    };
    const controller = new AbortController();

    const request = gmFetchPatcher(
      "https://example.test/data",
      {},
      { signal: controller.signal }
    );
    await waitFor(() => window.KISS_GM.xmlHttpRequest.mock.calls.length === 1);
    controller.abort();

    await expect(request).rejects.toThrow("The operation was aborted.");
    expect(abort).toHaveBeenCalledTimes(1);
    expect(window.KISS_GM.fetch).not.toHaveBeenCalled();
  });
});

describe("fetchGM", () => {
  afterEach(() => {
    delete global.GM;
    jest.restoreAllMocks();
  });

  test("accepts GM response from callback this context", async () => {
    let requestDetails;
    global.GM = {
      xmlHttpRequest: jest.fn((details) => {
        requestDetails = details;
        return { abort: jest.fn() };
      }),
    };

    const request = fetchGM("https://example.test");
    requestDetails.onload.call({
      response: '{"ok":true}',
      responseHeaders: "content-type: application/json",
      status: 200,
      statusText: "OK",
    });

    await expect(request).resolves.toEqual({
      body: '{"ok":true}',
      headers: { "content-type": "application/json" },
      status: 200,
      statusText: "OK",
    });
  });

  test("keeps header values that contain colons and skips invalid names", async () => {
    let requestDetails;
    global.GM = {
      xmlHttpRequest: jest.fn((details) => {
        requestDetails = details;
        return { abort: jest.fn() };
      }),
    };

    const request = fetchGM("https://example.test");
    requestDetails.onload.call({
      response: "",
      responseHeaders: [
        "HTTP/1.1 200 OK",
        "location: https://example.test/a:b",
        "date: Tue, 17 Nov 2026 10:20:30 GMT",
        "content-type: text/plain",
        "muidb=ABC123; expires=Tue, 14-Dec-2027 01:39:32 GMT; path=/",
        "",
      ].join("\r\n"),
      status: 200,
      statusText: "OK",
    });

    const res = await request;
    expect(res.headers).toEqual({
      location: "https://example.test/a:b",
      date: "Tue, 17 Nov 2026 10:20:30 GMT",
      "content-type": "text/plain",
    });
    // A Set-Cookie continuation line must not become an invalid header name.
    expect(() => new Headers(res.headers)).not.toThrow();
  });
});
