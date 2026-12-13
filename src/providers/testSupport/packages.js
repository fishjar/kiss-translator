// Synthetic SDK integration packages. No official plugin sources or release data.
import { parseProviderJson } from "../package";
import { TRANSLATION_PROTOCOL_PROMPTS } from "../sdk/translation";

const auth = { type: "bearer", secret: { $secret: "apiKey" } };
const ref = (key) => ({ $ref: key });
const model = (value) => ({
  key: "model",
  type: "text",
  defaultValue: value,
});

export const testManifest = {
  apiVersion: 1,
  id: "test-sdk",
  name: "测试插件",
  nameI18n: { en: "Test plugin" },
  version: "1.0.0",
  permissions: {
    network: ["https://example.invalid"],
    endpointFields: ["baseUrl"],
  },
  sharedSettings: [
    {
      key: "baseUrl",
      type: "text",
      label: "接口地址",
      labelI18n: { en: "API URL" },
      defaultValue: "https://example.invalid/v1",
    },
    { key: "apiKey", type: "password", isSecret: true },
  ],
  services: [
    {
      id: "chat-completions",
      name: "测试聊天",
      nameI18n: { en: "Test chat" },
      implementation: { kind: "declarative", entry: "chat.js" },
      capabilities: {
        chat: { handler: "chat", outputModes: ["complete", "stream"] },
        translate: {
          handler: "translate",
          batch: { supported: true },
          outputModes: ["complete", "stream"],
        },
      },
      settings: [
        model("test-model"),
        {
          key: "thinkingMode",
          type: "select",
          defaultValue: "disabled",
          options: ["auto", "enabled", "disabled"].map((value) => ({
            label: value,
            value,
          })),
        },
        { key: "thinkingEffort", type: "text", defaultValue: "_default" },
        { key: "translationTemperature", type: "number", defaultValue: 0 },
      ],
      defaultPrompts: {
        batch: [
          {
            id: "default",
            name: "Default",
            ...TRANSLATION_PROTOCOL_PROMPTS.json,
            protocol: "json",
          },
        ],
        nobatch: [
          {
            id: "default",
            name: "Default",
            ...TRANSLATION_PROTOCOL_PROMPTS.text,
            protocol: "text",
          },
        ],
      },
    },
    ...[false, true].map((timestamps) => ({
      id: timestamps ? "timestamped-transcriptions" : "transcriptions",
      implementation: {
        kind: "declarative",
        entry: timestamps ? "timestamps.json" : "transcribe.json",
      },
      capabilities: { transcribe: { handler: "transcribe", timestamps } },
      settings: [model("test-asr")],
    })),
    {
      id: "speech",
      implementation: { kind: "declarative", entry: "speech.json" },
      capabilities: { synthesizeSpeech: { handler: "synthesizeSpeech" } },
      settings: [
        model("test-speech"),
        { key: "voice", type: "text", defaultValue: "test-voice" },
      ],
    },
    {
      id: "vision",
      implementation: { kind: "declarative", entry: "vision.js" },
      capabilities: {
        parseImage: { handler: "parseImage", coordinates: false },
      },
      settings: [model("test-vision")],
    },
  ],
};

function transcriptionRules(timestamps) {
  return {
    format: "http",
    handlers: {
      transcribe: {
        request: {
          url: {
            $url: { base: "config.baseUrl", path: "audio/transcriptions" },
          },
          method: "POST",
          auth,
          bodyType: "multipart",
          responseType: "text",
          body: {
            file: { $asset: "input.audio" },
            model: ref("config.model"),
            response_format: timestamps ? "verbose_json" : "json",
            language: {
              $ref: "input.language",
              omitIfEmpty: true,
              omitValues: ["auto"],
              transform: "languages.toIso6391",
            },
            ...(timestamps && { "timestamp_granularities[]": "segment" }),
          },
        },
        response: {
          kind: "json",
          errorPath: "error.message",
          map: {
            text: ref("response.text"),
            ...(timestamps && { segments: ref("response.segments") }),
          },
        },
      },
    },
  };
}

const speechRules = {
  format: "http",
  handlers: {
    synthesizeSpeech: {
      request: {
        url: { $url: { base: "config.baseUrl", path: "audio/speech" } },
        method: "POST",
        auth,
        bodyType: "json",
        responseType: "asset",
        body: {
          model: ref("config.model"),
          voice: ref("config.voice"),
          input: ref("input.text"),
          speed: ref("input.speed"),
          response_format: "mp3",
        },
      },
      response: { kind: "asset" },
    },
  },
};

export function testPackage(kind = "script") {
  const manifest = JSON.parse(JSON.stringify(testManifest));
  const handlers = Object.fromEntries(
    ["chat", "translate"].map((task) => [
      task,
      {
        protocol: "openai-chat-completions",
        task,
        request: {
          baseUrl: ref("config.baseUrl"),
          model: ref("config.model"),
          auth,
          parameters: {
            thinking: {
              $if: { $ref: "config.thinkingMode", equals: "auto" },
              else: { type: ref("config.thinkingMode") },
            },
            reasoning_effort: {
              $if: { $ref: "config.thinkingMode", equals: "enabled" },
              then: { $ref: "config.thinkingEffort", omitValues: ["_default"] },
            },
            ...(task === "translate" && {
              temperature: {
                $if: { $ref: "config.thinkingMode", equals: "disabled" },
                then: ref("config.translationTemperature"),
              },
            }),
          },
        },
      },
    ])
  );
  if (kind === "declarative") {
    manifest.services = manifest.services.slice(0, 1);
    manifest.services[0].implementation = {
      kind: "declarative",
      rules: { format: "protocol", handlers },
    };
  } else {
    manifest.services = manifest.services.map((service) => {
      if (service.id === "chat-completions") {
        return {
          ...service,
          implementation: {
            kind: "declarative",
            rules: { format: "protocol", handlers },
          },
        };
      }
      if (service.id === "vision") {
        return {
          ...service,
          capabilities: {
            ...service.capabilities,
            parseImage: {
              ...service.capabilities.parseImage,
              outputModes: ["complete"],
            },
          },
          implementation: {
            kind: "declarative",
            rules: {
              format: "protocol",
              handlers: {
                parseImage: {
                  protocol: "openai-chat-completions",
                  task: "parseImage",
                  request: {
                    baseUrl: ref("config.baseUrl"),
                    model: ref("config.model"),
                    auth,
                  },
                },
              },
            },
          },
        };
      }
      if (service.id === "transcriptions") {
        return {
          ...service,
          implementation: {
            kind: "declarative",
            rules: transcriptionRules(false),
          },
        };
      }
      if (service.id === "timestamped-transcriptions") {
        return {
          ...service,
          implementation: {
            kind: "declarative",
            rules: transcriptionRules(true),
          },
        };
      }
      return {
        ...service,
        implementation: {
          kind: "declarative",
          rules: speechRules,
        },
      };
    });
  }
  return parseProviderJson(manifest);
}
