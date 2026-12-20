import { useCallback, useEffect, useMemo, useState } from "react";
import {
  LANG_STORAGE_KEY,
  THEME_STORAGE_KEY,
  homepageContent,
} from "./content";

const readStorage = (key) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key, value) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage failures; the homepage should still be usable.
  }
};

const normalizeLangParam = (raw) => {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (Object.hasOwn(homepageContent, trimmed)) return trimmed;
  const normalized = trimmed.replace(/-/g, "_").toLowerCase();
  if (normalized === "zh" || normalized === "zh_cn" || normalized === "zh_hans")
    return "zh_CN";
  if (
    normalized === "zh_tw" ||
    normalized === "zh_hk" ||
    normalized === "zh_hant"
  )
    return "zh_TW";
  const matched = Object.keys(homepageContent).find(
    (key) => key.toLowerCase() === normalized
  );
  return matched || null;
};

const toUrlLangParam = (value) => (value === "zh_CN" ? "zh" : value);

const readLangFromUrl = () => {
  try {
    const params = new URLSearchParams(window.location.search);
    return normalizeLangParam(params.get("lang"));
  } catch {
    return null;
  }
};

const writeLangToUrl = (value) => {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("lang", toUrlLangParam(value));
    window.history.replaceState(null, "", url.toString());
  } catch {
    // Ignore history API failures in restricted test environments.
  }
};

const getInitialTheme = () => {
  const stored = readStorage(THEME_STORAGE_KEY);
  if (stored === "light" || stored === "dark") return stored;

  if (window.matchMedia?.("(prefers-color-scheme: light)")?.matches) {
    return "light";
  }

  return "dark";
};

export const useHomepageSettings = () => {
  const [language, setLanguageState] = useState(() => {
    // URL ?lang= 参数优先，方便直接分享指定语言链接；默认英文
    const fromUrl = readLangFromUrl();
    if (fromUrl) return fromUrl;
    const stored = readStorage(LANG_STORAGE_KEY);
    return stored && Object.hasOwn(homepageContent, stored) ? stored : "en";
  });
  const [themeMode, setThemeModeState] = useState(getInitialTheme);

  const setLanguage = useCallback((value) => {
    if (!value || !Object.hasOwn(homepageContent, value)) return;
    setLanguageState(value);
    writeStorage(LANG_STORAGE_KEY, value);
    writeLangToUrl(value);
  }, []);

  const setThemeMode = useCallback((value) => {
    setThemeModeState(value);
    writeStorage(THEME_STORAGE_KEY, value);
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeMode(themeMode === "dark" ? "light" : "dark");
  }, [setThemeMode, themeMode]);

  useEffect(() => {
    document.documentElement.lang = language.replace("_", "-");
  }, [language]);

  return useMemo(
    () => ({
      language,
      setLanguage,
      themeMode,
      toggleThemeMode,
    }),
    [language, setLanguage, themeMode, toggleThemeMode]
  );
};
