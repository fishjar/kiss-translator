import { CATALOG } from "./catalog";
import { LocalModelManager } from "./localModelManager";
import { IN_PROGRESS, newRecord, type ModelListener } from "./modelRecord";
import { isExtensionContext, type Mirror, type ModelRecord } from "./types";
import { nextRpcId } from "../runtime/rpc";
import { runtimeHost, type RuntimeHostAdapter } from "../runtime/runtimeHostAdapter";

// Keep the existing UI exports. The runtime imports localModelManager directly
// so it never initializes the adapter that can create an in-page runtime.
export { LocalModelManager, LocalModelManager as ModelManager };
export { migrateRecord, type ModelListener } from "./modelRecord";

/**
 * 扩展 UI 侧的远程 ModelManager 代理：
 * 所有下载/暂停/取消/删除/导入均委托给 offscreen.html 中的唯一 LocalModelManager 执行，
 * 并通过 BroadcastChannel 实时同步状态与进度。
 */
export class RemoteModelManager {
  private records = new Map<string, ModelRecord>();
  private listeners = new Set<ModelListener>();
  private mirror: Mirror;
  private initPromise: Promise<void> | null = null;
  private readonly host: RuntimeHostAdapter;

  constructor(
    mirror: Mirror = "hf-mirror",
    host: RuntimeHostAdapter = runtimeHost
  ) {
    this.mirror = mirror;
    this.host = host;
    for (const m of CATALOG) {
      this.records.set(m.id, newRecord(m));
    }
    this.host.onModelBroadcast((id, rec) => {
      this.records.set(id, rec);
      for (const fn of this.listeners) {
        try {
          fn(id, rec);
        } catch {
          // 忽略监听器异常
        }
      }
    });
    // 宿主关闭时，将仍处于下载/排队/校验中的模型记录标记为中断错误，防止界面一直停留在进行中状态
    this.host.onServiceState((state) => {
      if (state.state === "unloaded" && state.sessionVersion === -1) {
        const reason = state.reason || "Offscreen 宿主已关闭";
        for (const [id, rec] of this.records.entries()) {
          if (IN_PROGRESS.has(rec.state)) {
            const nextRec: ModelRecord = {
              ...rec,
              state: "error",
              error: `HOST_CLOSED: ${reason}`,
            };
            this.records.set(id, nextRec);
            for (const fn of this.listeners) {
              try {
                fn(id, nextRec);
              } catch {
                // 忽略异常
              }
            }
          }
        }
      }
    });
  }

  init(): Promise<void> {
    this.initPromise ??= this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    const res = await this.host.request<
      Record<string, never>,
      { records: ModelRecord[]; mirror: Mirror }
    >({
      id: nextRpcId("model"),
      service: "model",
      method: "init",
      payload: {},
    });
    if (res.mirror) this.mirror = res.mirror;
    for (const rec of res.records ?? []) {
      this.records.set(rec.manifest.id, rec);
      for (const fn of this.listeners) {
        try {
          fn(rec.manifest.id, rec);
        } catch {
          // 忽略异常
        }
      }
    }
  }

  setMirror(mirror: Mirror): void {
    this.mirror = mirror;
    void this.host
      .request({
        id: nextRpcId("model"),
        service: "model",
        method: "setMirror",
        payload: { mirror },
      })
      .catch(() => undefined);
  }

  getMirror(): Mirror {
    return this.mirror;
  }

  subscribe(fn: ModelListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  list(): ModelRecord[] {
    return [...this.records.values()];
  }

  get(id: string): ModelRecord | undefined {
    return this.records.get(id);
  }

  async download(id: string): Promise<void> {
    const res = await this.host.request<
      { id: string },
      { started?: boolean; record?: ModelRecord }
    >({
      id: nextRpcId("model"),
      service: "model",
      method: "download",
      payload: { id },
    });
    if (res?.record) {
      this.records.set(id, res.record);
      for (const fn of this.listeners) {
        try {
          fn(id, res.record);
        } catch {
          // 忽略监听器异常
        }
      }
    }
  }

  async pause(id: string): Promise<void> {
    const res = await this.host.request<{ id: string }, { record?: ModelRecord }>({
      id: nextRpcId("model"),
      service: "model",
      method: "pause",
      payload: { id },
    });
    if (res?.record) this.records.set(id, res.record);
  }

  async cancel(id: string): Promise<void> {
    const res = await this.host.request<{ id: string }, { record?: ModelRecord }>({
      id: nextRpcId("model"),
      service: "model",
      method: "cancel",
      payload: { id },
    });
    if (res?.record) this.records.set(id, res.record);
  }

  async remove(id: string): Promise<void> {
    const res = await this.host.request<{ id: string }, { record?: ModelRecord }>({
      id: nextRpcId("model"),
      service: "model",
      method: "remove",
      payload: { id },
    });
    if (res?.record) this.records.set(id, res.record);
  }

  async importFiles(
    id: string,
    files: { name: string; file: File }[]
  ): Promise<number> {
    const taskId = nextRpcId("import-task");
    const waitTask = this.host.waitForImportTask(taskId, id);
    // 防止启动 RPC 报错时 waitTask 产生未捕获拒绝
    void waitTask.catch(() => undefined);

    try {
      const res = await this.host.request<
        { id: string; files: { name: string; file: File }[]; taskId: string },
        {
          started?: boolean;
          taskId?: string;
          imported?: number;
          record?: ModelRecord;
        }
      >({
        id: nextRpcId("model"),
        service: "model",
        method: "importFiles",
        payload: { id, files, taskId },
      });
      if (res?.record) {
        this.records.set(id, res.record);
        for (const fn of this.listeners) {
          try {
            fn(id, res.record);
          } catch {
            // 忽略监听器异常
          }
        }
      }
      if (typeof res?.imported === "number") {
        this.host.cancelImportWaiter(taskId);
        return res.imported;
      }
      const taskRes = await waitTask;
      if (taskRes.record) {
        this.records.set(id, taskRes.record);
        for (const fn of this.listeners) {
          try {
            fn(id, taskRes.record);
          } catch {
            // 忽略监听器异常
          }
        }
      }
      return taskRes.imported ?? 0;
    } catch (err) {
      this.host.cancelImportWaiter(taskId);
      const cur = this.records.get(id);
      if (cur && IN_PROGRESS.has(cur.state)) {
        const nextRec: ModelRecord = {
          ...cur,
          state: "error",
          error: err instanceof Error ? err.message : String(err),
        };
        this.records.set(id, nextRec);
        for (const fn of this.listeners) {
          try {
            fn(id, nextRec);
          } catch {
            // 忽略异常
          }
        }
      }
      throw err;
    }
  }

  async storageStats(): Promise<{ usage: number; quota: number }> {
    return this.host.request<Record<string, never>, { usage: number; quota: number }>({
      id: nextRpcId("model"),
      service: "model",
      method: "storageStats",
      payload: {},
    });
  }
}

// 全应用共享的单例：扩展模式下自动通过 runtimeHost 连接 offscreen.html 的 ModelManager。
export const sharedModelManager: LocalModelManager | RemoteModelManager =
  isExtensionContext
    ? new RemoteModelManager("hf-mirror")
    : new LocalModelManager("hf-mirror");
