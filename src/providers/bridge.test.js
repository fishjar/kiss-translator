import { browser } from "../libs/browser";
import { invokeProviderPort, PROVIDER_PORT } from "./bridge";

jest.mock("../libs/browser", () => ({
  browser: {
    runtime: {
      connect: jest.fn(),
    },
  },
}));

function makePort() {
  const listeners = { message: new Set(), disconnect: new Set() };
  return {
    onMessage: {
      addListener: (fn) => listeners.message.add(fn),
      removeListener: (fn) => listeners.message.delete(fn),
    },
    onDisconnect: {
      addListener: (fn) => listeners.disconnect.add(fn),
      removeListener: (fn) => listeners.disconnect.delete(fn),
    },
    postMessage: jest.fn(),
    disconnect: jest.fn(),
    emitMessage: (msg) => {
      for (const fn of [...listeners.message]) fn(msg);
    },
  };
}

test("invokeProviderPort preserves integer error status and omits non-integer status", async () => {
  const portWithStatus = makePort();
  browser.runtime.connect.mockReturnValueOnce(portWithStatus);
  const first = invokeProviderPort(
    PROVIDER_PORT,
    { serviceId: "asr" },
    "transcribe",
    {},
    { timeoutMs: 1000 }
  );
  await Promise.resolve();
  portWithStatus.emitMessage({
    type: "error",
    error: {
      code: "HTTP_ERROR",
      message: "upstream status: 429",
      status: 413,
    },
  });
  await expect(first.result).rejects.toMatchObject({
    code: "HTTP_ERROR",
    message: "upstream status: 429",
    status: 413,
  });

  const portWithoutStatus = makePort();
  browser.runtime.connect.mockReturnValueOnce(portWithoutStatus);
  const second = invokeProviderPort(
    PROVIDER_PORT,
    { serviceId: "asr" },
    "transcribe",
    {},
    { timeoutMs: 1000 }
  );
  await Promise.resolve();
  portWithoutStatus.emitMessage({
    type: "error",
    error: {
      code: "PROVIDER_ERROR",
      message: "plain error",
      status: "500",
    },
  });
  const err = await second.result.catch((error) => error);
  expect(err.code).toBe("PROVIDER_ERROR");
  expect(err).not.toHaveProperty("status");
});
