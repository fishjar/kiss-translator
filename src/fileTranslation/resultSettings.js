import { availableApiForScene } from "../config/serviceSelection";
import { recognitionFeature } from "./recognition";

export function imageLayoutApi(scene, context) {
  const api = availableApiForScene(
    scene,
    context.services,
    "analyzeLayout",
    {
      installedModels: new Set(
        context.models
          .filter((model) => model.state === "installed")
          .map((model) => model.id)
      ),
    },
    "layoutApiSlug"
  );
  return api?.layoutAvailable !== false ? api : undefined;
}

export function fileTranslationKeyFor(scene, context, kind = "image") {
  return JSON.stringify({
    fromLang: scene.fromLang,
    toLang: scene.toLang,
    apiSlug: scene.apiSlug,
    promptSlug: scene.promptSlug,
    terms: scene.terms,
    aiTerms: scene.aiTerms,
    termsList: scene.termsList,
    terminologySignature: context.terminologySignatures?.[kind],
    hasRichText: kind === "epub" ? scene.hasRichText : undefined,
    serviceSignature: context.services.find(
      (api) => api.apiSlug === scene.apiSlug
    )?.translationSignature,
    prompt: context.prompts?.find((prompt) => prompt.slug === scene.promptSlug),
  });
}

// A parser can return its own translation, so languages affect recognition
// even when no fallback translation service is used.
export function imageRecognitionSettings(scene, context) {
  const selection = scene.recognitionService;
  const service = context.services.find(
    (api) => api.apiSlug === selection?.apiSlug
  );
  const includesLayout =
    recognitionFeature(service, selection?.capability)?.includesLayout === true;
  const layoutApi =
    !includesLayout && scene.layoutApiSlug
      ? imageLayoutApi(scene, context)
      : undefined;
  const promptSlug = scene.vlmPromptSlug || service?.vlmPromptSlug || "";
  return {
    selection,
    service,
    layoutApi,
    includesLayout,
    promptSlug,
    signature: JSON.stringify({
      layoutService: layoutApi?.recognitionSignature || layoutApi,
      layoutApiSlug: includesLayout ? "" : scene.layoutApiSlug,
      selection,
      service: service?.recognitionSignature || service,
      fromLang: scene.fromLang,
      toLang: scene.toLang,
      // Older hosts only provide the shared terminology signature.
      terminology:
        context.visualSignatures?.image || context.terminologySignatures?.image,
      terms: scene.terms,
      aiTerms: scene.aiTerms,
      termsList: scene.termsList,
      promptSlug,
      prompt: context.prompts?.find((prompt) => prompt.slug === promptSlug),
    }),
  };
}

export function canReuseImageRecognition(recognition, file, signature) {
  return (
    recognition?.ready &&
    recognition.file === file &&
    recognition.signature === signature
  );
}

export function clearImageFallbackTranslations(rows) {
  return rows.map((row) =>
    row.translationFromImage
      ? row
      : {
          ...row,
          target: "",
          translated: false,
          translationKey: undefined,
          error: undefined,
        }
  );
}
