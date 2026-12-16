import { KV_SETTING_KEY, KV_RULES_KEY, KV_WORDS_KEY } from "../config";
import {
  getSettingWithDefault,
  getRulesWithDefault,
  getWordsWithDefault,
  setSetting,
  setRules,
  setWords,
  putSync,
  storage,
} from "./storage";
import { forceSyncDataWithEncryptKey, syncSettingAndRules } from "./sync";
import { syncTerminology } from "./terminologySync";
import {
  TERMINOLOGY_SYNC_KEY,
  exportTerminologyDataset,
  applyTerminologyDataset,
} from "./terminologyStorage";

export const changeSyncEncryptKey = async ({
  oldEncryptKey,
  newEncryptKey,
}) => {
  // Validate all four datasets before applying any remote changes locally.
  const readOptions = {
    syncEncryptKey: oldEncryptKey,
    forceRemoteRead: true,
    persistMeta: false,
    applyRemote: false,
  };
  const synced = await syncSettingAndRules(readOptions);
  const terminology = await syncTerminology(readOptions);

  if (terminology?.isNew)
    await storage.withTransaction((transaction) =>
      applyTerminologyDataset(terminology.value, transaction)
    );
  if (synced.setting?.isNew) await setSetting(synced.setting.value);
  if (synced.rules?.isNew) await setRules(synced.rules.value);
  if (synced.words?.isNew) await setWords(synced.words.value);

  await forceSyncDataWithEncryptKey(
    KV_SETTING_KEY,
    await getSettingWithDefault(),
    newEncryptKey
  );
  await forceSyncDataWithEncryptKey(
    KV_RULES_KEY,
    await getRulesWithDefault(),
    newEncryptKey
  );
  await forceSyncDataWithEncryptKey(
    KV_WORDS_KEY,
    await getWordsWithDefault(),
    newEncryptKey
  );

  await forceSyncDataWithEncryptKey(
    TERMINOLOGY_SYNC_KEY,
    await exportTerminologyDataset(),
    newEncryptKey
  );

  // Keep the current destination and only switch keys after the last upload.
  await putSync(
    { syncEncryptKey: newEncryptKey },
    { preserveDestination: true }
  );
};
