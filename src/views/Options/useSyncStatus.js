/**
 * @file useSyncStatus.js
 * @description 管理 WebDAV / S3 同步状态只读检查的生命周期、防竞态取消与本地元数据实时重算。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SYNC_DATA_KEYS } from "../../libs/syncScope";
import {
  evaluateSyncStatus,
  fetchRemoteSyncSnapshots,
  isInspectableSyncType,
  isInspectConfigComplete,
  sanitizeSyncInspectError,
} from "../../libs/syncStatus";

const AUTO_REFRESH_DEBOUNCE_MS = 300;

const CONNECTION_FIELDS = [
  "syncType",
  "syncUrl",
  "syncUser",
  "syncKey",
  "s3Bucket",
  "s3Region",
  "s3Prefix",
  "s3ForcePathStyle",
];

const pickConnectionSnapshot = (sync = {}) => ({
  syncType: sync.syncType ?? "",
  syncUrl: sync.syncUrl ?? "",
  syncUser: sync.syncUser ?? "",
  syncKey: sync.syncKey ?? "",
  s3Bucket: sync.s3Bucket ?? "",
  s3Region: sync.s3Region ?? "",
  s3Prefix: sync.s3Prefix ?? "",
  s3ForcePathStyle: Boolean(sync.s3ForcePathStyle),
});

const hasConnectionChanged = (prev, next) =>
  CONNECTION_FIELDS.some((field) => prev?.[field] !== next?.[field]);

const isAbortError = (error) => error?.name === "AbortError";

const normalizeSyncAt = (value) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;

const pickSyncAtBaseline = (syncMeta = {}, dataTypes = []) => {
  const baseline = {};
  for (const type of dataTypes) {
    const key = SYNC_DATA_KEYS[type];
    baseline[key] = normalizeSyncAt(syncMeta?.[key]?.syncAt);
  }
  return baseline;
};

/**
 * 同步状态只读检查 Hook。
 * 供 SyncSetting 将汇总条与单项状态无缝融合进「同步范围」卡片。
 */
export function useSyncStatus({
  sync,
  isSyncLoading = false,
  isStartupSyncing = false,
  selectedTypes = [],
  refreshTrigger = 0,
}) {
  const syncType = sync?.syncType;
  const inspectable = isInspectableSyncType(syncType);
  const configComplete = isInspectConfigComplete(sync);

  const [checking, setChecking] = useState(false);
  const [remoteSnapshot, setRemoteSnapshot] = useState(null);
  const [isConfigChanged, setIsConfigChanged] = useState(false);
  const [fatalError, setFatalError] = useState("");

  const mountedRef = useRef(true);
  const checkingRef = useRef(false);
  const abortControllerRef = useRef(null);
  const autoRefreshTimerRef = useRef(null);
  const requestSeqRef = useRef(0);
  const prevConnectionRef = useRef(null);
  const initialCheckedRef = useRef(false);
  const lastRefreshTriggerRef = useRef(refreshTrigger);
  const latestSyncRef = useRef(sync);
  const latestSelectedTypesRef = useRef(selectedTypes);

  latestSyncRef.current = sync;
  latestSelectedTypesRef.current = selectedTypes;

  const clearAutoRefreshTimer = useCallback(() => {
    if (autoRefreshTimerRef.current !== null) {
      clearTimeout(autoRefreshTimerRef.current);
      autoRefreshTimerRef.current = null;
    }
  }, []);

  const cancelInFlight = useCallback(() => {
    clearAutoRefreshTimer();
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    checkingRef.current = false;
  }, [clearAutoRefreshTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelInFlight();
    };
  }, [cancelInFlight]);

  const runCheck = useCallback(
    async ({ force = false } = {}) => {
      const currentSync = latestSyncRef.current;
      const currentTypes = latestSelectedTypesRef.current;
      if (
        !currentSync ||
        !isInspectableSyncType(currentSync.syncType) ||
        !isInspectConfigComplete(currentSync) ||
        currentTypes.length === 0 ||
        (!force && checkingRef.current)
      ) {
        return;
      }

      cancelInFlight();
      const requestSeq = requestSeqRef.current;
      const controller = new AbortController();
      // 在请求发出前记录本地 syncAt 基线，确保请求在途期间发生的后台同步也能被捕获。
      const baselineSyncAtByKey = pickSyncAtBaseline(
        currentSync.syncMeta,
        currentTypes
      );
      abortControllerRef.current = controller;
      checkingRef.current = true;

      setChecking(true);
      setFatalError("");
      setIsConfigChanged(false);

      try {
        const snapshot = await fetchRemoteSyncSnapshots(currentSync, {
          dataTypes: currentTypes,
          signal: controller.signal,
        });
        if (!mountedRef.current || requestSeq !== requestSeqRef.current) return;
        setRemoteSnapshot({
          ...snapshot,
          checkedTypes: [...currentTypes],
          baselineSyncAtByKey,
        });
      } catch (error) {
        if (
          !mountedRef.current ||
          requestSeq !== requestSeqRef.current ||
          isAbortError(error)
        ) {
          return;
        }
        setRemoteSnapshot(null);
        setFatalError(sanitizeSyncInspectError(error, currentSync));
      } finally {
        if (mountedRef.current && requestSeq === requestSeqRef.current) {
          abortControllerRef.current = null;
          checkingRef.current = false;
          setChecking(false);
        }
      }
    },
    [cancelInFlight]
  );

  const syncUrl = sync?.syncUrl ?? "";
  const syncUser = sync?.syncUser ?? "";
  const syncKey = sync?.syncKey ?? "";
  const s3Bucket = sync?.s3Bucket ?? "";
  const s3Region = sync?.s3Region ?? "";
  const s3Prefix = sync?.s3Prefix ?? "";
  const s3ForcePathStyle = Boolean(sync?.s3ForcePathStyle);

  // 连接字段变更监听：仅在内存中逐字段比对，避免拼接或持久化包含密钥的指纹字符串。
  useEffect(() => {
    if (isSyncLoading || !sync) return;

    const currentConnection = pickConnectionSnapshot({
      syncType,
      syncUrl,
      syncUser,
      syncKey,
      s3Bucket,
      s3Region,
      s3Prefix,
      s3ForcePathStyle,
    });

    if (!prevConnectionRef.current) {
      prevConnectionRef.current = currentConnection;
      return;
    }

    if (hasConnectionChanged(prevConnectionRef.current, currentConnection)) {
      const hadActivity = Boolean(
        remoteSnapshot || fatalError || checkingRef.current
      );
      prevConnectionRef.current = currentConnection;
      cancelInFlight();
      setChecking(false);
      setRemoteSnapshot(null);
      setFatalError("");
      // 切换到其他受支持且配置完整的服务时也重置旧结果，避免冒充新目标的状态。
      setIsConfigChanged(hadActivity);
    }
  }, [
    isSyncLoading,
    sync,
    syncType,
    syncUrl,
    syncUser,
    syncKey,
    s3Bucket,
    s3Region,
    s3Prefix,
    s3ForcePathStyle,
    remoteSnapshot,
    fatalError,
    cancelInFlight,
  ]);

  // 首次进入页面且水合、Options 启动同步均结束后，结算一次自动检查机会。
  // 即使初始配置不完整或处于 Worker/Gist，也标记已结算，避免用户之后输入首字符时误发请求。
  useEffect(() => {
    if (isSyncLoading || isStartupSyncing || initialCheckedRef.current) {
      return;
    }
    initialCheckedRef.current = true;
    if (!inspectable || !configComplete || selectedTypes.length === 0) {
      return;
    }
    void runCheck();
  }, [
    isSyncLoading,
    isStartupSyncing,
    inspectable,
    configComplete,
    selectedTypes.length,
    runCheck,
  ]);

  // “立即同步”或“修改同步加密口令”成功后强制刷新状态，避免被在途旧检查吞掉。
  useEffect(() => {
    if (refreshTrigger === lastRefreshTriggerRef.current) return;
    lastRefreshTriggerRef.current = refreshTrigger;
    if (
      refreshTrigger > 0 &&
      !isSyncLoading &&
      inspectable &&
      configComplete &&
      selectedTypes.length > 0
    ) {
      void runCheck({ force: true });
    }
  }, [
    refreshTrigger,
    isSyncLoading,
    inspectable,
    configComplete,
    selectedTypes.length,
    runCheck,
  ]);

  const checkedSelectedTypes = useMemo(() => {
    if (!remoteSnapshot) return [];
    const remoteByKey = remoteSnapshot.remoteByKey || {};
    return selectedTypes.filter((type) =>
      Object.prototype.hasOwnProperty.call(remoteByKey, SYNC_DATA_KEYS[type])
    );
  }, [remoteSnapshot, selectedTypes]);

  // 若用户在检查后新增勾选了尚未读取过云端的数据集，保留已有项并提示需重新检查。
  const missingCheckedTypes = useMemo(
    () =>
      Boolean(remoteSnapshot) &&
      checkedSelectedTypes.length < selectedTypes.length,
    [remoteSnapshot, checkedSelectedTypes.length, selectedTypes.length]
  );

  // 已检查项的本地 syncAt 晚于快照基线时，说明后台或其他标签页刚完成同步，旧远端快照已过期。
  const hasStaleRemoteSnapshot = useMemo(() => {
    if (
      !remoteSnapshot ||
      isConfigChanged ||
      checkedSelectedTypes.length === 0
    ) {
      return false;
    }
    const baselineSyncAtByKey = remoteSnapshot.baselineSyncAtByKey || {};
    return checkedSelectedTypes.some((type) => {
      const key = SYNC_DATA_KEYS[type];
      const currentSyncAt = normalizeSyncAt(sync?.syncMeta?.[key]?.syncAt);
      const baselineSyncAt = normalizeSyncAt(baselineSyncAtByKey[key]);
      return currentSyncAt > baselineSyncAt;
    });
  }, [remoteSnapshot, isConfigChanged, checkedSelectedTypes, sync?.syncMeta]);

  const shouldAutoRefreshStaleSnapshot =
    hasStaleRemoteSnapshot &&
    !isSyncLoading &&
    !isStartupSyncing &&
    inspectable &&
    configComplete &&
    !isConfigChanged &&
    selectedTypes.length > 0;

  // 后台自动同步或其他标签页同步推进已检查项的 syncAt 后，防抖刷新远端快照，
  // 避免用新 syncMeta 对比旧 remoteSnapshot 误报“本地较新”。
  useEffect(() => {
    if (!shouldAutoRefreshStaleSnapshot) {
      clearAutoRefreshTimer();
      return;
    }
    if (checkingRef.current) {
      return;
    }
    clearAutoRefreshTimer();
    autoRefreshTimerRef.current = setTimeout(() => {
      autoRefreshTimerRef.current = null;
      void runCheck({ force: true });
    }, AUTO_REFRESH_DEBOUNCE_MS);
    return clearAutoRefreshTimer;
  }, [
    shouldAutoRefreshStaleSnapshot,
    sync?.syncMeta,
    clearAutoRefreshTimer,
    runCheck,
  ]);

  const evaluated = useMemo(() => {
    if (
      !remoteSnapshot ||
      isConfigChanged ||
      hasStaleRemoteSnapshot ||
      checkedSelectedTypes.length === 0
    ) {
      return null;
    }
    return evaluateSyncStatus({
      syncType,
      syncMeta: sync?.syncMeta || {},
      dataTypes: checkedSelectedTypes,
      remoteByKey: remoteSnapshot.remoteByKey || {},
      checkedAt: remoteSnapshot.checkedAt,
    });
  }, [
    remoteSnapshot,
    isConfigChanged,
    hasStaleRemoteSnapshot,
    syncType,
    sync?.syncMeta,
    checkedSelectedTypes,
  ]);

  const itemsByKind = useMemo(() => {
    const map = {};
    if (evaluated?.items) {
      for (const item of evaluated.items) {
        map[item.kind] = item;
      }
    }
    return map;
  }, [evaluated]);

  return {
    inspectable,
    configComplete,
    checking: checking || shouldAutoRefreshStaleSnapshot,
    isConfigChanged,
    missingCheckedTypes,
    fatalError,
    evaluated,
    itemsByKind,
    runCheck,
  };
}
