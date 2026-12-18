import {
  STOKEY_RULES,
  STOKEY_SETTING,
  STOKEY_SYNC,
  STOKEY_WORDS,
} from "../../config";
import { isGm } from "../../libs/client";
import { adaptScript } from "../../libs/gm";
import { logger } from "../../libs/log";
import { runDataMigration } from "../../libs/storage";
import { refreshStorageKeys } from "../../libs/storageRefresh";
import {
  trySyncRules,
  trySyncSetting,
  trySyncWords,
  trySyncTerminology,
} from "../../libs/sync";
import { TERMINOLOGY_INDEX } from "../../config/storage";
import { sleep } from "../../libs/utils";
import { normalizeOptionsPath } from "./paths";

export const OPTIONS_SYNC_KEYS = [
  STOKEY_SETTING,
  STOKEY_RULES,
  STOKEY_WORDS,
  TERMINOLOGY_INDEX,
];

export function getRequiredOptionsSyncKeys(path) {
  const pathname = normalizeOptionsPath(path);
  if (pathname === "/sync") return OPTIONS_SYNC_KEYS;
  if (pathname === "/terms" || pathname.startsWith("/terms/")) {
    return [STOKEY_SETTING, TERMINOLOGY_INDEX];
  }
  if (
    pathname === "/" ||
    pathname === "/rules" ||
    pathname.startsWith("/rules/")
  ) {
    return [STOKEY_SETTING, STOKEY_RULES];
  }
  if (pathname === "/words" || pathname.startsWith("/words/")) {
    return [STOKEY_SETTING, STOKEY_WORDS];
  }
  return [STOKEY_SETTING];
}

async function prepareGmBridge() {
  for (let attempt = 0; attempt <= 8; attempt += 1) {
    if (
      window.APP_INFO &&
      window.APP_INFO.name === process.env.REACT_APP_NAME
    ) {
      const { version, eventName } = window.APP_INFO;
      const installed = version?.split(".");
      const bundled = process.env.REACT_APP_VERSION?.split(".");
      if (
        !installed ||
        !bundled ||
        installed[0] !== bundled[0] ||
        installed[1] !== bundled[1]
      ) {
        throw new Error(
          `\u672c\u5730\u811a\u672c\u7248\u672c(v${version})\u4e0e\u8bbe\u7f6e\u9875\u7248\u672c(v${process.env.REACT_APP_VERSION})\u4e0d\u517c\u5bb9\uff0c\u8bf7\u66f4\u65b0\u811a\u672c\u6216\u5237\u65b0\u8bbe\u7f6e\u9875\u3002\nThe version of the local script(v${version}) is not the latest version(v${process.env.REACT_APP_VERSION}).`
        );
      }

      if (eventName) adaptScript(eventName);
      return;
    }

    if (attempt < 8) await sleep(1000);
  }

  throw new Error(
    "\u8fde\u63a5\u6cb9\u7334\u811a\u672c\u8d85\u65f6\uff0c\u8bf7\u786e\u8ba4\u5df2\u5b89\u88c5\u5e76\u542f\u7528 KISS Translator \u811a\u672c\uff0c\u7136\u540e\u5237\u65b0\u8bbe\u7f6e\u9875\u3002\nTime out. Please confirm whether to install or enable KISS Translator GreaseMonkey script?"
  );
}

async function prepareLocalStorage() {
  if (isGm) await prepareGmBridge();
  // Finish legacy writes before mounting hooks or applying remote settings.
  if ((await runDataMigration()) === false) {
    throw new Error(
      "Unable to migrate local settings. Please reload this page."
    );
  }
}

async function syncAndRefresh(key, sync) {
  try {
    await sync();
  } catch (error) {
    logger.child("options").warn("sync options", error?.message || error, key);
  }

  // Failed network requests may still update sync metadata or local storage.
  await refreshStorageKeys([key, STOKEY_SYNC]);
}

export function createOptionsStartup() {
  const localReady = prepareLocalStorage();
  // Settings initialize the shared remote destination before other syncs start.
  let previous = localReady.then(() =>
    syncAndRefresh(STOKEY_SETTING, trySyncSetting)
  );
  const completed = { [STOKEY_SETTING]: previous };
  const remaining = [
    [STOKEY_RULES, trySyncRules],
    [STOKEY_WORDS, trySyncWords],
    [TERMINOLOGY_INDEX, trySyncTerminology],
  ];
  const required = getRequiredOptionsSyncKeys(window.location.hash);
  remaining.sort(
    ([left], [right]) =>
      Number(required.includes(right)) - Number(required.includes(left))
  );
  // Complete the entry page first without racing shared sync metadata writes.
  remaining.forEach(([key, sync]) => {
    previous = previous.then(() => syncAndRefresh(key, sync));
    completed[key] = previous;
  });
  return { localReady, completed };
}
