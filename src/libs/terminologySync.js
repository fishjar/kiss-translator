import {
  STOKEY_SYNC,
  TERMINOLOGY_INDEX,
  TERMINOLOGY_SYNC_KEY,
} from "../config/storage";
import { storage } from "./storage";
import { enqueueStorageSync } from "./storageState";
import { canSyncDataset } from "./syncScope";
import {
  exportTerminologyDataset,
  validateTerminologyDataset,
  applyTerminologyDataset,
} from "./terminologyStorage";

// Take a fresh snapshot for each queued request, including edits that arrived
// during an upload. A manual request must never share an automatic cancellation.
export function syncTerminology(syncData, options = {}) {
  return enqueueStorageSync(TERMINOLOGY_INDEX, async () => {
    const snapshot = await storage.withTransaction(async (transaction) => {
      const syncConfig = await transaction.getObj(STOKEY_SYNC);
      // Check the local preference before reading any potentially large bodies.
      if (
        !canSyncDataset(syncConfig, TERMINOLOGY_SYNC_KEY, options.automatic) ||
        !syncConfig?.syncKey ||
        !syncConfig.syncEncryptKey
      )
        return;
      return { value: await exportTerminologyDataset(transaction), syncConfig };
    });
    if (!snapshot) return;
    const response = await syncData(TERMINOLOGY_SYNC_KEY, snapshot.value, {
      ...options,
      syncConfig: snapshot.syncConfig,
      deferCommit: true,
    });
    if (!response) return;
    const dataset = validateTerminologyDataset(response.value);
    const accepted = await response.commit({
      applyValue: async (transaction) => {
        if (response.isNew) await applyTerminologyDataset(dataset, transaction);
      },
    });
    if (!accepted)
      throw new Error("Terminology changed during synchronization; sync again");
    await response.migrateLegacy();
    if (response.isNew)
      globalThis.window?.dispatchEvent(new Event("kiss-terminology-changed"));
    return { value: dataset, isNew: response.isNew };
  });
}
