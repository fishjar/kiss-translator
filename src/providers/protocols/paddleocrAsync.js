import { providerError } from "../capabilities";

// PaddleOCR 官方异步任务 API（v2）内置固定协议驱动（静态编译于宿主，替代旧版 script 插件）
// 流程：提交任务 -> 轮询状态 -> 下载预签名 JSONL -> 解析文字识别或文档版面结构。
const DEFAULT_BASE_URL = "https://paddleocr.aistudio-app.com";
const POLL_INITIAL_MS = 1500;
const POLL_MAX_MS = 5000;
const JOB_BUDGET_MS = 100000;
const OCR_MODELS = ["PP-OCRv6", "PP-OCRv5", "PP-OCRv5-latin"];
const DOC_MODELS = ["PaddleOCR-VL-1.6", "PaddleOCR-VL-1.5", "PP-StructureV3"];

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || providerError("REQUEST_CANCELLED", "Cancelled"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || providerError("REQUEST_CANCELLED", "Cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function pickModel(modelValue, models) {
  if (modelValue == null || modelValue === "") return models[0];
  if (!models.includes(modelValue)) {
    throw providerError("INVALID_CONFIG", "请选择此 PaddleOCR 服务支持的模型");
  }
  return modelValue;
}

function imageRef(ref) {
  const mimeType = String(ref.mimeType || "image/png");
  const ext =
    mimeType === "image/jpeg"
      ? ".jpg"
      : mimeType === "image/webp"
        ? ".webp"
        : mimeType === "image/png"
          ? ".png"
          : null;
  if (!ext) {
    throw providerError(
      "INVALID_INPUT",
      "PaddleOCR 需要 PNG、JPEG 或 WebP 图片"
    );
  }
  return {
    assetId: ref.assetId,
    mimeType,
    filename: `image${ext}`,
  };
}

function jobEndpoint(baseUrl) {
  const base = String(baseUrl || DEFAULT_BASE_URL).trim();
  if (!/^https?:\/\/[^/\s@?#\\]+(?:\/[^?#\s\\]*)?$/i.test(base)) {
    throw providerError(
      "INVALID_CONFIG",
      "PaddleOCR 接口地址须为 HTTP(S) 基础地址"
    );
  }
  return `${base.replace(/\/+$/, "")}/api/v2/ocr/jobs`;
}

async function readJson(ctx, request) {
  const response = await ctx.http.request(request);
  let data;
  try {
    data = JSON.parse(response.body);
  } catch {
    throw providerError("INVALID_RESPONSE", "PaddleOCR 返回了无法解析的 JSON");
  }
  if (!data || data.code !== 0) {
    const providerCode = data?.code;
    throw providerError(
      "PROVIDER_ERROR",
      Number.isInteger(providerCode)
        ? `PaddleOCR 请求失败（错误码 ${providerCode}）`
        : "PaddleOCR 请求失败（缺少成功状态码）"
    );
  }
  return data.data;
}

async function reportProgress(ctx, message, progress) {
  if (!ctx.emit) return;
  try {
    await ctx.emit({ type: "progress", message, progress });
  } catch {
    // 进度事件上报失败不应中断识别任务
  }
}

async function readJsonl(ctx, url) {
  // BOS 预签名链接自带鉴权参数，不能附加 Authorization
  const response = await ctx.http.request({
    url,
    method: "GET",
    responseType: "text",
  });
  const lines = String(response.body || "").split(/\r?\n/);
  const pages = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw providerError(
        "INVALID_RESPONSE",
        "PaddleOCR 返回了无法解析的 JSONL 结果"
      );
    }
    if (!parsed?.result || typeof parsed.result !== "object") {
      throw providerError("INVALID_RESPONSE", "PaddleOCR JSONL 缺少页面结果");
    }
    pages.push(parsed.result);
  }
  if (!pages.length) {
    throw providerError("INVALID_RESPONSE", "PaddleOCR 返回了空结果");
  }
  return pages;
}

async function runJob(ctx, input, resolved, model, optionalPayload) {
  if (!input?.image) throw providerError("INVALID_INPUT", "缺少图片资产");
  const endpoint = jobEndpoint(resolved.baseUrl);
  const deadline = Date.now() + JOB_BUDGET_MS;
  // 与宿主传输层共享 100 秒全局任务截止时间，覆盖首次提交、状态轮询与 JSONL 下载
  ctx.setDeadline?.(deadline);

  const submitted = await readJson(ctx, {
    url: endpoint,
    method: "POST",
    auth: resolved.auth,
    bodyType: "multipart",
    body: {
      file: imageRef(input.image),
      model,
      optionalPayload: JSON.stringify(optionalPayload),
    },
    responseType: "text",
  });
  const jobId = submitted?.jobId;
  if (typeof jobId !== "string" || !jobId.trim()) {
    throw providerError("INVALID_RESPONSE", "PaddleOCR 未返回任务 ID");
  }
  await reportProgress(ctx, "PADDLEOCR_SUBMITTED");

  let interval = POLL_INITIAL_MS;
  while (Date.now() < deadline) {
    const status = await readJson(ctx, {
      url: `${endpoint}/${encodeURIComponent(jobId)}`,
      method: "GET",
      auth: resolved.auth,
      responseType: "text",
    });
    if (Date.now() >= deadline) {
      throw providerError("PROVIDER_TIMEOUT", "PaddleOCR 任务超时");
    }
    const state = status?.state;
    if (state === "failed") {
      throw providerError("PROVIDER_ERROR", "PaddleOCR 任务解析失败");
    }
    if (state === "done") {
      const jsonUrl = status.resultUrl?.jsonUrl;
      if (typeof jsonUrl !== "string" || !/^https:\/\//i.test(jsonUrl)) {
        throw providerError(
          "INVALID_RESPONSE",
          "PaddleOCR 未返回 HTTPS 结果地址"
        );
      }
      return readJsonl(ctx, jsonUrl);
    }
    if (state !== "pending" && state !== "running") {
      throw providerError("INVALID_RESPONSE", "PaddleOCR 返回了未知任务状态");
    }
    const extract = status?.extractProgress;
    const total = extract ? Number(extract.totalPages) : 0;
    const extracted = extract ? Number(extract.extractedPages) : 0;
    await reportProgress(
      ctx,
      `PADDLEOCR_${String(state || "running").toUpperCase()}`,
      total > 0 && Number.isFinite(extracted)
        ? Math.min(1, Math.max(0, extracted / total))
        : undefined
    );
    const wait = Math.min(interval, Math.max(0, deadline - Date.now()));
    if (wait <= 0) break;
    await sleep(wait, ctx.signal);
    interval = Math.min(Math.round(interval * 1.5), POLL_MAX_MS);
  }
  throw providerError("PROVIDER_TIMEOUT", "PaddleOCR 任务超时");
}

function isFlatBox(box) {
  return (
    Array.isArray(box) &&
    box.length === 4 &&
    box.every((v) => Number.isFinite(v)) &&
    box[2] > box[0] &&
    box[3] > box[1]
  );
}

function isPointPoly(poly) {
  return (
    Array.isArray(poly) &&
    poly.length >= 3 &&
    poly.every(
      (pt) =>
        Array.isArray(pt) &&
        pt.length === 2 &&
        Number.isFinite(pt[0]) &&
        Number.isFinite(pt[1])
    )
  );
}

function hasArea(poly) {
  if (!poly || poly.length < 3) return false;
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const next = poly[(i + 1) % poly.length];
    area += poly[i][0] * next[1] - next[0] * poly[i][1];
  }
  return Math.abs(area) > 0;
}

function normalizePoly(poly, box) {
  if (isPointPoly(poly) && hasArea(poly)) return poly;
  if (isPointPoly(box) && hasArea(box)) return box;
  if (!isFlatBox(box)) return null;
  const [left, top, right, bottom] = box;
  return [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
}

function parseOcrPages(pages) {
  const items = [];
  for (const page of pages) {
    for (const res of page.ocrResults || []) {
      const pruned = res.prunedResult || {};
      const texts = Array.isArray(pruned.rec_texts) ? pruned.rec_texts : [];
      const polys = Array.isArray(pruned.rec_polys) ? pruned.rec_polys : [];
      const boxes = Array.isArray(pruned.rec_boxes) ? pruned.rec_boxes : [];
      const scores = Array.isArray(pruned.rec_scores) ? pruned.rec_scores : [];
      for (let i = 0; i < texts.length; i++) {
        const text = typeof texts[i] === "string" ? texts[i].trim() : "";
        if (!text) continue;
        const poly = normalizePoly(polys[i], boxes[i]);
        if (!poly) {
          throw providerError(
            "INVALID_RESPONSE",
            "PaddleOCR 未返回有效的文字坐标"
          );
        }
        const item = { text, poly };
        if (Number.isFinite(scores[i]) && scores[i] >= 0 && scores[i] <= 1) {
          item.confidence = scores[i];
        }
        items.push(item);
      }
    }
  }
  if (!items.length) {
    throw providerError("INVALID_RESPONSE", "PaddleOCR 未识别到有效文字");
  }
  return {
    text: items.map((item) => item.text).join("\n"),
    items,
    format: "text",
  };
}

const VLM_IMAGE_BLOCK_RE = /<div\b[^>]*>\s*<img\b[^>]*\/?>\s*<\/div>/gi;
const VLM_IMAGE_TAG_RE = /<img\b[^>]*\/?>/gi;
const VLM_MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g;
const HTML_BREAK_RE = /<br\s*\/?>/gi;
const HTML_CELL_END_RE = /<\/(?:td|th)>/gi;
const HTML_LINE_END_RE = /<\/(?:tr|p|div|li|h[1-6]|table|blockquote|pre)>/gi;
const HTML_TAG_RE = /<\/?[a-zA-Z][^>]*>/g;
const HTML_ENTITY_RE = /&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi;
const HTML_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeHtmlEntities(text) {
  return String(text || "").replace(HTML_ENTITY_RE, (match, entity) => {
    const key = entity.toLowerCase();
    if (key.startsWith("#")) {
      const code = key.startsWith("#x")
        ? parseInt(key.slice(2), 16)
        : parseInt(key.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0xffff
        ? String.fromCharCode(code)
        : match;
    }
    return HTML_ENTITIES[key] ?? match;
  });
}

function stripVlmImageMarkup(text) {
  return String(text || "")
    .replace(VLM_IMAGE_BLOCK_RE, "")
    .replace(VLM_IMAGE_TAG_RE, "")
    .replace(VLM_MARKDOWN_IMAGE_RE, "");
}

function normalizeVlmMarkdown(text) {
  return stripVlmImageMarkup(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeVlmPlainText(text) {
  return decodeHtmlEntities(
    stripVlmImageMarkup(text)
      .replace(/\r\n?/g, "\n")
      .replace(HTML_BREAK_RE, "\n")
      .replace(HTML_CELL_END_RE, " ")
      .replace(HTML_LINE_END_RE, "\n")
      .replace(HTML_TAG_RE, "")
  )
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function parseDocPages(pages) {
  const pageResults = [];
  for (const page of pages) {
    for (const result of page.layoutParsingResults || []) {
      const list = result?.prunedResult?.parsing_res_list;
      const blocks = [];
      if (Array.isArray(list)) {
        for (const block of list) {
          const content =
            typeof block?.block_content === "string" ? block.block_content : "";
          const markdown = normalizeVlmMarkdown(content);
          if (!markdown) continue;
          blocks.push({
            type: block?.block_label || "text",
            markdown,
            text:
              block?.block_label === "table" ||
              /formula/.test(block?.block_label || "")
                ? markdown
                : normalizeVlmPlainText(content) || markdown,
            poly: normalizePoly(null, block?.block_bbox),
          });
        }
      }
      if (blocks.length) {
        pageResults.push({
          blocks,
          text: blocks.map((b) => b.markdown).join("\n\n"),
        });
        continue;
      }
      const fallback = normalizeVlmMarkdown(result?.markdown?.text);
      if (fallback) pageResults.push({ blocks: [], text: fallback });
    }
  }
  if (!pageResults.length) {
    throw providerError("INVALID_RESPONSE", "PaddleOCR 未返回文档解析结果");
  }
  const texts = [];
  const items = [];
  for (const page of pageResults) {
    texts.push(page.text);
    if (page.blocks.length) {
      for (const block of page.blocks) {
        items.push({ text: block.text, type: block.type, poly: block.poly });
      }
    } else {
      items.push({ text: page.text, poly: null });
    }
  }
  return { text: texts.join("\n\n"), items, format: "markdown" };
}

export async function runPaddleOcrAsync(task, resolved, input, ctx) {
  if (task === "recognizeText") {
    const model = pickModel(resolved.model, OCR_MODELS);
    const pages = await runJob(ctx, input, resolved, model, {
      useDocOrientationClassify: false,
      useDocUnwarping: false,
      useTextlineOrientation: false,
    });
    return parseOcrPages(pages);
  }
  const model = pickModel(resolved.model, DOC_MODELS);
  const payload = {
    useDocOrientationClassify: false,
    useDocUnwarping: false,
    returnMarkdownImages: false,
    ...(model === "PP-StructureV3"
      ? { useTableRecognition: true, useFormulaRecognition: true }
      : { useLayoutDetection: true }),
  };
  const pages = await runJob(ctx, input, resolved, model, payload);
  return parseDocPages(pages);
}
