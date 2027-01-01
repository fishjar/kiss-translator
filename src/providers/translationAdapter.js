import { serviceTimeoutMs } from "./timeout";
import { invokeScene } from "./sceneInvocation";
import { parseAITerms } from "../libs/utils";
import { getDocInfo } from "../libs/docInfo";
import { translationOptions } from "./defaultPrompts";

/** Compatibility with BatchQueue's item generator, preserving stable dispatched indexes. */
export async function* translatePlugin(
  texts,
  {
    apiSetting,
    fromLang,
    toLang,
    glossary,
    signal,
    docInfo,
    textFormat = "text",
    nativeOptions,
    diagnostic,
    invoke = invokeScene,
  }
) {
  const items = texts.map((text, index) => ({ id: String(index), text }));
  // Provider IDs are opaque strings. Only the exact dispatched ID maps to a queue index.
  const indexById = new Map(items.map(({ id }, index) => [id, index]));
  const effectiveDocInfo = docInfo || getDocInfo();
  const invocation = invoke(
    apiSetting,
    "translate",
    {
      ...(apiSetting.provider?.implementation?.kind !== "native" &&
        translationOptions(apiSetting)),
      items,
      sourceLanguage: fromLang,
      targetLanguage: toLang,
      glossary: { ...parseAITerms(apiSetting.aiTerms), ...glossary },
      context: effectiveDocInfo?.context || effectiveDocInfo?.summary || "",
      document: {
        title: effectiveDocInfo?.title || "",
        description: effectiveDocInfo?.description || "",
        summary: effectiveDocInfo?.summary || "",
        url: effectiveDocInfo?.url || "",
      },
      tone: apiSetting.tone || "",
      textFormat,
      ...((Object.hasOwn(
        apiSetting,
        apiSetting.useBatchFetch ? "systemPrompt" : "nobatchPrompt"
      ) ||
        Object.hasOwn(
          apiSetting,
          apiSetting.useBatchFetch ? "batchUserPrompt" : "nobatchUserPrompt"
        )) && {
        systemPrompt: apiSetting.useBatchFetch
          ? apiSetting.systemPrompt
          : apiSetting.nobatchPrompt,
        userPrompt: apiSetting.useBatchFetch
          ? apiSetting.batchUserPrompt
          : apiSetting.nobatchUserPrompt,
      }),
    },
    {
      signal,
      nativeOptions,
      diagnostic,
      timeoutMs: serviceTimeoutMs(apiSetting),
    }
  );
  const completed = new Map();
  const partials = new Map();
  let failure;
  const result = invocation.result.catch((error) => {
    failure = error;
  });
  try {
    for await (const event of invocation.events) {
      if (!["item.delta", "item.complete"].includes(event.type)) continue;
      const id = indexById.get(event.id);
      if (id === undefined) throw new Error("Unknown translation item ID.");
      if (event.type === "item.complete") {
        if (completed.has(id))
          throw new Error("Duplicate translation completion.");
        completed.set(id, event.text);
        // A completed row is still a preview until the whole invocation succeeds.
        // Returning a `result` here would let BatchQueue/cache accept a truncated stream.
        yield {
          id,
          partialText: event.text,
          isSegmentComplete: true,
          isComplete: false,
        };
      } else if (!completed.has(id)) {
        // Scene renderers consume accumulated text; Provider events carry only the new delta.
        const partialText = (partials.get(id) || "") + event.text;
        partials.set(id, partialText);
        yield { id, partialText, isComplete: false };
      }
    }
    const final = await result;
    if (failure) throw failure;
    // Preserve provider order, but validate the entire batch before settling any row.
    const translations = new Map();
    for (const item of final.items || []) {
      const id = indexById.get(item.id);
      if (
        id === undefined ||
        translations.has(id) ||
        typeof item.text !== "string" ||
        (item.sourceLanguage !== undefined &&
          typeof item.sourceLanguage !== "string")
      )
        throw new Error("Invalid translation result.");
      if (completed.has(id) && completed.get(id) !== item.text)
        throw new Error("Final translation rewrote a completed item.");
      translations.set(id, {
        text: item.text,
        // Prefer per-item detected language; fall back to batch-level sourceLanguage
        // for external plugins that only report a single language for the response.
        sourceLanguage: item.sourceLanguage ?? final.sourceLanguage ?? "",
      });
    }
    if (translations.size !== items.length)
      throw new Error("Missing translation result.");
    for (const [id, { text, sourceLanguage }] of translations) {
      yield { id, result: [text, sourceLanguage] };
    }
  } finally {
    invocation.cancel();
  }
}
