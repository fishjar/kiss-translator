/**
 * @file SyncStatusInline.js
 * @description 内嵌于「同步范围」卡片的同步状态视图组件：
 * - SyncStatusBar：顶栏汇总状态、上次检查时间与「重新检查」按钮
 * - SyncStatusChip：合并状态与时间差的紧凑标签
 * - SyncStatusItemMeta：单行本地/云端修改时间与必要提示/脱敏错误
 */

import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import LoadingButton from "@mui/lab/LoadingButton";
import {
  CheckCircleRoundedIcon,
  ErrorOutlineRoundedIcon,
  RefreshRoundedIcon,
  WarningAmberRoundedIcon,
} from "../../components/icons";
import { useI18n } from "../../hooks/I18n";
import {
  formatSyncDuration,
  formatSyncTimestamp,
} from "../../libs/syncStatusFormat";

const SUMMARY_STYLE = {
  in_sync: { Icon: CheckCircleRoundedIcon, tone: "success" },
  local_newer: { Icon: WarningAmberRoundedIcon, tone: "info" },
  remote_newer: { Icon: WarningAmberRoundedIcon, tone: "warning" },
  mixed: { Icon: WarningAmberRoundedIcon, tone: "warning" },
  remote_missing: { Icon: WarningAmberRoundedIcon, tone: "info" },
  partial_error: { Icon: WarningAmberRoundedIcon, tone: "warning" },
  error: { Icon: ErrorOutlineRoundedIcon, tone: "error" },
};

const ITEM_CHIP_COLOR = {
  in_sync: "success",
  local_newer: "info",
  remote_newer: "warning",
  remote_missing: "info",
  first_sync_remote_preferred: "warning",
  unknown: "error",
};

const ITEM_STATUS_LABEL_KEY = {
  in_sync: "sync_status_item_in_sync",
  local_newer: "sync_status_item_local_newer",
  remote_newer: "sync_status_item_remote_newer",
  remote_missing: "sync_status_item_remote_missing",
  first_sync_remote_preferred: "sync_status_item_first_sync_remote",
  unknown: "sync_status_item_unknown",
};

/**
 * 嵌入「同步范围」顶栏下方的汇总状态条。
 */
export function SyncStatusBar({
  configComplete,
  selectedCount,
  checking,
  isConfigChanged,
  missingCheckedTypes,
  fatalError,
  evaluated,
  onRecheck,
}) {
  const i18n = useI18n();

  const getSummaryText = () => {
    if (checking) return i18n("sync_status_checking");
    if (fatalError)
      return `${i18n("sync_status_summary_error")}: ${fatalError}`;
    if (!configComplete) return i18n("sync_status_incomplete");
    if (selectedCount === 0) return i18n("sync_status_empty_scope");
    if (isConfigChanged) return i18n("sync_status_config_changed");
    if (!evaluated) {
      return i18n(
        missingCheckedTypes
          ? "sync_status_scope_changed"
          : "sync_status_not_checked"
      );
    }

    switch (evaluated.summary) {
      case "in_sync":
        return i18n("sync_status_summary_in_sync");
      case "local_newer":
        return i18n("sync_status_summary_local_newer");
      case "remote_newer":
        return evaluated.firstSyncPreferred
          ? i18n("sync_status_summary_first_sync_remote")
          : i18n("sync_status_summary_remote_newer");
      case "mixed":
        return i18n("sync_status_summary_mixed");
      case "remote_missing":
        return i18n("sync_status_summary_remote_missing");
      case "partial_error":
        return i18n("sync_status_summary_partial_error");
      case "error":
        return evaluated.sharedError
          ? `${i18n("sync_status_summary_error")}: ${evaluated.sharedError}`
          : i18n("sync_status_summary_error");
      case "empty":
        return i18n("sync_status_empty_scope");
      default:
        return i18n("sync_status_not_checked");
    }
  };

  const summaryStyle =
    (fatalError && SUMMARY_STYLE.error) ||
    (evaluated && SUMMARY_STYLE[evaluated.summary]) ||
    null;
  const SummaryIcon = summaryStyle?.Icon || null;

  return (
    <Box className="kt-sync-status" aria-label={i18n("sync_status_title")}>
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        spacing={1.5}
        flexWrap="wrap"
        useFlexGap
      >
        <Box sx={{ minWidth: 0, flex: 1 }} aria-live="polite">
          <Stack direction="row" alignItems="center" spacing={0.75}>
            {SummaryIcon && (
              <SummaryIcon
                fontSize="small"
                color={summaryStyle.tone}
                aria-hidden="true"
              />
            )}
            <Typography
              component="span"
              variant="body2"
              className="kt-sync-status__summary"
            >
              {getSummaryText()}
            </Typography>
          </Stack>
          {evaluated?.checkedAt > 0 && (
            <Typography
              component="span"
              display="block"
              variant="caption"
              color="text.secondary"
              className="kt-sync-status__meta"
            >
              {i18n("sync_status_last_checked")} ·{" "}
              {formatSyncTimestamp(
                evaluated.checkedAt,
                i18n.language,
                i18n("sync_status_never_synced")
              )}
            </Typography>
          )}
        </Box>
        <LoadingButton
          size="small"
          variant="outlined"
          loading={checking}
          disabled={!configComplete || selectedCount === 0 || checking}
          onClick={onRecheck}
          startIcon={<RefreshRoundedIcon />}
          aria-label={i18n("sync_status_recheck")}
          sx={{ flexShrink: 0 }}
        >
          {i18n("sync_status_recheck")}
        </LoadingButton>
      </Stack>

      {Boolean(evaluated) &&
        missingCheckedTypes &&
        !checking &&
        !isConfigChanged && (
          <Alert severity="info" sx={{ mt: 1 }}>
            {i18n("sync_status_scope_changed")}
          </Alert>
        )}

      {evaluated?.hasClockSkew && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          {i18n("sync_status_clock_skew")}
        </Alert>
      )}
    </Box>
  );
}

/**
 * 合并新旧状态与时间差的紧凑 Chip（避免在「时间一致」时重复展示两次）。
 */
export function SyncStatusChip({ item }) {
  const i18n = useI18n();
  if (!item) return null;

  let label = i18n(ITEM_STATUS_LABEL_KEY[item.status]);
  if (
    item.status === "local_newer" &&
    item.diffMs !== null &&
    item.diffMs > 0
  ) {
    label = i18n("sync_status_diff_local_newer").replace(
      "{duration}",
      formatSyncDuration(item.diffMs, i18n.language, i18n)
    );
  } else if (
    item.status === "remote_newer" &&
    item.diffMs !== null &&
    item.diffMs < 0
  ) {
    label = i18n("sync_status_diff_remote_newer").replace(
      "{duration}",
      formatSyncDuration(Math.abs(item.diffMs), i18n.language, i18n)
    );
  }

  return (
    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
      {item.pendingUpload && (
        <Chip
          size="small"
          variant="outlined"
          color="info"
          label={i18n("sync_status_pending_upload")}
        />
      )}
      <Chip
        size="small"
        color={ITEM_CHIP_COLOR[item.status] || "default"}
        label={label}
      />
    </Stack>
  );
}

/**
 * 紧凑单行展示本地/云端修改时间，以及首次同步/云端缺失/错误提示。
 * 上次同步时间复用「同步范围」原有行，此处不再重复。
 */
export function SyncStatusItemMeta({ item }) {
  const i18n = useI18n();
  if (!item) return null;

  const localLabel =
    item.localUpdateAt > 0
      ? formatSyncTimestamp(
          item.localUpdateAt,
          i18n.language,
          i18n("sync_status_not_modified")
        )
      : i18n("sync_status_not_modified");

  const remoteLabel =
    item.remoteState === "missing"
      ? i18n("sync_status_remote_none")
      : item.remoteState === "error"
        ? i18n("sync_status_unknown_value")
        : item.remoteUpdateAt > 0
          ? formatSyncTimestamp(
              item.remoteUpdateAt,
              i18n.language,
              i18n("sync_status_not_modified")
            )
          : i18n("sync_status_not_modified");

  const hintKey =
    item.status === "remote_missing"
      ? "sync_status_item_remote_missing_hint"
      : item.status === "first_sync_remote_preferred"
        ? "sync_status_item_first_sync_hint"
        : "";

  return (
    <>
      <Typography
        component="span"
        display="block"
        variant="caption"
        color="text.secondary"
        className="kt-sync-status__meta"
      >
        {i18n("sync_status_local_updated")} {localLabel} ·{" "}
        {i18n("sync_status_remote_updated")} {remoteLabel}
      </Typography>
      {hintKey && (
        <Typography
          component="span"
          display="block"
          variant="caption"
          color="text.secondary"
        >
          {i18n(hintKey)}
        </Typography>
      )}
      {item.status === "unknown" && item.error && (
        <Typography
          component="span"
          display="block"
          variant="caption"
          color="error"
          className="kt-sync-status__error"
        >
          {item.error}
        </Typography>
      )}
    </>
  );
}
