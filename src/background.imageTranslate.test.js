import fs from "fs";
import path from "path";
import vm from "vm";
import * as messages from "./config/msg";

const { MSG_IMAGE_TRANSLATE_PROGRESS } = messages;

const background = fs.readFileSync(
  path.join(__dirname, "background.js"),
  "utf8"
);
const handlerSource = background.slice(
  background.indexOf("[MSG_IMAGE_TRANSLATE_EXECUTE]:"),
  background.indexOf("[MSG_IMAGE_TRANSLATE_CANCEL]:")
);

test("registers image-only translation and keeps screenshot translation in the full submenu", async () => {
  const menuItems = new Map();
  const browser = {
    contextMenus: {
      create: (item) => menuItems.set(item.id, item),
      removeAll: async () => menuItems.clear(),
    },
    i18n: { getMessage: (key) => key },
  };
  const start = background.indexOf("async function addContextMenus(");
  const context = vm.createContext({ browser, ...messages });
  vm.runInContext(
    background.slice(start, background.indexOf("\n/**", start)),
    context
  );
  const imageId = messages.CMD_TRANSLATE_IMAGE;
  const screenshotId = messages.CMD_IMAGE_SCREENSHOT;
  const areaSelectId = messages.CMD_AREA_SELECT_TRANSLATE;

  await context.addContextMenus(1);
  expect(menuItems.get(imageId).contexts).toEqual(["image"]);
  expect(menuItems.get(imageId)).not.toHaveProperty("parentId");
  expect(menuItems.has(screenshotId)).toBe(false);
  expect(menuItems.has(areaSelectId)).toBe(false);

  await context.addContextMenus(2);
  const image = menuItems.get(imageId);
  const screenshot = menuItems.get(screenshotId);
  const areaSelect = menuItems.get(areaSelectId);
  const parent = menuItems.get(image.parentId);
  expect(image.contexts).toEqual(["image"]);
  expect(screenshot.parentId).toBe(parent.id);
  expect(screenshot.contexts).toEqual(parent.contexts);
  expect(areaSelect.parentId).toBe(parent.id);
  expect(areaSelect.contexts).toEqual(parent.contexts);
  expect(screenshot.contexts).toEqual(
    expect.arrayContaining([
      "page",
      "selection",
      "frame",
      "link",
      "editable",
      "image",
      "video",
      "audio",
    ])
  );

  await context.addContextMenus(0);
  expect(menuItems.size).toBe(0);
});

test("routes image translation to the clicked frame and screenshots to the same tab's top frame", () => {
  const sendTabMsg = jest.fn();
  const sendTopFrameMsg = jest.fn();
  const addListener = jest.fn();
  const browser = { contextMenus: { onClicked: { addListener } } };
  const context = vm.createContext({
    browser,
    sendTabMsg,
    sendTopFrameMsg,
    ...messages,
  });
  const start = background.indexOf("browser?.contextMenus?.onClicked");
  vm.runInContext(
    background.slice(start, background.indexOf("\n/**", start)),
    context
  );
  const [onClicked] = addListener.mock.calls[0];
  const tab = { id: 7 };
  const srcUrl = "https://example.test/image.png";

  onClicked(
    { menuItemId: messages.CMD_TRANSLATE_IMAGE, frameId: 3, srcUrl },
    tab
  );
  expect(sendTabMsg).toHaveBeenCalledWith(
    messages.MSG_TRANSLATE_IMAGE,
    { srcUrl },
    { frameId: 3 },
    tab.id
  );
  onClicked({ menuItemId: messages.CMD_IMAGE_SCREENSHOT, frameId: 3 }, tab);
  expect(sendTopFrameMsg).toHaveBeenCalledWith(
    messages.MSG_IMAGE_SCREENSHOT,
    {},
    tab.id
  );
  onClicked(
    { menuItemId: messages.CMD_AREA_SELECT_TRANSLATE, frameId: 3 },
    tab
  );
  expect(sendTopFrameMsg).toHaveBeenCalledWith(
    messages.MSG_AREA_SELECT_TRANSLATE,
    {},
    tab.id
  );
});

test("routes area select command to the active tab's top frame", () => {
  const sendTabMsg = jest.fn();
  const sendTopFrameMsg = jest.fn();
  const openOptionsPage = jest.fn();
  const addListener = jest.fn();
  const browser = { commands: { onCommand: { addListener } } };
  const context = vm.createContext({
    browser,
    sendTabMsg,
    sendTopFrameMsg,
    openOptionsPage,
    messageHandlers: {},
    ...messages,
  });
  const start = background.indexOf("browser.commands?.onCommand");
  vm.runInContext(
    background.slice(start, background.indexOf("\n/**", start)),
    context
  );
  const [onCommand] = addListener.mock.calls[0];
  onCommand(messages.CMD_AREA_SELECT_TRANSLATE);
  expect(sendTopFrameMsg).toHaveBeenCalledWith(
    messages.MSG_AREA_SELECT_TRANSLATE
  );
  expect(sendTabMsg).not.toHaveBeenCalled();
});

test("image progress has increasing sequence numbers and stops after cancellation or completion", async () => {
  const activeImageTasks = new Map();
  const sendTabMsg = jest.fn();
  let report;
  let complete;
  const executeImagePipeline = jest.fn(({ onProgress }) => {
    report = onProgress;
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  const context = vm.createContext({
    MSG_IMAGE_TRANSLATE_EXECUTE: "execute",
    MSG_IMAGE_TRANSLATE_PROGRESS,
    activeImageTasks,
    sendTabMsg,
    executeImagePipeline,
    AbortController,
    Blob,
  });
  const execute = vm.runInContext(`({${handlerSource}}).execute`, context);
  const running = execute(
    { taskId: "first", imageBlob: new Blob(["image"]) },
    { tab: { id: 7 } }
  );
  report({ stage: "recognize", current: 0 });
  report({ stage: "recognize", current: 1 });
  expect(sendTabMsg).toHaveBeenCalledWith(
    "image_translate_progress",
    expect.objectContaining({ taskId: "first", sequence: 1 }),
    undefined,
    7
  );
  expect(sendTabMsg.mock.calls.map((call) => call[1].sequence)).toEqual([1, 2]);
  activeImageTasks.get("7:first").abort();
  report({ stage: "recognize", current: 2 });
  expect(sendTabMsg).toHaveBeenCalledTimes(2);
  complete({ items: [] });
  await running;
  const next = execute(
    { taskId: "second", imageBlob: new Blob(["image"]) },
    { tab: { id: 7 } }
  );
  report({ stage: "recognize", current: 0 });
  expect(sendTabMsg.mock.calls.at(-1)[1].sequence).toBe(1);
  complete({ items: [] });
  await next;
  report({ stage: "recognize", current: 1 });
  expect(sendTabMsg).toHaveBeenCalledTimes(3);
});

test.each([true, false])("screenshot API support %s", async (available) => {
  const captureVisibleTab = available
    ? jest.fn(async () => "data:image/png;base64,test")
    : undefined;
  const context = vm.createContext({
    browser: { tabs: { captureVisibleTab } },
    MSG_SCREENSHOT_SUPPORT: "support",
    MSG_CAPTURE_VISIBLE_TAB: "capture",
  });
  const source = background.slice(
    background.indexOf("[MSG_SCREENSHOT_SUPPORT]:"),
    background.indexOf("[MSG_IMAGE_TRANSLATE_EXECUTE]:")
  );
  const handlers = vm.runInContext(`({${source}})`, context);
  expect(handlers.support()).toEqual({ supported: available });
  if (available) expect(captureVisibleTab).not.toHaveBeenCalled();
  expect(await handlers.capture({}, {})).toEqual(
    available
      ? { dataUrl: "data:image/png;base64,test" }
      : { unsupported: true }
  );
});
