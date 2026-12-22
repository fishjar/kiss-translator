import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { apiDict } from "../../apis";
import { RefreshRoundedIcon } from "../../components/icons";
import { useI18n } from "../../hooks/I18n";
import { BrowserTtsBtn } from "./AudioBtn";
import CopyBtn from "./CopyBtn";
import FavBtn, { AutoFavWord } from "./FavBtn";

const pendingRequests = new Map();

/**
 * Build a deduplication key for AI dictionary requests.
 *
 * React rerenders or StrictMode can trigger duplicate requests in one panel.
 * Include the complete input, language, API settings, and context to avoid reusing unrelated results.
 */
function getRequestKey({ text, fromLang, toLang, apiSettingKey, context }) {
  return JSON.stringify({
    text,
    fromLang,
    toLang,
    apiSettingKey,
    context,
  });
}

/**
 * AI dictionary result view.
 *
 * Handles request deduplication, streaming Markdown, errors, copying, and speech.
 * Delegates dictionary generation to `apiDict` so the UI only manages display state.
 * @param {number} [props.requestRevision=0] Explicit submission revision; followed only while retrying a failed dictionary request for the current input.
 */
export default function AiDictCont({
  text,
  fromLang,
  speechLang,
  toLang,
  apiSetting,
  context = "",
  ttsApiSlug = "",
  requestRevision = 0,
  source = null,
  canFavorite = false,
}) {
  const i18n = useI18n();
  const [markdown, setMarkdown] = useState("");
  const [loading, setLoading] = useState(false);
  // Tagged with the request key that produced it, so the retry sync below can
  // tell a stale failure of a replaced request from one of the current request.
  const [error, setError] = useState(null);
  const [attemptRevision, setAttemptRevision] = useState(requestRevision);
  const apiSettingKey = JSON.stringify(apiSetting || {});

  useEffect(() => {
    if (!text?.trim() || !apiSetting?.apiSlug) {
      setMarkdown("");
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    const requestKey = getRequestKey({
      text,
      fromLang,
      toLang,
      apiSettingKey,
      context,
    });

    const handleStreamChunk = ({ markdown: chunkMarkdown }) => {
      if (active && chunkMarkdown) {
        setMarkdown(chunkMarkdown);
      }
    };

    (async () => {
      try {
        setLoading(true);
        setMarkdown("");
        setError(null);

        // Identical component instances share an in-flight request to avoid duplicate API calls.
        let pending = pendingRequests.get(requestKey);
        if (!pending) {
          pending = {
            subscribers: new Set(),
            promise: null,
          };
          pending.promise = apiDict({
            text,
            fromLang,
            toLang,
            apiSetting,
            context,
            onStreamChunk: (chunk) => {
              pending.subscribers.forEach((subscriber) => subscriber(chunk));
            },
          }).finally(() => {
            pendingRequests.delete(requestKey);
          });
          pendingRequests.set(requestKey, pending);
        }

        pending.subscribers.add(handleStreamChunk);
        const result = await pending.promise;

        if (active) {
          setMarkdown(result);
        }
      } catch (err) {
        if (err?.name === "AbortError") {
          return;
        }

        if (active) {
          // 空 Error/非 Error 拒绝值会让 Alert 渲染空文案——通用文案兜底。
          setError({
            key: requestKey,
            message: err?.message || i18n("popup_text_failed"),
          });
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
      pendingRequests.get(requestKey)?.subscribers.delete(handleStreamChunk);
    };
  }, [text, fromLang, toLang, apiSettingKey, context, attemptRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  // Error-gated retry sync: follow requestRevision only while the failed
  // attempt belongs to the request this panel currently shows. `error` carries
  // the request key of its attempt; comparing it against the key rebuilt from
  // the current props rejects stale failures of a replaced request — its
  // submission already started a fresh request through the effect above, and
  // re-bumping attemptRevision there would run that effect a second time and
  // re-call apiDict when the new request settles between the two runs.
  // `error` is read from the closure, never listed as a dependency — otherwise
  // the error flip right after a failed retry would trigger an unauthorized
  // automatic retry. In-flight or successful attempts keep the panel
  // completely untouched.
  useEffect(() => {
    if (
      error &&
      error.key ===
        getRequestKey({ text, fromLang, toLang, apiSettingKey, context })
    ) {
      // 本地重试计数与宿主提交版本是两条独立计数：宿主 requestRevision
      // 变更只触发本地自增。若以宿主值直接赋值，宿主递增结果与本地已自增
      // 的计数同值时 setState 不产生变化，请求 effect 不重跑，重试被吞。
      setAttemptRevision((revision) => revision + 1);
    }
  }, [requestRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  let content = null;

  if (error) {
    content = (
      <Alert
        severity="error"
        // 失败重试入口独立于宿主的提交链：AI 词典请求失败时即使普通翻译
        // 成功、原文未改，也能在此就地重发（本地 revision 自增重跑请求）。
        action={
          <IconButton
            size="small"
            onClick={() => setAttemptRevision((revision) => revision + 1)}
            title={i18n("popup_text_retry")}
            aria-label={i18n("popup_text_retry")}
          >
            <RefreshRoundedIcon fontSize="inherit" />
          </IconButton>
        }
      >
        {error.message}
      </Alert>
    );
  } else if (loading && !markdown) {
    content = <CircularProgress size={16} />;
  } else if (markdown) {
    content = (
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          columnGap: 1,
          alignItems: "start",
          "& > :first-of-type": { mt: 0 },
          "& > :last-child": { mb: 0 },
          "& h1, & h2, & h3, & h4, & h5, & h6": {
            fontSize: "1em",
            fontWeight: 700,
            lineHeight: 1.55,
            mt: 1.25,
            mb: 0.75,
          },
          "& p": { my: 1 },
          "& ul, & ol": { pl: 3, my: 1 },
          "& blockquote": {
            m: 0,
            pl: 1.5,
            borderLeft: "3px solid",
            borderColor: "divider",
            color: "text.secondary",
          },
          "& code": {
            px: 0.5,
            py: 0.1,
            borderRadius: "4px",
            bgcolor: "action.hover",
          },
        }}
      >
        <Box
          sx={{
            gridColumn: 2,
            gridRow: 1,
            display: "flex",
            alignItems: "center",
          }}
        >
          {loading && (
            <CircularProgress size={12} sx={{ mr: 0.5, flexShrink: 0 }} />
          )}
          <CopyBtn
            text={markdown}
            title={i18n("copy")}
            copiedLabel={i18n("copy_success", "Copied")}
          />
          <BrowserTtsBtn
            serviceId={ttsApiSlug}
            text={text}
            lang={speechLang || fromLang || "en-US"}
            title={i18n("read_aloud")}
            stopTitle={i18n("stop_speaking")}
          />
          {canFavorite && (
            <FavBtn
              word={text}
              title={i18n("collect")}
              source={source}
              // 自动收藏已由上方 AutoFavWord 在面板挂载时触发，此处关闭避免重复尝试。
              autoCollect={false}
            />
          )}
        </Box>
        <Typography
          component="div"
          sx={{ gridColumn: 1, gridRow: 1, minWidth: 0 }}
        >
          <ReactMarkdown>{markdown}</ReactMarkdown>
        </Typography>
      </Box>
    );
  }

  return (
    <>
      {/* 置于 loading/error 分支之外，确保 AI 词典查词时立即触发自动收藏，不依赖首字返回 */}
      {canFavorite && <AutoFavWord word={text} source={source} />}
      {content}
    </>
  );
}
