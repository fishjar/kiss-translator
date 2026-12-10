export async function ensureOffscreenDocument(file, justification) {
  const { runtime, offscreen } = globalThis.chrome;
  if (runtime.getContexts) {
    const contexts = await runtime.getContexts({
      contextTypes: [runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [runtime.getURL(file)],
    });
    if (contexts.length) return;
  } else if (await offscreen.hasDocument?.()) {
    return;
  }
  try {
    await offscreen.createDocument({
      url: file,
      reasons: [offscreen.Reason.WORKERS],
      justification,
    });
  } catch (error) {
    if (!/already exists|Only a single offscreen/i.test(error?.message || ""))
      throw error;
  }
}
