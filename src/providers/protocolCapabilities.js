// Standard protocol support. Native speak intentionally has no external runner.
export const protocolCapabilities = Object.freeze({
  chat: {
    protocol: "openai-chat-completions",
    stream: true,
    modalities: ["text", "image", "audio"],
  },
  translate: {
    protocol: "openai-chat-completions",
    protocols: ["openai-chat-completions", "dashscope-mt-uni"],
    stream: true,
    modalities: ["text"],
    batch: true,
    protocolOverrides: {
      "dashscope-mt-uni": { stream: false },
    },
  },
  summarize: {
    protocol: "openai-chat-completions",
    stream: true,
    modalities: ["text"],
  },
  dictionary: {
    protocol: "openai-chat-completions",
    stream: true,
    modalities: ["text"],
  },
  detectLanguage: { protocol: "openai-chat-completions", modalities: ["text"] },
  suggest: { protocol: "openai-chat-completions", modalities: ["text"] },
  segmentSubtitle: {
    protocol: "openai-chat-completions",
    modalities: ["text"],
  },
  evaluate: { protocol: "openai-chat-completions", modalities: ["text"] },
  recognizeText: {
    protocol: "openai-chat-completions",
    protocols: ["openai-chat-completions", "paddleocr-async-v2"],
    modalities: ["image"],
    coordinates: true,
  },
  parseImage: {
    protocol: "openai-chat-completions",
    protocols: [
      "openai-chat-completions",
      "dashscope-omni-vision",
      "paddleocr-async-v2",
    ],
    modalities: ["image"],
    coordinates: true,
    protocolOverrides: {
      "dashscope-omni-vision": { coordinates: false },
    },
  },
  analyzeLayout: {
    protocol: "openai-chat-completions",
    modalities: ["image"],
    coordinates: true,
  },
  transcribe: {
    protocol: "openai-audio-transcriptions",
    protocols: [
      "openai-audio-transcriptions",
      "openai-audio-transcriptions-json",
      "dashscope-multimodal-asr",
      "dashscope-omni-transcribe",
    ],
    modalities: ["audio"],
    timestamps: true,
    protocolOverrides: {
      "dashscope-omni-transcribe": { timestamps: false },
    },
  },
  synthesizeSpeech: { protocol: "openai-audio-speech", modalities: ["text"] },
});

export function getProtocolCapabilities(task, protocol) {
  const base = protocolCapabilities[task];
  if (!base) return undefined;
  const override = protocol ? base.protocolOverrides?.[protocol] : undefined;
  return override ? { ...base, ...override } : base;
}

export function supportsTaskProtocol(task, protocol) {
  const cap = protocolCapabilities[task];
  if (!cap) return false;
  if (Array.isArray(cap.protocols)) return cap.protocols.includes(protocol);
  return cap.protocol === protocol;
}
