import { Fragment, useId, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import LoadingButton from "@mui/lab/LoadingButton";
import {
  FileDownloadIcon,
  RestartAltRoundedIcon,
} from "../../components/icons";
import {
  DEFAULT_SETTING,
  MSG_CONTEXT_MENUS,
  MSG_UPDATE_CSP,
} from "../../config";
import { useAlert } from "../../hooks/Alert";
import { useConfirm } from "../../hooks/Confirm";
import { useI18n } from "../../hooks/I18n";
import { isExt } from "../../libs/client";
import { sendBgMsg } from "../../libs/msg";
import {
  BACKUP_GROUPS,
  backupGroups,
  exportOverviewBackup,
  parseOverviewBackup,
  readBackupSummary,
  resetOverviewSettings,
  restoreOverviewBackup,
  unlockOverviewBackup,
} from "../../libs/overviewBackup";
import { downloadBlobFile } from "../../libs/utils";
import UploadButton from "./UploadButton";

function BackupScope({ groups, selected, onChange, summary, backup, busy }) {
  const i18n = useI18n();
  const labels = {
    setting: (
      <>
        {i18n("setting")}
        <Typography
          component="span"
          display="block"
          variant="caption"
          color="text.secondary"
        >
          {i18n("backup_settings_group")}
        </Typography>
      </>
    ),
    rules: i18n("global_rule") + " + " + i18n("personal_rules"),
    words: i18n("vocabulary_book"),
    terminology: i18n("terminology_tables"),
  };
  const incoming = backup && {
    rules: backup.rules?.length,
    words: backup.words && Object.keys(backup.words).length,
    terminology: backup.terminology?.tables.length,
  };
  const partial = selected.length > 0 && selected.length < groups.length;
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: backup
          ? "minmax(0, 1fr) auto auto"
          : "minmax(0, 1fr) auto",
        columnGap: { xs: 1, sm: 2 },
        alignItems: "center",
        fontVariantNumeric: "tabular-nums",
        overflowWrap: "anywhere",
      }}
    >
      <FormControlLabel
        sx={{ m: 0, minHeight: 44 }}
        label={i18n("select_all")}
        control={
          <Checkbox
            disabled={busy}
            checked={selected.length === groups.length}
            indeterminate={partial}
            inputProps={{ "aria-checked": partial ? "mixed" : undefined }}
            onChange={(_, checked) => onChange(checked ? groups : [])}
          />
        }
      />
      <Typography variant="caption" align="right" color="text.secondary">
        {i18n("backup_local")}
      </Typography>
      {backup && (
        <Typography variant="caption" align="right" color="text.secondary">
          {i18n("backup_file")}
        </Typography>
      )}
      {groups.map((group) => (
        <Fragment key={group}>
          <FormControlLabel
            sx={{ m: 0, minHeight: 44 }}
            label={labels[group]}
            control={
              <Checkbox
                name={group}
                disabled={busy}
                checked={selected.includes(group)}
                onChange={(_, checked) =>
                  onChange(
                    checked
                      ? [...selected, group]
                      : selected.filter((item) => item !== group)
                  )
                }
              />
            }
          />
          <Typography variant="body2" align="right">
            {summary[group] ?? "—"}
          </Typography>
          {backup && (
            <Typography variant="body2" align="right">
              {incoming[group] ?? "—"}
            </Typography>
          )}
        </Fragment>
      ))}
    </Box>
  );
}

function BackupDialog({ backup, name, summary, groups, onClose, onUnlock }) {
  const i18n = useI18n();
  const alert = useAlert();
  const titleId = useId();
  const [selected, setSelected] = useState(groups);
  const [mode, setMode] = useState("merge");
  const [includeKeys, setIncludeKeys] = useState(true);
  const [encryptPreference, setEncrypt] = useState(null);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = backup?.encrypted;
  const exportingSettings = !backup && selected.includes("setting");
  const encrypt =
    encryptPreference ??
    Boolean(exportingSettings && includeKeys && summary?.hasKeys);
  const invalidPassword =
    !backup && encrypt && (password.trim().length < 6 || password !== repeat);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (locked) {
        await onUnlock(await unlockOverviewBackup(backup.text, password), name);
        return;
      }
      if (backup) {
        await restoreOverviewBackup(backup, selected, mode);
        alert.success(i18n("backup_import_success"));
      } else {
        const json = await exportOverviewBackup(selected, {
          includeKeys,
          password: encrypt ? password : "",
        });
        downloadBlobFile(json, `kiss-backup_${Date.now()}.json`);
      }
      onClose();
    } catch {
      // Parser and storage errors may contain private file contents.
      setError(
        locked
          ? "backup_unlock_failed"
          : backup
            ? "backup_import_failed"
            : "backup_export_failed"
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      PaperProps={{
        sx: { maxWidth: 480, mx: { xs: 1.5, sm: 4 }, width: "100%" },
      }}
      onClose={busy ? undefined : onClose}
      aria-labelledby={titleId}
    >
      <DialogTitle id={titleId}>
        {i18n(backup ? "backup_import" : "backup_export")}
      </DialogTitle>
      <DialogContent
        dividers
        sx={{ overscrollBehavior: "contain", px: { xs: 1.5, sm: 3 } }}
      >
        <Stack spacing={1.5}>
          {name && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ overflowWrap: "anywhere" }}
            >
              {name}
              {Number.isFinite(backup.createdAt) &&
                " · " + new Date(backup.createdAt).toLocaleString()}
            </Typography>
          )}
          {!locked && (
            <BackupScope
              groups={groups}
              selected={selected}
              onChange={setSelected}
              summary={summary}
              backup={backup}
              busy={busy}
            />
          )}
          {backup && !locked && (
            <>
              {backup.format && (
                <RadioGroup
                  row
                  value={mode}
                  onChange={(event) => setMode(event.target.value)}
                  aria-label={i18n("backup_import")}
                >
                  <FormControlLabel
                    disabled={busy}
                    value="merge"
                    control={<Radio />}
                    label={i18n("backup_merge")}
                  />
                  <FormControlLabel
                    disabled={busy}
                    value="replace"
                    control={<Radio />}
                    label={i18n("backup_replace")}
                  />
                </RadioGroup>
              )}
              <Alert severity={mode === "replace" ? "warning" : "info"}>
                {i18n(
                  mode === "replace"
                    ? "backup_replace_selected"
                    : "backup_merge_hint"
                )}
              </Alert>
            </>
          )}
          {!backup && (
            <Stack
              sx={{ pl: 1.375, borderTop: 1, borderColor: "divider", pt: 1 }}
            >
              {exportingSettings && (
                <FormControlLabel
                  disabled={busy}
                  control={
                    <Checkbox
                      checked={includeKeys}
                      onChange={(_, checked) => setIncludeKeys(checked)}
                    />
                  }
                  label={i18n("backup_include_keys")}
                />
              )}
              <FormControlLabel
                disabled={busy}
                control={
                  <Checkbox
                    checked={encrypt}
                    onChange={(_, checked) => setEncrypt(checked)}
                  />
                }
                label={i18n("backup_encrypt")}
              />
            </Stack>
          )}
          {exportingSettings && !encrypt && (
            <Alert severity="warning">{i18n("backup_plaintext")}</Alert>
          )}
          {(locked || (!backup && encrypt)) && (
            <TextField
              required
              disabled={busy}
              size="small"
              label={i18n("backup_password")}
              type="password"
              autoComplete={locked ? "current-password" : "new-password"}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError("");
              }}
              helperText={
                !locked &&
                password.trim().length < 6 &&
                i18n("sync_encrypt_key_too_short")
              }
            />
          )}
          {!backup && encrypt && (
            <TextField
              required
              disabled={busy}
              size="small"
              label={i18n("confirm_sync_encrypt_key")}
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
              error={!!repeat && password !== repeat}
              helperText={
                !!repeat &&
                password !== repeat &&
                i18n("sync_encrypt_key_mismatch")
              }
            />
          )}
          {error && <Alert severity="error">{i18n(error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap" }}>
        <Button autoFocus disabled={busy} onClick={onClose}>
          {i18n("cancel")}
        </Button>
        <LoadingButton
          variant="contained"
          loading={busy}
          disabled={locked ? !password : !selected.length || invalidPassword}
          onClick={submit}
        >
          {i18n(locked ? "backup_unlock" : backup ? "import" : "export")}
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}

export default function OverviewBackup() {
  const [dialog, setDialog] = useState(null);
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const alert = useAlert();
  const confirm = useConfirm();
  const i18n = useI18n();
  const importFailed = () => alert.error(i18n("backup_import_failed"));

  const preview = async (backup, name) => {
    const groups = backup ? backupGroups(backup) : BACKUP_GROUPS;
    const summary = backup?.encrypted ? null : await readBackupSummary(groups);
    setDialog({ backup, name, groups, summary });
  };

  const open = async (text, name) => {
    setLoading(true);
    try {
      await preview(
        text === undefined ? null : parseOverviewBackup(text),
        name
      );
    } catch {
      if (text === undefined) alert.error(i18n("backup_export_failed"));
      else importFailed();
    } finally {
      setLoading(false);
    }
  };

  const reset = async () => {
    const confirmed = await confirm({
      title: i18n("settings_reset_title"),
      message: (
        <Box sx={{ whiteSpace: "pre-line" }}>
          {i18n("settings_reset_message")}
        </Box>
      ),
      confirmText: i18n("settings_reset"),
      focusCancel: true,
    });
    if (!confirmed) return;

    setResetting(true);
    try {
      await resetOverviewSettings();
      if (isExt) {
        // These browser registrations outlive the options page. A messaging
        // failure after commit must not invite a second destructive reset.
        try {
          await Promise.all([
            sendBgMsg(MSG_CONTEXT_MENUS, DEFAULT_SETTING.contextMenuType),
            sendBgMsg(MSG_UPDATE_CSP, { csplist: DEFAULT_SETTING.csplist }),
          ]);
        } catch {
          alert.warning(i18n("settings_reset_refresh_failed"));
          return;
        }
      }
      alert.success(i18n("settings_reset_success"));
    } catch {
      alert.error(i18n("settings_reset_failed"));
    } finally {
      setResetting(false);
    }
  };

  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={2}
      useFlexGap
      flexWrap="wrap"
    >
      <UploadButton
        disabled={loading || resetting}
        text={i18n("backup_import")}
        handleImport={open}
        onError={importFailed}
      />
      <LoadingButton
        loading={loading}
        size="small"
        variant="outlined"
        disabled={resetting}
        startIcon={<FileDownloadIcon />}
        onClick={() => open()}
      >
        {i18n("backup_export")}
      </LoadingButton>
      <LoadingButton
        loading={resetting}
        disabled={loading || !!dialog}
        size="small"
        variant="outlined"
        startIcon={<RestartAltRoundedIcon />}
        onClick={reset}
      >
        {i18n("settings_reset")}
      </LoadingButton>
      {dialog && (
        <BackupDialog
          key={dialog.backup?.encrypted ? "unlock" : "scope"}
          {...dialog}
          onUnlock={preview}
          onClose={() => setDialog(null)}
        />
      )}
    </Stack>
  );
}
