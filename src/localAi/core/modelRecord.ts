import type { ModelManifest, ModelRecord, ModelState } from "./types";

export type ModelListener = (id: string, rec: ModelRecord) => void;

export const IN_PROGRESS: ReadonlySet<ModelState> = new Set([
  "queued",
  "downloading",
  "verifying",
]);

export function newRecord(manifest: ModelManifest): ModelRecord {
  const files: ModelRecord["files"] = {};
  for (const f of manifest.files) {
    files[f.path] = { state: "not-installed", downloaded: 0 };
  }
  return { manifest, state: "not-installed", files };
}

export function migrateRecord(
  manifest: ModelManifest,
  stored?: ModelRecord
): ModelRecord {
  const rec = newRecord(manifest);
  if (!stored) return rec;

  if (stored.manifest.dir === manifest.dir) {
    const oldFileMap = new Map(
      (stored.manifest.files ?? []).map((f) => [f.path, f])
    );
    for (const f of manifest.files) {
      const oldFs = stored.files?.[f.path];
      const oldSpec = oldFileMap.get(f.path);
      const sizeMatch = !oldSpec || oldSpec.size === f.size;
      const shaMatch = (!f.sha256 && !oldSpec?.sha256) || (!!f.sha256 && oldSpec?.sha256 === f.sha256);
      if (oldFs && sizeMatch && shaMatch) {
        rec.files[f.path] = { ...oldFs };
      }
    }
    rec.state = stored.state;
    rec.downloadedAt = stored.downloadedAt;
    rec.error = stored.error;
  }
  return rec;
}
