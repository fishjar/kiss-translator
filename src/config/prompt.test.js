import {
  DEFAULT_BATCH_PROMPT_SLUG,
  DEFAULT_DICTIONARY_PROMPT_SLUG,
  DEFAULT_NOBATCH_PROMPT_SLUG,
  DEFAULT_SUBTITLE_PROMPT_SLUG,
  PRESET_PROMPTS,
  PROMPT_CATEGORY_BATCH_SYSTEM,
  PROMPT_CATEGORY_DICTIONARY,
  PROMPT_CATEGORY_SUMMARY,
  PROMPT_SLUG_NOBATCH_TRANSLATION,
  PROMPT_SLUG_DICTIONARY_EN_JA,
  PROMPT_SLUG_DICTIONARY_EN_KO,
  PROMPT_SLUG_DICTIONARY_EN_RU,
  PROMPT_SLUG_DICTIONARY_EN_VI,
  PROMPT_MODE_FOLLOW_API,
  PROMPT_MODE_GLOBAL,
  PROMPT_TEMPLATE_CATEGORIES,
  SETTINGS_VERSION_V2,
  SETTINGS_VERSION_V3,
  getDictionaryPromptOptions,
  getSummaryPromptOptions,
  getPromptDisplayName,
  getAllTranslationPromptOptions,
  getTranslationPromptDisplayName,
  migrateSettingPromptsToV2,
  migrateSettingToV3,
  normalizeCustomPrompts,
  normalizePrompt,
  removeLegacyApiPromptIds,
  removePromptReferences,
  resolveApiPromptSettings,
} from "./prompt";
import {
  API_SPE_TYPES,
  DEFAULT_API_LIST,
  GEMINI_GENERATE_CONTENT_URL,
  GEMINI_INTERACTIONS_URL,
  OPT_TRANS_GEMINI,
  OPT_TRANS_GEMINI_2,
  defaultNobatchPrompt,
  defaultNobatchUserPrompt,
  defaultNobatchPromptConcise,
  defaultNobatchUserPromptConcise,
  defaultDictPrompt,
  defaultDictPromptEnJa,
  defaultDictPromptEnKo,
  defaultDictPromptEnRu,
  defaultDictPromptEnVi,
  defaultDictUserPrompt,
  defaultSubtitlePrompt,
  defaultSystemPrompt,
  defaultSystemPromptJson,
} from "./api";
import { I18N, UI_LANGS, newI18n } from "./i18n";

describe("prompt settings", () => {
  test("rewrites Gemini Interactions URL back to GEMINI_GENERATE_CONTENT_URL in V3 migration", () => {
    const customUrl =
      "https://proxy.example.com/models/{{model}}:generateContent";
    const interactionsUrl =
      "https://generativelanguage.googleapis.com/v1beta2/interactions";
    const setting = {
      version: SETTINGS_VERSION_V2,
      transApis: [
        {
          apiSlug: OPT_TRANS_GEMINI,
          apiType: OPT_TRANS_GEMINI,
          url: interactionsUrl,
          thinkingMode: "disabled",
        },
        {
          apiSlug: "Gemini_copy",
          apiType: OPT_TRANS_GEMINI,
          url: GEMINI_INTERACTIONS_URL,
        },
        {
          apiSlug: "Gemini_proxy",
          apiType: OPT_TRANS_GEMINI,
          url: customUrl,
        },
      ],
    };

    const migrated = migrateSettingToV3(setting);
    expect(migrated.version).toBe(SETTINGS_VERSION_V3);
    expect(migrated.transApis[0]).toMatchObject({
      url: GEMINI_GENERATE_CONTENT_URL,
      thinkingMode: "disabled",
    });
    expect(migrated.transApis[1].url).toBe(GEMINI_GENERATE_CONTENT_URL);
    expect(migrated.transApis[2].url).toBe(customUrl);
    expect(setting.transApis[0].url).toBe(interactionsUrl);
    expect(migrateSettingToV3(migrated)).toBe(migrated);
  });

  test.each([
    [OPT_TRANS_GEMINI_2, GEMINI_INTERACTIONS_URL],
    [OPT_TRANS_GEMINI, "https://proxy.example.com/v1/interactions"],
    [
      OPT_TRANS_GEMINI,
      "https://generativelanguage.googleapis.com/v1beta/models",
    ],
  ])("V3 preserves %s with URL %s", (apiType, url) => {
    const migrated = migrateSettingToV3({
      version: SETTINGS_VERSION_V2,
      transApis: [{ apiType, url }],
    });
    expect(migrated.transApis).toEqual([{ apiType, url }]);
  });

  test("keeps Interactions URLs configured after the V3 migration", () => {
    const setting = {
      version: SETTINGS_VERSION_V3,
      transApis: [{ apiType: OPT_TRANS_GEMINI, url: GEMINI_INTERACTIONS_URL }],
    };
    expect(migrateSettingToV3(setting)).toBe(setting);
  });

  test("migrates v1 inline api prompts into v2 custom prompt references", () => {
    const setting = {
      prompts: [],
      transApis: [
        {
          apiSlug: "openai",
          apiName: "OpenAI",
          systemPrompt: "custom batch system prompt",
          nobatchPrompt: "custom nobatch system prompt",
          nobatchUserPrompt: "custom nobatch user prompt",
          subtitlePrompt: "custom subtitle prompt",
          dictPrompt: "custom dictionary system prompt",
          dictUserPrompt: "custom dictionary user prompt",
        },
      ],
    };

    const migrated = migrateSettingPromptsToV2(setting);
    const api = migrated.transApis[0];

    expect(migrated.version).toBe(SETTINGS_VERSION_V2);
    expect(api.batchPromptSlug).toMatch(/^prompt_migrated_batch_/);
    expect(api.nobatchPromptSlug).toMatch(/^prompt_migrated_nobatch_/);
    expect(api.subtitlePromptSlug).toMatch(/^prompt_migrated_subtitle_/);
    expect(api.dictPromptSlug).toMatch(/^prompt_migrated_dict_/);
    expect(migrated.prompts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          slug: api.batchPromptSlug,
          systemPrompt: "custom batch system prompt",
          userPrompt: "",
        }),
        expect.objectContaining({
          slug: api.nobatchPromptSlug,
          systemPrompt: "custom nobatch system prompt",
          userPrompt: "custom nobatch user prompt",
        }),
        expect.objectContaining({
          slug: api.subtitlePromptSlug,
          systemPrompt: "custom subtitle prompt",
          userPrompt: "",
        }),
        expect.objectContaining({
          slug: api.dictPromptSlug,
          systemPrompt: "custom dictionary system prompt",
          userPrompt: "custom dictionary user prompt",
        }),
      ])
    );
    expect(migrated.prompts).toHaveLength(4);

    const migratedAgain = migrateSettingPromptsToV2(setting);
    expect(migratedAgain.transApis[0].batchPromptSlug).toBe(
      api.batchPromptSlug
    );
    expect(migratedAgain.transApis[0].nobatchPromptSlug).toBe(
      api.nobatchPromptSlug
    );
    expect(migratedAgain.transApis[0].subtitlePromptSlug).toBe(
      api.subtitlePromptSlug
    );
    expect(migratedAgain.transApis[0].dictPromptSlug).toBe(api.dictPromptSlug);
  });

  test("links legacy inline default prompts to presets without creating custom prompts", () => {
    const migrated = migrateSettingPromptsToV2({
      prompts: [],
      transApis: [
        {
          apiSlug: "openai",
          systemPrompt: defaultSystemPrompt,
          nobatchPrompt: defaultNobatchPrompt,
          nobatchUserPrompt: defaultNobatchUserPrompt,
          subtitlePrompt: defaultSubtitlePrompt,
          dictPrompt: defaultDictPrompt,
          dictUserPrompt: defaultDictUserPrompt,
        },
      ],
    });

    expect(migrated.transApis[0]).toMatchObject({
      batchPromptSlug: DEFAULT_BATCH_PROMPT_SLUG,
      nobatchPromptSlug: PROMPT_SLUG_NOBATCH_TRANSLATION,
      subtitlePromptSlug: DEFAULT_SUBTITLE_PROMPT_SLUG,
      dictPromptSlug: DEFAULT_DICTIONARY_PROMPT_SLUG,
    });
    expect(migrated.prompts).toEqual([]);
  });

  test("resolves default ai api prompt slugs without storing prompt text", () => {
    const api = DEFAULT_API_LIST.find((item) =>
      API_SPE_TYPES.ai.has(item.apiType)
    );

    expect(api.systemPrompt).toBe("");
    expect(api.nobatchPrompt).toBe("");
    expect(api.nobatchUserPrompt).toBe("");
    expect(api.subtitlePrompt).toBe("");
    expect(api.dictPrompt).toBe("");
    expect(api.dictUserPrompt).toBe("");

    expect(resolveApiPromptSettings(api)).toMatchObject({
      batchPromptSlug: DEFAULT_BATCH_PROMPT_SLUG,
      nobatchPromptSlug: DEFAULT_NOBATCH_PROMPT_SLUG,
      subtitlePromptSlug: DEFAULT_SUBTITLE_PROMPT_SLUG,
      dictPromptSlug: DEFAULT_DICTIONARY_PROMPT_SLUG,
      systemPrompt: defaultSystemPromptJson,
      nobatchPrompt: defaultNobatchPromptConcise,
      nobatchUserPrompt: defaultNobatchUserPromptConcise,
      subtitlePrompt: defaultSubtitlePrompt,
      dictPrompt: defaultDictPrompt,
      dictUserPrompt: defaultDictUserPrompt,
    });
  });

  test("cleans api and subtitle references when a custom prompt is deleted", () => {
    const setting = {
      transApis: [
        {
          apiSlug: "openai",
          batchPromptSlug: "prompt_deleted",
          nobatchPromptSlug: "prompt_deleted",
          subtitlePromptSlug: "prompt_deleted",
          dictPromptSlug: "prompt_deleted",
          systemPrompt: "deleted batch prompt",
          nobatchPrompt: "deleted nobatch system prompt",
          nobatchUserPrompt: "deleted nobatch user prompt",
          subtitlePrompt: "deleted subtitle prompt",
          dictPrompt: "deleted dictionary prompt",
          dictUserPrompt: "deleted dictionary user prompt",
        },
      ],
      tranboxSetting: {
        aiDictPromptSlug: "prompt_deleted",
      },
      subtitleSetting: {
        segPromptMode: PROMPT_MODE_GLOBAL,
        segPromptSlug: "prompt_deleted",
      },
    };

    const cleaned = removePromptReferences(setting, "prompt_deleted");

    expect(cleaned.transApis[0]).toMatchObject({
      batchPromptSlug: DEFAULT_BATCH_PROMPT_SLUG,
      nobatchPromptSlug: DEFAULT_NOBATCH_PROMPT_SLUG,
      subtitlePromptSlug: DEFAULT_SUBTITLE_PROMPT_SLUG,
      dictPromptSlug: DEFAULT_DICTIONARY_PROMPT_SLUG,
    });
    expect(cleaned.transApis[0]).not.toHaveProperty("systemPrompt");
    expect(cleaned.transApis[0]).not.toHaveProperty("nobatchPrompt");
    expect(cleaned.transApis[0]).not.toHaveProperty("nobatchUserPrompt");
    expect(cleaned.transApis[0]).not.toHaveProperty("subtitlePrompt");
    expect(cleaned.transApis[0]).not.toHaveProperty("dictPrompt");
    expect(cleaned.transApis[0]).not.toHaveProperty("dictUserPrompt");
    expect(cleaned.tranboxSetting).toMatchObject({
      aiDictPromptSlug: PROMPT_MODE_FOLLOW_API,
    });
    expect(cleaned.subtitleSetting).toMatchObject({
      segPromptMode: PROMPT_MODE_FOLLOW_API,
      segPromptSlug: DEFAULT_SUBTITLE_PROMPT_SLUG,
    });

    expect(resolveApiPromptSettings(cleaned.transApis[0])).toMatchObject({
      systemPrompt: defaultSystemPromptJson,
      nobatchPrompt: defaultNobatchPromptConcise,
      nobatchUserPrompt: defaultNobatchUserPromptConcise,
      subtitlePrompt: defaultSubtitlePrompt,
      dictPrompt: defaultDictPrompt,
      dictUserPrompt: defaultDictUserPrompt,
    });
  });

  test("does not infer or assign protocol for legacy custom batch prompts without protocol", () => {
    const legacyBatchPrompt = {
      slug: "prompt_legacy_batch",
      category: PROMPT_CATEGORY_BATCH_SYSTEM,
      name: "Legacy Batch Prompt",
      systemPrompt: "Legacy batch system prompt",
      userPrompt: "",
    };

    const normalized = normalizePrompt(legacyBatchPrompt);
    expect(normalized.protocol).toBeUndefined();

    const normalizedCustom = normalizeCustomPrompts([legacyBatchPrompt]);
    expect(normalizedCustom[0].protocol).toBeUndefined();

    const resolved = resolveApiPromptSettings(
      {
        apiSlug: "openai",
        batchPromptSlug: "prompt_legacy_batch",
      },
      [legacyBatchPrompt]
    );

    expect(resolved.batchProtocol).toBeUndefined();
    expect(resolved.systemPrompt).toBe("Legacy batch system prompt");
    expect(resolved.batchUserPrompt).toBe("");
  });

  test("does not read prompt id fields as prompt references", () => {
    expect(normalizePrompt({ id: "prompt_old_id" }).slug).toBe("");

    const cleaned = removePromptReferences(
      {
        transApis: [
          {
            apiSlug: "openai",
            batchPromptId: "prompt_deleted",
            nobatchPromptId: "prompt_deleted",
            subtitlePromptId: "prompt_deleted",
            dictPromptId: "prompt_deleted",
          },
        ],
        subtitleSetting: {
          segPromptMode: PROMPT_MODE_GLOBAL,
          segPromptId: "prompt_deleted",
        },
      },
      "prompt_deleted"
    );

    expect(cleaned).toEqual({
      transApis: [
        {
          apiSlug: "openai",
          batchPromptId: "prompt_deleted",
          nobatchPromptId: "prompt_deleted",
          subtitlePromptId: "prompt_deleted",
          dictPromptId: "prompt_deleted",
        },
      ],
      subtitleSetting: {
        segPromptMode: PROMPT_MODE_GLOBAL,
        segPromptId: "prompt_deleted",
      },
    });
  });

  test("removes legacy api prompt ids before saving api settings", () => {
    const cleaned = removeLegacyApiPromptIds({
      apiSlug: "openai",
      batchPromptSlug: "prompt_current_batch",
      batchPromptId: "prompt_deleted_batch",
      nobatchPromptSlug: "prompt_current_nobatch",
      nobatchPromptId: "prompt_deleted_nobatch",
      subtitlePromptSlug: "prompt_current_subtitle",
      subtitlePromptId: "prompt_deleted_subtitle",
      dictPromptSlug: "prompt_current_dict",
      dictPromptId: "prompt_deleted_dict",
    });

    expect(cleaned).toMatchObject({
      apiSlug: "openai",
      batchPromptSlug: "prompt_current_batch",
      nobatchPromptSlug: "prompt_current_nobatch",
      subtitlePromptSlug: "prompt_current_subtitle",
      dictPromptSlug: "prompt_current_dict",
    });
    expect(cleaned).not.toHaveProperty("batchPromptId");
    expect(cleaned).not.toHaveProperty("nobatchPromptId");
    expect(cleaned).not.toHaveProperty("subtitlePromptId");
    expect(cleaned).not.toHaveProperty("dictPromptId");
  });

  test("keeps preset nameKey for i18n display but removes it from custom storage", () => {
    const preset = PRESET_PROMPTS[0];
    const i18n = jest.fn((key, fallback) => `${key}:${fallback}`);
    const normalized = normalizeCustomPrompts([
      {
        slug: "prompt_custom",
        category: "user prompt",
        nameKey: "custom_key",
        name: "Custom prompt",
        systemPrompt: "system",
        userPrompt: "user",
      },
    ]);

    expect(getPromptDisplayName(preset, i18n)).toBe(
      `${preset.nameKey}:${preset.name}`
    );
    expect(normalized[0]).toEqual({
      slug: "prompt_custom",
      category: "user prompt",
      name: "Custom prompt",
      systemPrompt: "system",
      userPrompt: "user",
    });
  });

  test("exposes dictionary prompt templates", () => {
    const dictionaryPrompts = getDictionaryPromptOptions(PRESET_PROMPTS);
    const expectedPrompts = [
      [DEFAULT_DICTIONARY_PROMPT_SLUG, defaultDictPrompt],
      [PROMPT_SLUG_DICTIONARY_EN_JA, defaultDictPromptEnJa],
      [PROMPT_SLUG_DICTIONARY_EN_KO, defaultDictPromptEnKo],
      [PROMPT_SLUG_DICTIONARY_EN_VI, defaultDictPromptEnVi],
      [PROMPT_SLUG_DICTIONARY_EN_RU, defaultDictPromptEnRu],
    ];

    expect(PROMPT_TEMPLATE_CATEGORIES).toContain(PROMPT_CATEGORY_DICTIONARY);
    expect(dictionaryPrompts).toHaveLength(expectedPrompts.length);
    expect(dictionaryPrompts.map(({ slug }) => slug)).toEqual(
      expectedPrompts.map(([slug]) => slug)
    );
    expect(new Set(dictionaryPrompts.map(({ slug }) => slug)).size).toBe(
      expectedPrompts.length
    );

    expectedPrompts.forEach(([slug, systemPrompt]) => {
      expect(dictionaryPrompts).toContainEqual(
        expect.objectContaining({
          slug,
          category: PROMPT_CATEGORY_DICTIONARY,
          systemPrompt,
          userPrompt: defaultDictUserPrompt,
        })
      );
    });
  });

  test.each([
    [
      DEFAULT_DICTIONARY_PROMPT_SLUG,
      "Chinese",
      "词条",
      "用于 Web 和原生用户界面的库",
    ],
    [
      PROMPT_SLUG_DICTIONARY_EN_JA,
      "Japanese",
      "見出し語",
      "Webおよびネイティブのユーザーインターフェース向けライブラリ",
    ],
    [
      PROMPT_SLUG_DICTIONARY_EN_KO,
      "Korean",
      "표제어",
      "웹 및 네이티브 사용자 인터페이스용 라이브러리",
    ],
    [
      PROMPT_SLUG_DICTIONARY_EN_VI,
      "Vietnamese",
      "Mục từ",
      "Thư viện dành cho giao diện người dùng web và native",
    ],
    [
      PROMPT_SLUG_DICTIONARY_EN_RU,
      "Russian",
      "Словарная статья",
      "Библиотека для веб-интерфейсов и нативных пользовательских интерфейсов",
    ],
  ])(
    "provides target-specific dictionary instructions for %s",
    (slug, targetLanguage, localizedHeading, translationExample) => {
      const prompt = PRESET_PROMPTS.find((item) => item.slug === slug);

      expect(prompt.systemPrompt).toContain(
        `expert English-${targetLanguage} lexicographer`
      );
      expect(prompt.systemPrompt).toContain(
        `only the ${targetLanguage} translation itself`
      );
      expect(prompt.systemPrompt).toContain(`## ${localizedHeading}:`);
      expect(prompt.systemPrompt).toContain(
        `Correct output: ${translationExample}`
      );
      expect(UI_LANGS.every(([lang]) => I18N[prompt.nameKey]?.[lang])).toBe(
        true
      );
    }
  );

  test("uses one English user prompt for every dictionary preset", () => {
    expect(defaultDictUserPrompt).toContain("## [Context] (Optional)");
    expect(defaultDictUserPrompt).toContain("Document title:");
    expect(defaultDictUserPrompt).toContain("## [Target] (Required)");
    expect(defaultDictUserPrompt).toContain(
      "choose between dictionary mode and pure translation mode"
    );
    expect(defaultDictUserPrompt).not.toContain("上下文");
    expect(defaultDictUserPrompt).not.toContain("目标文本");
  });

  test("aggregates batch and nobatch prompts with [聚合] and [单句] prefixes", () => {
    const options = getAllTranslationPromptOptions(PRESET_PROMPTS);
    expect(options.length).toBeGreaterThan(0);

    const batchItem = options.find((p) => p.isBatch);
    const nobatchItem = options.find((p) => !p.isBatch);

    expect(batchItem).toBeDefined();
    expect(nobatchItem).toBeDefined();

    expect(getTranslationPromptDisplayName(batchItem)).toMatch(/^\[聚合\]\s+/);
    expect(getTranslationPromptDisplayName(nobatchItem)).toMatch(
      /^\[单句\]\s+/
    );
  });

  test("exposes summary prompt templates and provides default video summary preset", () => {
    const summaryPrompts = getSummaryPromptOptions(PRESET_PROMPTS);
    expect(summaryPrompts.length).toBeGreaterThan(0);

    const defaultSummary = summaryPrompts.find(
      (p) => p.slug === "default_video_summary"
    );
    expect(defaultSummary).toBeDefined();
    expect(defaultSummary.category).toBe(PROMPT_CATEGORY_SUMMARY);
    expect(defaultSummary.systemPrompt).toContain("{{to}}");
    expect(defaultSummary.systemPrompt).toContain("Overview:");
    expect(defaultSummary.systemPrompt).toContain("Key Takeaways:");
    expect(defaultSummary.userPrompt).toContain("{{transcript}}");
    expect(
      UI_LANGS.every(([lang]) => I18N[defaultSummary.nameKey]?.[lang])
    ).toBe(true);
  });
});

describe("visual parsing prompt settings", () => {
  const {
    PRESET_PROMPTS,
    DEFAULT_VLM_PROMPT_SLUG,
    PROMPT_CATEGORY_VLM,
    getPromptCategoryDisplayName,
    getVlmPromptOptions,
    resolveVlmPrompt,
    resolveVlmPromptDefinition,
    resolveVlmPromptSlug,
    migrateSettingToV5,
    removePromptReferences,
  } = require("./prompt");
  test("shared English labels describe the visual category and preset", () => {
    const i18n = newI18n("en");
    const preset = PRESET_PROMPTS.find(
      ({ slug }) => slug === DEFAULT_VLM_PROMPT_SLUG
    );
    expect(getPromptCategoryDisplayName(PROMPT_CATEGORY_VLM, i18n)).toBe(
      "Visual parsing (VLM)"
    );
    expect(getPromptDisplayName(preset, i18n)).toBe(
      "Visual parsing (Markdown)"
    );
  });
  test.each(["index-translate", "openai-compatible-bundle"])(
    "keeps existing structured vision selections for %s",
    (pluginId) => {
      const api = {
        provider: {
          source: { pluginId, serviceId: "vision" },
          capabilities: { parseImage: { includesTranslation: true } },
          implementation: { kind: "declarative" },
          defaultPrompts: {
            vlm: [{ id: "plain-text", userPrompt: "Extract source only" }],
          },
        },
      };
      for (const id of ["image-translation", "image-bilingual"]) {
        const saved = `plugin:${pluginId}:vision:vlm:${id}`;
        const canonical = `vlm-${id}`;
        expect(resolveVlmPromptSlug(saved, api)).toBe(canonical);
        expect(resolveVlmPromptDefinition([], saved, api)).toMatchObject({
          slug: canonical,
          protocol: "image-json",
        });
        expect(resolveVlmPrompt([], saved, api)).toBe(
          resolveVlmPrompt([], canonical, api)
        );
      }
      expect(resolveVlmPromptDefinition([], "", api).protocol).toBeUndefined();
    }
  );
  test("uses the generic default and accepts only visual templates", () => {
    expect(getVlmPromptOptions(PRESET_PROMPTS).length).toBe(6);
    expect(resolveVlmPrompt([], "missing")).toContain("Markdown");
    expect(
      resolveVlmPrompt(
        [
          {
            slug: "mine",
            category: PROMPT_CATEGORY_VLM,
            userPrompt: "OCR only",
          },
        ],
        "mine"
      )
    ).toBe("OCR only");
    expect(resolveVlmPrompt([], "nobatch-translation")).toBe(
      resolveVlmPrompt([], DEFAULT_VLM_PROMPT_SLUG)
    );
  });
  test("migrates old references without losing other settings and is idempotent", () => {
    const old = {
      version: 4,
      transApis: [{ apiSlug: "a", vlmPromptSlug: "mine", tone: "formal" }],
      fileTranslateSetting: {
        image: { promptSlug: "translation", ocrGroup: "old" },
      },
    };
    const next = migrateSettingToV5(old);
    expect(next.version).toBe(5);
    expect(next.transApis[0]).toMatchObject({
      vlmPromptSlug: "mine",
      tone: "formal",
    });
    expect(next.fileTranslateSetting.image).toMatchObject({
      vlmPromptSlug: "",
      promptSlug: "translation",
      ocrGroup: "old",
    });
    expect(migrateSettingToV5(next)).toBe(next);
  });
  test("clears deleted visual references independently from translation", () => {
    const next = removePromptReferences(
      {
        transApis: [
          { vlmPromptSlug: "mine", nobatchPromptSlug: "translation" },
        ],
        fileTranslateSetting: {
          image: { vlmPromptSlug: "mine", promptSlug: "translation" },
        },
      },
      "mine"
    );
    expect(next.transApis[0]).toMatchObject({
      vlmPromptSlug: DEFAULT_VLM_PROMPT_SLUG,
      nobatchPromptSlug: "translation",
    });
    expect(next.fileTranslateSetting.image).toEqual({
      vlmPromptSlug: "",
      promptSlug: "translation",
    });
  });
});

describe("scene translation prompt overrides", () => {
  const { withScenePrompt } = require("./serviceSelection");
  const prompts = [
    {
      slug: "single-scene",
      category: "user prompt",
      systemPrompt: "single system",
      userPrompt: "{{text}}",
    },
    {
      slug: "batch-scene",
      category: "batch system prompt",
      systemPrompt: "batch system",
      userPrompt: "{{text}}",
      protocol: "xml",
    },
    {
      slug: "legacy-scene",
      category: "batch system prompt",
      systemPrompt: "legacy batch",
      userPrompt: "{{text}}",
    },
    {
      slug: "summary-scene",
      category: "summary prompt",
      systemPrompt: "summary",
    },
  ];
  const service = (supported, enabled = false) => ({
    apiSlug: "external",
    useBatchFetch: enabled,
    nobatchPrompt: "own single",
    nobatchUserPrompt: "own input",
    systemPrompt: "own batch",
    batchUserPrompt: "own batch input",
    batchProtocol: "json",
    provider: {
      implementation: { kind: "external" },
      capabilities: { translate: { batch: { supported } } },
    },
  });
  test("batch scene enables batching without changing the service, even when its switch is off", () => {
    const api = service(true);
    const original = JSON.parse(JSON.stringify(api));
    const result = resolveApiPromptSettings(
      withScenePrompt(api, { promptSlug: "batch-scene" }),
      prompts
    );
    expect(result).toMatchObject({
      useBatchFetch: true,
      systemPrompt: "batch system",
      outputProtocol: "xml",
      nobatchPrompt: "own single",
    });
    expect(api).toEqual(original);
  });
  test("single scene disables batching and only overrides the single template", () => {
    const api = service(true, true);
    const result = resolveApiPromptSettings(
      withScenePrompt(api, { promptSlug: "single-scene" }),
      prompts
    );
    expect(result).toMatchObject({
      useBatchFetch: false,
      nobatchPrompt: "single system",
      systemPrompt: "own batch",
      batchProtocol: "json",
    });
    expect(api.useBatchFetch).toBe(true);
  });
  test.each(["batch-scene", "missing-scene", "summary-scene"])(
    "unsupported or invalid scene %s retains all service configuration",
    (slug) => {
      const api = service(false);
      expect(
        resolveApiPromptSettings(
          withScenePrompt(api, { promptSlug: slug }),
          prompts
        )
      ).toEqual(resolveApiPromptSettings(api, prompts));
    }
  );
  test("legacy batch scenes preserve protocol-free handling", () => {
    const result = resolveApiPromptSettings(
      withScenePrompt(
        { apiType: "OpenAI", useBatchFetch: false, batchProtocol: "json" },
        { promptSlug: "legacy-scene" }
      ),
      prompts
    );
    expect(result.useBatchFetch).toBe(true);
    expect(result).not.toHaveProperty("batchProtocol");
  });
  test("follow service retains its configured batching mode", () => {
    const api = service(true, true);
    expect(withScenePrompt(api, { promptSlug: "" })).toBe(api);
    expect(resolveApiPromptSettings(api, prompts).useBatchFetch).toBe(true);
  });
});

test.each([false, true])(
  "inline batch pair is never completed from defaults (plugin=%s)",
  (plugin) => {
    const api = {
      apiType: "OpenAI",
      batchUserPrompt: "{{segments}}",
      ...(plugin && {
        provider: {
          implementation: { kind: "declarative" },
          defaultPrompts: {
            batch: [
              {
                id: "default",
                systemPrompt: "Preset",
                userPrompt: "Default input",
              },
            ],
          },
        },
      }),
    };
    const resolved = resolveApiPromptSettings(api);
    expect(resolved.systemPrompt ?? "").toBe("");
    expect(resolved.batchUserPrompt).toBe("{{segments}}");
  }
);
test.each(["batch", "nobatch", "dictionary"])(
  "legacy empty %s fields resolve defaults without mutating storage",
  (slot) => {
    const fields = {
      batch: ["systemPrompt", "batchUserPrompt"],
      nobatch: ["nobatchPrompt", "nobatchUserPrompt"],
      dictionary: ["dictPrompt", "dictUserPrompt"],
    }[slot];
    const resolved = resolveApiPromptSettings({
      provider: {
        implementation: { kind: "declarative" },
        capabilities: {
          translate: { outputModes: ["text"] },
          dictionary: { outputModes: ["text"] },
        },
      },
      [fields[0]]: "",
      [fields[1]]: "",
    });
    expect((resolved[fields[0]] + resolved[fields[1]]).trim()).not.toBe("");
  }
);

test("structured vision presets retain protocol metadata through custom copies and serialization", () => {
  for (const slug of ["vlm-image-translation", "vlm-image-bilingual"]) {
    const preset = PRESET_PROMPTS.find((prompt) => prompt.slug === slug);
    const copy = normalizePrompt({
      ...preset,
      slug: "custom-" + slug,
      name: "My image task",
    });
    expect(copy.protocol).toBe("image-json");
    expect(normalizePrompt(JSON.parse(JSON.stringify(copy)))).toEqual(copy);
    expect(copy.userPrompt).toContain("{{to}}");
  }
});
