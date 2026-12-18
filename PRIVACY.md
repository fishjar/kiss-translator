# Privacy Policy for KISS Translator

**Last Updated:** 2026-12-13

[简体中文](PRIVACY.zh-CN.md)

KISS Translator is an open-source browser extension and web application released under the GPL-3.0 license. We are committed to protecting your privacy and handling your data transparently.

## 1. No Personal Data Collection or Tracking

- KISS Translator **does not** collect, store, sell, rent, or transmit your browsing history, personal identity information, or analytics/telemetry data to the developer or any third-party advertising/tracking service.
- We do not operate any central tracking servers.

## 2. How Translation & AI Data Is Processed

- **Online Translation & AI Requests**: When you trigger translation, dictionary lookup, subtitle processing, image/document translation, or speech features—or when automatic features you enabled (such as automatic page translation on matching rules) run—the text, image, audio, or document content required for that task is sent directly from your browser to the third-party translation/AI provider endpoint you chose (e.g., Google, Microsoft, DeepL, OpenAI, or your self-hosted/custom endpoint). When the configured prompt template includes corresponding context placeholders (such as `{{title}}`, `{{description}}`, `{{summary}}`, or `{{context}}`), the request may also include page or source document context (such as the page title, meta description, page/video summary, or surrounding paragraph context). Such requests are governed by the privacy policy of the corresponding provider.
- **On-Device Local AI**: When you use built-in Local AI features, model files are downloaded to your browser's local storage/cache and all inference runs locally on your device without sending your content to external servers.
- **API Keys & Credentials**: Any API keys, tokens, and provider configurations you enter are stored locally in your browser's extension storage by default and are sent to the exact service endpoints you configured when making requests. If you explicitly enable cross-device settings sync, configurations containing your API credentials are encrypted using your required sync passphrase before being synced to the sync storage service you configured.

## 3. Local Storage & Optional Cross-Device Sync

- Your settings, translation rules, vocabulary/favorites, and translation caches are stored locally in your browser (`chrome.storage`, `IndexedDB`, and Cache Storage).
- Cross-device synchronization is **disabled by default**. If you choose to enable sync (via WebDAV, GitHub Gist, S3-compatible object storage, or a self-hosted KISS-Worker sync server), your configuration and vocabulary data are transmitted solely to the sync endpoint you configure. Before syncing, you are **required** to configure an encryption passphrase so synced payloads are encrypted end-to-end before leaving your browser.

## 4. External Rules & Declarative Service Configurations

- If you subscribe to external rule lists or browse/install official or community declarative service configurations (pure JSON), the extension fetches only static JSON configuration/directory metadata and display assets (such as plugin icons). KISS Translator does not download or execute remote code.

## 5. Browser Permissions

KISS Translator requests only the permissions necessary to provide its core features:

- `storage`: Save extension settings, rules, and vocabulary locally.
- `host_permissions` (`<all_urls>`): Render bilingual translations on web pages you choose to translate, and send requests to user-selected translation APIs.
- `scripting` & `declarativeNetRequest`: Inject translation UI/styles and ensure compatibility with configured translation API endpoints.
- `offscreen`: Host local on-device AI workers and provider runtime tasks under Manifest V3.
- `tts` & `contextMenus`: Provide text-to-speech playback and right-click menu translation shortcuts.
- `clipboardRead` (optional, requested only if you enable clipboard translation): Read clipboard text to translate it when you trigger clipboard translation, or when you open or refocus the translation panel while automatic clipboard translation is enabled. Clipboard contents are never collected or uploaded in the background.

## 6. Changes to This Policy

We may update this Privacy Policy from time to time to reflect changes in features or compliance requirements. The latest version is always available in this repository.

## 7. Contact

If you have any questions regarding this Privacy Policy, please open an issue at [https://github.com/fishjar/kiss-translator/issues](https://github.com/fishjar/kiss-translator/issues) or contact the maintainer at `yugang2002@gmail.com`.
