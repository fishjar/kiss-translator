/* eslint-disable testing-library/no-unnecessary-act */
import createCache from "@emotion/cache";
import { CacheProvider } from "@emotion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import PopupStylePreview from "./PopupStylePreview";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test("inserts preview styles and keyframes into the active ShadowRoot cache", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const shadowRoot = host.attachShadow({ mode: "open" });
  const mount = document.createElement("div");
  shadowRoot.appendChild(mount);
  const cache = createCache({
    key: "popup-preview",
    container: shadowRoot,
    speedy: false,
  });
  const root = createRoot(mount);

  act(() => {
    root.render(
      <CacheProvider value={cache}>
        <PopupStylePreview
          styleSlug="gradient"
          previewCode="color: transparent; animation: old-preview 4s linear infinite;"
          label="Preview"
        />
      </CacheProvider>
    );
  });

  const shadowCss = [...shadowRoot.querySelectorAll("style[data-emotion]")]
    .map((style) => style.textContent)
    .join("\n");
  expect(shadowCss).toContain("color:transparent");
  expect(shadowCss).toContain("@keyframes");
  expect(
    document.head.querySelector('style[data-emotion^="popup-preview"]')
  ).toBeNull();

  act(() => root.unmount());
  cache.sheet.flush();
  host.remove();
});

test("consumes the shared preview animation mapping", () => {
  // 去重行为的可证伪锁：隔离模块注册并用哨兵动画名替换共享映射——若组件
  // 仍消费本地私有 keyframes，哨兵名不会出现在注入样式里。React 与 emotion
  // 也在隔离域内取用，避免与顶层 import 形成两份 React 实例（invalid hook call）。
  let rendered = "";
  jest.isolateModules(() => {
    jest.doMock("../../libs/previewKeyframes", () => ({
      PREVIEW_ANIMATION_STYLES: {
        gradient: { animation: "shared-preview-keyframes 4s linear infinite" },
      },
    }));
    const IsolatedCreateCache = require("@emotion/cache").default;
    const IsolatedEmotion = require("@emotion/react");
    const IsolatedReact = require("react");
    const IsolatedClient = require("react-dom/client");
    const IsolatedPreview = require("./PopupStylePreview").default;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: "open" });
    const mount = document.createElement("div");
    shadowRoot.appendChild(mount);
    const cache = IsolatedCreateCache({
      key: "popup-preview-shared",
      container: shadowRoot,
      speedy: false,
    });
    const root = IsolatedClient.createRoot(mount);

    IsolatedReact.act(() => {
      root.render(
        IsolatedReact.createElement(
          IsolatedEmotion.CacheProvider,
          { value: cache },
          IsolatedReact.createElement(IsolatedPreview, {
            styleSlug: "gradient",
            previewCode: "color: transparent;",
            label: "Preview",
          })
        )
      );
    });

    rendered = [...shadowRoot.querySelectorAll("style[data-emotion]")]
      .map((style) => style.textContent)
      .join("\n");

    IsolatedReact.act(() => root.unmount());
    cache.sheet.flush();
    host.remove();
  });
  jest.dontMock("../../libs/previewKeyframes");

  expect(rendered).toContain("shared-preview-keyframes");
});
