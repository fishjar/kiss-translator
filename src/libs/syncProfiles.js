import {
  DEFAULT_SYNC_CONNECTION,
  OPT_SYNCTYPE_S3,
  OPT_SYNCTYPE_WEBDAV,
} from "../config";

const stringOrEmpty = (value) => (typeof value === "string" ? value : "");

// Only these fields may cross the clipboard boundary. Legacy configurations
// can still contain hidden usernames or S3 fields from a different service.
export function getSyncProfile(syncType, source = {}) {
  const isS3 = syncType === OPT_SYNCTYPE_S3;
  return {
    syncType,
    syncUrl: stringOrEmpty(source.syncUrl),
    syncUser:
      isS3 || syncType === OPT_SYNCTYPE_WEBDAV
        ? stringOrEmpty(source.syncUser)
        : "",
    syncKey: stringOrEmpty(source.syncKey),
    syncEncryptKey: stringOrEmpty(source.syncEncryptKey),
    ...(isS3 && {
      s3Bucket: stringOrEmpty(source.s3Bucket),
      s3Region: stringOrEmpty(source.s3Region),
      s3Prefix: stringOrEmpty(source.s3Prefix),
      s3ForcePathStyle: Boolean(source.s3ForcePathStyle),
    }),
  };
}

export function selectSyncProfile(current, syncType, imported) {
  const activeType = current.syncType ?? DEFAULT_SYNC_CONNECTION.syncType;
  if (activeType === syncType && !imported) return {};

  // Keep the active profile at the original top level so Gist discovery and
  // passphrase changes have a single source of truth, including on upgrade.
  const inactiveProfiles = { ...current.inactiveProfiles };
  if (activeType !== syncType) {
    inactiveProfiles[activeType] = getSyncProfile(activeType, current);
  }
  const next = imported ?? inactiveProfiles[syncType];
  delete inactiveProfiles[syncType];
  return {
    ...DEFAULT_SYNC_CONNECTION,
    ...getSyncProfile(syncType, next),
    inactiveProfiles,
  };
}
