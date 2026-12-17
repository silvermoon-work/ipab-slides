// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  bootViewer,
  mountViewerSelection,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type * as ViewerView from "@ipab/viewer-sdk/view";
import Reveal, { type RevealApi } from "reveal.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  annotateSlides,
  mountSlidesView,
  startSlidesViewer,
} from "../src/frontend/main.js";
import type { SlidesWorkingModel } from "../src/model.js";
import type { DeckView } from "../src/view-state.js";

vi.mock("@ipab/viewer-sdk/view", async (original) => {
  const actual = await original<typeof ViewerView>();
  return {
    ...actual,
    bootViewer: vi.fn(),
    mountViewerSelection: vi.fn(actual.mountViewerSelection),
  };
});

const INDEX_HTML = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
const REVEAL_CSS = readFileSync(
  new URL(import.meta.resolve("reveal.js/reveal.css")),
  "utf8",
);
const VIEWER_CSS = readFileSync(
  resolve(process.cwd(), "src/frontend/style.css"),
  "utf8",
);
type State = ViewerSessionState<SlidesWorkingModel>;

function makeState(revision = 0): State {
  return {
    model: {
      resourcesKey: "test-resources",
      deck: {
        version: 2,
        title: "Demo Deck",
        plan: "Narrative plan",
        sections: [
          {
            id: "intro",
            title: "Introduction",
            description: "Context",
            plan: "Opening",
            slides: [
              {
                id: "s1",
                template: "hero",
                notes: "Speaker cue.",
                plan: "Thesis",
                data: {},
              },
            ],
          },
          {
            id: "deep",
            title: "Deep Dive",
            slides: [{ id: "s2", template: "list", data: {} }],
          },
        ],
      },
    },
    meta: {
      revision,
      confirmedCid: "bafy-confirmed",
      dirty: false,
      readOnly: false,
      status: "open",
      bundle: { cid: "bafy-input", typeCid: "bafy-type" },
      target: null,
      pendingDraft: null,
    },
  };
}

function renderState(state: State): DeckView {
  const slides = state.model.deck.sections.flatMap((section) =>
    section.slides.map((slide) => ({
      id: slide.id,
      template: slide.template,
      sectionId: section.id,
      sectionTitle: section.title,
      notes: slide.notes,
      html: `<section data-slide-id="${slide.id}"><div class="ipab-slide-canvas"><article><h1>${slide.id}</h1><p>Content ${slide.id}</p><ul><li>Point</li></ul><img alt="Diagram" src="data:image/png;base64,abc"><svg></svg></article></div><aside class="notes"><p>Private note</p></aside></section>`,
    })),
  );
  return {
    title: state.model.deck.title,
    revision: state.meta.revision,
    reveal: state.model.deck.reveal ?? {},
    themeCss: ":root { --slide-bg: #111; }",
    templateStyles: [{ templateId: "hero", css: ".hero { color: white; }" }],
    slides,
    sectionsHtml: slides.map((slide) => slide.html).join("\n"),
  };
}

function projectionResult(value: unknown, revision = 0) {
  return {
    content: [],
    structuredContent: {
      resultId: "projection",
      revision,
      json: JSON.stringify(value),
      nextOffset: null,
    },
  };
}

function createRuntime(
  initial = makeState(),
  initialHostContext: { readonly theme?: string } = {},
) {
  let state = initial;
  let hostContext = initialHostContext;
  const listeners = new Set<(state: State) => void>();
  const hostContextListeners = new Set<
    (context: { readonly theme?: string }) => void
  >();
  const query = vi.fn<ViewerRuntime<SlidesWorkingModel>["query"]>(() =>
    Promise.resolve(projectionResult(renderState(state), state.meta.revision)),
  );
  const scheduleModelContext = vi
    .fn<ViewerRuntime<SlidesWorkingModel>["scheduleModelContext"]>()
    .mockResolvedValue();
  const setViewState = vi
    .fn<ViewerRuntime<SlidesWorkingModel>["setViewState"]>()
    .mockImplementation((next) => {
      state = {
        ...state,
        meta: {
          ...state.meta,
          viewState: next,
          viewStateSeq: (state.meta.viewStateSeq ?? 0) + 1,
        },
      };
      return Promise.resolve(state);
    });
  const runtime: ViewerRuntime<SlidesWorkingModel> = {
    get current() {
      return state;
    },
    get hostContext() {
      return hostContext;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeHostContext(listener) {
      hostContextListeners.add(listener);
      return () => {
        hostContextListeners.delete(listener);
      };
    },
    scheduleModelContext,
    setViewState,
    query,
    sendMessage: () => Promise.resolve(),
    createEmbeddedSessionHostBridge() {
      throw new Error("Not used by slides");
    },
    close: vi.fn(() => Promise.resolve()),
  };
  return {
    runtime,
    query,
    scheduleModelContext,
    setViewState,
    listeners,
    update(next: State) {
      state = next;
      for (const listener of listeners) listener(next);
    },
    updateHostContext(next: { readonly theme?: string }) {
      hostContext = next;
      for (const listener of hostContextListeners) listener(next);
    },
  };
}

function mockReveal() {
  const events = new EventTarget();
  let h = 0;
  const emit = (event: string) => {
    events.dispatchEvent(new Event(event));
  };
  const api = new Reveal(document.createElement("div"), {});
  const spies = {
    initialize: vi
      .spyOn(api, "initialize")
      .mockImplementation(() => Promise.resolve(api)),
    configure: vi.spyOn(api, "configure").mockImplementation(() => {}),
    sync: vi.spyOn(api, "sync").mockImplementation(() => {}),
    layout: vi.spyOn(api, "layout").mockImplementation(() => {}),
    destroy: vi.spyOn(api, "destroy").mockImplementation(() => {}),
    toggleOverview: vi
      .spyOn(api, "toggleOverview")
      .mockImplementation(() => {}),
    slide: vi.spyOn(api, "slide").mockImplementation((index = 0) => {
      h = index;
      emit("slidechanged");
    }),
    getIndices: vi
      .spyOn(api, "getIndices")
      .mockImplementation(() => ({ h, v: 0, f: 0 })),
    on: vi.spyOn(api, "on").mockImplementation((...args) => {
      events.addEventListener(...args);
    }),
    off: vi.spyOn(api, "off").mockImplementation((...args) => {
      events.removeEventListener(...args);
    }),
  };
  return { api, spies, emit };
}

const cleanups: (() => void)[] = [];
async function flush() {
  await vi.advanceTimersByTimeAsync(30);
}
function getSelection() {
  const result = vi.mocked(mountViewerSelection).mock.results.at(-1)!;
  if (result.type !== "return") throw new Error("Selection did not mount");
  return result.value;
}
function shadow() {
  const host = [...document.querySelectorAll("*")].find(
    (element) => element.shadowRoot,
  );
  if (!host?.shadowRoot) throw new Error("Missing selection UI");
  return host.shadowRoot;
}
function click(id: string) {
  document.getElementById(id)!.click();
}
function mount(runtime = createRuntime(), reveal = mockReveal()) {
  const dispose = mountSlidesView(
    document.getElementById("slides-viewer")!,
    runtime.runtime,
    { createReveal: () => reveal.api },
  );
  cleanups.push(dispose);
  return { ...runtime, ...reveal, dispose };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  document.documentElement.innerHTML = INDEX_HTML;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.innerHTML = "";
});

describe("readonly Viewer view", { tags: ["unit"] }, () => {
  it("boots with the readonly SDK runtime, renders status, semantic targets and notes without author controls", async () => {
    vi.mocked(bootViewer).mockResolvedValue({ dispose: vi.fn() });
    await startSlidesViewer(document, window);
    expect(bootViewer).toHaveBeenCalledWith(
      expect.objectContaining({
        container: document.getElementById("slides-viewer"),
        mount: mountSlidesView,
      }),
    );
    const app = mount();
    await flush();
    expect(app.query).toHaveBeenCalledExactlyOnceWith("render_deck", {
      revision: 0,
      offset: 0,
    });
    expect(app.spies.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        embedded: true,
        scrollActivationWidth: 0,
        width: 1280,
        height: 720,
      }),
    );
    expect(document.title).toBe("Demo Deck");
    expect(document.getElementById("session-state")?.textContent).toContain(
      "revision 0 · dirty false · confirmedCid bafy-confirmed",
    );
    expect(
      document.querySelector(
        "textarea, input, [contenteditable=true], #btn-checkpoint, #btn-finish, #outline, #btn-export, #btn-play",
      ),
    ).toBeNull();
    expect(document.getElementById("hud-content")?.textContent).not.toContain(
      "Narrative plan",
    );
    expect(
      [...document.querySelectorAll(".slides-hud button")].map((button) =>
        button.textContent.trim(),
      ),
    ).toEqual(["Notes", "Overview", "Hide"]);
    const canvas = document.querySelector(
      "[data-ipab-target='slide:s1/canvas']",
    )!;
    expect(canvas.getAttribute("data-ipab-kind")).toBe("canvas");
    expect(
      document
        .querySelector("[data-ipab-target='slide:s1/title:1']")
        ?.getAttribute("data-ipab-label"),
    ).toBe("s1");
    expect(
      document
        .querySelector("[data-ipab-target='slide:s1/content:1']")
        ?.getAttribute("data-ipab-excerpt"),
    ).toBe("Content s1");
    expect(
      document.querySelector("aside.notes p")?.hasAttribute("data-ipab-target"),
    ).toBe(false);
    expect(
      document
        .querySelector("[data-ipab-target='slide:s1']")
        ?.getAttribute("data-ipab-excerpt"),
    ).not.toContain("Private note");
    expect(vi.mocked(mountViewerSelection).mock.lastCall?.[1]).toMatchObject({
      zIndex: { overlay: 50, dock: 60 },
    });
    expect(document.getElementById("notes-panel")?.hidden).toBe(true);
    click("btn-notes");
    expect(document.getElementById("notes-panel")?.hidden).toBe(false);
    expect(document.getElementById("notes")?.textContent).toBe("Speaker cue.");
    app.api.slide(1);
    expect(document.getElementById("notes")?.textContent).toBe(
      "No speaker notes.",
    );
    click("btn-notes");
    expect(document.getElementById("notes-panel")?.hidden).toBe(true);
    click("btn-overview");
    expect(app.spies.toggleOverview).toHaveBeenCalledOnce();
    expect(app.query).toHaveBeenCalledTimes(1);
    app.dispose();
    app.dispose();
    expect(app.listeners.size).toBe(0);
    expect(app.spies.destroy).toHaveBeenCalledOnce();
    expect(
      [...document.querySelectorAll("*")].some((element) => element.shadowRoot),
    ).toBe(false);
  });

  it("collapses and expands the HUD without changing notes, navigation or citations", async () => {
    const app = mount();
    const close = vi.spyOn(app.runtime, "close");
    await flush();
    const selection = getSelection();
    selection.addTarget({ locator: "slide:s1/title:1", label: "Title" });
    const sync = vi.spyOn(selection, "syncDom");
    const hud = document.querySelector<HTMLElement>(".slides-hud")!;
    const hudContent = document.getElementById("hud-content")!;
    const notesPanel = document.getElementById("notes-panel")!;
    app.api.slide(1);
    const viewStateUpdates = app.setViewState.mock.calls.length;
    click("btn-notes");
    click("btn-hud");
    expect(hud.hidden).toBe(false);
    expect(hudContent.hidden).toBe(true);
    expect(hud.classList.contains("is-collapsed")).toBe(true);
    expect(document.getElementById("btn-hud")?.getAttribute("aria-label")).toBe(
      "Expand HUD",
    );
    expect(notesPanel.hidden).toBe(false);
    expect(selection.getSnapshot().items).toHaveLength(1);
    click("btn-hud");
    expect(hudContent.hidden).toBe(false);
    expect(hud.classList.contains("is-collapsed")).toBe(false);
    expect(
      document.getElementById("btn-hud")?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(notesPanel.hidden).toBe(false);
    expect(app.api.getIndices().h).toBe(1);
    expect(app.setViewState).toHaveBeenCalledTimes(viewStateUpdates);
    click("btn-notes");
    expect(notesPanel.hidden).toBe(true);
    expect(selection.getSnapshot().items).toHaveLength(1);
    expect(sync).toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(app.query).toHaveBeenCalledTimes(1);
    app.dispose();
    app.spies.layout.mockClear();
    click("btn-hud");
    click("btn-notes");
    expect(app.spies.layout).not.toHaveBeenCalled();
  });

  it("updates session-only status without rendering and preserves selected slides through edits, reorder and deletion", async () => {
    const app = mount();
    await flush();
    app.api.slide(1);
    const sync = vi.spyOn(getSelection(), "syncDom");
    const state = makeState(0);
    app.update({
      ...state,
      meta: {
        ...state.meta,
        dirty: true,
        confirmedCid: "bafy-saved",
        status: "closing",
      },
    });
    await flush();
    expect(app.query).toHaveBeenCalledTimes(1);
    expect(document.getElementById("session-state")?.textContent).toContain(
      "dirty true · confirmedCid bafy-saved · closing",
    );
    const next = makeState(1);
    next.model.deck = {
      ...next.model.deck,
      title: "<img onerror=alert(1)>",
      sections: [...next.model.deck.sections].reverse(),
    };
    app.update(next);
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(0, 0, 0);
    expect(
      document.getElementById("hud-title")?.querySelector("img"),
    ).toBeNull();
    expect(document.getElementById("current-slide")?.textContent).toBe(
      "1 / 2 · Deep Dive",
    );
    const deleted = makeState(2);
    deleted.model.deck = {
      ...deleted.model.deck,
      sections: [deleted.model.deck.sections[0]!],
    };
    app.update(deleted);
    await flush();
    expect(document.getElementById("notes")?.textContent).toBe("Speaker cue.");
    expect(sync).toHaveBeenCalled();
    const blank = makeState(3);
    blank.model.deck = { version: 2, title: "Blank", sections: [] };
    app.update(blank);
    await flush();
    expect(document.getElementById("empty-deck-view")?.hidden).toBe(false);
    expect(document.getElementById("current-slide")?.textContent).toBe(
      "0 slides",
    );
    click("btn-overview");
    expect(app.spies.toggleOverview).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>(".slides-hud")?.hidden).toBe(
      false,
    );
    app.update(makeState(4));
    await flush();
    expect(document.getElementById("reveal-root")?.hidden).toBe(false);
  });

  it.each([360, 480, 1440])(
    "keeps real reveal.js paginated and stable through resizes at %ipx",
    async (width) => {
      const style = document.createElement("style");
      style.textContent = `${REVEAL_CSS}\n${VIEWER_CSS}`;
      document.head.append(style);
      // jsdom does not apply display !important consistently.
      const isForcedHidden = (element: HTMLElement) =>
        [...style.sheet!.cssRules].some(
          (rule) =>
            rule instanceof CSSStyleRule &&
            rule.style.getPropertyValue("display") === "none" &&
            rule.style.getPropertyPriority("display") === "important" &&
            element.matches(rule.selectorText),
        );
      const root = document.getElementById("reveal-root")!;
      let panelWidth = width;
      Object.defineProperties(root, {
        offsetWidth: { get: () => (root.hidden ? 0 : panelWidth) },
        offsetHeight: { get: () => (root.hidden ? 0 : 720) },
      });
      const reveal = new Reveal(root, {});
      const runtime = createRuntime();
      cleanups.push(
        mountSlidesView(
          document.getElementById("slides-viewer")!,
          runtime.runtime,
          { createReveal: () => reveal },
        ),
      );
      await flush();
      const expectSlide = (id: string) => {
        expect(reveal.getCurrentSlide().dataset.slideId).toBe(id);
        expect(reveal.getCurrentSlide().isConnected).toBe(true);
        expect(document.querySelector(".scroll-page")).toBeNull();
      };
      expectSlide("s1");
      click("btn-overview");
      expect(
        document.getElementById("btn-overview")?.getAttribute("aria-pressed"),
      ).toBe("true");
      for (const slide of root.querySelectorAll<HTMLElement>(
        ".slides > section",
      )) {
        expect(isForcedHidden(slide)).toBe(false);
        expect(getComputedStyle(slide).display).not.toBe("none");
        expect(getComputedStyle(slide).visibility).toBe("visible");
      }
      root
        .querySelector<HTMLElement>(".slides > section[data-slide-id='s2']")!
        .click();
      expect(reveal.isOverview()).toBe(false);
      expect(
        document.getElementById("btn-overview")?.getAttribute("aria-pressed"),
      ).toBe("false");
      expectSlide("s2");
      expect(runtime.setViewState).toHaveBeenLastCalledWith({
        slideIndex: 1,
        slideId: "s2",
      });
      expect(isForcedHidden(document.getElementById("notes-panel")!)).toBe(
        true,
      );
      click("btn-hud");
      expect(isForcedHidden(document.getElementById("hud-content")!)).toBe(
        true,
      );
      click("btn-hud");
      for (const nextWidth of [0, 400, 960]) {
        panelWidth = nextWidth;
        window.dispatchEvent(new Event("resize"));
        await flush();
        expectSlide("s2");
      }
      const next = makeState(1);
      next.model.deck = {
        ...next.model.deck,
        sections: [...next.model.deck.sections].reverse(),
      };
      runtime.update(next);
      await flush();
      expectSlide("s2");
      expect(reveal.getIndices().h).toBe(0);
      expect(Number.isFinite(reveal.getScale())).toBe(true);
    },
  );
});

describe("bidirectional citations", { tags: ["unit"] }, () => {
  it.each(["fade", "none"] as const)(
    "keeps all slides mounted for native transitions while filtering overlays via isTargetVisible (%s)",
    async (transition) => {
      const state = makeState();
      state.model.deck = {
        ...state.model.deck,
        reveal: { transition },
        sections: state.model.deck.sections.map((section, index) =>
          index === 1
            ? {
                ...section,
                slides: [
                  ...section.slides,
                  { id: "s3", template: "hero", data: {} },
                ],
              }
            : section,
        ),
      };
      const root = document.getElementById("reveal-root")!;
      Object.defineProperties(root, {
        offsetWidth: { value: 1280 },
        offsetHeight: { value: 720 },
      });
      const reveal = new Reveal(root, {});
      cleanups.push(
        mountSlidesView(
          document.getElementById("slides-viewer")!,
          createRuntime(state).runtime,
          { createReveal: () => reveal },
        ),
      );
      await flush();
      const selection = getSelection();
      selection.setTargets([
        { locator: "slide:s1/title:1", label: "First title" },
        {
          locator: "slide:s2/canvas",
          label: "Second canvas",
          region: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 },
        },
        { locator: "slide:s3", label: "Third slide" },
      ]);
      selection.setExpanded(true);
      const badges = () =>
        [...shadow().querySelectorAll(".box-ref-badge")].map(
          (element) => element.textContent,
        );
      // All slides remain mounted in Reveal DOM for smooth transitions,
      // while hidden slides produce no overlay highlights or [N] badges.
      expect(
        document.querySelector("[data-ipab-target='slide:s3']"),
      ).not.toBeNull();
      expect(
        document.querySelector("[data-ipab-target='slide:s2/canvas']"),
      ).not.toBeNull();
      expect(badges()).toEqual(["[1]"]);
      expect(shadow().querySelectorAll(".box-selected")).toHaveLength(1);
      // Clicking the citation row locates and navigates to slide 3.
      shadow()
        .querySelector<HTMLElement>('[data-ref="3"] .item-label')!
        .click();
      expect(reveal.getIndices().h).toBe(2);
      expect(badges()).toEqual(["[3]"]);
      expect(shadow().querySelector(".box-pulse")).not.toBeNull();
      reveal.slide(0);
      expect(badges()).toEqual(["[1]"]);
      expect(shadow().querySelector(".box-pulse")).toBeNull();
      expect(selection.getSnapshot().items.map((item) => item.ref)).toEqual([
        1, 2, 3,
      ]);
      click("btn-overview");
      expect(badges()).toEqual(["[1]", "[2]", "[3]"]);
      document
        .querySelector<HTMLElement>(
          "#slides-container > section[data-slide-id='s2']",
        )!
        .click();
      expect(reveal.isOverview()).toBe(false);
      expect(badges()).toEqual(["[2]"]);
      expect(selection.getSnapshot().items[1]?.region).toEqual({
        x: 0.1,
        y: 0.2,
        width: 0.5,
        height: 0.5,
      });
      expect(
        document.querySelectorAll("#slides-container > section"),
      ).toHaveLength(3);
    },
  );

  it("follows hostContext.theme initially and on live updates", async () => {
    const runtime = createRuntime(makeState(), { theme: "dark" });
    mount(runtime);
    await flush();
    const host = document.querySelector("[data-ipab-selection-host]")!;
    expect(host.getAttribute("data-theme")).toBe("dark");
    runtime.updateHostContext({ theme: "light" });
    expect(host.getAttribute("data-theme")).toBe("light");
  });

  it("picks DOM targets, sends structured model context and survives slide switches", async () => {
    const app = mount();
    await flush();
    const selection = getSelection();
    selection.setPicking(true);
    const heading = document.querySelector<HTMLElement>(
      "[data-ipab-target='slide:s1/title:1']",
    )!;
    heading.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(selection.getSnapshot()).toMatchObject({
      picking: true,
      items: [{ locator: "slide:s1/title:1", ref: 1 }],
    });
    expect(JSON.stringify(app.scheduleModelContext.mock.lastCall)).toContain(
      "slide:s1/title:1",
    );
    app.api.slide(1);
    expect(selection.getSnapshot().items).toHaveLength(1);
    expect(shadow().querySelector(".ref-badge")?.textContent).toBe("[1]");
  });

  it("handles Agent focus on other pages, numeric refs, regions and panel/picking directives", async () => {
    const app = mount();
    await flush();
    app.api.slide(1);
    const scroll = vi.fn();
    const element = document.querySelector<HTMLElement>(
      "[data-ipab-target='slide:s2/canvas']",
    )!;
    element.scrollIntoView = scroll;
    let bounds = new DOMRect(100, 200, 800, 400);
    element.getBoundingClientRect = () => bounds;
    app.api.slide(0);
    const initial = makeState();
    app.update({
      ...initial,
      meta: {
        ...initial.meta,
        citations: {
          seq: 1,
          citations: [
            {
              locator: "slide:s2/canvas",
              ref: 7,
              region: {
                x: 0.1,
                y: 0.25,
                width: 0.5,
                height: 0.5,
                unit: "ratio",
              },
            },
          ],
          focus: 7,
          panelOpen: true,
          picking: true,
        },
      },
    });
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(1, 0, 0);
    expect(getSelection().getSnapshot()).toMatchObject({
      picking: true,
      expanded: true,
      items: [{ ref: 7 }],
    });
    expect(scroll).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    const box = () => shadow().querySelector<HTMLElement>(".box-selected")!;
    expect(box().style.left).toBe("180px");
    expect(box().style.top).toBe("300px");
    expect(box().style.width).toBe("400px");
    bounds = new DOMRect(20, 40, 400, 200);
    window.dispatchEvent(new Event("resize"));
    app.emit("resize");
    app.emit("slidetransitionend");
    expect(box().style.left).toBe("60px");
    expect(box().style.top).toBe("90px");
    expect(box().style.width).toBe("200px");
    app.update({
      ...initial,
      meta: {
        ...initial.meta,
        citations: {
          seq: 2,
          citations: [
            {
              locator: "slide:s2/canvas",
              region: { x: 5, y: 6, width: 80, height: 40, unit: "px" },
            },
          ],
          focus: "slide:s2/canvas",
          panelOpen: false,
          picking: false,
          scroll: false,
        },
      },
    });
    scroll.mockClear();
    await flush();
    expect(scroll).not.toHaveBeenCalled();
    expect(getSelection().getSnapshot()).toMatchObject({
      picking: false,
      expanded: false,
    });
    getSelection().setExpanded(true);
    expect(box().style.left).toBe("25px");
    expect(box().style.width).toBe("80px");
    app.update({
      ...initial,
      meta: {
        ...initial.meta,
        citations: {
          seq: 3,
          citations: [{ locator: "slide:s1" }],
          panelOpen: true,
        },
      },
    });
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(0, 0, 0);
    app.update({
      ...initial,
      meta: { ...initial.meta, citations: { seq: 4, focus: "unknown" } },
    });
    await flush();
    app.update({
      ...initial,
      meta: { ...initial.meta, citations: { seq: 5, focus: 99 } },
    });
    await flush();
    app.update({
      ...initial,
      meta: { ...initial.meta, citations: { seq: 6, citations: [] } },
    });
    await flush();
    expect(getSelection().getSnapshot().items).toEqual([]);
  });

  it("synchronizes DOM before revision pruning, handles simultaneous focus, and clears on bundle replacement", async () => {
    const app = mount();
    await flush();
    const selection = getSelection();
    selection.addTarget({ locator: "slide:s1/title:1", label: "Title" });
    app.update(makeState(1));
    await flush();
    expect(selection.getSnapshot().items).toHaveLength(1);
    const next = makeState(2);
    app.update({
      ...next,
      meta: {
        ...next.meta,
        citations: {
          seq: 1,
          citations: [{ locator: "slide:s2/title:1", ref: 3 }],
          focus: 3,
          panelOpen: true,
          scroll: false,
        },
      },
    });
    await flush();
    expect(selection.getSnapshot().items[0]?.locator).toBe("slide:s2/title:1");
    expect(app.spies.slide).toHaveBeenLastCalledWith(1, 0, 0);
    const loaded = makeState(3);
    app.update({
      ...loaded,
      meta: {
        ...loaded.meta,
        bundle: { ...loaded.meta.bundle, cid: "bafy-new" },
      },
    });
    await flush();
    expect(selection.getSnapshot().items).toEqual([]);
    expect(app.spies.slide).toHaveBeenLastCalledWith(0, 0, 0);
    const another = makeState(4);
    app.update({
      ...another,
      meta: {
        ...another.meta,
        bundle: { ...another.meta.bundle, cid: "bafy-another" },
        citations: {
          seq: 2,
          citations: [{ locator: "slide:s2/canvas", ref: 9 }],
          focus: 9,
          panelOpen: true,
        },
      },
    });
    await flush();
    expect(selection.getSnapshot().items[0]?.ref).toBe(9);
    expect(app.spies.slide).toHaveBeenLastCalledWith(1, 0, 0);
  });

  it("applies initial citations only after Reveal initializes and does not replay focus on status updates", async () => {
    const initial = makeState();
    const state = {
      ...initial,
      meta: {
        ...initial.meta,
        citations: {
          seq: 1,
          citations: [{ locator: "slide:s2/title:1" }],
          focus: "slide:s2/title:1",
          panelOpen: true,
        },
      },
    };
    const app = mount(createRuntime(state));
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(1, 0, 0);
    app.api.slide(0);
    app.update({
      ...state,
      meta: { ...state.meta, confirmedCid: "bafy-saved" },
    });
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(0);
  });

  it("navigates across slides from Citations panel Locate button, prunes removed targets, and syncs viewState bidirectionally", async () => {
    const initial = makeState();
    const runtime = createRuntime(initial);
    const app = mount(runtime);
    await flush();
    const selection = getSelection();
    selection.setTargets([{ locator: "slide:s2/canvas", label: "s2 canvas" }]);
    selection.setExpanded(true);
    expect(app.spies.slide).toHaveBeenLastCalledWith(0, 0, 0);

    // Click Locate button in the Citations panel for a target on slide 2.
    shadow()
      .querySelector<HTMLButtonElement>('[data-ref="1"] [data-action="focus"]')!
      .click();
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(1, 0, 0);
    expect(runtime.setViewState).toHaveBeenCalledWith({
      slideIndex: 1,
      slideId: "s2",
    });

    // Agent updates viewState to navigate back to slide 1 without triggering a write loop.
    runtime.setViewState.mockClear();
    app.update({
      ...initial,
      meta: {
        ...initial.meta,
        viewState: { slideIndex: 0, slideId: "s1" },
        viewStateSeq: 5,
      },
    });
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(0, 0, 0);
    expect(runtime.setViewState).not.toHaveBeenCalled();

    // Agent updates viewState by slideIndex when slideId is null.
    app.update({
      ...initial,
      meta: {
        ...initial.meta,
        viewState: { slideIndex: 1, slideId: null },
        viewStateSeq: 6,
      },
    });
    await flush();
    expect(app.spies.slide).toHaveBeenLastCalledWith(1, 0, 0);

    // Removing slide s2 in the same bundle prunes its citation via isTargetValid.
    const trimmed = makeState(1);
    const trimmedState: State = {
      ...trimmed,
      model: {
        ...trimmed.model,
        deck: {
          ...trimmed.model.deck,
          sections: [trimmed.model.deck.sections[0]!],
        },
      },
    };
    app.update(trimmedState);
    await flush();
    expect(selection.getSnapshot().items).toEqual([]);
  });
});

describe("async rendering and failure handling", { tags: ["unit"] }, () => {
  it("reassembles immutable pages and rejects invalid revisions, offsets or result identities", async () => {
    const runtime = createRuntime();
    const json = JSON.stringify(renderState(makeState()));
    const cut = 100;
    runtime.query
      .mockResolvedValueOnce({
        content: [],
        structuredContent: {
          resultId: "paged",
          revision: 0,
          json: json.slice(0, cut),
          nextOffset: cut,
        },
      })
      .mockResolvedValueOnce({
        content: [],
        structuredContent: {
          resultId: "paged",
          revision: 0,
          json: json.slice(cut),
          nextOffset: null,
        },
      });
    const app = mount(runtime);
    await flush();
    expect(app.query).toHaveBeenNthCalledWith(2, "render_deck", {
      revision: 0,
      offset: cut,
      resultId: "paged",
    });
    expect(document.getElementById("hud-status")?.hidden).toBe(true);
    for (const [index, invalid] of [
      { resultId: "x", revision: 99, json: "{}", nextOffset: null },
      { resultId: "x", revision: 1, json: "{}", nextOffset: 3 },
    ].entries()) {
      const state = makeState(index + 1);
      app.query.mockResolvedValueOnce({
        content: [],
        structuredContent: {
          ...invalid,
          revision: index === 0 ? 99 : state.meta.revision,
        },
      });
      app.update(state);
      await flush();
      expect(document.getElementById("hud-status")?.textContent).toBe(
        "Invalid deck projection continuation",
      );
    }
    app.query
      .mockResolvedValueOnce({
        content: [],
        structuredContent: {
          resultId: "first",
          revision: 3,
          json: "{",
          nextOffset: 1,
        },
      })
      .mockResolvedValueOnce({
        content: [],
        structuredContent: {
          resultId: "different",
          revision: 3,
          json: "}",
          nextOffset: null,
        },
      });
    app.update(makeState(3));
    await flush();
    expect(document.getElementById("hud-status")?.textContent).toBe(
      "Invalid deck projection continuation",
    );
  });

  it("ignores stale projections, serializes initialization and keeps only the newest revision", async () => {
    const runtime = createRuntime();
    let resolve!: (value: Awaited<ReturnType<typeof runtime.query>>) => void;
    runtime.query.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const app = mount(runtime);
    await flush();
    app.update(makeState(1));
    resolve(projectionResult(renderState(makeState())));
    await flush();
    expect(document.getElementById("session-state")?.textContent).toContain(
      "revision 1",
    );
    expect(app.spies.initialize).toHaveBeenCalledOnce();
    expect(
      document.querySelectorAll("#slides-container > section"),
    ).toHaveLength(2);
  });

  it.each([
    {
      isError: true,
      content: [{ type: "text" as const, text: "Render failed" }],
    },
    { content: [], structuredContent: {} },
    projectionResult(renderState(makeState(99))),
  ])(
    "reports malformed/failed projections and retries on a later update (%j)",
    async (result) => {
      const runtime = createRuntime();
      runtime.query.mockResolvedValueOnce(result);
      const app = mount(runtime);
      await flush();
      expect(document.getElementById("hud-status")?.hidden).toBe(false);
      app.update(makeState());
      await flush();
      expect(document.getElementById("hud-status")?.hidden).toBe(true);
    },
  );

  it("reports initialization errors and retries without presenting success", async () => {
    const reveal = mockReveal();
    reveal.spies.initialize.mockRejectedValueOnce("init failure");
    const app = mount(createRuntime(), reveal);
    await flush();
    expect(document.getElementById("hud-status")?.textContent).toBe(
      "Slides operation failed",
    );
    app.update(makeState(1));
    await flush();
    expect(document.getElementById("hud-status")?.hidden).toBe(true);
  });

  it("cleans up safely during pending rendering and initialization", async () => {
    const runtime = createRuntime();
    let resolve!: (value: Awaited<ReturnType<typeof runtime.query>>) => void;
    runtime.query.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const app = mount(runtime);
    await flush();
    app.dispose();
    resolve(projectionResult(renderState(makeState())));
    await flush();
    expect(app.spies.initialize).not.toHaveBeenCalled();
    document.documentElement.innerHTML = INDEX_HTML;
    const reveal = mockReveal();
    let initialized!: (api: RevealApi) => void;
    reveal.spies.initialize.mockImplementationOnce(
      () =>
        new Promise<RevealApi>((done) => {
          initialized = done;
        }),
    );
    const initializing = mount(createRuntime(), reveal);
    await flush();
    initializing.dispose();
    initialized(reveal.api);
    await flush();
    expect(initializing.spies.layout).not.toHaveBeenCalled();
  });

  it("validates the shell and tolerates slides without a canvas or text", async () => {
    document.body.innerHTML = "";
    await expect(startSlidesViewer(document, window)).rejects.toThrow(
      "Missing slides element",
    );
    const div = document.createElement("div");
    div.innerHTML =
      '<section data-slide-id="odd"><h2></h2><table></table><img></section>';
    annotateSlides(div);
    expect(div.querySelector("img")?.getAttribute("data-ipab-label")).toBe(
      "odd image 1",
    );
    expect(() => mountSlidesView(div, createRuntime().runtime)).toThrow(
      "Missing slides element",
    );
  });

  it.each([new Error("Host disconnected"), "startup failed"])(
    "surfaces boot errors in the browser entry (%j)",
    async (error) => {
      vi.resetModules();
      const sdk = await import("@ipab/viewer-sdk/view");
      vi.mocked(sdk.bootViewer).mockRejectedValueOnce(error);
      await import("../src/frontend/main.js");
      await flush();
      expect(document.getElementById("hud-status")?.textContent).toBe(
        error instanceof Error
          ? error.message
          : "Failed to start slides viewer",
      );
      expect(document.getElementById("hud-status")?.hidden).toBe(false);
    },
  );
});
