jest.mock("./offscreenDocument", () => ({
  ensureOffscreenDocument: jest.fn(),
}));

const idleMs = 10_000;
let oldLite;
let oldChrome;
let acquireExternalProviderHost;
let acquireProviderHost;
let providerHostBusy;
let ensureOffscreenDocument;
let closeDocument;

async function advanceTime(ms) {
  jest.advanceTimersByTime(ms);
  await Promise.resolve();
}

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  oldLite = process.env.REACT_APP_NO_LOCAL_AI;
  oldChrome = globalThis.chrome;
  process.env.REACT_APP_NO_LOCAL_AI = "true";
  closeDocument = jest.fn().mockResolvedValue(undefined);
  globalThis.chrome = {
    offscreen: { createDocument: jest.fn(), closeDocument },
  };
  ({
    acquireExternalProviderHost,
    acquireProviderHost,
    providerHostBusy,
  } = require("./hostLease"));
  ({ ensureOffscreenDocument } = require("./offscreenDocument"));
  ensureOffscreenDocument.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
  globalThis.chrome = oldChrome;
  if (oldLite === undefined) delete process.env.REACT_APP_NO_LOCAL_AI;
  else process.env.REACT_APP_NO_LOCAL_AI = oldLite;
});

test("shared host stays busy until every task releases its lease, including repeated cleanup", () => {
  const first = acquireProviderHost();
  const second = acquireProviderHost();
  first();
  first();
  expect(providerHostBusy()).toBe(true);
  second();
  expect(providerHostBusy()).toBe(false);
});

test("Lite waits for all leases to release and restarts the idle period on reuse", async () => {
  const first = acquireExternalProviderHost();
  const second = acquireExternalProviderHost();
  await first.ready;
  expect(ensureOffscreenDocument).toHaveBeenCalledTimes(1);
  first.release();
  await advanceTime(idleMs);
  expect(closeDocument).not.toHaveBeenCalled();

  second.release();
  await advanceTime(idleMs - 1);
  const reused = acquireExternalProviderHost();
  await reused.ready;
  await advanceTime(idleMs);
  expect(closeDocument).not.toHaveBeenCalled();
  reused.release();
  await advanceTime(idleMs);
  expect(closeDocument).toHaveBeenCalledTimes(1);
});

test("Lite starts the idle timer after creation settles if the request was cancelled during startup", async () => {
  let finishOpening;
  ensureOffscreenDocument.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOpening = resolve;
      })
  );
  const lease = acquireExternalProviderHost();
  lease.release();
  await advanceTime(idleMs);
  expect(closeDocument).not.toHaveBeenCalled();

  finishOpening();
  await lease.ready;
  await advanceTime(idleMs);
  expect(closeDocument).toHaveBeenCalledTimes(1);
});

test("a new Lite lease waits for an in-progress close before reopening the host", async () => {
  let finishClosing;
  closeDocument.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishClosing = resolve;
      })
  );
  const first = acquireExternalProviderHost();
  await first.ready;
  first.release();
  await advanceTime(idleMs);
  expect(closeDocument).toHaveBeenCalledTimes(1);

  const second = acquireExternalProviderHost();
  await advanceTime(0);
  expect(ensureOffscreenDocument).toHaveBeenCalledTimes(1);
  finishClosing();
  await second.ready;
  expect(ensureOffscreenDocument).toHaveBeenCalledTimes(2);
  second.release();
});
