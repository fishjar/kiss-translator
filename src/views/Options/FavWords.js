import { resolveAiDictApiSetting } from "../../libs/aiDictionary";
import Stack from "@mui/material/Stack";
import { useId, useMemo, useRef, useState } from "react";
import { useRevealSearchTarget } from "./SettingsSearchTarget";
import Typography from "@mui/material/Typography";
import Accordion from "@mui/material/Accordion";
import AccordionSummary from "@mui/material/AccordionSummary";
import AccordionDetails from "@mui/material/AccordionDetails";
import {
  ClearAllIcon,
  CodeRoundedIcon,
  DescriptionRoundedIcon,
  EventNoteIcon,
  ExpandMoreIcon,
  TableChartRoundedIcon,
} from "../../components/icons";
import Tabs from "@mui/material/Tabs";
import Tab from "@mui/material/Tab";
import { useI18n } from "../../hooks/I18n";
import Box from "@mui/material/Box";
import { useFavWords } from "../../hooks/FavWords";
import DictCont from "../Selection/DictCont";
import AiDictCont from "../Selection/AiDictCont";
import SugCont from "../Selection/SugCont";
import Zdic from "../Selection/Zdic";
import DownloadButton from "./DownloadButton";
import UploadButton from "./UploadButton";
import Button from "@mui/material/Button";
import Link from "@mui/material/Link";
import Alert from "@mui/material/Alert";
import {
  isSingleChineseChar,
  isValidWord,
  isValidWordOrPhrase,
  normalizePhrase,
} from "../../libs/utils";
import { isValidSubtitleWordOrPhrase } from "../../subtitle/vocabularyUtils";
import { logger } from "../../libs/log";
import { useConfirm } from "../../hooks/Confirm";
import { useSetting } from "../../hooks/Setting";
import { dictHandlers } from "../Selection/DictHandler";
import {
  DEFAULT_SETTING,
  DEFAULT_TRANBOX_SETTING,
  OPT_DICT_MAP,
  resolveApiPromptList,
} from "../../config";

function getSafeSourceUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : "";
  } catch {
    return "";
  }
}

/**
 * 解析单行（逗号或制表符分隔）的列数组；若引号未闭合则保留前导引号，
 * 让上层词元校验把它视为异常行丢弃而不吞并后续有效行。
 */
function parseSingleLineColumns(line) {
  const columns = [];
  let field = "";
  let inQuotes = false;
  let fieldHasContent = false;
  let afterClosingQuote = false;
  let quoteStartIndex = -1;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterClosingQuote = true;
          quoteStartIndex = -1;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldHasContent && !afterClosingQuote) {
      field = "";
      inQuotes = true;
      quoteStartIndex = i;
      continue;
    }

    if (ch === "," || ch === "\t") {
      columns.push(field);
      field = "";
      fieldHasContent = false;
      afterClosingQuote = false;
      continue;
    }

    if (afterClosingQuote && ch === " ") {
      continue;
    }

    if (!fieldHasContent && ch === " ") {
      field += ch;
      continue;
    }

    fieldHasContent = true;
    afterClosingQuote = false;
    field += ch;
  }

  if (inQuotes && quoteStartIndex !== -1) {
    columns.push(line.slice(quoteStartIndex));
  } else {
    columns.push(field);
  }
  return columns;
}

/**
 * 解析导入的 CSV / TSV / TXT 文本为二维字段记录数组：
 * - 自动去除文件开头的 UTF-8 BOM（\uFEFF）并兼容 CRLF / LF；
 * - 正确处理双引号包裹字段、转义引号（""）以及含换行符的带引号释义/例句列，避免跨行字段被拆成伪记录；
 * - 制表符（\t）在引号外同样作为列分隔符，避免把 TSV 的词和释义拼成一个短语；
 * - 若文件末尾仍有未闭合引号，则仅对异常起始行之后的尾部按行回退解析，避免吞并后续正常行。
 */
function parseImportedCsvRecords(rawData) {
  const text = String(rawData || "").replace(/^\uFEFF/, "");
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let fieldHasContent = false;
  let afterClosingQuote = false;
  let recordStartIndex = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterClosingQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldHasContent && !afterClosingQuote) {
      // 允许引号前有前导空格（如 '  "take   off"  '）
      field = "";
      inQuotes = true;
      continue;
    }

    if (ch === "," || ch === "\t") {
      row.push(field);
      field = "";
      fieldHasContent = false;
      afterClosingQuote = false;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      records.push(row);
      row = [];
      field = "";
      fieldHasContent = false;
      afterClosingQuote = false;
      recordStartIndex = i + 1;
      continue;
    }

    if (afterClosingQuote && ch === " ") {
      continue;
    }

    if (!fieldHasContent && ch === " ") {
      field += ch;
      continue;
    }

    fieldHasContent = true;
    afterClosingQuote = false;
    field += ch;
  }

  if (inQuotes) {
    // 行首引号到文件末尾仍未闭合：从该异常记录起点按行回退，保住后续词条
    const tailLines = text.slice(recordStartIndex).split(/\r\n|\r|\n/);
    for (const line of tailLines) {
      if (line.length > 0) records.push(parseSingleLineColumns(line));
    }
  } else if (row.length > 0 || field.length > 0) {
    row.push(field);
    records.push(row);
  }

  return records;
}

// 识别本页 CSV 导出生成的表头行，防止再导入时把表头第一列 "Word" 误当成生词保存；
// 单列纯文本中的 "Word"（列数 < 3）不受影响。
function isExportedCsvHeader(columns) {
  return (
    columns.length >= 3 &&
    columns[0].trim().toLowerCase() === "word" &&
    columns[1].trim().toLowerCase() === "phonetic" &&
    columns[2].trim().toLowerCase() === "definition"
  );
}

/**
 * 单个生词的折叠手风琴面板组件
 *
 * @param {Object} props
 * @param {string} props.word - 生词/词组文本
 * @param {number} props.index - 单词在生词表中的序号
 */
function FavAccordion({
  word,
  index,
  createdAt,
  phonetic,
  definition,
  examples,
  source,
  tranboxSetting,
  transApis,
  prompts,
}) {
  // 控制当前手风琴展开与收起状态
  const [expanded, setExpanded] = useState(false);
  // 提取配置中用户选择的查词词典 (enDict) 和联想源 (enSug)
  const { enDict, enSug, aiDictApiSlug, aiDictPromptSlug, fromLang, toLang } =
    tranboxSetting || DEFAULT_TRANBOX_SETTING;
  const i18n = useI18n();
  const [dictTab, setDictTab] = useState("default");
  const dictionaryTabsId = useId();
  const defaultDictionaryTabId = `${dictionaryTabsId}-default-tab`;
  const defaultDictionaryPanelId = `${dictionaryTabsId}-default-panel`;
  const aiDictionaryTabId = `${dictionaryTabsId}-ai-tab`;
  const aiDictionaryPanelId = `${dictionaryTabsId}-ai-panel`;
  const isWordOrPhrase = useMemo(() => isValidWordOrPhrase(word), [word]);
  const isChineseChar = useMemo(() => isSingleChineseChar(word), [word]);
  const defaultDictAvailable =
    (isWordOrPhrase && OPT_DICT_MAP.has(enDict)) || isChineseChar;
  const aiDictApiSetting = useMemo(
    () =>
      resolveAiDictApiSetting({
        aiDictApiSlug,
        aiDictPromptSlug,
        prompts,
        transApis,
      }),
    [aiDictApiSlug, aiDictPromptSlug, prompts, transApis]
  );
  const aiDictAvailable = Boolean(word?.trim() && aiDictApiSetting);
  const definitionPreview = String(definition || "").trim();
  const partOfSpeech = definitionPreview.match(
    /^(?:adj|adv|art|aux|conj|det|interj|num|prep|pron|n|v)(?:\.|(?=\s|$))/i
  )?.[0];
  const savedExamples = useMemo(
    () =>
      (Array.isArray(examples) ? examples : [])
        .map((item) => ({
          eng: typeof item?.eng === "string" ? item.eng.trim() : "",
          chs: typeof item?.chs === "string" ? item.chs.trim() : "",
        }))
        .filter((item) => item.eng),
    [examples]
  );
  const sourceSentence =
    typeof source?.sentence === "string" ? source.sentence.trim() : "";
  const sourceUrl = typeof source?.url === "string" ? source.url.trim() : "";
  const safeSourceUrl = sourceUrl ? getSafeSourceUrl(sourceUrl) : "";

  // 展开折叠切换处理
  const handleChange = (e) => {
    setExpanded((pre) => !pre);
  };

  return (
    <Accordion
      className="kt-word-card"
      expanded={expanded}
      onChange={handleChange}
    >
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Box className="kt-word-card__summary">
          <Box className="kt-word-card__copy">
            <Box className="kt-word-card__word-row">
              <Typography component="strong">{word}</Typography>
              {phonetic && (
                <Typography component="span">/{phonetic}/</Typography>
              )}
              {partOfSpeech && <em>{partOfSpeech}</em>}
            </Box>
            {definitionPreview && <small>{definitionPreview}</small>}
          </Box>
          <Typography component="time">
            {createdAt
              ? new Date(createdAt).toLocaleDateString()
              : `#${index + 1}`}
          </Typography>
        </Box>
      </AccordionSummary>
      <AccordionDetails>
        {/* 仅在展开时懒加载渲染词典解释与联想提示组件，以提升长列表性能 */}
        {expanded && (
          <Stack spacing={2}>
            {(sourceSentence || sourceUrl) && (
              <Box className="kt-word-card__source">
                <Typography className="kt-word-card__source-title">
                  {i18n("favorite_word_source", "来源")}
                </Typography>
                <Box className="kt-word-card__source-content">
                  {sourceSentence && (
                    <Typography className="kt-word-card__source-item">
                      <strong>
                        {i18n("favorite_word_source_sentence", "句子")}：
                      </strong>
                      {sourceSentence}
                    </Typography>
                  )}
                  {sourceUrl && (
                    <Typography className="kt-word-card__source-item">
                      <strong>
                        {i18n("favorite_word_source_url", "网页")}：
                      </strong>
                      {safeSourceUrl ? (
                        <Link
                          href={safeSourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {sourceUrl}
                        </Link>
                      ) : (
                        sourceUrl
                      )}
                    </Typography>
                  )}
                </Box>
              </Box>
            )}
            {savedExamples.length > 0 && (
              <Box className="kt-word-card__examples">
                <Typography className="kt-word-card__source-title">
                  {i18n("favorite_word_examples", "例句")}
                </Typography>
                <Box className="kt-word-card__source-content">
                  {savedExamples.map((example, exIdx) => (
                    <Box
                      key={`${example.eng}-${exIdx}`}
                      className="kt-word-card__example-item"
                    >
                      <Typography className="kt-word-card__source-item">
                        {example.eng}
                      </Typography>
                      {example.chs && (
                        <Typography className="kt-word-card__example-translation">
                          {example.chs}
                        </Typography>
                      )}
                    </Box>
                  ))}
                </Box>
              </Box>
            )}
            {(defaultDictAvailable || aiDictAvailable) && (
              <Box>
                {aiDictAvailable ? (
                  <>
                    <Tabs
                      value={defaultDictAvailable ? dictTab : "ai"}
                      onChange={(_, value) => setDictTab(value)}
                      variant="scrollable"
                      allowScrollButtonsMobile
                      aria-label={`${word} ${i18n("default_dict", "Dictionary")}`}
                      sx={{ minHeight: 36, mb: 1 }}
                    >
                      {defaultDictAvailable && (
                        <Tab
                          id={defaultDictionaryTabId}
                          aria-controls={defaultDictionaryPanelId}
                          value="default"
                          label={i18n("default_dict", "默认词典")}
                          sx={{ minHeight: 36, py: 0.5 }}
                        />
                      )}
                      <Tab
                        id={aiDictionaryTabId}
                        aria-controls={aiDictionaryPanelId}
                        value="ai"
                        label={i18n("ai_dict", "AI词典")}
                        sx={{ minHeight: 36, py: 0.5 }}
                      />
                    </Tabs>
                    <Box
                      id={defaultDictionaryPanelId}
                      role="tabpanel"
                      aria-labelledby={
                        defaultDictAvailable
                          ? defaultDictionaryTabId
                          : undefined
                      }
                      hidden={!defaultDictAvailable || dictTab !== "default"}
                    >
                      {defaultDictAvailable && dictTab === "default" && (
                        <>
                          {isWordOrPhrase && OPT_DICT_MAP.has(enDict) && (
                            <DictCont
                              text={word}
                              enDict={enDict}
                              source={source}
                            />
                          )}
                          {isChineseChar && <Zdic text={word} />}
                        </>
                      )}
                    </Box>
                    <Box
                      id={aiDictionaryPanelId}
                      role="tabpanel"
                      aria-labelledby={aiDictionaryTabId}
                      hidden={defaultDictAvailable && dictTab !== "ai"}
                    >
                      {(!defaultDictAvailable || dictTab === "ai") && (
                        <AiDictCont
                          text={word}
                          fromLang={fromLang}
                          speechLang={fromLang}
                          toLang={toLang}
                          apiSetting={aiDictApiSetting}
                          source={source}
                          canFavorite={isWordOrPhrase}
                        />
                      )}
                    </Box>
                  </>
                ) : (
                  <>
                    {isWordOrPhrase && OPT_DICT_MAP.has(enDict) && (
                      <DictCont text={word} enDict={enDict} source={source} />
                    )}
                    {isChineseChar && <Zdic text={word} />}
                  </>
                )}
              </Box>
            )}
            <SugCont text={word} enSug={enSug} />
          </Stack>
        )}
      </AccordionDetails>
    </Accordion>
  );
}

/**
 * 生词本管理器主页面组件 (用于查看、检索、清空和导入导出收藏的词汇)
 */
export default function FavWords() {
  const i18n = useI18n();
  const [showMoreExports, setShowMoreExports] = useState(false);
  useRevealSearchTarget(setShowMoreExports, ["export_translation"]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const pendingSave = useRef(false);
  // 全局生词管理 Hook，提供生词字典、单纯单词列表、合并导入与清空方法
  const { favList, wordList, mergeWords, clearWords } = useFavWords();
  const { setting } = useSetting();
  const { transApis, prompts, subtitleSetting, tranboxSetting } =
    setting || DEFAULT_SETTING;
  const resolvedTransApis = useMemo(
    () => resolveApiPromptList(transApis, prompts, subtitleSetting),
    [prompts, subtitleSetting, transApis]
  );
  const confirm = useConfirm();

  const persistWords = async (operation) => {
    if (pendingSave.current) return;
    pendingSave.current = true;
    setSaving(true);
    setSaveError("");
    try {
      await operation();
    } catch (error) {
      logger.child("options").error("save favorite words", error);
      setSaveError(i18n("error_got_some_wrong"));
    } finally {
      pendingSave.current = false;
      setSaving(false);
    }
  };

  // Parse the first CSV/TXT column and wait for persistence before releasing the action.
  // 使用多语种词元校验规则与字幕收藏保持一致，兼容旧版带连字符词缀（排除纯连字符），
  // 并在检测到导出 CSV 表头时丢弃表头及其之前的视频标题/链接元数据行。
  const handleImport = (data) =>
    persistWords(async () => {
      const records = parseImportedCsvRecords(data);
      const headerIndex = records.findIndex(isExportedCsvHeader);
      const dataRecords =
        headerIndex !== -1 ? records.slice(headerIndex + 1) : records;
      const newWords = dataRecords
        .map((columns) => normalizePhrase(columns[0]))
        .filter(
          (word) =>
            isValidSubtitleWordOrPhrase(word) ||
            (/[a-zA-Z]/.test(word) && isValidWord(word))
        );
      await mergeWords(newWords);
    });

  // Keep the confirmation and write within the pending action boundary.
  const handleClearWords = async () => {
    await persistWords(async () => {
      const isConfirmed = await confirm({
        confirmText: i18n("confirm_title"),
        cancelText: i18n("cancel"),
      });
      if (isConfirmed) await clearWords();
    });
  };

  // 导出为格式化纯文本 (.txt) 格式方法
  const handleExportTxt = async () => {
    const fullWordData = [];

    // 从全局内存的 map / map 数据结构中读取收藏的完整释义字段
    for (const [word, data] of favList) {
      fullWordData.push({
        word,
        phonetic: data.phonetic || "",
        definition: data.definition || "",
        examples: data.examples || [],
        timestamp: data.timestamp || null,
      });
    }

    const lines = [];
    lines.push("生词本导出文件");
    lines.push(`导出时间: ${new Date().toLocaleString("zh-CN")}`);
    lines.push("");

    fullWordData.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.word}`);

      // 提取并展示包裹方括号的干净音标
      const cleanPhonetic = item.phonetic;
      if (cleanPhonetic) {
        lines.push(`   音标: [${cleanPhonetic}]`);
      }

      if (item.definition) {
        lines.push(`   释义: ${item.definition}`);
      }

      // 如果有保存的例句，最多导出 3 条（字幕例句 + 词典例句）
      if (item.examples && item.examples.length > 0) {
        lines.push("   例句:");
        item.examples.slice(0, 3).forEach((example, exIndex) => {
          lines.push(`   ${exIndex + 1}. ${example.eng}`);
          if (example.chs) {
            lines.push(`      ${example.chs}`);
          }
        });
      }

      // 导出关联的 YouTube 视频定位播放 URL
      if (item.timestamp) {
        const totalSeconds = Math.floor(item.timestamp / 1000);
        const videoLink = `https://www.youtube.com/watch?t=${totalSeconds}`;
        lines.push(`   视频链接: ${videoLink}`);
      }

      lines.push(""); // 空行分隔
    });

    return lines.join("\n");
  };

  // 导出为适合 Excel/Anki 导入的 CSV 电子表格格式方法
  const handleExportCsv = async () => {
    const fullWordData = [];

    for (const [word, data] of favList) {
      fullWordData.push({
        word,
        phonetic: data.phonetic || "",
        definition: data.definition || "",
        examples: data.examples || [],
        timestamp: data.timestamp || null,
      });
    }

    // 表头定义，包含音标、基本释义、例句与译文、视频跳链
    const header =
      "Word,Phonetic,Definition,Example1,Translation1,Example2,Translation2,Video Link";
    const rows = fullWordData.map((item) => {
      // 转义 CSV 字段以防逗号与双引号断句冲突
      const escapeCSVField = (field) => {
        if (!field) return '""';
        return `"${field.toString().replace(/"/g, '""')}"`;
      };

      const cleanPhonetic = item.phonetic;
      const phonetic = cleanPhonetic ? `[${cleanPhonetic}]` : "";
      const definition = item.definition || "";

      let example1 = "";
      let translation1 = "";
      let example2 = "";
      let translation2 = "";

      // 提取最多两个例句
      if (item.examples && item.examples.length > 0) {
        example1 = item.examples[0].eng || "";
        translation1 = item.examples[0].chs || "";
      }

      if (item.examples && item.examples.length > 1) {
        example2 = item.examples[1].eng || "";
        translation2 = item.examples[1].chs || "";
      }

      let videoLink = "";
      if (item.timestamp) {
        const totalSeconds = Math.floor(item.timestamp / 1000);
        videoLink = `https://www.youtube.com/watch?t=${totalSeconds}`;
      }

      return `${escapeCSVField(item.word)},${escapeCSVField(phonetic)},${escapeCSVField(definition)},${escapeCSVField(example1)},${escapeCSVField(translation1)},${escapeCSVField(example2)},${escapeCSVField(translation2)},${escapeCSVField(videoLink)}`;
    });

    const csvContent = [
      `"生词本导出文件",,,,,,,`,
      `,,,,,,,,`,
      header,
      ...rows,
    ].join("\n");

    // 添加 BOM 字节头 (\uFEFF) 强行让 Windows 记事本与 Excel 使用 UTF-8 编码解析中文，杜绝乱码
    return "\uFEFF" + csvContent;
  };

  // 导出为格式美观的 Markdown (.md) 电子学习笔记格式
  const handleExportMd = async () => {
    const fullWordData = [];

    for (const [word, data] of favList) {
      fullWordData.push({
        word,
        phonetic: data.phonetic || "",
        definition: data.definition || "",
        examples: data.examples || [],
        timestamp: data.timestamp || null,
      });
    }

    const lines = [];
    lines.push("# 生词本导出文件");
    lines.push(`_导出时间: ${new Date().toLocaleString("zh-CN")}_`);
    lines.push("");

    fullWordData.forEach((item, index) => {
      lines.push(`${index + 1}. **${item.word}**`);

      const cleanPhonetic = item.phonetic;
      if (cleanPhonetic) {
        lines.push(`   *音标 Phonetic:* [${cleanPhonetic}]`);
      }

      if (item.definition) {
        lines.push(`   *释义 Definition:* ${item.definition}`);
      }

      if (item.examples && item.examples.length > 0) {
        lines.push("   *例句 Examples:*");
        item.examples.slice(0, 3).forEach((example, exIndex) => {
          lines.push(`   ${exIndex + 1}. ${example.eng}`);
          if (example.chs) {
            lines.push(`      ${example.chs}`);
          }
        });
      }

      if (item.timestamp) {
        const totalSeconds = Math.floor(item.timestamp / 1000);
        const videoLink = `https://www.youtube.com/watch?t=${totalSeconds}`;
        lines.push(
          `   *视频链接 Video Link:* [跳转到视频时间点](${videoLink})`
        );
      }

      lines.push("");
    });

    return lines.join("\n");
  };

  // 实时调用词典 API 生成包含完整第三方释义的导出文本
  const handleTranslation = async () => {
    const { enDict } = setting?.tranboxSetting;
    const dict = dictHandlers[enDict];
    if (!dict) return "";

    const tranList = [];
    // REVIEW: 循环中串行 await 查词请求。若生词本中存在大量单词，这会导致严重的 HTTP 请求堆积、耗时极长乃至超时。建议改为并发限制（Pool分批）请求，以提升生成速度。
    for (const word of wordList) {
      try {
        const data = await dict.apiFn(word);
        const title = `## ${dict.reWord(data) || word}`;
        const tran = dict
          .toText(data)
          .map((line) => `- ${line}`)
          .join("\n");
        tranList.push([title, tran].join("\n"));
      } catch (err) {
        logger.child("options").error("export translation", err);
      }
    }

    return tranList.join("\n\n");
  };

  return (
    <Box>
      <Stack spacing={3}>
        {/* 生词本操作说明提示条 */}
        <Alert severity="info">{i18n("favorite_words_helper")}</Alert>
        {saveError && <Alert severity="error">{saveError}</Alert>}

        {/* 导入、导出以及清空控制操作按钮栏 */}
        <Stack
          className="kt-word-toolbar"
          direction="row"
          alignItems="center"
          spacing={2}
          useFlexGap
          flexWrap="wrap"
        >
          {/* 上传导入纯文本生词本按钮 */}
          <UploadButton
            text={i18n("import")}
            handleImport={handleImport}
            fileType="text"
            fileExts={[".txt", ".csv"]}
          />

          {/* 带释义与例句的 CSV 导出按钮 */}
          <DownloadButton
            handleData={handleExportCsv}
            text={i18n("export") + " (CSV)"}
            fileName={`kiss-words_${Date.now()}.csv`}
            icon={TableChartRoundedIcon}
          />
          <Button
            size="small"
            variant="text"
            aria-expanded={showMoreExports}
            onClick={() => setShowMoreExports((current) => !current)}
            endIcon={<ExpandMoreIcon />}
          >
            {i18n("more")}
          </Button>
          {/* 一键清空所有生词 */}
          <Button
            size="small"
            variant="outlined"
            onClick={handleClearWords}
            disabled={saving}
            startIcon={<ClearAllIcon />}
          >
            {i18n("clear_all")}
          </Button>
        </Stack>

        {showMoreExports && (
          <Box className="kt-word-export-more">
            <DownloadButton
              handleData={() => wordList.join("\n")}
              text={i18n("export")}
              fileName={`kiss-words_${Date.now()}.txt`}
              icon={DescriptionRoundedIcon}
            />
            <DownloadButton
              handleData={handleExportTxt}
              text={i18n("export") + " (TXT)"}
              fileName={`kiss-words_${Date.now()}.txt`}
              icon={DescriptionRoundedIcon}
            />
            <DownloadButton
              handleData={handleExportMd}
              text={i18n("export") + " (MD)"}
              fileName={`kiss-words_${Date.now()}.md`}
              icon={CodeRoundedIcon}
            />
            <DownloadButton
              handleData={handleTranslation}
              text={i18n("export_translation")}
              fileName={`kiss-words_${Date.now()}.md`}
              icon={CodeRoundedIcon}
            />
          </Box>
        )}

        {/* 手风琴风折叠的生词列表区域 */}
        <Box>
          {favList.length ? (
            favList.map(([word, entry], index) => (
              <FavAccordion
                key={word}
                index={index}
                word={word}
                createdAt={entry?.createdAt}
                phonetic={entry?.phonetic}
                definition={entry?.definition}
                examples={entry?.examples}
                source={entry?.source}
                tranboxSetting={tranboxSetting}
                transApis={resolvedTransApis}
                prompts={prompts}
              />
            ))
          ) : (
            <div className="kt-word-empty">
              <EventNoteIcon />
              <strong>{i18n("favorite_words_empty")}</strong>
              <span>{i18n("favorite_words_empty_hint")}</span>
            </div>
          )}
        </Box>
      </Stack>
    </Box>
  );
}
