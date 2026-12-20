import { createHash, createHmac, webcrypto } from "crypto";
import { TextDecoder, TextEncoder } from "util";

Object.defineProperty(globalThis, "crypto", {
  value: webcrypto,
  configurable: true,
});
Object.defineProperty(globalThis, "TextEncoder", {
  value: TextEncoder,
  configurable: true,
});
Object.defineProperty(globalThis, "TextDecoder", {
  value: TextDecoder,
  configurable: true,
});

jest.mock("./fetch", () => ({
  fetchData: jest.fn(),
}));

import { fetchData } from "./fetch";
import {
  DEFAULT_S3_REGION,
  buildS3RequestUrl,
  encodeRfc3986,
  getS3Object,
  putS3Object,
  signS3Request,
} from "./s3";

// AWS 官方 SigV4 文档公开示例凭证（仅用于校验签名向量）。
const AWS_EXAMPLE_ACCESS_KEY = "AKIAIOSFODNN7EXAMPLE";
const AWS_EXAMPLE_SECRET_KEY = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const AWS_EXAMPLE_DATE = new Date("2013-05-24T00:00:00.000Z");

const BASE_CONFIG = {
  endpoint: "https://s3.us-east-1.amazonaws.com",
  bucket: "sync-bucket",
  region: "us-east-1",
  prefix: "",
  accessKeyId: "AKIA_TEST_KEY",
  secretAccessKey: "SUPER_SECRET_TEST_VALUE",
  forcePathStyle: false,
};

/** 使用 Node crypto 独立重算 SigV4 签名，用于交叉校验客户端输出的请求头。 */
function verifySigV4WithNodeCrypto({
  method,
  pathname,
  host,
  headers,
  body = "",
  secretAccessKey,
  region,
}) {
  const auth = headers.authorization;
  const match = auth.match(
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/
  );
  if (!match) return { valid: false, reason: "malformed authorization header" };
  const [, , dateStamp, scopeRegion, signedHeaders, signature] = match;
  if (scopeRegion !== region) {
    return { valid: false, reason: `region mismatch: ${scopeRegion}` };
  }
  const allHeaders = { ...headers, host };
  const signedList = signedHeaders.split(";");
  const canonicalHeaders = signedList
    .map((name) => `${name}:${String(allHeaders[name] ?? "").trim()}\n`)
    .join("");
  const payloadHash = createHash("sha256").update(body, "utf8").digest("hex");
  const canonicalRequest = [
    method,
    pathname,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    headers["x-amz-date"],
    `${dateStamp}/${region}/s3/aws4_request`,
    createHash("sha256").update(canonicalRequest, "utf8").digest("hex"),
  ].join("\n");
  const hmac = (key, msg) => createHmac("sha256", key).update(msg).digest();
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const expected = hmac(kSigning, stringToSign).toString("hex");
  return { valid: expected === signature, expected, signature };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("buildS3RequestUrl & encodeRfc3986", () => {
  test("encodes RFC 3986 reserved characters including sub-delims", () => {
    expect(encodeRfc3986("a!b'c(d)e*f~g-h_i.j k")).toBe(
      "a%21b%27c%28d%29e%2Af~g-h_i.j%20k"
    );
  });

  test("builds virtual-hosted-style URL by default and strips default port", () => {
    expect(
      buildS3RequestUrl({
        endpoint: "https://s3.us-east-1.amazonaws.com:443/",
        bucket: "my-bucket",
        key: "kiss-setting_v2.json",
      })
    ).toEqual({
      url: "https://my-bucket.s3.us-east-1.amazonaws.com/kiss-translator/kiss-setting_v2.json",
      host: "my-bucket.s3.us-east-1.amazonaws.com",
      canonicalUri: "/kiss-translator/kiss-setting_v2.json",
    });
  });

  test("supports forcePathStyle, custom base path, non-default port, and Unicode prefix", () => {
    expect(
      buildS3RequestUrl({
        endpoint: "https://proxy.example.com:8443/my%20s3/",
        bucket: "sync-bucket",
        prefix: " /备份//kiss (1)!/ ",
        key: "kiss-words.json",
        forcePathStyle: true,
      })
    ).toEqual({
      url: "https://proxy.example.com:8443/my%20s3/sync-bucket/%E5%A4%87%E4%BB%BD/kiss%20%281%29%21/kiss-words.json",
      host: "proxy.example.com:8443",
      canonicalUri:
        "/my%20s3/sync-bucket/%E5%A4%87%E4%BB%BD/kiss%20%281%29%21/kiss-words.json",
    });
  });

  test.each([
    ["http://127.0.0.1:9000", "http://127.0.0.1:9000/b/kiss-translator/k.json"],
    ["http://localhost:9000", "http://localhost:9000/b/kiss-translator/k.json"],
    [
      "http://s3.localhost:9000",
      "http://s3.localhost:9000/b/kiss-translator/k.json",
    ],
    ["http://[::1]:9000", "http://[::1]:9000/b/kiss-translator/k.json"],
  ])(
    "automatically uses path-style for local/IP endpoint %s",
    (endpoint, expectedUrl) => {
      const result = buildS3RequestUrl({
        endpoint,
        bucket: "b",
        key: "k.json",
        forcePathStyle: false,
      });
      expect(result.url).toBe(expectedUrl);
    }
  );

  test("rejects invalid endpoints, credentials in URL, invalid bucket names, and empty keys", () => {
    expect(() =>
      buildS3RequestUrl({ endpoint: "not-a-url", bucket: "b", key: "k" })
    ).toThrow("Invalid S3 endpoint URL");
    expect(() =>
      buildS3RequestUrl({
        endpoint: "ftp://example.com",
        bucket: "b",
        key: "k",
      })
    ).toThrow("http or https");
    expect(() =>
      buildS3RequestUrl({
        endpoint: "https://user:pass@s3.example.com",
        bucket: "b",
        key: "k",
      })
    ).toThrow("must not include credentials");

    for (const badBucket of [
      "",
      " ",
      "a/b",
      "a@b",
      "a:80",
      "a?b",
      "a#b",
      "a\\b",
    ]) {
      expect(() =>
        buildS3RequestUrl({
          endpoint: "https://s3.example.com",
          bucket: badBucket,
          key: "k",
        })
      ).toThrow("Invalid S3 bucket name");
    }

    expect(() =>
      buildS3RequestUrl({
        endpoint: "https://s3.example.com",
        bucket: "b",
        key: " / ",
      })
    ).toThrow("Invalid S3 object key");
  });

  test("rejects dot segments in prefix and key while keeping normal dots and repeated slashes", () => {
    for (const forcePathStyle of [false, true]) {
      for (const badPrefix of [
        ".",
        "..",
        "./a",
        "a/./b",
        "a/.",
        "../a",
        "a/../b",
        "a/..",
        " . ",
        "/../",
      ]) {
        expect(() =>
          buildS3RequestUrl({
            endpoint: "https://s3.example.com",
            bucket: "b",
            prefix: badPrefix,
            key: "k.json",
            forcePathStyle,
          })
        ).toThrow("Invalid S3 prefix: path segments must not be '.' or '..'");
      }

      for (const badKey of [
        ".",
        "..",
        "./k.json",
        "a/./k.json",
        "../k.json",
        "a/../k.json",
      ]) {
        expect(() =>
          buildS3RequestUrl({
            endpoint: "https://s3.example.com",
            bucket: "b",
            prefix: "kiss",
            key: badKey,
            forcePathStyle,
          })
        ).toThrow(
          "Invalid S3 object key: path segments must not be '.' or '..'"
        );
      }
    }

    expect(
      buildS3RequestUrl({
        endpoint: "https://s3.example.com",
        bucket: "b",
        prefix: "a//b/.hidden/v1.0/...",
        key: "sub//kiss-setting_v2.json",
        forcePathStyle: true,
      })
    ).toEqual({
      url: "https://s3.example.com/b/a/b/.hidden/v1.0/.../sub/kiss-setting_v2.json",
      host: "s3.example.com",
      canonicalUri: "/b/a/b/.hidden/v1.0/.../sub/kiss-setting_v2.json",
    });
  });
});

describe("signS3Request (AWS official SigV4 vectors)", () => {
  test("matches AWS S3 GET Object with Range header vector", async () => {
    const signed = await signS3Request({
      method: "GET",
      canonicalUri: "/test.txt",
      host: "examplebucket.s3.amazonaws.com",
      headers: { Range: "bytes=0-9" },
      accessKeyId: AWS_EXAMPLE_ACCESS_KEY,
      secretAccessKey: AWS_EXAMPLE_SECRET_KEY,
      region: "us-east-1",
      now: AWS_EXAMPLE_DATE,
    });

    expect(signed.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${AWS_EXAMPLE_ACCESS_KEY}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`
    );
    // host 参与签名但不应作为 fetch 请求头下发。
    expect(signed.headers).not.toHaveProperty("host");
    expect(signed.headers["x-amz-date"]).toBe("20130524T000000Z");
    expect(signed.headers["x-amz-content-sha256"]).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
  });

  test("matches AWS S3 PUT Object vector", async () => {
    const signed = await signS3Request({
      method: "PUT",
      canonicalUri: `/${encodeRfc3986("test$file.text")}`,
      host: "examplebucket.s3.amazonaws.com",
      headers: {
        Date: "Fri, 24 May 2013 00:00:00 GMT",
        "x-amz-storage-class": "REDUCED_REDUNDANCY",
      },
      body: "Welcome to Amazon S3.",
      accessKeyId: AWS_EXAMPLE_ACCESS_KEY,
      secretAccessKey: AWS_EXAMPLE_SECRET_KEY,
      region: "us-east-1",
      now: AWS_EXAMPLE_DATE,
    });

    expect(signed.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${AWS_EXAMPLE_ACCESS_KEY}/20130524/us-east-1/s3/aws4_request, SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd`
    );
  });

  test("matches AWS S3 GET Bucket lifecycle (empty query value) vector", async () => {
    const signed = await signS3Request({
      method: "GET",
      canonicalUri: "/",
      host: "examplebucket.s3.amazonaws.com",
      query: "lifecycle",
      accessKeyId: AWS_EXAMPLE_ACCESS_KEY,
      secretAccessKey: AWS_EXAMPLE_SECRET_KEY,
      region: "us-east-1",
      now: AWS_EXAMPLE_DATE,
    });

    expect(signed.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${AWS_EXAMPLE_ACCESS_KEY}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543`
    );
  });

  test("matches AWS S3 GET Bucket List Objects (sorted query params) vector", async () => {
    const signed = await signS3Request({
      method: "GET",
      canonicalUri: "/",
      host: "examplebucket.s3.amazonaws.com",
      query: "prefix=J&max-keys=2",
      accessKeyId: AWS_EXAMPLE_ACCESS_KEY,
      secretAccessKey: AWS_EXAMPLE_SECRET_KEY,
      region: "us-east-1",
      now: AWS_EXAMPLE_DATE,
    });

    expect(signed.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${AWS_EXAMPLE_ACCESS_KEY}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7`
    );
  });

  test("defaults blank region to us-east-1 and keeps custom region like auto", async () => {
    const fallback = await signS3Request({
      method: "GET",
      canonicalUri: "/k",
      host: "example.com",
      accessKeyId: "ak",
      secretAccessKey: "sk",
      region: "   ",
      now: AWS_EXAMPLE_DATE,
    });
    expect(fallback.authorization).toContain(
      `/20130524/${DEFAULT_S3_REGION}/s3/aws4_request`
    );

    const r2 = await signS3Request({
      method: "GET",
      canonicalUri: "/k",
      host: "acct.r2.cloudflarestorage.com",
      accessKeyId: "ak",
      secretAccessKey: "sk",
      region: "auto",
      now: AWS_EXAMPLE_DATE,
    });
    expect(r2.authorization).toContain("/20130524/auto/s3/aws4_request");
  });
});

describe("getS3Object & putS3Object", () => {
  test("issues signed GET with no-store cache and verifies signature independently", async () => {
    fetchData.mockResolvedValue('{"updateAt":1}');
    const content = await getS3Object(
      {
        ...BASE_CONFIG,
        endpoint: "  https://acct.r2.cloudflarestorage.com/ ",
        bucket: " my-r2 ",
        region: " auto ",
        accessKeyId: " AK_TRIM ",
        secretAccessKey: " SK_TRIM ",
        forcePathStyle: true,
      },
      "kiss-setting_v2.json"
    );

    expect(content).toBe('{"updateAt":1}');
    expect(fetchData).toHaveBeenCalledTimes(1);
    const [url, init, opts] = fetchData.mock.calls[0];
    expect(url).toBe(
      "https://acct.r2.cloudflarestorage.com/my-r2/kiss-translator/kiss-setting_v2.json"
    );
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
    expect(init.body).toBeUndefined();
    expect(init.headers).not.toHaveProperty("host");
    // 绝不把 secretAccessKey 透传进诊断参数或请求头。
    expect(opts).toEqual({
      expect: "text",
      diagnosticSecrets: ["AK_TRIM"],
      omitDiagnosticBody: true,
    });
    expect(JSON.stringify(init)).not.toContain("SK_TRIM");

    const parsedUrl = new URL(url);
    expect(
      verifySigV4WithNodeCrypto({
        method: "GET",
        pathname: parsedUrl.pathname,
        host: parsedUrl.host,
        headers: init.headers,
        secretAccessKey: "SK_TRIM",
        region: "auto",
      }).valid
    ).toBe(true);
  });

  test("issues signed PUT with JSON content-type and Unicode payload", async () => {
    fetchData.mockResolvedValue("");
    const payload = JSON.stringify({ key: "kiss-words.json", value: "你好🚀" });
    await putS3Object(BASE_CONFIG, "kiss-words.json", payload);

    const [url, init] = fetchData.mock.calls[0];
    expect(init.method).toBe("PUT");
    expect(init.cache).toBe("no-store");
    expect(init.body).toBe(payload);
    expect(init.headers["content-type"]).toBe("application/json");
    expect(init.headers.authorization).toContain(
      "SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date"
    );

    const parsedUrl = new URL(url);
    expect(
      verifySigV4WithNodeCrypto({
        method: "PUT",
        pathname: parsedUrl.pathname,
        host: parsedUrl.host,
        headers: init.headers,
        body: payload,
        secretAccessKey: BASE_CONFIG.secretAccessKey,
        region: BASE_CONFIG.region,
      }).valid
    ).toBe(true);
  });

  test("returns null only on GET 404 NoSuchKey and throws on other 404 responses without issuing PUT", async () => {
    const mockHttpError = (response, statusText = "Not Found") =>
      fetchData.mockRejectedValueOnce(
        new Error(JSON.stringify({ status: 404, statusText, response }))
      );

    mockHttpError(
      "<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>"
    );
    await expect(getS3Object(BASE_CONFIG, "k.json")).resolves.toBeNull();

    for (const [response, expectedMessage] of [
      ["", "HTTP 404 Not Found"],
      [
        "<html><body><h1>404 Not Found</h1></body></html>",
        "HTTP 404 Not Found",
      ],
      [{ message: "not found" }, "HTTP 404 Not Found"],
      [
        "<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist.</Message></Error>",
        "HTTP 404 Not Found (NoSuchBucket: The specified bucket does not exist.)",
      ],
      [
        "<Error><Code>NoSuchVersion</Code><Message>The specified version does not exist.</Message></Error>",
        "HTTP 404 Not Found (NoSuchVersion: The specified version does not exist.)",
      ],
      [
        "<Error><Code>InvalidURI</Code><Message>Could not parse URI.</Message></Error>",
        "HTTP 404 Not Found (InvalidURI: Could not parse URI.)",
      ],
    ]) {
      fetchData.mockClear();
      mockHttpError(response);
      await expect(getS3Object(BASE_CONFIG, "k.json")).rejects.toThrow(
        expectedMessage
      );
      expect(fetchData).toHaveBeenCalledTimes(1);
      expect(fetchData.mock.calls[0][1].method).toBe("GET");
    }

    mockHttpError("<Error><Code>NoSuchKey</Code></Error>");
    await expect(putS3Object(BASE_CONFIG, "k.json", "{}")).rejects.toThrow(
      "HTTP 404 Not Found (NoSuchKey)"
    );

    mockHttpError("<Error><Code>NoSuchBucket</Code></Error>");
    await expect(putS3Object(BASE_CONFIG, "k.json", "{}")).rejects.toThrow(
      "HTTP 404 Not Found (NoSuchBucket)"
    );
  });

  test("formats XML errors cleanly, includes region/endpoint hints, decodes entities, and redacts accessKeyId", async () => {
    fetchData.mockRejectedValueOnce(
      new Error(
        JSON.stringify({
          status: 301,
          statusText: "Moved Permanently",
          response:
            "<Error><Code>PermanentRedirect</Code><Message>Use &quot;endpoint&quot; for AKIA_TEST_KEY &amp; retry.</Message><Region>ap-northeast-1</Region><Endpoint>sync-bucket.s3.ap-northeast-1.amazonaws.com</Endpoint></Error>",
        })
      )
    );

    await expect(getS3Object(BASE_CONFIG, "k.json")).rejects.toThrow(
      'HTTP 301 Moved Permanently (PermanentRedirect: Use "endpoint" for [redacted] & retry.; region=ap-northeast-1; endpoint=sync-bucket.s3.ap-northeast-1.amazonaws.com)'
    );
  });

  test("rethrows non-HTTP errors unchanged and rejects incomplete config", async () => {
    const netErr = new Error("Failed to fetch");
    fetchData.mockRejectedValueOnce(netErr);
    await expect(getS3Object(BASE_CONFIG, "k.json")).rejects.toBe(netErr);

    const controller = new AbortController();
    fetchData.mockResolvedValueOnce('{"ok":true}');
    await getS3Object(BASE_CONFIG, "k.json", { signal: controller.signal });
    expect(fetchData.mock.calls[1][2]).toEqual({
      expect: "text",
      diagnosticSecrets: [BASE_CONFIG.accessKeyId],
      omitDiagnosticBody: true,
      signal: controller.signal,
    });

    await expect(
      getS3Object({ ...BASE_CONFIG, bucket: "   " }, "k.json")
    ).rejects.toThrow("S3 sync setting is incomplete");
  });
});
