import { useCallback, useEffect, useState } from "react";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import { EditIcon } from "../../components/icons";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import MenuItem from "@mui/material/MenuItem";
import MenuCheckGlyph from "../../components/MenuCheckGlyph";
import Link from "@mui/material/Link";
import { useSetting } from "../../hooks/Setting";
import { useI18n } from "../../hooks/I18n";
import { supportsApiCapability } from "../../config/serviceSelection";
import { isApiConfigured } from "../../config/serviceSelection";
import { useAlert } from "../../hooks/Alert";
import { isAutoTranslateClipboardSupported, isExt } from "../../libs/client";
import { browser } from "../../libs/browser";
import {
  CLIPBOARD_READ_PERMISSION,
  hasClipboardReadPermission,
  requestClipboardReadPermission,
} from "../../libs/clipboard";
import Grid from "@mui/material/Grid";
import Typography from "@mui/material/Typography";
import Checkbox from "@mui/material/Checkbox";
import FormGroup from "@mui/material/FormGroup";
import FormControlLabel from "@mui/material/FormControlLabel";
import { useConfirm } from "../../hooks/Confirm";
import {
  exportOverviewBackup,
  parseOverviewBackup,
  restoreOverviewBackup,
} from "../../libs/overviewBackup";

import {
  UI_LANGS,
  TRANS_NEWLINE_LENGTH,
  OPT_LANGDETECTOR_ALL,
  OPT_SHORTCUT_TRANSLATE,
  OPT_SHORTCUT_TRANSONLY,
  OPT_SHORTCUT_STYLE,
  OPT_SHORTCUT_POPUP,
  OPT_SHORTCUT_SETTING,
  DEFAULT_BLACKLIST,
  DEFAULT_CSPLIST,
  DEFAULT_ORILIST,
  OPT_POPUP_DEFAULT_VIEW_PAGE,
  OPT_POPUP_DEFAULT_VIEW_TEXT,
  OPT_POPUP_DEFAULT_VIEW_ALL,
  MSG_CONTEXT_MENUS,
  MSG_UPDATE_CSP,
  DEFAULT_HTTP_TIMEOUT,
  OPT_LANGS_TO_REVERSED as OPT_LANGS_TO,
} from "../../config";
import { useShortcut } from "../../hooks/Shortcut";
import ShortcutInput from "./ShortcutInput";
import { useFab } from "../../hooks/Fab";
import {
  FAB_CLICK_ACTION_MENU,
  FAB_CLICK_ACTION_TRANSLATE,
  FAB_CLICK_ACTION_POPUP,
  normalizeFabAppearance,
} from "../../config/fab";
import { sendBgMsg } from "../../libs/msg";
import { tryClearCaches } from "../../libs/cache";
import { LogLevel, logger } from "../../libs/log";
import UploadButton from "./UploadButton";
import DownloadButton from "./DownloadButton";
import ValidationInput from "../../hooks/ValidationInput";
import OverviewHero from "./OverviewHero";
import FabAppearanceSetting from "./FabAppearanceSetting";

/**
 * 包装单个快捷键录入表单项组件
 */
function ShortcutItem({ action, label }) {
  const { shortcut, setShortcut } = useShortcut(action);
  return (
    <ShortcutInput value={shortcut} onChange={setShortcut} label={label} />
  );
}

/**
 * 展示扩展版快捷键的组件 (仅 Extension 模式)
 */
export function ExtCommands() {
  const [commands, setCommands] = useState([]);
  const i18n = useI18n();
  const alert = useAlert();

  useEffect(() => {
    if (browser?.commands?.getAll) {
      browser.commands
        .getAll()
        .then((cmds) => {
          if (cmds) {
            setCommands(cmds.filter((c) => c.description));
          }
        })
        .catch((err) => {
          logger.child("options").error("fetch commands error:", err);
        });
    }
  }, []);

  if (!commands || commands.length === 0) return null;

  const handleEdit = () => {
    let url = "chrome://extensions/shortcuts";
    const ua = navigator.userAgent;
    if (ua.includes("Firefox/")) {
      alert.info(i18n("firefox_shortcut_edit_hint"));
      return;
    }
    if (ua.includes("Edg/")) {
      url = "edge://extensions/shortcuts";
    } else if (ua.includes("OPR/")) {
      url = "opera://extensions/shortcuts";
    } else if (ua.includes("Brave/")) {
      url = "brave://extensions/shortcuts";
    }

    if (browser?.tabs?.create) {
      browser.tabs.create({ url });
    } else {
      window.open(url, "_blank");
    }
  };

  return (
    <Box>
      <Grid container spacing={2} columns={12}>
        {commands.map((cmd) => (
          <Grid item xs={12} sm={12} md={6} lg={6} key={cmd.name}>
            <Stack direction="row" alignItems="flex-start">
              <TextField
                size="small"
                label={cmd.description}
                value={cmd.shortcut || ""}
                fullWidth
                disabled
              />
              <IconButton
                onClick={handleEdit}
                aria-label={i18n("edit")}
                title={i18n("edit")}
              >
                <EditIcon />
              </IconButton>
            </Stack>
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}

export function AutoTranslateClipboardSetting({ value, onChange }) {
  const i18n = useI18n();
  const alert = useAlert();
  const [hasPermission, setHasPermission] = useState(null);

  const refreshPermission = useCallback(async () => {
    setHasPermission(await hasClipboardReadPermission());
  }, []);

  useEffect(() => {
    refreshPermission();

    const handlePermissionChange = (permissions) => {
      if (permissions?.permissions?.includes(CLIPBOARD_READ_PERMISSION)) {
        refreshPermission();
      }
    };
    browser?.permissions?.onAdded?.addListener?.(handlePermissionChange);
    browser?.permissions?.onRemoved?.addListener?.(handlePermissionChange);

    return () => {
      browser?.permissions?.onAdded?.removeListener?.(handlePermissionChange);
      browser?.permissions?.onRemoved?.removeListener?.(handlePermissionChange);
    };
  }, [refreshPermission]);

  const enableAutoTranslate = async () => {
    const granted = await requestClipboardReadPermission();
    setHasPermission(granted);
    if (granted) {
      onChange(true);
      alert.success(i18n("clipboard_permission_granted"));
    } else {
      onChange(false);
      alert.warning(i18n("clipboard_permission_denied"));
    }
  };

  const handleChange = async (event) => {
    if (event.target.value) {
      await enableAutoTranslate();
    } else {
      onChange(false);
    }
  };

  return (
    <Grid item xs={12} sm={12} md={6} lg={3}>
      <TextField
        select
        fullWidth
        size="small"
        name="autoTranslateClipboard"
        value={value}
        label={i18n("auto_translate_clipboard")}
        onChange={handleChange}
        helperText={
          value && hasPermission === false ? (
            <Link
              component="button"
              type="button"
              onClick={enableAutoTranslate}
            >
              {i18n("clipboard_permission_required")}
            </Link>
          ) : (
            i18n("auto_translate_clipboard_helper")
          )
        }
      >
        <MenuItem value={true}>{i18n("enable")}</MenuItem>
        <MenuItem value={false}>{i18n("disable")}</MenuItem>
      </TextField>
    </Grid>
  );
}

/**
 * 基本查词/运行设置中心页面 (Settings)
 */
export default function Settings() {
  const i18n = useI18n();
  // 设置 Hook
  const { setting, updateSetting } = useSetting();
  const alert = useAlert();
  const confirm = useConfirm();
  // 悬浮查词 FAB 浮球设置 Hook
  const { fab, updateFab } = useFab();

  // 基础表单输入状态更改回调
  const handleChange = (e) => {
    e.preventDefault();
    let { name, value } = e.target;

    // 特定联动：若是浏览器扩展模式，且修改了右键菜单或CSP规则列表，立即向后台 content script / background 发送同步消息
    switch (name) {
      case "contextMenuType":
        isExt && sendBgMsg(MSG_CONTEXT_MENUS, value);
        break;
      case "csplist":
        isExt && sendBgMsg(MSG_UPDATE_CSP, { csplist: value });
        break;
      default:
    }
    updateSetting({
      [name]: value,
    });
  };

  const handleExportError = () => alert.error(i18n("backup_export_failed"));

  // Report cache clearing only after the local or background operation completes.
  const handleClearCache = async () => {
    if (await tryClearCaches()) {
      alert.success(i18n("clear_success"));
    } else {
      alert.error(i18n("clear_failed"));
    }
  };

  const handleImport = async (data) => {
    try {
      const backup = parseOverviewBackup(data);
      if (backup.format) {
        const groups = [
          ["setting", i18n("backup_settings_group")],
          [
            "rules",
            `${i18n("global_rule")} + ${i18n("personal_rules")} (${backup.rules.length - 1})`,
          ],
          [
            "words",
            `${i18n("vocabulary_book")} (${Object.keys(backup.words).length})`,
          ],
        ];
        const selected = new Set(groups.map(([key]) => key));
        const confirmed = await confirm({
          title: i18n("import"),
          message: (
            <>
              {i18n("backup_replace_selected")}
              <FormGroup>
                {groups.map(([key, label]) => (
                  <FormControlLabel
                    key={key}
                    label={label}
                    control={
                      <Checkbox
                        defaultChecked
                        onChange={(_, checked) => {
                          if (checked) selected.add(key);
                          else selected.delete(key);
                        }}
                      />
                    }
                  />
                ))}
              </FormGroup>
            </>
          ),
          confirmText: i18n("import"),
        });
        if (!confirmed || !selected.size) return;
        await restoreOverviewBackup(backup, selected);
      } else {
        // Old files are partial settings patches and may predate FAB backups.
        await Promise.all([
          updateSetting(backup.setting),
          backup.fab && updateFab(backup.fab),
        ]);
      }
      alert.success(i18n("backup_import_success"));
    } catch {
      // JSON parse errors can contain snippets of private backup data.
      alert.error(i18n("backup_import_failed"));
    }
  };

  // 解构当前基础查词偏好设置
  const {
    uiLang,
    minLength,
    maxLength,
    clearCache,
    newlineLength = TRANS_NEWLINE_LENGTH,
    httpTimeout = DEFAULT_HTTP_TIMEOUT,
    contextMenuType = 1,
    touchModes = [2],
    blacklist = DEFAULT_BLACKLIST.join(",\n"),
    csplist = DEFAULT_CSPLIST.join(",\n"),
    orilist = DEFAULT_ORILIST.join(",\n"),
    transInterval = 100,
    langDetector = "-",
    logLevel = 1,
    preInit = true,
    skipLangs = [],
    translateVariants = true,
    parseLatex = false,
    autoTranslateClipboard = false,
    checkUpdate = true,
    popupDefaultView = OPT_POPUP_DEFAULT_VIEW_PAGE,
  } = setting;
  const normalizedPopupDefaultView = OPT_POPUP_DEFAULT_VIEW_ALL.includes(
    popupDefaultView
  )
    ? popupDefaultView
    : OPT_POPUP_DEFAULT_VIEW_PAGE;
  // 解构 FAB 悬浮球的显隐状态及点击后的默认交互行为
  const {
    isHide = false,
    fabClickAction = FAB_CLICK_ACTION_MENU,
    hideExceptionList = "",
  } = fab || {};
  const { halfHide } = normalizeFabAppearance(fab);

  return (
    <Box>
      <OverviewHero />
      <Stack spacing={3}>
        {/* 数据导入导出控制条 */}
        <Stack
          direction="row"
          alignItems="center"
          spacing={2}
          useFlexGap
          flexWrap="wrap"
        >
          <UploadButton text={i18n("import")} handleImport={handleImport} />
          <DownloadButton
            handleData={exportOverviewBackup}
            text={i18n("backup_export")}
            fileName={`kiss-backup_${Date.now()}.json`}
            onError={handleExportError}
          />
          <DownloadButton
            handleData={() => JSON.stringify({ ...setting, fab }, null, 2)}
            text={i18n("backup_settings_only")}
            fileName={`kiss-setting_v2_${Date.now()}.json`}
            onError={handleExportError}
          />
          <Typography variant="body2" color="text.secondary">
            {i18n("backup_description")}
          </Typography>
        </Stack>

        {/* 基础参数网格配置区 */}
        <Box className="kt-overview-settings">
          <Typography className="kt-options-section-title">
            {i18n("general")}
          </Typography>
          <Grid container columns={12}>
            {/* 设置面板用户界面语言 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="uiLang"
                value={uiLang}
                label={i18n("ui_lang")}
                onChange={handleChange}
              >
                {UI_LANGS.map(([lang, name]) => (
                  <MenuItem key={lang} value={lang}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            {/* 工具栏弹窗打开时默认显示的界面 (仅 Extension 模式) */}
            {isExt && (
              <Grid item xs={12} sm={12} md={6} lg={6}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  name="popupDefaultView"
                  value={normalizedPopupDefaultView}
                  label={i18n("popup_default_view")}
                  onChange={handleChange}
                >
                  <MenuItem value={OPT_POPUP_DEFAULT_VIEW_PAGE}>
                    {i18n("popup_default_view_page")}
                  </MenuItem>
                  <MenuItem value={OPT_POPUP_DEFAULT_VIEW_TEXT}>
                    {i18n("popup_default_view_text")}
                  </MenuItem>
                </TextField>
              </Grid>
            )}
            {/* 页面打开时是否预先初始化运行环境 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="preInit"
                value={preInit}
                label={i18n("if_pre_init")}
                onChange={handleChange}
              >
                <MenuItem value={true}>{i18n("enable")}</MenuItem>
                <MenuItem value={false}>{i18n("disable")}</MenuItem>
              </TextField>
            </Grid>
            {isAutoTranslateClipboardSupported && (
              <AutoTranslateClipboardSetting
                value={autoTranslateClipboard}
                onChange={(value) =>
                  updateSetting({ autoTranslateClipboard: value })
                }
              />
            )}
            {/* Choose the action triggered by clicking the floating button. */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="fabClickAction"
                value={fabClickAction}
                label={i18n("fab_click_action")}
                onChange={(e) => updateFab({ fabClickAction: e.target.value })}
              >
                <MenuItem value={FAB_CLICK_ACTION_MENU}>
                  {i18n("fab_click_menu")}
                </MenuItem>
                <MenuItem value={FAB_CLICK_ACTION_TRANSLATE}>
                  {i18n("fab_click_translate")}
                </MenuItem>
                <MenuItem value={FAB_CLICK_ACTION_POPUP}>
                  {i18n("fab_click_popup")}
                </MenuItem>
              </TextField>
            </Grid>
            {/* 单个 DOM 文本块触发网页翻译的最小有效文本长度 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ValidationInput
                fullWidth
                size="small"
                label={i18n("min_translate_length")}
                type="number"
                name="minLength"
                value={minLength}
                onChange={handleChange}
                min={1}
                max={100}
              />
            </Grid>
            {/* 允许发起单次网页段落翻译的最长文本限制 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ValidationInput
                fullWidth
                size="small"
                label={i18n("max_translate_length")}
                type="number"
                name="maxLength"
                value={maxLength}
                onChange={handleChange}
                min={100}
                max={100000}
              />
            </Grid>
            {/* 网页中单个纯文本换行符被当作真换行截断句子的数量 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ValidationInput
                fullWidth
                size="small"
                label={i18n("num_of_newline_characters")}
                type="number"
                name="newlineLength"
                value={newlineLength}
                onChange={handleChange}
                min={1}
                max={1000}
              />
            </Grid>
            {/* DOM 段落网页翻译扫描定时查询轮询间隔时间 (ms) */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ValidationInput
                fullWidth
                size="small"
                label={i18n("translate_interval")}
                type="number"
                name="transInterval"
                value={transInterval}
                onChange={handleChange}
                min={1}
                max={2000}
              />
            </Grid>
            {/* 全局接口 HTTP 网络请求超时阈值 (s) */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <ValidationInput
                fullWidth
                size="small"
                label={i18n("http_timeout")}
                type="number"
                name="httpTimeout"
                value={httpTimeout}
                onChange={handleChange}
                min={1}
                max={600}
              />
            </Grid>
            {/* 移动端/触屏端特定的触摸手势快捷翻译触发方式 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="touchModes"
                value={touchModes}
                label={i18n("touch_translate_shortcut")}
                onChange={handleChange}
                SelectProps={{
                  multiple: true,
                  // 多选关闭态 trigger 显示纯文本 join；勾选字形只留在菜单行内。
                  renderValue: (selected) =>
                    selected
                      .map((item) => i18n(`touch_tap_${item}`))
                      .join(", "),
                }}
              >
                {[0, 2, 3, 4, 5, 6, 7].map((item) => (
                  <MenuItem key={item} value={item}>
                    <MenuCheckGlyph
                      checked={
                        Array.isArray(touchModes) && touchModes.includes(item)
                      }
                      style={{ marginRight: 10 }}
                    />
                    {i18n(`touch_tap_${item}`)}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            {/* 浏览器右键上下文菜单的展示层级 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="contextMenuType"
                value={contextMenuType}
                label={i18n("context_menus")}
                onChange={handleChange}
              >
                <MenuItem value={0}>{i18n("hide_context_menus")}</MenuItem>
                <MenuItem value={1}>{i18n("simple_context_menus")}</MenuItem>
                <MenuItem value={2}>{i18n("secondary_context_menus")}</MenuItem>
              </TextField>
            </Grid>
            {/* 网页首选的语言自动检测服务组件 (如 Chrome Builtin, FastText 或 API) */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="langDetector"
                value={langDetector}
                label={i18n("detected_lang")}
                onChange={handleChange}
              >
                <MenuItem value={"-"}>{i18n("disable")}</MenuItem>
                {OPT_LANGDETECTOR_ALL.map((item) => (
                  <MenuItem value={item} key={item}>
                    {item}
                  </MenuItem>
                ))}
                {!OPT_LANGDETECTOR_ALL.includes(langDetector) &&
                  langDetector !== "-" &&
                  !(setting.transApis || []).some(
                    (api) =>
                      api.apiSlug === langDetector &&
                      !api.isDisabled &&
                      isApiConfigured(api) &&
                      supportsApiCapability(api, "detectLanguage")
                  ) && (
                    <MenuItem value={langDetector}>
                      {i18n("service_configured_unavailable")}
                    </MenuItem>
                  )}
                {(setting.transApis || [])
                  .filter(
                    (api) =>
                      !api.isDisabled &&
                      isApiConfigured(api) &&
                      supportsApiCapability(api, "detectLanguage")
                  )
                  .map((api) => (
                    <MenuItem key={api.apiSlug} value={api.apiSlug}>
                      {api.apiName}
                    </MenuItem>
                  ))}
              </TextField>
            </Grid>
            {/* Translate variants of the same language, such as Simplified and Traditional Chinese. */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="translateVariants"
                value={translateVariants}
                label={i18n("translate_variants")}
                helperText={i18n("translate_variants_helper")}
                onChange={handleChange}
              >
                <MenuItem value={true}>{i18n("enable")}</MenuItem>
                <MenuItem value={false}>{i18n("disable")}</MenuItem>
              </TextField>
            </Grid>
            {/* Render inline LaTeX as Unicode only when explicitly enabled. */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="parseLatex"
                value={parseLatex}
                label={i18n("parse_latex")}
                helperText={i18n("parse_latex_helper")}
                onChange={handleChange}
              >
                <MenuItem value={true}>{i18n("enable")}</MenuItem>
                <MenuItem value={false}>{i18n("disable")}</MenuItem>
              </TextField>
            </Grid>
            {/* 日志记录详细层级 (Error/Info/Debug 等) */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="logLevel"
                value={logLevel}
                label={i18n("log_level")}
                helperText={i18n("diagnostics_console_hint")}
                onChange={handleChange}
              >
                {Object.values(LogLevel).map(({ value, name }) => (
                  <MenuItem value={value} key={value}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            {/* 是否在进入设置页时自动检查更新 */}
            <Grid item xs={12} sm={12} md={6} lg={6}>
              <TextField
                select
                fullWidth
                size="small"
                name="checkUpdate"
                value={checkUpdate}
                label={i18n("check_update")}
                helperText={i18n("check_update_helper")}
                onChange={handleChange}
              >
                <MenuItem value={true}>{i18n("enable")}</MenuItem>
                <MenuItem value={false}>{i18n("disable")}</MenuItem>
              </TextField>
            </Grid>
          </Grid>
        </Box>

        {/* 翻译跳过语言：遇到选中的目标语言时跳过自动网页翻译 */}
        <TextField
          select
          size="small"
          label={i18n("skip_langs")}
          helperText={i18n("skip_langs_helper")}
          name="skipLangs"
          value={skipLangs}
          onChange={handleChange}
          SelectProps={{
            multiple: true,
            // 多选关闭态 trigger 显示纯文本 join；勾选字形只留在菜单行内。
            renderValue: (selected) =>
              selected
                .map(
                  (langKey) =>
                    OPT_LANGS_TO.find(([k]) => k === langKey)?.[1] ?? langKey
                )
                .join(", "),
          }}
        >
          {OPT_LANGS_TO.map(([langKey, langName]) => (
            <MenuItem key={langKey} value={langKey}>
              <MenuCheckGlyph
                checked={
                  Array.isArray(skipLangs) && skipLangs.includes(langKey)
                }
                style={{ marginRight: 10 }}
              />
              {langName}
            </MenuItem>
          ))}
        </TextField>

        {/* 是否全局隐藏内容页面右侧的悬浮查词小图标 FAB */}
        <TextField
          select
          fullWidth
          size="small"
          name="isHide"
          value={isHide}
          label={i18n("hide_fab_button")}
          onChange={(e) => {
            updateFab({ isHide: e.target.value });
          }}
        >
          <MenuItem value={false}>{i18n("show")}</MenuItem>
          <MenuItem value={true}>{i18n("hide")}</MenuItem>
        </TextField>

        <TextField
          select
          fullWidth
          size="small"
          name="halfHide"
          value={halfHide}
          label={i18n("fab_half_hide")}
          helperText={i18n("fab_half_hide_helper")}
          onChange={(e) => updateFab({ halfHide: e.target.value })}
        >
          <MenuItem value={true}>{i18n("enable")}</MenuItem>
          <MenuItem value={false}>{i18n("disable")}</MenuItem>
        </TextField>

        <FabAppearanceSetting fab={fab} onChange={updateFab} />

        <TextField
          fullWidth
          size="small"
          multiline
          maxRows={10}
          name="hideExceptionList"
          value={hideExceptionList}
          label={i18n("fab_exception_list")}
          helperText={i18n("fab_exception_list_helper")}
          onChange={(e) => updateFab({ hideExceptionList: e.target.value })}
        />

        {/* 网页翻译的黑名单域名正则排除列表 (一行一条) */}
        <TextField
          size="small"
          label={i18n("translate_blacklist")}
          helperText={i18n("pattern_helper")}
          name="blacklist"
          value={blacklist}
          onChange={handleChange}
          maxRows={10}
          multiline
        />

        {/* 扩展专属的高级网络设置 (只在 Extension 模式下展示) */}
        {isExt ? (
          <>
            {/* 是否在浏览器关闭/重启时自动清空网页翻译的已缓存译文 */}
            <TextField
              select
              fullWidth
              size="small"
              name="clearCache"
              value={clearCache}
              label={i18n("if_clear_cache")}
              onChange={handleChange}
              helperText={
                <Link component="button" onClick={handleClearCache}>
                  {i18n("clear_all_cache_now")}
                </Link>
              }
            >
              <MenuItem value={false}>{i18n("clear_cache_never")}</MenuItem>
              <MenuItem value={true}>{i18n("clear_cache_restart")}</MenuItem>
            </TextField>

            {/* 跨域安全 CSP 旁路加载白名单与 Ori 白名单 */}
            <TextField
              size="small"
              label={i18n("disabled_orilist")}
              helperText={i18n(
                "plugin_origin_rules_merged",
                "已启用插件声明的 Origin 地址由宿主另外去重合并，不写入此名单。"
              )}
              name="orilist"
              value={orilist}
              onChange={handleChange}
              multiline
            />
            <TextField
              size="small"
              label={i18n("disabled_csplist")}
              helperText={
                i18n("pattern_helper") + " " + i18n("disabled_csplist_helper")
              }
              name="csplist"
              value={csplist}
              onChange={handleChange}
              multiline
            />

            <ExtCommands />
          </>
        ) : (
          // 油猴脚本环境运行：渲染脚本侧注册的全局热键录入面板
          <>
            <Box>
              <Grid container spacing={2} columns={12}>
                <Grid item xs={12} sm={12} md={6} lg={6}>
                  <ShortcutItem
                    action={OPT_SHORTCUT_TRANSLATE}
                    label={i18n("toggle_translate_shortcut")}
                  />
                </Grid>
                <Grid item xs={12} sm={12} md={6} lg={6}>
                  <ShortcutItem
                    action={OPT_SHORTCUT_TRANSONLY}
                    label={i18n("toggle_transonly_shortcut")}
                  />
                </Grid>
                <Grid item xs={12} sm={12} md={6} lg={6}>
                  <ShortcutItem
                    action={OPT_SHORTCUT_STYLE}
                    label={i18n("toggle_style_shortcut")}
                  />
                </Grid>
                <Grid item xs={12} sm={12} md={6} lg={6}>
                  <ShortcutItem
                    action={OPT_SHORTCUT_POPUP}
                    label={i18n("toggle_popup_shortcut")}
                  />
                </Grid>
                <Grid item xs={12} sm={12} md={6} lg={6}>
                  <ShortcutItem
                    action={OPT_SHORTCUT_SETTING}
                    label={i18n("open_setting_shortcut")}
                  />
                </Grid>
              </Grid>
            </Box>
          </>
        )}
      </Stack>
    </Box>
  );
}
