import { KISS_UI_SELECTOR } from "./kissUi";
import {
  getInlineContentRole,
  isInInlineHidden,
  isInlineHidden,
  getInlineVisibleText,
  getRenderedVisibleText,
  cloneWithoutInlineHidden,
  visitTranslationTargets,
  getNodeLayout,
  hasBlockLayout,
} from "./translationTargets";

describe("getInlineContentRole", () => {
  const options = {
    ignoreSelector: `${KISS_UI_SELECTOR}, .ignored`,
    kissIgnoreSelector: KISS_UI_SELECTOR,
    isKeptInline: (element) => element.matches(".kept"),
  };

  test.each([
    ["<span></span>", "translate"],
    ['<span class="ignored"></span>', "skip"],
    ['<code class="kept"></code>', "keep"],
    ['<code class="ignored kept"></code>', "keep"],
    ['<code class="kept" style="display:none"></code>', "skip"],
    ['<textarea class="kept" style="display:inline"></textarea>', "skip"],
    ['<code class="kept" data-kiss-ui></code>', "skip"],
  ])("classifies %s as %s", (html, role) => {
    document.body.innerHTML = html;
    expect(getInlineContentRole(document.body.firstElementChild, options)).toBe(
      role
    );
  });

  test("uses the scan layout and skips keep checks for hidden elements", () => {
    const element = document.createElement("code");
    const isKeptInline = jest.fn(() => true);
    const role = getInlineContentRole(element, {
      ...options,
      readLayout: () => "hidden",
      isKeptInline,
    });
    expect(role).toBe("skip");
    expect(isKeptInline).not.toHaveBeenCalled();
  });
});

test.each([
  ['<span display="block" style="display:inline"></span>', "inline"],
  ['<div display="inline" style="display:block"></div>', "block"],
  ["<unknown-box hidden></unknown-box>", "hidden"],
  ['<span style="display:contents"></span>', "contents"],
  ['<span style="display:math"></span>', "atomic"],
  ['<span style="display:block math"></span>', "block"],
  ['<span style="display:block ruby"></span>', "block"],
])(
  "reads computed layout independently of HTML display attributes: %s",
  (html, layout) => {
    document.body.innerHTML = html;
    expect(getNodeLayout(document.body.firstElementChild)).toBe(layout);
  }
);

test.each([
  "ruby",
  "ruby-base",
  "ruby-text",
  "ruby-base-container",
  "ruby-text-container",
])("keeps internal ruby boxes out of paragraph boundaries: %s", (display) => {
  document.body.innerHTML = `<span style="display:${display}">Annotation</span>`;
  const node = document.body.firstElementChild;
  expect(getNodeLayout(node)).toBe("atomic");
  expect(hasBlockLayout(node)).toBe(false);
  const visit = jest.fn();
  document.body.innerHTML = `<main id="root">Before <span style="display:${display}">annotation</span> after</main>`;
  const root = document.querySelector("main");
  visitTranslationTargets(
    root,
    {
      autoScan: "true",
      ignoreSelector: "script",
      wrapperClass: "kiss-translator-wrapper",
      isBlock: (child) => hasBlockLayout(child),
      hasText: () => true,
    },
    visit
  );
  expect(visit.mock.calls.map(([target]) => target)).toEqual([root]);
});

test("reads iframe styles through the element's own window", () => {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  const doc = win.document;
  doc.body.innerHTML =
    '<style>.hidden { display:none }</style><span class="hidden">Source</span>';
  // Keep hiding in the stylesheet so both helpers must consult the right view.
  const source = doc.querySelector("span");
  const ownerStyle = jest.spyOn(win, "getComputedStyle");
  const parentStyle = jest
    .spyOn(window, "getComputedStyle")
    .mockImplementation(() => {
      throw new Error("Must use the owner document's window");
    });
  try {
    expect(getNodeLayout(source)).toBe("hidden");
    expect(isInlineHidden(source)).toBe(true);
    source.className = "";
    source.style.display = "block";
    expect(getNodeLayout(source)).toBe("block");
    expect(isInlineHidden(source)).toBe(false);
    expect(ownerStyle).toHaveBeenCalledTimes(4);
    expect(parentStyle).not.toHaveBeenCalled();
  } finally {
    parentStyle.mockRestore();
    ownerStyle.mockRestore();
    frame.remove();
  }
});

test("falls back to the current window for a document without a view", () => {
  const doc = document.implementation.createHTMLDocument();
  const source = doc.createElement("span");
  expect(doc.defaultView).toBeNull();
  const style = jest
    .spyOn(window, "getComputedStyle")
    .mockReturnValue({ display: "inline" });
  try {
    expect(getNodeLayout(source)).toBe("inline");
    expect(isInlineHidden(source)).toBe(false);
    expect(style).toHaveBeenCalledWith(source);
  } finally {
    style.mockRestore();
  }
});

test.each([
  "inline",
  "contents",
  "inline-block",
  "inline-flex",
  "inline-grid",
  "inline-table",
])(
  "finds structural blocks without entering atomic inline boxes: %s",
  (display) => {
    document.body.innerHTML = `<unknown-box style="display:${display}"><span><div>Block</div></span></unknown-box>`;
    expect(hasBlockLayout(document.body.firstElementChild)).toBe(
      ["inline", "contents"].includes(display)
    );
  }
);

test("explicit boundaries override hidden layout and preserved inline content", () => {
  document.body.innerHTML = '<span class="forced" style="display:none"></span>';
  expect(
    hasBlockLayout(
      document.body.firstElementChild,
      (node) => node.matches?.(".forced"),
      () => true
    )
  ).toBe(true);
});

test.each(["display:none", "display: none !important"])(
  "filters parsed inline display and preserves the live source: %s",
  (style) => {
    document.body.innerHTML = `<p>Visible <span style="${style}"><b>Secret</b></span><code>code<span style="${style}">Secret</span></code></p>`;
    const source = document.querySelector("p");
    expect(getInlineVisibleText(source)).toBe("Visible code");
    const clone = cloneWithoutInlineHidden(source);
    expect(clone.textContent).toBe("Visible code");
    expect(source.textContent).toBe("Visible SecretcodeSecret");
    expect(isInInlineHidden(source.querySelector("b"))).toBe(true);
  }
);

test("checks shadow hosts without caching their display", () => {
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = "<p>Shadow text</p>";
  host.style.display = "none";
  expect(isInInlineHidden(shadow.querySelector("p"))).toBe(true);
  expect(getInlineVisibleText(shadow)).toBe("");
  host.style.display = "block";
  expect(getInlineVisibleText(shadow)).toBe("Shadow text");
});

test.each(["true", "false"])(
  "scan and preview skip hidden targets: autoScan=%s",
  (autoScan) => {
    document.body.innerHTML =
      '<main><section style="display:none"><p>Secret</p></section><p id="visible">Visible</p></main>';
    const visit = jest.fn();
    const options = {
      autoScan,
      selector: "p",
      ignoreSelector: "script",
      isBlock: () => true,
      hasText: (node) =>
        Array.from(node.childNodes).some(
          (child) => child.nodeType === 3 && child.textContent.trim()
        ),
      wrapperClass: "kiss-translator-wrapper",
    };
    visitTranslationTargets(document.querySelector("main"), options, visit);
    expect(visit.mock.calls.map(([node]) => node.id)).toEqual(["visible"]);
  }
);

test("auto scan snapshots visible blocks once before a visitor changes the DOM", () => {
  document.body.innerHTML =
    '<main>Intro <span>inline</span><p id="first">First</p><p hidden>Hidden</p><p id="last">Last</p></main>';
  const root = document.querySelector("main");
  const isBlock = jest.fn((node) => node.tagName === "P");
  const visited = [];
  visitTranslationTargets(
    root,
    {
      autoScan: "true",
      ignoreSelector: "script",
      isBlock,
      hasText: () => true,
    },
    (node) => {
      visited.push(node.id || node.tagName);
      if (node === root) {
        root.prepend(root.lastElementChild);
        root.insertAdjacentHTML("beforeend", '<p id="new">New</p>');
      }
    }
  );
  expect(visited).toEqual(["MAIN", "first", "last"]);
  expect(isBlock.mock.calls.map(([node]) => node.id || node.tagName)).toEqual([
    "SPAN",
    "first",
    "last",
  ]);
});

test("filters stylesheet-hidden source without changing the live DOM", () => {
  document.body.innerHTML =
    '<style>.hidden { display:none }</style><p>Visible<span class="hidden">Secret</span></p>';
  const source = document.querySelector("p");
  expect(getInlineVisibleText(source)).toBe("Visible");
  expect(cloneWithoutInlineHidden(source).textContent).toBe("Visible");
  expect(source.textContent).toBe("VisibleSecret");
  source.firstElementChild.classList.remove("hidden");
  expect(getInlineVisibleText(source)).toBe("VisibleSecret");
});

test("does not infer display:none from ARIA or visibility", () => {
  document.body.innerHTML =
    '<p aria-hidden="true" style="visibility:hidden">Source</p>';
  expect(getInlineVisibleText(document.querySelector("p"))).toBe("Source");
});

test.each([null, undefined])("handles an absent source: %s", (node) => {
  expect(getInlineVisibleText(node)).toBe("");
  expect(cloneWithoutInlineHidden(node)).toBe(node);
});

test("skips entire ignored subtrees without consulting their descendants", () => {
  document.body.innerHTML =
    '<p>Visible<span class="ignored"><b>SECRET</b></span> source</p>';
  const skip = jest.fn((node) => node.matches(".ignored"));
  expect(getInlineVisibleText(document.querySelector("p"), skip)).toBe(
    "Visible source"
  );
  expect(skip.mock.calls.map(([node]) => node.tagName)).toEqual(["P", "SPAN"]);
  expect(document.querySelector("b").textContent).toBe("SECRET");
});

test.each([
  ["open", "normal", "pre-wrap", "First line.\n\nSecond paragraph."],
  ["open", "pre-wrap", "normal", "First line. Second paragraph."],
  ["closed", "normal", "pre-wrap", "First line.\n\nSecond paragraph."],
  ["closed", "pre-wrap", "normal", "First line. Second paragraph."],
])(
  "getRenderedVisibleText uses %s shadow slot white-space over host (%s host, %s slot)",
  (mode, hostWhiteSpace, slotWhiteSpace, expected) => {
    const host = document.createElement("div");
    host.style.whiteSpace = hostWhiteSpace;
    host.textContent = "First line.\n\nSecond paragraph.";
    document.body.replaceChildren(host);
    const shadow = host.attachShadow({ mode });
    shadow.innerHTML = `<div style="white-space: ${slotWhiteSpace}"><slot></slot></div>`;

    const prevChrome = globalThis.chrome;
    if (mode === "closed") {
      globalThis.chrome = {
        ...prevChrome,
        dom: {
          openOrClosedShadowRoot: (el) => (el === host ? shadow : null),
        },
      };
    }

    try {
      expect(getRenderedVisibleText(host)).toBe(expected);
      // getInlineVisibleText 保持源码原样，避免影响长段落长度统计口径
      expect(getInlineVisibleText(host)).toBe(
        "First line.\n\nSecond paragraph."
      );
    } finally {
      if (mode === "closed") {
        globalThis.chrome = prevChrome;
      }
    }
  }
);

test("getRenderedVisibleText preserves explicit <br> breaks while collapsing source newlines", () => {
  document.body.innerHTML =
    "<p>First line\n  wrapped<br>\n  Second line<br style='display:none'>Third</p>";
  const p = document.querySelector("p");
  expect(getRenderedVisibleText(p)).toBe(
    "First line wrapped\nSecond lineThird"
  );
});

test("getRenderedVisibleText preserves visible indentation after <br> in pre-wrap but collapses it in pre-line", () => {
  document.body.innerHTML =
    '<div id="wrap" style="white-space: pre-wrap">First<br>  Second</div><div id="line" style="white-space: pre-line">First<br>  Second</div>';
  expect(getRenderedVisibleText(document.getElementById("wrap"))).toBe(
    "First\n  Second"
  );
  expect(getRenderedVisibleText(document.getElementById("line"))).toBe(
    "First\nSecond"
  );
});

test("normalizeRenderedTextNode collapses lone CR to space in pre-line and keeps CRLF as LF", () => {
  document.body.innerHTML = '<p style="white-space: pre-line"></p>';
  const p = document.querySelector("p");
  p.textContent = "First\rSecond\r\nThird";
  expect(getRenderedVisibleText(p)).toBe("First Second\nThird");
});

test("hasBlockLayout with a shared cache avoids quadratic layout reads on deep inline trees", () => {
  const depth = 40;
  document.body.innerHTML = `${"<span>".repeat(depth)}Deep inline text${"</span>".repeat(depth)}`;
  const root = document.body.firstElementChild;
  const readLayout = jest.fn(getNodeLayout);
  const blockCache = new WeakMap();

  let current = root;
  while (current) {
    expect(hasBlockLayout(current, null, null, readLayout, blockCache)).toBe(
      false
    );
    current = current.firstElementChild;
  }

  expect(readLayout).toHaveBeenCalledTimes(depth);
});

test("hasBlockLayout caches the path to a block without marking its siblings", () => {
  const depth = 40;
  document.body.innerHTML = `<span>${"<span>Text".repeat(depth)}<b style="display:block"></b>${"</span>".repeat(depth)}<i>Sibling</i></span>`;
  const root = document.body.firstElementChild;
  const readLayout = jest.fn(getNodeLayout);
  const blockCache = new WeakMap();
  const isBlock = (node) =>
    hasBlockLayout(node, null, null, readLayout, blockCache);

  expect(isBlock(root)).toBe(true);
  readLayout.mockClear();
  for (let node = root.firstElementChild; node; node = node.firstElementChild) {
    expect(isBlock(node)).toBe(true);
  }
  expect(readLayout).not.toHaveBeenCalled();
  expect(isBlock(root.lastElementChild)).toBe(false);
});
