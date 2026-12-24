import {
  clampSelectionRect,
  collectNodeVisualRects,
  computeToolbarPosition,
  doesNodeIntersectSelection,
  normalizeSelectionRect,
  pickHoverElement,
  rectsOverlap,
} from "./areaSelectGeometry";

const rect = (left, top, width, height) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  width,
  height,
});

describe("areaSelectGeometry", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    jest.restoreAllMocks();
  });

  test("normalizes reverse drags and clamps coordinates to the viewport", () => {
    const sel = normalizeSelectionRect(320, 260, -20, 40, {
      width: 300,
      height: 200,
    });
    expect(sel).toEqual({
      x: 0,
      y: 40,
      w: 300,
      h: 160,
      left: 0,
      top: 40,
      right: 300,
      bottom: 200,
    });
  });

  test("clamps moved selections within viewport boundaries", () => {
    expect(
      clampSelectionRect(
        { x: -30, y: 180, w: 120, h: 80 },
        { width: 300, height: 220 }
      )
    ).toEqual({
      x: 0,
      y: 140,
      w: 120,
      h: 80,
      left: 0,
      top: 140,
      right: 120,
      bottom: 220,
    });
  });

  test("checks rectangle overlap with minimum overlap threshold", () => {
    const a = rect(10, 10, 100, 50);
    expect(rectsOverlap(a, rect(109, 20, 40, 20), 2)).toBe(false);
    expect(rectsOverlap(a, rect(108, 20, 40, 20), 2)).toBe(true);
    expect(rectsOverlap(a, rect(20, 20, 0, 20), 1)).toBe(false);
  });

  test("collects direct text rects without falsely hitting mixed-container wrappers", () => {
    document.body.innerHTML = `
      <div id="card">
        Intro summary
        <p id="p1">First paragraph</p>
        <p id="p2">Second paragraph</p>
      </div>
    `;
    const card = document.getElementById("card");
    const p1 = document.getElementById("p1");
    const p2 = document.getElementById("p2");

    card.getBoundingClientRect = () => rect(20, 20, 400, 200);
    p1.getBoundingClientRect = () => rect(20, 60, 400, 40);
    p2.getBoundingClientRect = () => rect(20, 140, 400, 40);

    const introText = card.firstChild;
    const p1Text = p1.firstChild;
    const p2Text = p2.firstChild;

    jest.spyOn(document, "createRange").mockImplementation(() => {
      let currentNode = null;
      return {
        selectNodeContents(node) {
          currentNode = node;
        },
        getClientRects() {
          if (currentNode === introText) return [rect(20, 24, 120, 20)];
          if (currentNode === p1Text) return [rect(20, 64, 140, 20)];
          if (currentNode === p2Text) return [rect(20, 144, 140, 20)];
          return [];
        },
      };
    });

    const selectionOverP2 = normalizeSelectionRect(10, 130, 300, 190, {
      width: 800,
      height: 600,
    });
    const options = {
      isChildBlock: (el) => el.tagName === "P",
      wrapperClass: "kiss-translator-wrapper",
      originalClass: "kiss-translator-original",
    };

    expect(doesNodeIntersectSelection(card, selectionOverP2, options)).toBe(
      false
    );
    expect(doesNodeIntersectSelection(p1, selectionOverP2, options)).toBe(
      false
    );
    expect(doesNodeIntersectSelection(p2, selectionOverP2, options)).toBe(true);
  });

  test("detects already-translated transOnly wrappers when source text is backed up", () => {
    document.body.innerHTML = `
      <p id="p">
        <span class="kiss-translator-wrapper"><span class="kiss-translator-inner">译文</span><template class="kiss-translator-backup">Source</template></span>
      </p>
    `;
    const p = document.getElementById("p");
    const wrapper = p.querySelector(".kiss-translator-wrapper");
    p.getBoundingClientRect = () => rect(0, 0, 0, 0);
    wrapper.getClientRects = () => [rect(40, 80, 120, 24)];

    const rects = collectNodeVisualRects(p, {
      wrapperClass: "kiss-translator-wrapper",
      originalClass: "kiss-translator-original",
    });
    expect(rects).toHaveLength(1);
    expect(
      doesNodeIntersectSelection(
        p,
        normalizeSelectionRect(30, 70, 170, 120, { width: 800, height: 600 }),
        {
          wrapperClass: "kiss-translator-wrapper",
          originalClass: "kiss-translator-original",
        }
      )
    ).toBe(true);
  });

  test("pickHoverElement prefers the closest candidate unit and avoids full-viewport wrappers", () => {
    document.body.innerHTML = `
      <main id="page">
        <article id="card"><p id="para"><span id="inner">Hello</span></p></article>
      </main>
    `;
    const page = document.getElementById("page");
    const card = document.getElementById("card");
    const para = document.getElementById("para");
    const inner = document.getElementById("inner");

    page.getBoundingClientRect = () => rect(0, 0, 1000, 800);
    card.getBoundingClientRect = () => rect(20, 20, 500, 300);
    para.getBoundingClientRect = () => rect(20, 20, 400, 40);
    inner.getBoundingClientRect = () => rect(20, 20, 60, 20);

    const picker = {
      elementsAtPoint: () => [inner, para, card, page],
    };

    expect(
      pickHoverElement(30, 30, {
        picker,
        candidateSet: new Set([para]),
        viewport: { width: 1000, height: 800 },
      })
    ).toBe(para);

    expect(
      pickHoverElement(30, 30, {
        picker: { elementsAtPoint: () => [page, card] },
        candidateSet: new Set(),
        viewport: { width: 1000, height: 800 },
      })
    ).toBe(card);
  });

  test("positions floating toolbar below, above, or inside the selection cleanly", () => {
    const viewport = { width: 800, height: 600 };
    const size = { width: 240, height: 40 };

    expect(
      computeToolbarPosition(
        normalizeSelectionRect(100, 100, 400, 200, viewport),
        size,
        viewport
      )
    ).toEqual({ left: 160, top: 208 });

    expect(
      computeToolbarPosition(
        normalizeSelectionRect(100, 300, 400, 580, viewport),
        size,
        viewport
      )
    ).toEqual({ left: 160, top: 252 });

    expect(
      computeToolbarPosition(
        normalizeSelectionRect(0, 0, 800, 600, viewport),
        size,
        viewport
      )
    ).toEqual({ left: 552, top: 552 });
  });
});
