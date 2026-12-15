import { OPT_LANGS_TO_CODE } from "../config/api";
import { normalizeLanguageCode } from "../libs/language";

export function normalizeLegacyTranslationResult(
  translation,
  { apiType, provider }
) {
  if (!Array.isArray(translation)) {
    return {
      trText: typeof translation === "string" ? translation : "",
      srLang: "",
      srCode: "",
    };
  }

  const [trText, srLang = ""] = translation;
  let srCode = "";
  if (srLang) {
    srCode = OPT_LANGS_TO_CODE[apiType]?.get(srLang) || "";
    // Only external providers can fall back to a language tag outside the vendor map.
    if (!srCode && provider && provider.implementation?.kind !== "native") {
      srCode = normalizeLanguageCode(srLang);
    }
  }
  return { trText, srLang, srCode };
}
