import { GEMINI_GENERATE_CONTENT_URL, OPT_TRANS_GEMINI } from "../apiConstants";

export function migrateGeminiUrlToV3(apiSetting) {
  if (apiSetting?.apiType !== OPT_TRANS_GEMINI) {
    return apiSetting;
  }

  // V3 reverted Interactions to generateContent across multiple API versions.
  const url = apiSetting.url || "";
  if (
    url.includes("generativelanguage.googleapis.com") &&
    url.includes("interactions")
  ) {
    return { ...apiSetting, url: GEMINI_GENERATE_CONTENT_URL };
  }

  return apiSetting;
}
