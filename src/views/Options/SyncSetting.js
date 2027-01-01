import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import Typography from "@mui/material/Typography";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import { useI18n } from "../../hooks/I18n";
import { useSync } from "../../hooks/Sync";
import Alert from "@mui/material/Alert";
import Link from "@mui/material/Link";
import LoadingButton from "@mui/lab/LoadingButton";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormHelperText from "@mui/material/FormHelperText";
import FormControlLabel from "@mui/material/FormControlLabel";
import Switch from "@mui/material/Switch";
import InputAdornment from "@mui/material/InputAdornment";
import {
  URL_KISS_WORKER,
  URL_GITHUB_GIST_TOKEN,
  OPT_SYNCTYPE_ALL,
  OPT_SYNCTYPE_WORKER,
  OPT_SYNCTYPE_WEBDAV,
  OPT_SYNCTYPE_GIST,
  OPT_SYNCTYPE_S3,
  OPT_SYNCTOKEN_PERFIX,
} from "../../config";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  getSyncDataTypes,
  needsWebdavVerification,
  SYNC_DATA_KEYS,
  SYNC_DATA_TYPES,
} from "../../libs/syncScope";
import { readBackupSummary } from "../../libs/overviewBackup";
import { syncSelectedData } from "../../libs/sync";
import { getSyncProfile, selectSyncProfile } from "../../libs/syncProfiles";
import { changeSyncEncryptKey } from "../../libs/syncKeyRotation";
import { useAlert } from "../../hooks/Alert";
import { useConfirm } from "../../hooks/Confirm";
import { useSetting } from "../../hooks/Setting";
import { logger } from "../../libs/log";
import { useOptionsSyncPending } from "./index";
import { useSyncStatus } from "./useSyncStatus";
import {
  SyncStatusBar,
  SyncStatusChip,
  SyncStatusItemMeta,
} from "./SyncStatusInline";
import { formatSyncTimestamp } from "../../libs/syncStatusFormat";
import {
  CloudSyncRoundedIcon,
  CodeRoundedIcon,
  ContentCopyIcon,
  ContentPasteIcon,
  EditIcon,
  FolderSharedRoundedIcon,
  StorageRoundedIcon,
  SyncIcon,
  VisibilityIcon,
  VisibilityOffIcon,
} from "../../components/icons";

const SYNC_METHOD_METADATA = {
  [OPT_SYNCTYPE_WEBDAV]: {
    Icon: FolderSharedRoundedIcon,
    descriptionKey: "sync_method_webdav_description",
  },
  [OPT_SYNCTYPE_GIST]: {
    Icon: CodeRoundedIcon,
    descriptionKey: "sync_method_gist_description",
  },
  [OPT_SYNCTYPE_WORKER]: {
    Icon: CloudSyncRoundedIcon,
    descriptionKey: "sync_method_worker_description",
  },
  [OPT_SYNCTYPE_S3]: {
    Icon: StorageRoundedIcon,
    descriptionKey: "sync_method_s3_description",
  },
};

/**
 * 云端备份与同步设置主面板组件 (SyncSetting)
 */
export default function SyncSetting() {
  const i18n = useI18n();
  // 全局同步数据状态 Hook
  const { sync, isLoading: isSyncLoading, updateSync, reloadSync } = useSync();
  const pendingOptionsSyncKeys = useOptionsSyncPending();
  const isStartupSyncing = pendingOptionsSyncKeys.length > 0;
  const alert = useAlert();
  const confirm = useConfirm();
  // 数据同步过程中的 Loading 状态
  const [loading, setLoading] = useState(false);
  const [statusRefreshToken, setStatusRefreshToken] = useState(0);
  const [savingScope, setSavingScope] = useState(false);
  const [counts, setCounts] = useState({});
  const syncType = sync?.syncType ?? OPT_SYNCTYPE_WORKER;
  const meta = sync?.syncMeta;
  const selected = getSyncDataTypes(sync);
  const needsVerification = selected.some((type) =>
    needsWebdavVerification(syncType, meta?.[SYNC_DATA_KEYS[type]])
  );
  const syncStatus = useSyncStatus({
    sync,
    isSyncLoading: Boolean(isSyncLoading),
    isStartupSyncing,
    selectedTypes: selected,
    refreshTrigger: statusRefreshToken,
  });
  const rulesSyncAt = meta?.[SYNC_DATA_KEYS.rules]?.syncAt;
  const wordsSyncAt = meta?.[SYNC_DATA_KEYS.words]?.syncAt;
  const terminologySyncAt = meta?.[SYNC_DATA_KEYS.terminology]?.syncAt;
  useEffect(() => {
    let active = true;
    readBackupSummary(["rules", "words", "terminology"])
      .then((next) => {
        if (active) setCounts(next);
      })
      .catch(() => {
        if (active) setCounts({});
      });
    return () => {
      active = false;
    };
  }, [rulesSyncAt, wordsSyncAt, terminologySyncAt]);
  // 同步加密口令只能通过弹窗设定/修改，避免主表单直接误改导致云端密文不可读。
  const [encryptKeyDialogMode, setEncryptKeyDialogMode] = useState(null);
  const [oldEncryptKey, setOldEncryptKey] = useState("");
  const [newEncryptKey, setNewEncryptKey] = useState("");
  const [confirmEncryptKey, setConfirmEncryptKey] = useState("");
  const [encryptKeyError, setEncryptKeyError] = useState("");
  const [savingEncryptKey, setSavingEncryptKey] = useState(false);
  // 敏感字段默认隐藏，用户可临时切换明文查看。
  const [showSyncKey, setShowSyncKey] = useState(false);
  const [showSyncEncryptKey, setShowSyncEncryptKey] = useState(false);
  const [showOldEncryptKey, setShowOldEncryptKey] = useState(false);
  const [showNewEncryptKey, setShowNewEncryptKey] = useState(false);
  const [showConfirmEncryptKey, setShowConfirmEncryptKey] = useState(false);
  const syncMethodRefs = useRef([]);
  const { reloadSetting } = useSetting();

  // A switch in another tab must also hide the new credentials before paint.
  useLayoutEffect(() => {
    setShowSyncKey(false);
    setShowSyncEncryptKey(false);
    setEncryptKeyDialogMode(null);
  }, [syncType]);

  const getSyncErrorMessage = (err, fallback = i18n("sync_failed")) => {
    const rawMessage = err?.message || String(err || "");
    if (!rawMessage) return fallback;

    try {
      const parsed = JSON.parse(rawMessage);
      const status = parsed.status ? `HTTP ${parsed.status}` : "";
      const statusText = parsed.statusText || "";
      const body = parsed.body ? JSON.stringify(parsed.body) : "";
      const detail = [status, statusText, body].filter(Boolean).join(" ");
      return detail ? `${fallback}: ${detail}` : `${fallback}: ${rawMessage}`;
    } catch {
      return `${fallback}: ${rawMessage}`;
    }
  };

  // A different settings tab may have switched services before this edit commits.
  const updateConnection = (patch) =>
    updateSync((current) =>
      (current.syncType ?? OPT_SYNCTYPE_WORKER) === syncType ? patch : {}
    );

  const handleChange = async (e) => {
    e.preventDefault();
    const { name, value } = e.target;
    await updateConnection({ [name]: value });
  };

  const handleSyncTypeChange = async (syncTypeValue, imported) => {
    if (syncTypeValue === syncType && !imported) return;
    await updateSync((current) =>
      selectSyncProfile(current, syncTypeValue, imported)
    );
  };

  const handleSyncTypeKeyDown = (event, currentIndex) => {
    const lastIndex = OPT_SYNCTYPE_ALL.length - 1;
    let targetIndex;

    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        targetIndex = currentIndex === lastIndex ? 0 : currentIndex + 1;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        targetIndex = currentIndex === 0 ? lastIndex : currentIndex - 1;
        break;
      case "Home":
        targetIndex = 0;
        break;
      case "End":
        targetIndex = lastIndex;
        break;
      default:
        return;
    }

    event.preventDefault();
    syncMethodRefs.current[targetIndex]?.focus();
    void handleSyncTypeChange(OPT_SYNCTYPE_ALL[targetIndex]);
  };

  // 触发物理网络数据上传/下载同步
  const handleSyncTest = async (e) => {
    e.preventDefault();
    try {
      setLoading(true);
      if (needsVerification) {
        const accepted = await confirm({
          title: i18n("sync_now"),
          message: i18n("sync_webdav_recovery"),
          focusCancel: true,
        });
        if (!accepted) return;
      }
      const results = await syncSelectedData();
      if (results.setting) await reloadSetting();
      alert.success(i18n("sync_success"));
      // 同步已成功后刷新元数据与云端状态；状态刷新异常不得把成功同步误报为失败。
      try {
        await reloadSync();
      } catch (refreshError) {
        logger.child("options").warn("reload sync after sync", refreshError);
      }
      setStatusRefreshToken((value) => value + 1);
    } catch (err) {
      logger.child("options").error("sync all", err);
      alert.error(getSyncErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // 将当前同步服务的 Url、User、Key 生成一段 Base64 分享口令以支持跨设备一键同步导入
  const handleGenerateShareString = async () => {
    try {
      // 将非 ASCII 字符转义为 \uXXXX，避免含中文路径前缀时 btoa 抛错，同时保持纯 ASCII 分享码与旧版完全兼容。
      const jsonString = JSON.stringify(getSyncProfile(syncType, sync)).replace(
        /[\u0080-\uffff]/g,
        (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`
      );
      const base64Config = btoa(jsonString);
      const shareString = `${OPT_SYNCTOKEN_PERFIX}${base64Config}`;
      await navigator.clipboard.writeText(shareString);
      logger.child("options").debug("Share string copied to clipboard");
    } catch (error) {
      logger
        .child("options")
        .warn("Failed to copy share string to clipboard", error);
    }
  };

  // 从系统剪贴板中读取分享口令并进行解析，一键恢复同步服务连接
  const handleImportFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      logger.child("options").debug("read_clipboard");
      if (text.startsWith(OPT_SYNCTOKEN_PERFIX)) {
        const base64Config = text.slice(OPT_SYNCTOKEN_PERFIX.length);
        const jsonString = atob(base64Config);
        const updatedConfig = JSON.parse(jsonString);

        // 验证同步服务类型是否合法
        if (!OPT_SYNCTYPE_ALL.includes(updatedConfig.syncType)) {
          logger
            .child("options")
            .warn("error syncType", updatedConfig.syncType);
          return;
        }

        if (
          (typeof updatedConfig.syncUrl === "string" &&
            updatedConfig.syncUrl) ||
          updatedConfig.syncType === OPT_SYNCTYPE_GIST
        ) {
          // An import can replace credentials without changing the service.
          setShowSyncKey(false);
          setShowSyncEncryptKey(false);
          await handleSyncTypeChange(updatedConfig.syncType, updatedConfig);
        } else {
          logger.child("options").warn("Invalid config structure");
        }
      } else {
        logger.child("options").warn("Invalid share string");
      }
    } catch (error) {
      logger
        .child("options")
        .warn("Failed to read from clipboard or parse JSON", error);
    }
  };

  const openEncryptKeyDialog = (mode) => {
    setEncryptKeyDialogMode(mode);
    setOldEncryptKey("");
    setNewEncryptKey("");
    setConfirmEncryptKey("");
    setEncryptKeyError("");
    setShowOldEncryptKey(false);
    setShowNewEncryptKey(false);
    setShowConfirmEncryptKey(false);
  };

  const closeEncryptKeyDialog = () => {
    if (savingEncryptKey) return;
    setEncryptKeyDialogMode(null);
    setEncryptKeyError("");
  };

  // 设定口令只保存本地配置；修改口令需要先完成远端数据重加密。
  const handleSaveEncryptKey = async () => {
    setEncryptKeyError("");

    if (newEncryptKey.length < 6) {
      setEncryptKeyError(i18n("sync_encrypt_key_too_short"));
      return;
    }

    if (newEncryptKey !== confirmEncryptKey) {
      setEncryptKeyError(i18n("sync_encrypt_key_mismatch"));
      return;
    }

    try {
      setSavingEncryptKey(true);
      if (encryptKeyDialogMode === "change") {
        await changeSyncEncryptKey({
          oldEncryptKey,
          newEncryptKey,
        });
        // Rotation already saved the password for its verified destination.
        await reloadSync();
        setStatusRefreshToken((value) => value + 1);
      } else {
        await updateConnection({ syncEncryptKey: newEncryptKey });
      }
      setEncryptKeyDialogMode(null);
      alert.success(i18n("sync_success"));
    } catch (err) {
      logger.child("options").error("save sync encrypt key", err);
      setEncryptKeyError(
        err.message === "sync_worker_rotation_scope"
          ? i18n("sync_worker_rotation_scope")
          : getSyncErrorMessage(
              err,
              encryptKeyDialogMode === "change"
                ? i18n("sync_encrypt_key_change_failed")
                : i18n("sync_failed")
            )
      );
    } finally {
      setSavingEncryptKey(false);
    }
  };

  const handleClearLocalEncryptKey = async () => {
    const confirmed = await confirm({
      title: i18n("clear_sync_encrypt_key_title"),
      message: i18n("clear_sync_encrypt_key_message"),
      confirmText: i18n("clear_sync_encrypt_key_confirm"),
    });
    if (!confirmed) return;

    await updateConnection({ syncEncryptKey: "" });
    alert.success(i18n("clear_sync_encrypt_key_success"));
  };

  if (!sync) {
    return null;
  }

  const {
    autoSync = true,
    syncUrl = "",
    syncUser = "",
    syncKey = "",
    s3Bucket = "",
    s3Region = "",
    s3Prefix = "",
    s3ForcePathStyle = false,
    syncEncryptKey = "",
  } = sync;
  const allChecked = selected.length === SYNC_DATA_TYPES.length;
  const groupLabels = {
    setting: i18n("setting"),
    rules: i18n("global_rule") + " + " + i18n("personal_rules"),
    words: i18n("vocabulary_book"),
    terminology: i18n("terminology_tables"),
  };
  const saveScope = async (next) => {
    const added = next.filter((group) => !selected.includes(group));
    if (
      added.some(
        (group) =>
          group === "terminology" || meta?.[SYNC_DATA_KEYS[group]]?.syncAt
      )
    ) {
      const accepted = await confirm({
        title:
          i18n("sync_scope") +
          " · " +
          added.map((group) => groupLabels[group]).join(", "),
        message: i18n("sync_scope_enable_warning"),
      });
      if (!accepted) return;
    }
    setSavingScope(true);
    try {
      await updateSync({ syncDataTypes: next });
    } catch {
      alert.error(i18n("sync_failed"));
    } finally {
      setSavingScope(false);
    }
  };
  const isGistSync = syncType === OPT_SYNCTYPE_GIST;
  const isS3Sync = syncType === OPT_SYNCTYPE_S3;
  const syncKeyLabel = i18n(
    isS3Sync ? "s3_secret_access_key" : "data_sync_key"
  );
  const selectedSyncMethodIndex = OPT_SYNCTYPE_ALL.indexOf(syncType);
  const tabbableSyncMethodIndex =
    selectedSyncMethodIndex === -1 ? 0 : selectedSyncMethodIndex;

  return (
    <Box>
      <Stack spacing={3}>
        {/* 数据同步的风险警告与备份注意事项提示 */}
        <Alert severity="info">{i18n("sync_warn_encryption")}</Alert>
        <Alert severity="warning">
          {i18n("sync_warn")}
          <br />
          {i18n("sync_warn_2")}
          {isGistSync && (
            <>
              <br />
              {i18n("sync_warn_gist")}
            </>
          )}
        </Alert>

        <div
          className="kt-sync-methods"
          role="radiogroup"
          aria-label={i18n("data_sync_type")}
        >
          {OPT_SYNCTYPE_ALL.map((item, index) => {
            const { Icon, descriptionKey } = SYNC_METHOD_METADATA[item];
            return (
              <button
                type="button"
                className="kt-sync-method"
                role="radio"
                aria-checked={syncType === item}
                tabIndex={index === tabbableSyncMethodIndex ? 0 : -1}
                ref={(element) => {
                  syncMethodRefs.current[index] = element;
                }}
                key={item}
                onClick={() => void handleSyncTypeChange(item)}
                onKeyDown={(event) => handleSyncTypeKeyDown(event, index)}
              >
                <Icon />
                <span className="kt-sync-method__name">{item}</span>
                <span className="kt-sync-method__description">
                  {i18n(descriptionKey)}
                </span>
              </button>
            );
          })}
        </div>
        {isGistSync && (
          <Link href={URL_GITHUB_GIST_TOKEN} target="_blank">
            {i18n("gist_sync_tip")}
          </Link>
        )}

        {/* 同步接口 URL 终端地址 */}
        {!isGistSync && (
          <TextField
            size="small"
            data-settings-search-id="data_sync_url"
            label={i18n(isS3Sync ? "s3_endpoint" : "data_sync_url")}
            placeholder={
              isS3Sync ? "https://s3.us-east-1.amazonaws.com" : undefined
            }
            name="syncUrl"
            value={syncUrl}
            onChange={handleChange}
            helperText={
              syncType === OPT_SYNCTYPE_WORKER && (
                <Link href={URL_KISS_WORKER} target="_blank">
                  {i18n("about_sync_api")}
                </Link>
              )
            }
          />
        )}

        {/* S3 模式下的存储桶、区域与对象路径前缀配置 */}
        {isS3Sync && (
          <>
            <TextField
              size="small"
              label={i18n("s3_bucket")}
              name="s3Bucket"
              value={s3Bucket}
              onChange={handleChange}
            />
            <TextField
              size="small"
              label={i18n("s3_region")}
              placeholder="us-east-1"
              name="s3Region"
              value={s3Region}
              onChange={handleChange}
              helperText={i18n("s3_region_helper")}
            />
            <TextField
              size="small"
              label={i18n("s3_prefix")}
              placeholder="kiss-translator"
              name="s3Prefix"
              value={s3Prefix}
              onChange={handleChange}
              helperText={i18n("s3_prefix_helper")}
            />
          </>
        )}

        {/* 仅在 WebDAV / S3 模式下显示的账户或 Access Key ID 输入框 */}
        {(syncType === OPT_SYNCTYPE_WEBDAV || isS3Sync) && (
          <TextField
            size="small"
            data-settings-search-id="data_sync_user"
            label={i18n(isS3Sync ? "s3_access_key_id" : "data_sync_user")}
            name="syncUser"
            value={syncUser}
            onChange={handleChange}
          />
        )}

        {/* 云端数据访问密码、Worker 同步密钥或 S3 Secret Access Key */}
        <TextField
          size="small"
          data-settings-search-id="data_sync_key"
          type={showSyncKey ? "text" : "password"}
          label={syncKeyLabel}
          name="syncKey"
          value={syncKey}
          onChange={handleChange}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton
                  size="small"
                  edge="end"
                  aria-label={`${i18n(
                    showSyncKey ? "hide" : "show"
                  )} ${syncKeyLabel}`}
                  onClick={() => setShowSyncKey((value) => !value)}
                  onMouseDown={(e) => e.preventDefault()}
                >
                  {showSyncKey ? <VisibilityOffIcon /> : <VisibilityIcon />}
                </IconButton>
              </InputAdornment>
            ),
          }}
        />

        {isS3Sync && (
          <Box>
            <FormControlLabel
              label={i18n("s3_force_path_style")}
              control={
                <Switch
                  name="s3ForcePathStyle"
                  checked={Boolean(s3ForcePathStyle)}
                  onChange={(_, checked) =>
                    updateConnection({ s3ForcePathStyle: checked })
                  }
                  inputProps={{
                    "aria-describedby": "s3-force-path-style-description",
                  }}
                />
              }
            />
            <FormHelperText id="s3-force-path-style-description">
              {i18n("s3_force_path_style_description")}
            </FormHelperText>
          </Box>
        )}

        {/* 只读展示同步加密口令，实际设定/修改统一进入弹窗处理。 */}
        <Box>
          <Stack direction="row" alignItems="center" spacing={2}>
            <TextField
              fullWidth
              size="small"
              type={showSyncEncryptKey ? "text" : "password"}
              label={i18n("data_sync_encrypt_key")}
              name="syncEncryptKey"
              value={syncEncryptKey}
              InputProps={{
                readOnly: true,
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      size="small"
                      edge="end"
                      aria-label={`${i18n(
                        showSyncEncryptKey ? "hide" : "show"
                      )} ${i18n("data_sync_encrypt_key")}`}
                      onClick={() => setShowSyncEncryptKey((value) => !value)}
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      {showSyncEncryptKey ? (
                        <VisibilityOffIcon />
                      ) : (
                        <VisibilityIcon />
                      )}
                    </IconButton>
                  </InputAdornment>
                ),
              }}
            />
            <IconButton
              size="small"
              aria-label={i18n("data_sync_encrypt_key")}
              sx={{ flexShrink: 0 }}
              onClick={() =>
                openEncryptKeyDialog(syncEncryptKey ? "change" : "set")
              }
            >
              <EditIcon />
            </IconButton>
          </Stack>
          {!syncEncryptKey && (
            <FormHelperText error>
              {i18n("sync_encrypt_key_not_set")}
            </FormHelperText>
          )}
          {syncEncryptKey && (
            <Button
              size="small"
              onClick={handleClearLocalEncryptKey}
              sx={{ mt: 1 }}
            >
              {i18n("clear_sync_encrypt_key")}
            </Button>
          )}
        </Box>

        <Box
          component="fieldset"
          disabled={savingScope || loading || savingEncryptKey}
          sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}
          aria-describedby="sync-scope-description"
        >
          <Typography component="legend" className="kt-options-section-title">
            {i18n("sync_scope")}
          </Typography>
          <FormHelperText id="sync-scope-description" sx={{ mb: 1 }}>
            {i18n("sync_scope_description")}
          </FormHelperText>
          {needsVerification && (
            <Alert severity="warning">{i18n("sync_webdav_recovery")}</Alert>
          )}
          <Box
            sx={{ border: 1, borderColor: "divider", borderRadius: 2, px: 1 }}
          >
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              sx={{ borderBottom: 1, borderColor: "divider" }}
            >
              <FormControlLabel
                sx={{ m: 0, minHeight: 44 }}
                label={i18n("select_all")}
                control={
                  <Checkbox
                    name="sync-all"
                    checked={allChecked}
                    indeterminate={!!selected.length && !allChecked}
                    inputProps={{
                      "aria-checked":
                        selected.length && !allChecked ? "mixed" : undefined,
                    }}
                    onChange={(_, checked) =>
                      saveScope(checked ? SYNC_DATA_TYPES : [])
                    }
                  />
                }
              />
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ px: 1 }}
              >
                {selected.length} / {SYNC_DATA_TYPES.length}
              </Typography>
            </Stack>
            {syncStatus.inspectable && (
              <SyncStatusBar
                configComplete={syncStatus.configComplete}
                selectedCount={selected.length}
                checking={syncStatus.checking}
                isConfigChanged={syncStatus.isConfigChanged}
                missingCheckedTypes={syncStatus.missingCheckedTypes}
                fatalError={syncStatus.fatalError}
                evaluated={syncStatus.evaluated}
                onRecheck={() => void syncStatus.runCheck()}
              />
            )}
            {SYNC_DATA_TYPES.map((group) => {
              const itemMeta = meta?.[SYNC_DATA_KEYS[group]];
              const syncAt = needsWebdavVerification(syncType, itemMeta)
                ? 0
                : itemMeta?.syncAt;
              const statusItem = syncStatus.inspectable
                ? syncStatus.itemsByKind[group]
                : undefined;
              const help =
                group === "setting"
                  ? i18n("sync_scope_settings")
                  : group === "terminology"
                    ? i18n("terminology_sync_help")
                    : "";
              const lastSyncLabel = formatSyncTimestamp(
                syncAt,
                i18n.language,
                i18n("sync_status_never_synced")
              );
              return (
                <FormControlLabel
                  key={group}
                  data-testid={
                    statusItem ? `sync-status-item-${group}` : undefined
                  }
                  sx={{
                    m: 0,
                    py: 0.75,
                    minHeight: 44,
                    width: "100%",
                    alignItems: "flex-start",
                    "& .MuiFormControlLabel-label": {
                      flex: 1,
                      minWidth: 0,
                      pt: 1,
                      overflowWrap: "anywhere",
                    },
                  }}
                  control={
                    <Checkbox
                      name={`sync-${group}`}
                      checked={selected.includes(group)}
                      onChange={(_, checked) =>
                        saveScope(
                          SYNC_DATA_TYPES.filter((item) =>
                            item === group ? checked : selected.includes(item)
                          )
                        )
                      }
                    />
                  }
                  label={
                    <>
                      <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1}
                        flexWrap="wrap"
                        useFlexGap
                      >
                        <span>
                          {groupLabels[group]}
                          {counts[group] !== undefined &&
                            " · " + counts[group].toLocaleString()}
                        </span>
                        <SyncStatusChip item={statusItem} />
                      </Stack>
                      {help && (
                        <Typography
                          component="span"
                          display="block"
                          variant="caption"
                          color="text.secondary"
                        >
                          {help}
                        </Typography>
                      )}
                      <SyncStatusItemMeta item={statusItem} />
                      {(!!syncAt || (syncStatus.inspectable && statusItem)) && (
                        <Typography
                          component="span"
                          display="block"
                          variant="caption"
                          color="text.secondary"
                        >
                          {i18n("sync_last_success")} ·{" "}
                          {syncStatus.inspectable && statusItem
                            ? lastSyncLabel
                            : new Date(syncAt).toLocaleString()}
                        </Typography>
                      )}
                    </>
                  }
                />
              );
            })}
          </Box>
        </Box>
        <Box>
          <FormControlLabel
            label={i18n("auto_sync")}
            control={
              <Switch
                name="autoSync"
                checked={autoSync !== false}
                onChange={(_, checked) => updateSync({ autoSync: checked })}
                inputProps={{ "aria-describedby": "auto-sync-description" }}
              />
            }
          />
          <FormHelperText id="auto-sync-description">
            {i18n("auto_sync_description")}
          </FormHelperText>
        </Box>

        {/* 控制按钮栏：包含立即触发同步、复制同步配置口令与从剪贴板贴入同步口令 */}
        <Stack
          direction="row"
          alignItems="center"
          spacing={2}
          useFlexGap
          flexWrap="wrap"
        >
          {/* 立即上传/下载并合并备份的同步按钮 */}
          <LoadingButton
            size="small"
            variant="contained"
            disabled={
              !selected.length ||
              savingScope ||
              savingEncryptKey ||
              (syncType === OPT_SYNCTYPE_WEBDAV && !syncUser) ||
              (!isGistSync && !syncUrl) ||
              !syncKey ||
              !syncEncryptKey ||
              (isS3Sync &&
                (!syncUrl.trim() ||
                  !syncUser.trim() ||
                  !syncKey.trim() ||
                  !s3Bucket.trim())) ||
              loading
            }
            onClick={handleSyncTest}
            startIcon={<SyncIcon />}
            loading={loading}
          >
            {i18n("sync_now")}
          </LoadingButton>
          {/* 生成同步分享码并拷贝到剪贴板 */}
          <Button
            size="small"
            variant="outlined"
            onClick={handleGenerateShareString}
            startIcon={<ContentCopyIcon />}
          >
            {i18n("copy", "copy")}
          </Button>
          {/* 从剪贴板读取同步码一键连接 */}
          <Button
            onClick={handleImportFromClipboard}
            size="small"
            variant="outlined"
            startIcon={<ContentPasteIcon />}
          >
            {i18n("import", "import")}
          </Button>
        </Stack>
      </Stack>
      <Dialog
        open={!!encryptKeyDialogMode}
        onClose={savingEncryptKey ? undefined : closeEncryptKeyDialog}
        fullWidth
        maxWidth="sm"
        aria-labelledby="sync-encryption-dialog-title"
      >
        <DialogTitle id="sync-encryption-dialog-title">
          {encryptKeyDialogMode === "change"
            ? i18n("change_sync_encrypt_key")
            : i18n("set_sync_encrypt_key")}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ width: 360, maxWidth: "100%", pt: 1 }}>
            {encryptKeyDialogMode === "change" && (
              <Alert severity="info">
                {i18n(
                  syncType === OPT_SYNCTYPE_WORKER
                    ? "sync_worker_rotation_scope"
                    : "sync_rotation_scope"
                )}
              </Alert>
            )}
            {encryptKeyDialogMode === "change" && (
              <TextField
                size="small"
                type={showOldEncryptKey ? "text" : "password"}
                label={i18n("old_sync_encrypt_key")}
                InputLabelProps={{ shrink: true }}
                value={oldEncryptKey}
                onChange={(e) => setOldEncryptKey(e.target.value)}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        size="small"
                        edge="end"
                        aria-label={`${i18n(
                          showOldEncryptKey ? "hide" : "show"
                        )} ${i18n("old_sync_encrypt_key")}`}
                        onClick={() => setShowOldEncryptKey((value) => !value)}
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        {showOldEncryptKey ? (
                          <VisibilityOffIcon />
                        ) : (
                          <VisibilityIcon />
                        )}
                      </IconButton>
                    </InputAdornment>
                  ),
                }}
              />
            )}
            <TextField
              size="small"
              type={showNewEncryptKey ? "text" : "password"}
              label={i18n("new_sync_encrypt_key")}
              InputLabelProps={{ shrink: true }}
              value={newEncryptKey}
              onChange={(e) => setNewEncryptKey(e.target.value)}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      size="small"
                      edge="end"
                      aria-label={`${i18n(
                        showNewEncryptKey ? "hide" : "show"
                      )} ${i18n("new_sync_encrypt_key")}`}
                      onClick={() => setShowNewEncryptKey((value) => !value)}
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      {showNewEncryptKey ? (
                        <VisibilityOffIcon />
                      ) : (
                        <VisibilityIcon />
                      )}
                    </IconButton>
                  </InputAdornment>
                ),
              }}
            />
            <TextField
              size="small"
              type={showConfirmEncryptKey ? "text" : "password"}
              label={i18n("confirm_sync_encrypt_key")}
              InputLabelProps={{ shrink: true }}
              value={confirmEncryptKey}
              onChange={(e) => setConfirmEncryptKey(e.target.value)}
              error={!!encryptKeyError}
              helperText={encryptKeyError}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      size="small"
                      edge="end"
                      aria-label={`${i18n(
                        showConfirmEncryptKey ? "hide" : "show"
                      )} ${i18n("confirm_sync_encrypt_key")}`}
                      onClick={() =>
                        setShowConfirmEncryptKey((value) => !value)
                      }
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      {showConfirmEncryptKey ? (
                        <VisibilityOffIcon />
                      ) : (
                        <VisibilityIcon />
                      )}
                    </IconButton>
                  </InputAdornment>
                ),
              }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeEncryptKeyDialog} disabled={savingEncryptKey}>
            {i18n("cancel", "cancel")}
          </Button>
          <LoadingButton
            onClick={handleSaveEncryptKey}
            loading={savingEncryptKey}
            variant="contained"
          >
            {i18n("save", "save")}
          </LoadingButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
