/**
 * @file s3.js
 * @description 零依赖的 S3 兼容对象存储客户端（AWS Signature Version 4）。
 * 基于 Web Crypto API（crypto.subtle）完成 HMAC-SHA256 签名，复用项目统一网络入口
 * fetchData，以同时兼容浏览器扩展（后台/选项页/内容脚本代理）与油猴脚本环境。
 */

import { APP_LCNAME } from "../config";
import { fetchData } from "./fetch";

export const DEFAULT_S3_REGION = "us-east-1";

const S3_SERVICE = "s3";
const AWS4_ALGORITHM = "AWS4-HMAC-SHA256";
const AWS4_TERMINATOR = "aws4_request";
const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const MAX_ERROR_MESSAGE_LENGTH = 300;
const INVALID_BUCKET_CHARS = /[/?#@:\\\s]/;
const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/;

let cachedTextEncoder = null;

// 延迟实例化，避免在未注入 TextEncoder 的测试环境仅导入模块时就报错。
const encodeUtf8 = (value) => {
  if (!cachedTextEncoder) {
    cachedTextEncoder = new TextEncoder();
  }
  return cachedTextEncoder.encode(value);
};

const getSubtleCrypto = () => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto is not available");
  }
  return subtle;
};

const toHex = (buffer) =>
  Array.from(new Uint8Array(buffer), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");

const sha256Hex = async (bytes) => {
  if (!bytes || bytes.byteLength === 0) return EMPTY_SHA256;
  const digest = await getSubtleCrypto().digest("SHA-256", bytes);
  return toHex(digest);
};

const hmacSha256 = async (keyBytes, message) => {
  const subtle = getSubtleCrypto();
  const cryptoKey = await subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await subtle.sign("HMAC", cryptoKey, encodeUtf8(message));
  return new Uint8Array(signature);
};

const compareCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 按 AWS SigV4 要求的 RFC 3986 规则进行 URI 编码（额外转义 ! ' ( ) *）。
 *
 * @param {string} value 待编码片段
 * @returns {string} 编码后的字符串
 */
export const encodeRfc3986 = (value) =>
  encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );

const safeDecodeSegment = (segment) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

const splitPathSegments = (value = "") =>
  String(value).trim().split("/").filter(Boolean);

const hasDotSegment = (segments) =>
  segments.some((segment) => segment === "." || segment === "..");

const isLocalOrIpHost = (hostname) => {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.includes(":") ||
    IPV4_HOST.test(lower)
  );
};

/**
 * 归一化并校验 S3 连接配置，去除首尾意外空白。
 *
 * @param {Object} rawConfig 原始 S3 配置
 * @returns {Object} 归一化后的配置
 */
const normalizeS3Config = (rawConfig = {}) => {
  const endpoint = String(rawConfig.endpoint ?? "").trim();
  const bucket = String(rawConfig.bucket ?? "").trim();
  const region = String(rawConfig.region ?? "").trim() || DEFAULT_S3_REGION;
  const prefix = String(rawConfig.prefix ?? "").trim();
  const accessKeyId = String(rawConfig.accessKeyId ?? "").trim();
  const secretAccessKey = String(rawConfig.secretAccessKey ?? "").trim();
  const forcePathStyle = Boolean(rawConfig.forcePathStyle);

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("S3 sync setting is incomplete");
  }
  if (INVALID_BUCKET_CHARS.test(bucket)) {
    throw new Error("Invalid S3 bucket name");
  }

  return {
    endpoint,
    bucket,
    region,
    prefix,
    accessKeyId,
    secretAccessKey,
    forcePathStyle,
  };
};

/**
 * 生成 S3 对象请求地址及对应的规范 URI 与 Host。
 * 返回的 url 由 origin 与 canonicalUri 直接拼接，确保发送路径与签名路径完全一致。
 *
 * @param {Object} params 地址参数
 * @param {string} params.endpoint S3 服务端点 URL
 * @param {string} params.bucket 存储桶名称
 * @param {string} params.key 同步文件名（相对键名）
 * @param {string} [params.prefix=""] 可选对象路径前缀，留空默认使用 kiss-translator
 * @param {boolean} [params.forcePathStyle=false] 是否强制路径风格
 * @returns {{url: string, host: string, canonicalUri: string}}
 */
export const buildS3RequestUrl = ({
  endpoint,
  bucket,
  key,
  prefix = "",
  forcePathStyle = false,
}) => {
  const trimmedEndpoint = String(endpoint ?? "").trim();
  const trimmedBucket = String(bucket ?? "").trim();
  if (!trimmedBucket || INVALID_BUCKET_CHARS.test(trimmedBucket)) {
    throw new Error("Invalid S3 bucket name");
  }

  let parsed;
  try {
    parsed = new URL(trimmedEndpoint);
  } catch {
    throw new Error("Invalid S3 endpoint URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("S3 endpoint URL must use http or https");
  }
  if (parsed.username || parsed.password) {
    throw new Error("S3 endpoint URL must not include credentials");
  }

  const baseSegments = splitPathSegments(parsed.pathname).map(
    safeDecodeSegment
  );
  const prefixSegments = splitPathSegments(prefix);
  const keySegments = splitPathSegments(key);
  // RFC 3986 不转义 "."，若保留 dot-segment，fetch 发包前会按 URL 规范折叠，
  // 导致实际请求路径与 SigV4 签名路径不一致（Path-Style 下还会跳出 bucket）。
  if (hasDotSegment(prefixSegments)) {
    throw new Error("Invalid S3 prefix: path segments must not be '.' or '..'");
  }
  if (keySegments.length === 0) {
    throw new Error("Invalid S3 object key");
  }
  if (hasDotSegment(keySegments)) {
    throw new Error(
      "Invalid S3 object key: path segments must not be '.' or '..'"
    );
  }
  const objectSegments = [
    ...(prefixSegments.length > 0 ? prefixSegments : [APP_LCNAME]),
    ...keySegments,
  ];

  // IP 与 localhost 无法使用 virtual-hosted-style 子域名，自动回落为路径风格。
  const usePathStyle =
    Boolean(forcePathStyle) || isLocalOrIpHost(parsed.hostname);
  let targetOrigin = parsed.origin;
  let targetHost = parsed.host;
  let pathSegments;

  if (usePathStyle) {
    pathSegments = [...baseSegments, trimmedBucket, ...objectSegments];
  } else {
    let virtualUrl;
    try {
      virtualUrl = new URL(
        `${parsed.protocol}//${trimmedBucket}.${parsed.host}`
      );
    } catch {
      throw new Error("Invalid S3 bucket name");
    }
    if (
      virtualUrl.username ||
      virtualUrl.password ||
      virtualUrl.port !== parsed.port
    ) {
      throw new Error("Invalid S3 bucket name");
    }
    targetOrigin = virtualUrl.origin;
    targetHost = virtualUrl.host;
    pathSegments = [...baseSegments, ...objectSegments];
  }

  const canonicalUri = `/${pathSegments.map(encodeRfc3986).join("/")}`;
  return {
    url: `${targetOrigin}${canonicalUri}`,
    host: targetHost,
    canonicalUri,
  };
};

const buildCanonicalQueryString = (query = "") => {
  if (!query) return "";
  const pairs = [];
  if (typeof query === "string") {
    const raw = query.startsWith("?") ? query.slice(1) : query;
    if (!raw) return "";
    for (const part of raw.split("&")) {
      if (!part) continue;
      const eqIndex = part.indexOf("=");
      const rawKey = eqIndex === -1 ? part : part.slice(0, eqIndex);
      const rawVal = eqIndex === -1 ? "" : part.slice(eqIndex + 1);
      pairs.push([
        encodeRfc3986(safeDecodeSegment(rawKey)),
        encodeRfc3986(safeDecodeSegment(rawVal)),
      ]);
    }
  } else {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined) continue;
      pairs.push([encodeRfc3986(k), encodeRfc3986(v)]);
    }
  }
  pairs.sort(
    (a, b) => compareCodeUnits(a[0], b[0]) || compareCodeUnits(a[1], b[1])
  );
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
};

const normalizeHeaderValue = (value) =>
  String(value).trim().replace(/\s+/g, " ");

/**
 * 计算单个 S3 HTTP 请求的 AWS Signature Version 4 请求头。
 * 注意：host 参与签名但不写入返回的 fetch headers，避免触发浏览器 Fetch 禁设头限制。
 *
 * @param {Object} params 签名参数
 * @returns {Promise<{headers: Object, authorization: string, amzDate: string, payloadHash: string}>}
 */
export const signS3Request = async ({
  method,
  canonicalUri,
  host,
  query = "",
  headers = {},
  body = "",
  accessKeyId,
  secretAccessKey,
  region = DEFAULT_S3_REGION,
  now = new Date(),
}) => {
  const upperMethod = String(method || "GET").toUpperCase();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const resolvedRegion = String(region || "").trim() || DEFAULT_S3_REGION;
  // 计算真实 payload SHA-256，同时兼容 HTTPS 与本地 HTTP（如 MinIO/RustFS）严格校验。
  const payloadHash = await sha256Hex(body ? encodeUtf8(body) : null);

  const normalizedHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || value === null) continue;
    normalizedHeaders[name.toLowerCase()] = normalizeHeaderValue(value);
  }
  normalizedHeaders.host = normalizeHeaderValue(host);
  normalizedHeaders["x-amz-content-sha256"] = payloadHash;
  normalizedHeaders["x-amz-date"] = amzDate;

  const sortedNames = Object.keys(normalizedHeaders).sort(compareCodeUnits);
  const canonicalHeaders = sortedNames
    .map((name) => `${name}:${normalizedHeaders[name]}\n`)
    .join("");
  const signedHeaders = sortedNames.join(";");
  const canonicalQueryString = buildCanonicalQueryString(query);

  const canonicalRequest = [
    upperMethod,
    canonicalUri || "/",
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${resolvedRegion}/${S3_SERVICE}/${AWS4_TERMINATOR}`;
  const canonicalRequestHash = await sha256Hex(encodeUtf8(canonicalRequest));
  const stringToSign = [
    AWS4_ALGORITHM,
    amzDate,
    credentialScope,
    canonicalRequestHash,
  ].join("\n");

  const kDate = await hmacSha256(
    encodeUtf8(`AWS4${secretAccessKey}`),
    dateStamp
  );
  const kRegion = await hmacSha256(kDate, resolvedRegion);
  const kService = await hmacSha256(kRegion, S3_SERVICE);
  const kSigning = await hmacSha256(kService, AWS4_TERMINATOR);
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  const authorization = `${AWS4_ALGORITHM} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const requestHeaders = { ...normalizedHeaders, authorization };
  delete requestHeaders.host;

  return {
    headers: requestHeaders,
    authorization,
    amzDate,
    payloadHash,
  };
};

const decodeXmlEntities = (value) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

// 扩展 MV3 Service Worker 不提供 DOMParser，用轻量正则提取 S3 XML 错误字段即可。
const extractXmlTag = (xml, tag) => {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, "i"));
  return match ? decodeXmlEntities(match[1].trim()) : "";
};

const parseHttpErrorPayload = (error) => {
  if (typeof error?.message !== "string") return null;
  try {
    const parsed = JSON.parse(error.message);
    if (parsed && typeof parsed.status === "number") return parsed;
  } catch {
    // 非 JSON 错误（如网络断开或超时）直接按原错误透传。
  }
  return null;
};

const redactValue = (text, secret) =>
  secret ? text.split(secret).join("[redacted]") : text;

const formatS3HttpError = (parsed, accessKeyId) => {
  const statusPart = `HTTP ${parsed.status}${
    parsed.statusText ? ` ${parsed.statusText}` : ""
  }`;
  const rawBody = typeof parsed.response === "string" ? parsed.response : "";
  const code = rawBody ? extractXmlTag(rawBody, "Code") : "";
  const message = rawBody ? extractXmlTag(rawBody, "Message") : "";
  const region = rawBody ? extractXmlTag(rawBody, "Region") : "";
  const endpoint = rawBody ? extractXmlTag(rawBody, "Endpoint") : "";

  const clippedMessage =
    message.length > MAX_ERROR_MESSAGE_LENGTH
      ? `${message.slice(0, MAX_ERROR_MESSAGE_LENGTH)}...`
      : message;
  const headline = [code, clippedMessage].filter(Boolean).join(": ");
  const extras = [
    region && !clippedMessage.includes(region) ? `region=${region}` : "",
    endpoint && !clippedMessage.includes(endpoint)
      ? `endpoint=${endpoint}`
      : "",
  ].filter(Boolean);
  const detail = [headline, ...extras].filter(Boolean).join("; ");

  const summary = detail ? `${statusPart} (${detail})` : statusPart;
  return new Error(redactValue(summary, accessKeyId));
};

const requestS3Object = async (
  rawConfig,
  method,
  key,
  body = "",
  { signal } = {}
) => {
  const config = normalizeS3Config(rawConfig);
  const { url, host, canonicalUri } = buildS3RequestUrl({
    endpoint: config.endpoint,
    bucket: config.bucket,
    key,
    prefix: config.prefix,
    forcePathStyle: config.forcePathStyle,
  });
  const extraHeaders =
    method === "PUT" ? { "content-type": "application/json" } : {};
  const { headers } = await signS3Request({
    method,
    canonicalUri,
    host,
    headers: extraHeaders,
    body,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
  });

  try {
    return await fetchData(
      url,
      {
        method,
        headers,
        ...(method === "PUT" ? { body } : {}),
        // 避免浏览器 HTTP 缓存返回旧版本同步包导致误覆盖或解密失败。
        cache: "no-store",
      },
      {
        expect: "text",
        // secretAccessKey 仅在本地参与 HMAC 签名，不随 MSG_FETCH 或诊断参数外传。
        diagnosticSecrets: [config.accessKeyId],
        // 同步包内可能含历史明文或业务密文，禁止详细 HTTP 诊断落盘请求/响应正文。
        omitDiagnosticBody: true,
        ...(signal ? { signal } : {}),
      }
    );
  } catch (error) {
    const parsed = parseHttpErrorPayload(error);
    if (!parsed) throw error;
    if (method === "GET" && parsed.status === 404) {
      const code =
        typeof parsed.response === "string"
          ? extractXmlTag(parsed.response, "Code")
          : "";
      // 仅在明确解析出 NoSuchKey 时视为对象不存在；其余 404（如反代 HTML 404、空响应 404）
      // 一律抛错，避免误判为远端尚无同步文件而继续发出 PUT。
      if (code === "NoSuchKey") {
        return null;
      }
    }
    throw formatS3HttpError(parsed, config.accessKeyId);
  }
};

/**
 * 读取 S3 同步对象文本内容；对象不存在时返回 null。
 *
 * @param {Object} config S3 配置
 * @param {string} key 同步文件名
 * @param {Object} [options] 请求选项
 * @param {AbortSignal} [options.signal] 取消信号
 * @returns {Promise<string|null>}
 */
export const getS3Object = (config, key, options) =>
  requestS3Object(config, "GET", key, "", options);

/**
 * 写入 S3 同步对象 JSON 文本内容。
 *
 * @param {Object} config S3 配置
 * @param {string} key 同步文件名
 * @param {string} body 已序列化的 JSON 文本
 * @returns {Promise<void>}
 */
export const putS3Object = async (config, key, body) => {
  await requestS3Object(config, "PUT", key, body);
};
