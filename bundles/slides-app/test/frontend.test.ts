// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Reveal, { type RevealApi } from "reveal.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectMcpAppView,
  type McpAppModelContextParams,
  type McpAppViewClient,
} from "@ipab/open-sdk/mcp-apps/view";
import {
  buildSlidesModelContext,
  connectSlidesView,
  mountSlidesApp,
  type FrontendDeckState,
  type FrontendWebConnection,
} from "../src/frontend/main.js";

vi.mock("@ipab/open-sdk/mcp-apps/view", () => ({
  connectMcpAppView: vi.fn(),
}));

const INDEX_HTML = readFileSync(resolve(process.cwd(), "index.html"), "utf8");

function makeState(revision: number, title = "Demo Deck"): FrontendDeckState {
  return {
    title,
    plan: "Deck-level narrative plan",
    revision,
    reveal: { transition: "slide", width: 1280, height: 720 },
    themeCss: `:root { --slide-bg: #111; }`,
    templateStyles: [
      { templateId: "title-hero", css: `.hero { color: #fff; }` },
    ],
    sectionsHtml: `<section data-slide-id="s1" data-section-id="sec-1" data-section-title="Section 1"><h1>${title}</h1></section><section data-slide-id="s2" data-section-id="sec-2" data-section-title="Section 2"><h2>Slide 2</h2></section>`,
    slides: [
      {
        id: "s1",
        template: "title-hero",
        sectionId: "sec-1",
        sectionTitle: "Section 1",
        notes: "Speaker cue for slide 1.",
      },
      {
        id: "s2",
        template: "bullet-list",
        sectionId: "sec-2",
        sectionTitle: "Section 2",
      },
    ],
    sections: [
      {
        id: "sec-1",
        title: "Section 1",
        description: "Opening act",
        plan: "Introduce context",
        slides: [
          {
            id: "s1",
            template: "title-hero",
            plan: "Cover thesis",
            globalIndex: 0,
          },
        ],
      },
      {
        id: "sec-2",
        title: "Section 2",
        plan: "Deep dive",
        slides: [{ id: "s2", template: "bullet-list", globalIndex: 1 }],
      },
    ],
  };
}

function makeOutlineState(
  revision: number,
  sectionCount: number,
  title = "Outline Deck",
): FrontendDeckState {
  const sections = Array.from({ length: sectionCount }, (_, idx) => ({
    id: `sec-${idx + 1}`,
    title: `Chapter ${idx + 1}`,
    plan: `Plan for chapter ${idx + 1}`,
    slides: [],
  }));
  return {
    title,
    revision,
    reveal: { transition: "slide", width: 1280, height: 720 },
    themeCss: `:root { --slide-bg: #111; }`,
    templateStyles: [],
    sectionsHtml: "",
    slides: [],
    sections,
  };
}

function createMockReveal(withNotes = true) {
  const openNotes = vi.fn();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const on = vi.fn((event: string, fn: (e: unknown) => void) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(fn);
  });
  const off = vi.fn((event: string, fn: (e: unknown) => void) => {
    listeners.get(event)?.delete(fn);
  });
  const emit = (event: string, payload: unknown) => {
    for (const fn of listeners.get(event) ?? []) {
      fn(payload);
    }
  };
  const api = {
    initialize: vi.fn().mockResolvedValue(undefined),
    configure: vi.fn(),
    sync: vi.fn(),
    layout: vi.fn(),
    slide: vi.fn(),
    getIndices: vi.fn().mockReturnValue({ h: 0, v: 0, f: 0 }),
    toggleOverview: vi.fn(),
    getPlugin: vi
      .fn()
      .mockImplementation((id: string) =>
        id === "notes" && withNotes
          ? { id: "notes", open: openNotes }
          : undefined,
      ),
    on,
    off,
    destroy: vi.fn(),
  };
  return {
    api: api as unknown as RevealApi,
    spies: { ...api, openNotes },
    emit,
  };
}

describe("Slides frontend HUD and live polling", { tags: ["unit"] }, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.innerHTML = INDEX_HTML;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:mock-url"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("embedded rendering with real reveal.js", () => {
    async function mountRealDeck(width: number, state = makeState(0)) {
      const viewport = { width, height: width === 0 ? 0 : 720 };
      const root = document.getElementById("reveal-root")!;
      Object.defineProperties(root, {
        offsetWidth: { get: () => (root.hidden ? 0 : viewport.width) },
        offsetHeight: { get: () => (root.hidden ? 0 : viewport.height) },
        scrollHeight: {
          get: () =>
            root.querySelectorAll(".scroll-page").length * viewport.height,
        },
      });
      let serverState = state;
      const scheduleModelContext = vi
        .fn<(params: McpAppModelContextParams | null) => Promise<void>>()
        .mockResolvedValue(undefined);
      const reveal = new Reveal(root, {});
      const mounting = mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: (method: string) =>
              Promise.resolve(
                method === "getDeckRevision"
                  ? { revision: serverState.revision }
                  : serverState,
              ),
            scheduleModelContext,
            close: vi.fn(),
          }),
        createReveal: () => reveal,
        pollIntervalMs: 500,
      });
      await vi.advanceTimersByTimeAsync(10);
      const mounted = await mounting;
      return {
        reveal,
        scheduleModelContext,
        destroy: () => {
          mounted.destroy();
        },
        resize(nextWidth: number) {
          viewport.width = nextWidth;
          viewport.height = nextWidth === 0 ? 0 : 720;
          window.dispatchEvent(new Event("resize"));
        },
        async update(next: FrontendDeckState) {
          serverState = next;
          await vi.advanceTimersByTimeAsync(500);
        },
      };
    }

    function expectSelectedSlide(reveal: RevealApi, id: string) {
      const selected = document.querySelector(
        "#slides-container > section.present",
      );
      expect(selected?.getAttribute("data-slide-id")).toBe(id);
      expect(reveal.getCurrentSlide()).toBe(selected);
      expect(selected?.isConnected).toBe(true);
      expect(document.querySelector(".scroll-page")).toBeNull();
    }

    it.each([360, 480, 1440])(
      "keeps slides paginated, navigable and live at %ipx panel width",
      async (width) => {
        const app = await mountRealDeck(width);
        try {
          expectSelectedSlide(app.reveal, "s1");
          app.reveal.next();
          expectSelectedSlide(app.reveal, "s2");
          expect(app.scheduleModelContext.mock.lastCall?.[0]).toMatchObject({
            structuredContent: { selection: { slideId: "s2", slideIndex: 1 } },
          });

          document.getElementById("btn-author-view")!.click();
          document
            .querySelector<HTMLButtonElement>(".plan-slide-trigger")!
            .click();
          expectSelectedSlide(app.reveal, "s1");
          expect(app.scheduleModelContext.mock.lastCall?.[0]).toMatchObject({
            structuredContent: {
              viewMode: "author",
              selection: { slideId: "s1" },
            },
          });
          document.getElementById("btn-author-view")!.click();

          const next = makeState(1, "Updated in side panel");
          await app.update({
            ...next,
            slides: [...next.slides].reverse(),
            sectionsHtml: `<section data-slide-id="s2"><h2>Slide 2 updated</h2></section><section data-slide-id="s1"><h1>Updated in side panel</h1></section>`,
          });
          expectSelectedSlide(app.reveal, "s1");
          expect(app.reveal.getIndices().h).toBe(1);
          expect(app.reveal.getCurrentSlide().textContent).toBe(
            "Updated in side panel",
          );
          expect(app.scheduleModelContext.mock.lastCall?.[0]).toMatchObject({
            structuredContent: {
              viewMode: "play",
              deck: { revision: 1 },
              selection: { slideId: "s1", slideIndex: 1 },
            },
          });
        } finally {
          app.destroy();
        }
      },
    );

    it.each([0, 960])(
      "preserves real slide selection through narrow and hidden resizes from %ipx",
      async (width) => {
        const app = await mountRealDeck(width);
        try {
          expectSelectedSlide(app.reveal, "s1");
          app.reveal.slide(1);
          for (const nextWidth of [360, 960, 0, 400, 1440]) {
            app.resize(nextWidth);
            expectSelectedSlide(app.reveal, "s2");
            if (nextWidth > 0) {
              expect(Number.isFinite(app.reveal.getScale())).toBe(true);
              expect(app.reveal.getScale()).toBeGreaterThan(0);
            }
          }
          await app.update(makeState(1));
          expectSelectedSlide(app.reveal, "s2");
        } finally {
          app.destroy();
        }
      },
    );

    it("keeps the live revision when a narrow panel widens", async () => {
      const app = await mountRealDeck(360);
      try {
        await app.update(makeState(1, "Updated in side panel"));
        expect(app.reveal.getCurrentSlide().isConnected).toBe(true);
        expect(app.reveal.getCurrentSlide().textContent).toBe(
          "Updated in side panel",
        );
        app.resize(960);
        expectSelectedSlide(app.reveal, "s1");
        expect(app.reveal.getCurrentSlide().textContent).toBe(
          "Updated in side panel",
        );
      } finally {
        app.destroy();
      }
    });

    it("renders slides after an empty outline and returns to an empty deck in a narrow panel", async () => {
      const app = await mountRealDeck(360, makeOutlineState(0, 2));
      try {
        expect(document.getElementById("reveal-root")?.hidden).toBe(true);
        await app.update(makeState(1));
        expectSelectedSlide(app.reveal, "s1");
        app.reveal.next();
        expectSelectedSlide(app.reveal, "s2");
        await app.update(makeOutlineState(2, 2));
        expect(document.getElementById("reveal-root")?.hidden).toBe(true);
        expect(document.getElementById("empty-deck-view")?.hidden).toBe(false);
        expect(app.scheduleModelContext.mock.lastCall?.[0]).toMatchObject({
          structuredContent: { deck: { slideCount: 0 }, selection: null },
        });
      } finally {
        app.destroy();
      }
    });
  });

  it("mounts reveal.js, handles HUD controls, exports HTML, polls revision updates, and finishes", async () => {
    let serverState = makeState(0, "Initial Deck");
    const close = vi.fn();
    const request = vi.fn(async (method: string) => {
      if (method === "getDeckRevision")
        return Promise.resolve({ revision: serverState.revision });
      if (method === "getDeckState") return Promise.resolve(serverState);
      if (method === "exportHtml")
        return Promise.resolve({
          filename: "demo-deck.html",
          html: "<!doctype html><html></html>",
        });
      if (method === "checkpoint")
        return Promise.resolve({ bundleCid: "bafy-cp", revision: 1 });
      if (method === "finish")
        return Promise.resolve({ bundleCid: "bafy-fin", revision: 1 });
      throw new Error(`Unexpected method: ${method}`);
    });
    const connection: FrontendWebConnection = { request, close };
    const { api, spies } = createMockReveal(true);

    const mounted = await mountSlidesApp(document, window, {
      connect: () => Promise.resolve(connection),
      createReveal: () => api,
      pollIntervalMs: 500,
    });

    expect(document.getElementById("hud-title")?.textContent).toBe(
      "Initial Deck",
    );
    expect(document.getElementById("hud-slide-count")?.textContent).toBe(
      "2 slides",
    );
    expect(document.getElementById("hud-revision")?.textContent).toBe("rev 0");
    expect(document.getElementById("ipab-theme-css")?.textContent).toContain(
      "--slide-bg: #111",
    );
    expect(spies.initialize).toHaveBeenCalledTimes(1);

    // Overview button
    document.getElementById("btn-overview")!.click();
    expect(spies.toggleOverview).toHaveBeenCalledTimes(1);

    // Hide/show HUD via buttons and H key
    document.getElementById("btn-toggle-hud")!.click();
    expect(document.getElementById("slides-hud")?.hidden).toBe(true);
    expect(document.getElementById("btn-show-hud")?.hidden).toBe(false);

    document.getElementById("btn-show-hud")!.click();
    expect(document.getElementById("slides-hud")?.hidden).toBe(false);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "h" }));
    expect(document.getElementById("slides-hud")?.hidden).toBe(true);

    // Ignore H key inside input element
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "h", bubbles: true }),
    );
    expect(document.getElementById("slides-hud")?.hidden).toBe(true);
    input.remove();

    // Export HTML
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    document.getElementById("btn-export")!.click();
    await vi.waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
    expect(document.getElementById("hud-status")?.textContent).toContain(
      "Exported demo-deck.html",
    );

    // Checkpoint
    document.getElementById("btn-checkpoint")!.click();
    await vi.waitFor(() => {
      expect(document.getElementById("hud-status")?.textContent).toContain(
        "bafy-cp",
      );
    });

    // Polling sync when revision increments (s1 stays at index 0)
    serverState = makeState(1, "Agent Updated Deck");
    await vi.advanceTimersByTimeAsync(500);
    expect(document.getElementById("hud-title")?.textContent).toBe(
      "Agent Updated Deck",
    );
    expect(document.getElementById("hud-revision")?.textContent).toBe("rev 1");
    expect(spies.sync).toHaveBeenCalledTimes(1);
    expect(spies.layout).toHaveBeenCalledTimes(1);
    expect(spies.slide).toHaveBeenCalledWith(0, 0, 0);

    // Status toast auto-hides after 3500ms
    await vi.advanceTimersByTimeAsync(3600);
    expect(document.getElementById("hud-status")?.hidden).toBe(true);

    // Finish disables buttons and closes connection
    document.getElementById("btn-finish")!.click();
    await vi.waitFor(() => {
      expect(document.getElementById("hud-status")?.textContent).toContain(
        "bafy-fin",
      );
    });
    expect(
      (document.getElementById("btn-finish") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);

    mounted.destroy();
  });

  it("handles missing DOM, missing notes plugin, polling errors, and destroy cleanup", async () => {
    // Missing HUD elements
    document.body.innerHTML = "";
    await expect(mountSlidesApp(document, window)).rejects.toThrow(/missing/i);

    // Restore DOM and test initial invalid response
    document.documentElement.innerHTML = INDEX_HTML;
    const closeBad = vi.fn();
    await expect(
      mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: () => Promise.resolve("bad"),
            close: closeBad,
          }),
      }),
    ).rejects.toThrow(/Invalid deck state/i);
    expect(closeBad).toHaveBeenCalledTimes(1);

    // Mount with malformed deck state object
    await expect(
      mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: () => Promise.resolve({ title: 123 }),
            close: vi.fn(),
          }),
      }),
    ).rejects.toThrow(/Malformed deck state/i);

    // Mount with missing notes plugin, malformed responses, and failing poll
    const closeGood = vi.fn();
    let calls = 0;
    const { api, spies } = createMockReveal(false);
    spies.destroy.mockImplementation(() => {
      throw new Error("destroy boom");
    });
    const mounted = await mountSlidesApp(document, window, {
      connect: () =>
        Promise.resolve({
          request: (method: string) => {
            calls += 1;
            if (method === "getDeckState" && calls === 1) {
              return Promise.resolve({
                ...makeState(0, "Single Slide"),
                reveal: {},
                slides: [
                  {
                    id: "only",
                    template: "title-hero",
                    sectionId: "sec-1",
                    sectionTitle: "Section 1",
                  },
                ],
                sections: [
                  {
                    id: "sec-1",
                    title: "Section 1",
                    slides: [
                      { id: "only", template: "title-hero", globalIndex: 0 },
                    ],
                  },
                ],
              });
            }
            if (method === "exportHtml") {
              return Promise.resolve({ bad: true });
            }
            if (method === "checkpoint") {
              return Promise.resolve({ bad: true });
            }
            return Promise.reject(new Error("Network hiccup"));
          },
          close: closeGood,
        }),
      createReveal: () => api,
      pollIntervalMs: 300,
    });

    expect(document.getElementById("hud-slide-count")?.textContent).toBe(
      "1 slide",
    );

    // Invalid exportHtml response
    document.getElementById("btn-export")!.click();
    await vi.waitFor(() => {
      expect(document.getElementById("hud-status")?.textContent).toContain(
        "Invalid export HTML response",
      );
    });

    // Invalid checkpoint response
    document.getElementById("btn-checkpoint")!.click();
    await vi.waitFor(() => {
      expect(document.getElementById("hud-status")?.textContent).toContain(
        "Invalid snapshot response",
      );
    });

    // Failing poll shows error
    await vi.advanceTimersByTimeAsync(300);
    expect(document.getElementById("hud-status")?.textContent).toContain(
      "Network hiccup",
    );

    mounted.destroy();
    mounted.destroy(); // idempotent
    expect(spies.destroy).toHaveBeenCalledTimes(1);
    expect(closeGood).toHaveBeenCalledTimes(1);
  });

  it("syncs HUD section on slidechanged, toggles Plan & Outline panel safely, escapes XSS, and navigates", async () => {
    const xssState: FrontendDeckState = {
      ...makeState(0, "XSS Safe Deck"),
      plan: "<script>window.__xss=1</script>",
      sections: [
        {
          id: "sec-1",
          title: "<img src=x onerror=alert(1)>",
          description: "<b>desc</b>",
          plan: "<svg onload=1>",
          slides: [
            {
              id: "s1",
              template: "title-hero",
              plan: "<em>slide plan</em>",
              globalIndex: 0,
            },
          ],
        },
        {
          id: "sec-empty",
          title: "Empty Chapter",
          slides: [],
        },
        {
          id: "sec-2",
          title: "Section 2",
          slides: [{ id: "s2", template: "bullet-list", globalIndex: 1 }],
        },
      ],
    };
    const { api, spies, emit } = createMockReveal(true);
    const mounted = await mountSlidesApp(document, window, {
      connect: () =>
        Promise.resolve({
          request: () => Promise.resolve(xssState),
          close: vi.fn(),
        }),
      createReveal: () => api,
      pollIntervalMs: 5000,
    });

    // Initial HUD section and collapsed author view (plan sidebar + speaker notes bar)
    expect(document.getElementById("hud-section")?.textContent).toBe(
      "Section 1",
    );
    const workspace = document.getElementById("slides-workspace")!;
    const planPanel = document.getElementById("plan-panel")!;
    const authorNotesBar = document.getElementById("author-notes-bar")!;
    const authorNotesBody = document.getElementById("author-notes-body")!;
    expect(planPanel.hidden).toBe(true);
    expect(authorNotesBar.hidden).toBe(true);
    expect(workspace.classList.contains("author-view")).toBe(false);

    // Escape while panel is closed is NOT intercepted
    const closedEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    window.dispatchEvent(closedEsc);
    expect(closedEsc.defaultPrevented).toBe(false);

    // Open author view via HUD toggle -> expands sidebar + bottom notes bar + relayouts reveal
    const btnAuthorView = document.getElementById("btn-author-view")!;
    expect(btnAuthorView.textContent.trim()).toBe("Author View");
    expect(btnAuthorView.getAttribute("aria-pressed")).toBe("false");
    btnAuthorView.click();
    expect(planPanel.hidden).toBe(false);
    expect(authorNotesBar.hidden).toBe(false);
    expect(workspace.classList.contains("author-view")).toBe(true);
    expect(btnAuthorView.textContent).toBe("Play View");
    expect(btnAuthorView.getAttribute("aria-pressed")).toBe("true");
    expect(authorNotesBody.textContent).toBe("Speaker cue for slide 1.");
    expect(spies.layout).toHaveBeenCalledTimes(1);

    // XSS payloads rendered as text only
    const body = document.getElementById("plan-panel-body")!;
    expect(body.querySelectorAll("script, img, svg, b, em")).toHaveLength(0);
    expect(body.textContent).toContain("<script>window.__xss=1</script>");
    expect(body.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(body.textContent).toContain("0 slides");

    // Clicking empty section trigger does not call reveal.slide
    const sectionTriggers = body.querySelectorAll<HTMLButtonElement>(
      ".plan-section-trigger",
    );
    expect(sectionTriggers[1]?.disabled).toBe(true);
    sectionTriggers[1]?.click();
    expect(spies.slide).not.toHaveBeenCalled();

    // Clicking populated section trigger and slide item navigates
    sectionTriggers[0]!.click();
    expect(spies.slide).toHaveBeenLastCalledWith(0, 0, 0);
    const slideTriggers = body.querySelectorAll<HTMLButtonElement>(
      ".plan-slide-trigger",
    );
    slideTriggers[1]!.click();
    expect(spies.slide).toHaveBeenLastCalledWith(1, 0, 0);

    // slidechanged event updates HUD section, current highlight, and bottom speaker notes bar
    emit("slidechanged", { indexh: 1 });
    expect(document.getElementById("hud-section")?.textContent).toBe(
      "Section 2",
    );
    expect(authorNotesBody.textContent).toBe(
      "No speaker notes for this slide.",
    );
    expect(
      body.querySelectorAll(".plan-slide-item.is-current")[0]?.textContent,
    ).toContain("s2");

    // slidechanged without numeric indexh falls back to getIndices()
    spies.getIndices.mockReturnValue({ h: 0, v: 0, f: 0 });
    emit("slidechanged", {});
    expect(document.getElementById("hud-section")?.textContent).toBe(
      "Section 1",
    );

    // Escape while panel is open closes it and stops propagation before bubbling
    const bubbleListener = vi.fn();
    window.addEventListener("keydown", bubbleListener);
    const openEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    window.dispatchEvent(openEsc);
    window.removeEventListener("keydown", bubbleListener);
    expect(planPanel.hidden).toBe(true);
    expect(openEsc.defaultPrevented).toBe(true);
    expect(bubbleListener).not.toHaveBeenCalled();

    // Reopen and close via close button
    btnAuthorView.click();
    expect(planPanel.hidden).toBe(false);
    document.getElementById("btn-close-plan")!.click();
    expect(planPanel.hidden).toBe(true);
    expect(btnAuthorView.textContent).toBe("Author View");

    // Hiding HUD exits Author View and restores full Play View
    btnAuthorView.click();
    expect(planPanel.hidden).toBe(false);
    document.getElementById("btn-toggle-hud")!.click();
    expect(document.getElementById("slides-hud")?.hidden).toBe(true);
    expect(planPanel.hidden).toBe(true);
    expect(authorNotesBar.hidden).toBe(true);
    expect(workspace.classList.contains("author-view")).toBe(false);
    expect(btnAuthorView.getAttribute("aria-pressed")).toBe("false");

    mounted.destroy();
    expect(spies.off).toHaveBeenCalledWith(
      "slidechanged",
      expect.any(Function),
    );
  });

  it("handles 0-slide outline mode and live polling transitions (0->N, slideId preservation, deletion fallback, N->0)", async () => {
    // 0 sections state shows default empty hints
    let serverState = makeOutlineState(0, 0);
    const { api, spies, emit } = createMockReveal(true);
    const mounted = await mountSlidesApp(document, window, {
      connect: () =>
        Promise.resolve({
          request: (method: string) =>
            method === "getDeckRevision"
              ? Promise.resolve({ revision: serverState.revision })
              : Promise.resolve(serverState),
          close: vi.fn(),
        }),
      createReveal: () => api,
      pollIntervalMs: 500,
    });

    const emptyView = document.getElementById("empty-deck-view")!;
    const revealRoot = document.getElementById("reveal-root")!;
    const btnOverview = document.getElementById(
      "btn-overview",
    ) as HTMLButtonElement;

    expect(emptyView.hidden).toBe(false);
    expect(revealRoot.hidden).toBe(true);
    expect(document.getElementById("hud-section")?.textContent).toBe(
      "0 sections",
    );
    expect(btnOverview.disabled).toBe(true);
    expect(document.getElementById("plan-panel-body")?.textContent).toContain(
      "No deck-level plan yet.",
    );
    expect(document.getElementById("plan-panel-body")?.textContent).toContain(
      "No sections yet.",
    );

    // Empty state button opens author view without calling reveal.layout/slide
    document.getElementById("btn-empty-open-plan")!.click();
    expect(document.getElementById("plan-panel")?.hidden).toBe(false);
    expect(document.getElementById("author-notes-bar")?.hidden).toBe(false);
    expect(document.getElementById("author-notes-body")?.textContent).toBe(
      "No slides yet.",
    );
    expect(spies.slide).not.toHaveBeenCalled();
    expect(spies.layout).not.toHaveBeenCalled();

    // 1 empty section singular wording
    serverState = makeOutlineState(1, 1);
    await vi.advanceTimersByTimeAsync(500);
    expect(document.getElementById("hud-section")?.textContent).toBe(
      "1 section",
    );
    expect(spies.slide).not.toHaveBeenCalled();

    // Transition 0 -> 2 slides
    serverState = makeState(2, "Populated");
    await vi.advanceTimersByTimeAsync(500);
    expect(emptyView.hidden).toBe(true);
    expect(revealRoot.hidden).toBe(false);
    expect(btnOverview.disabled).toBe(false);
    expect(spies.slide).toHaveBeenLastCalledWith(0, 0, 0);

    // Move to s1 (index 0), then reorder slides to [s2, s1] -> preserves s1 at index 1
    emit("slidechanged", { indexh: 0 });
    spies.getIndices.mockReturnValue({ h: 0, v: 0, f: 0 });
    serverState = {
      ...makeState(3, "Reordered"),
      slides: [
        {
          id: "s2",
          template: "bullet-list",
          sectionId: "sec-2",
          sectionTitle: "Section 2",
        },
        {
          id: "s1",
          template: "title-hero",
          sectionId: "sec-1",
          sectionTitle: "Section 1",
        },
      ],
    };
    await vi.advanceTimersByTimeAsync(500);
    expect(spies.slide).toHaveBeenLastCalledWith(1, 0, 0);

    // Delete current slide s1 -> falls back to Math.min(1, 0) === 0
    spies.getIndices.mockReturnValue({ h: 1, v: 0, f: 0 });
    serverState = {
      ...makeState(4, "Deleted Current"),
      slides: [
        {
          id: "s2",
          template: "bullet-list",
          sectionId: "sec-2",
          sectionTitle: "Section 2",
        },
      ],
    };
    await vi.advanceTimersByTimeAsync(500);
    expect(spies.slide).toHaveBeenLastCalledWith(0, 0, 0);

    // Transition N -> 0 slides returns to empty outline view without calling slide()
    const callsBeforeEmpty = spies.slide.mock.calls.length;
    serverState = makeOutlineState(5, 2);
    await vi.advanceTimersByTimeAsync(500);
    expect(document.getElementById("empty-deck-view")?.hidden).toBe(false);
    expect(document.getElementById("reveal-root")?.hidden).toBe(true);
    expect(document.getElementById("hud-section")?.textContent).toBe(
      "2 sections",
    );
    expect(spies.slide).toHaveBeenCalledTimes(callsBeforeEmpty);

    mounted.destroy();
  });

  it("polls lightweight getDeckRevision without re-fetching unchanged state, and exports through MCP", async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    let serverState = makeState(0, "Streaming Deck");
    const request = vi.fn((method: string) => {
      if (method === "getDeckRevision") {
        return Promise.resolve({ revision: serverState.revision });
      }
      if (method === "getDeckState") {
        return Promise.resolve(serverState);
      }
      if (method === "exportHtml") {
        return Promise.resolve({
          filename: "deck.html",
          html: "<html>Deck</html>",
        });
      }
      throw new Error(`Unexpected method: ${method}`);
    });
    const { api } = createMockReveal(true);
    const mounted = await mountSlidesApp(document, window, {
      connect: () => Promise.resolve({ request, close: vi.fn() }),
      createReveal: () => api,
      pollIntervalMs: 400,
    });

    expect(
      request.mock.calls.filter(([method]) => method === "getDeckState"),
    ).toHaveLength(1);

    // Unchanged revision only calls getDeckRevision, never getDeckState
    await vi.advanceTimersByTimeAsync(400);
    await vi.advanceTimersByTimeAsync(400);
    expect(
      request.mock.calls.filter(([method]) => method === "getDeckRevision"),
    ).toHaveLength(2);
    expect(
      request.mock.calls.filter(([method]) => method === "getDeckState"),
    ).toHaveLength(1);

    document.getElementById("btn-export")!.click();
    await vi.waitFor(() => {
      expect(request).toHaveBeenCalledWith("exportHtml", null);
    });
    expect(
      request.mock.calls.filter(([method]) => method === "exportHtml"),
    ).toHaveLength(1);

    // Revision change triggers exactly one getDeckState refresh
    expect(click).toHaveBeenCalledOnce();
    serverState = makeState(1, "Streaming Deck Updated");
    await vi.advanceTimersByTimeAsync(400);
    expect(
      request.mock.calls.filter(([method]) => method === "getDeckState"),
    ).toHaveLength(2);
    expect(document.getElementById("hud-title")?.textContent).toBe(
      "Streaming Deck Updated",
    );

    mounted.destroy();
  });

  describe("MCP view connection", { tags: ["unit"] }, () => {
    function mockView() {
      const view = {
        hostContext: {},
        hostCapabilities: {},
        closed: false,
        callTool: vi.fn<McpAppViewClient["callTool"]>(),
        readResource: vi.fn(),
        updateModelContext: vi.fn(),
        scheduleModelContext: vi.fn(),
        sendMessage: vi.fn(),
        notifySizeChanged: vi.fn(),
        startPolling: vi.fn(),
        close: vi.fn(),
      } satisfies McpAppViewClient;
      vi.mocked(connectMcpAppView).mockResolvedValue(view);
      return view;
    }

    it("reassembles immutable chunks and closes the SDK client", async () => {
      const view = mockView();
      view.callTool
        .mockResolvedValueOnce({
          structuredContent: {
            resultId: "result",
            json: '{"title":',
            nextOffset: 9,
          },
        })
        .mockResolvedValueOnce({
          structuredContent: {
            resultId: "result",
            json: '"Large Deck"}',
            nextOffset: null,
          },
        });
      const connection = await connectSlidesView();
      expect(await connection.request("getDeckState", null)).toEqual({
        title: "Large Deck",
      });
      expect(view.callTool).toHaveBeenNthCalledWith(1, "getDeckState", {});
      expect(view.callTool).toHaveBeenNthCalledWith(2, "readViewResult", {
        resultId: "result",
        offset: 9,
      });
      connection.close();
      expect(view.close).toHaveBeenCalledOnce();
    });

    it("forwards scheduleModelContext and updateModelContext to the SDK client", async () => {
      const view = mockView();
      view.scheduleModelContext.mockResolvedValue(undefined);
      view.updateModelContext.mockResolvedValue(undefined);
      const connection = await connectSlidesView();
      const params: McpAppModelContextParams = buildSlidesModelContext(
        makeState(1, "Forwarded Deck"),
        0,
        "play",
      );

      await connection.scheduleModelContext?.(params);
      expect(view.scheduleModelContext).toHaveBeenCalledOnce();
      expect(view.scheduleModelContext).toHaveBeenCalledWith(params);

      await connection.updateModelContext?.(null);
      expect(view.updateModelContext).toHaveBeenCalledOnce();
      expect(view.updateModelContext).toHaveBeenCalledWith(null);

      connection.close();
    });

    it("surfaces host and malformed-chunk errors rather than returning success", async () => {
      const view = mockView();
      const connection = await connectSlidesView();
      view.callTool.mockResolvedValueOnce({
        isError: true,
        content: [{ type: "text", text: "Access denied" }],
      });
      await expect(connection.request("getDeckState", {})).rejects.toThrow(
        "Access denied",
      );
      view.callTool.mockResolvedValueOnce({
        structuredContent: { resultId: "r", json: "{}", nextOffset: 0 },
      });
      await expect(connection.request("getDeckState", {})).rejects.toThrow(
        "Invalid view result",
      );
      view.callTool.mockResolvedValueOnce({});
      await expect(connection.request("getDeckState", {})).rejects.toThrow(
        "Invalid view result",
      );
      await expect(
        connection.request("getDeckState", "invalid"),
      ).rejects.toThrow("require an object");
      connection.close();
    });
  });

  describe("Model selection context", { tags: ["unit"] }, () => {
    it("TC-01: reports page-level context only after reveal.initialize and supports empty decks", async () => {
      let resolveInit!: () => void;
      const { api, spies } = createMockReveal(true);
      spies.initialize.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveInit = resolve;
          }),
      );

      const nonEmptyState: FrontendDeckState = {
        ...makeState(1, "Demo Deck"),
        description: "Quarterly review deck",
      };
      const scheduleModelContext = vi.fn().mockResolvedValue(undefined);
      const updateModelContext = vi.fn().mockResolvedValue(undefined);
      const close = vi.fn();

      const mountPromise = mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: () => Promise.resolve(nonEmptyState),
            scheduleModelContext,
            updateModelContext,
            close,
          }),
        createReveal: () => api,
        pollIntervalMs: 5000,
      });

      await vi.waitFor(() => {
        expect(spies.initialize).toHaveBeenCalledOnce();
      });
      expect(scheduleModelContext).not.toHaveBeenCalled();

      resolveInit();
      const mounted = await mountPromise;

      expect(scheduleModelContext).toHaveBeenCalledTimes(1);
      const firstCall = scheduleModelContext.mock
        .calls[0]![0] as McpAppModelContextParams;
      expect(firstCall.content).toEqual([
        {
          type: "text",
          text: '1/2: s1 (play). Deck "Demo Deck" (rev 1, 2 slides, 2 sections). Template="title-hero", section="Section 1" ("sec-1").',
        },
      ]);
      expect(firstCall.structuredContent).toEqual({
        app: "ipab-slides",
        viewMode: "play",
        deck: {
          title: "Demo Deck",
          description: "Quarterly review deck",
          plan: "Deck-level narrative plan",
          revision: 1,
          slideCount: 2,
          sectionCount: 2,
        },
        selection: {
          kind: "slide",
          slideId: "s1",
          slideIndex: 0,
          slideNumber: 1,
          template: "title-hero",
          sectionId: "sec-1",
          sectionTitle: "Section 1",
          hasNotes: true,
          notes: "Speaker cue for slide 1.",
          plan: "Cover thesis",
        },
        outline: [
          {
            sectionId: "sec-1",
            title: "Section 1",
            slideCount: 1,
            slideIds: ["s1"],
          },
          {
            sectionId: "sec-2",
            title: "Section 2",
            slideCount: 1,
            slideIds: ["s2"],
          },
        ],
      });
      const serialized = JSON.stringify(firstCall);
      expect(serialized).not.toContain("sectionsHtml");
      expect(serialized).not.toContain("themeCss");
      expect(serialized).not.toContain("templateStyles");
      expect(serialized).not.toContain("<section");

      mounted.destroy();

      // Empty deck (0 slides)
      document.documentElement.innerHTML = INDEX_HTML;
      const emptySchedule = vi.fn().mockResolvedValue(undefined);
      const emptyUpdate = vi.fn().mockResolvedValue(undefined);
      const emptyReveal = createMockReveal(true);
      const emptyMounted = await mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: () => Promise.resolve(makeOutlineState(1, 2)),
            scheduleModelContext: emptySchedule,
            updateModelContext: emptyUpdate,
            close: vi.fn(),
          }),
        createReveal: () => emptyReveal.api,
        pollIntervalMs: 5000,
      });

      expect(emptySchedule).toHaveBeenCalledTimes(1);
      const emptyCall = emptySchedule.mock
        .calls[0]![0] as McpAppModelContextParams;
      expect(emptyCall.content).toEqual([
        {
          type: "text",
          text: 'Empty deck (play). Deck "Outline Deck" (rev 1, 0 slides, 2 sections). No slide selected.',
        },
      ]);
      expect(emptyCall.structuredContent).toEqual({
        app: "ipab-slides",
        viewMode: "play",
        deck: {
          title: "Outline Deck",
          revision: 1,
          slideCount: 0,
          sectionCount: 2,
        },
        selection: null,
        outline: [
          {
            sectionId: "sec-1",
            title: "Chapter 1",
            slideCount: 0,
            slideIds: [],
          },
          {
            sectionId: "sec-2",
            title: "Chapter 2",
            slideCount: 0,
            slideIds: [],
          },
        ],
      });

      emptyMounted.destroy();
    });

    it("TC-02: updates context on slidechanged, outline navigation, Author/Play View toggles, HUD hide, and Escape", async () => {
      const scheduleModelContext = vi.fn().mockResolvedValue(undefined);
      const { api, emit } = createMockReveal(true);
      const mounted = await mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: () => Promise.resolve(makeState(1, "Nav Deck")),
            scheduleModelContext,
            updateModelContext: vi.fn().mockResolvedValue(undefined),
            close: vi.fn(),
          }),
        createReveal: () => api,
        pollIntervalMs: 5000,
      });

      scheduleModelContext.mockClear();

      // 1. slidechanged -> s2 in play view
      emit("slidechanged", { indexh: 1 });
      expect(scheduleModelContext).toHaveBeenCalledTimes(1);
      expect(
        (scheduleModelContext.mock.calls[0]![0] as McpAppModelContextParams)
          .content?.[0]?.text,
      ).toMatch(/^2\/2: s2 \(play\)\./);
      expect(
        (scheduleModelContext.mock.calls[0]![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        viewMode: "play",
        selection: {
          kind: "slide",
          slideId: "s2",
          slideIndex: 1,
          slideNumber: 2,
          sectionId: "sec-2",
          hasNotes: false,
        },
      });

      // 2. Enter Author View
      document.getElementById("btn-author-view")!.click();
      expect(scheduleModelContext).toHaveBeenCalledTimes(2);
      expect(
        (scheduleModelContext.mock.calls[1]![0] as McpAppModelContextParams)
          .content?.[0]?.text,
      ).toMatch(/^2\/2: s2 \(author\)\./);
      expect(
        (scheduleModelContext.mock.calls[1]![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        viewMode: "author",
        selection: { slideId: "s2", slideIndex: 1, slideNumber: 2 },
      });

      // 3. Navigate via outline panel to s1
      const slideTriggers = document.querySelectorAll<HTMLButtonElement>(
        ".plan-slide-trigger",
      );
      slideTriggers[0]!.click();
      expect(scheduleModelContext).toHaveBeenCalledTimes(3);
      expect(
        (scheduleModelContext.mock.calls[2]![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        viewMode: "author",
        selection: { slideId: "s1", slideIndex: 0, slideNumber: 1 },
      });

      // 4. Hide HUD -> auto-exits Author View to play view
      document.getElementById("btn-toggle-hud")!.click();
      expect(scheduleModelContext).toHaveBeenCalledTimes(4);
      expect(
        (scheduleModelContext.mock.calls[3]![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        viewMode: "play",
        selection: { slideId: "s1" },
      });

      // 5. Show HUD, enter Author View, then Escape back to Play View
      document.getElementById("btn-show-hud")!.click();
      document.getElementById("btn-author-view")!.click();
      expect(scheduleModelContext).toHaveBeenCalledTimes(5);
      expect(
        (scheduleModelContext.mock.calls[4]![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({ viewMode: "author" });

      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
      );
      expect(scheduleModelContext).toHaveBeenCalledTimes(6);
      expect(
        (scheduleModelContext.mock.calls[5]![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({ viewMode: "play" });

      mounted.destroy();
    });

    it("TC-03: updates context across polling 0->N, reorder preservation, current-slide deletion fallback, and N->0", async () => {
      const makeThreeSlideState = (
        revision: number,
        order: readonly ("s1" | "s2" | "s3")[],
      ): FrontendDeckState => {
        const slideMap = {
          s1: {
            id: "s1",
            template: "title-hero",
            sectionId: "sec-1",
            sectionTitle: "Section 1",
          },
          s2: {
            id: "s2",
            template: "bullet-list",
            sectionId: "sec-1",
            sectionTitle: "Section 1",
          },
          s3: {
            id: "s3",
            template: "summary",
            sectionId: "sec-2",
            sectionTitle: "Section 2",
          },
        };
        const slides = order.map((id) => slideMap[id]);
        return {
          title: "Live Sync Deck",
          revision,
          reveal: { transition: "slide", width: 1280, height: 720 },
          themeCss: "",
          templateStyles: [],
          sectionsHtml: slides
            .map((s) => `<section data-slide-id="${s.id}"></section>`)
            .join(""),
          slides,
          sections: [
            {
              id: "sec-1",
              title: "Section 1",
              slides: slides
                .map((s, globalIndex) => ({ ...s, globalIndex }))
                .filter((s) => s.sectionId === "sec-1")
                .map(({ id, template, globalIndex }) => ({
                  id,
                  template,
                  globalIndex,
                })),
            },
            {
              id: "sec-2",
              title: "Section 2",
              slides: slides
                .map((s, globalIndex) => ({ ...s, globalIndex }))
                .filter((s) => s.sectionId === "sec-2")
                .map(({ id, template, globalIndex }) => ({
                  id,
                  template,
                  globalIndex,
                })),
            },
          ],
        };
      };

      let serverState: FrontendDeckState = makeOutlineState(1, 2);
      const scheduleModelContext = vi.fn().mockResolvedValue(undefined);
      const { api, spies, emit } = createMockReveal(true);

      const mounted = await mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: (method: string) =>
              method === "getDeckRevision"
                ? Promise.resolve({ revision: serverState.revision })
                : Promise.resolve(serverState),
            scheduleModelContext,
            updateModelContext: vi.fn().mockResolvedValue(undefined),
            close: vi.fn(),
          }),
        createReveal: () => api,
        pollIntervalMs: 500,
      });

      scheduleModelContext.mockClear();

      // 1. 0 -> N
      serverState = makeThreeSlideState(2, ["s1", "s2", "s3"]);
      await vi.advanceTimersByTimeAsync(500);
      expect(
        (scheduleModelContext.mock.lastCall![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        deck: { revision: 2, slideCount: 3 },
        selection: { slideId: "s1", slideIndex: 0, slideNumber: 1 },
      });

      // 2. Move to s2 (index 1), then reorder [s3, s1, s2] -> preserves s2 at index 2
      emit("slidechanged", { indexh: 1 });
      spies.getIndices.mockReturnValue({ h: 1, v: 0, f: 0 });
      serverState = makeThreeSlideState(3, ["s3", "s1", "s2"]);
      await vi.advanceTimersByTimeAsync(500);
      expect(
        (scheduleModelContext.mock.lastCall![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        deck: { revision: 3, slideCount: 3 },
        selection: { slideId: "s2", slideIndex: 2, slideNumber: 3 },
      });

      // 3. Delete current slide s2 -> falls back to index 1 (s1)
      spies.getIndices.mockReturnValue({ h: 2, v: 0, f: 0 });
      serverState = makeThreeSlideState(4, ["s3", "s1"]);
      await vi.advanceTimersByTimeAsync(500);
      expect(
        (scheduleModelContext.mock.lastCall![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        deck: { revision: 4, slideCount: 2 },
        selection: { slideId: "s1", slideIndex: 1, slideNumber: 2 },
      });

      // 4. N -> 0
      serverState = makeOutlineState(5, 2);
      await vi.advanceTimersByTimeAsync(500);
      expect(
        (scheduleModelContext.mock.lastCall![0] as McpAppModelContextParams)
          .structuredContent,
      ).toMatchObject({
        deck: { revision: 5, slideCount: 0 },
        selection: null,
      });

      mounted.destroy();
    });

    it("TC-04: deduplicates identical context, isolates errors with retry, and clears before close on finish/destroy/pagehide", async () => {
      const order: string[] = [];
      const scheduleModelContext = vi.fn().mockResolvedValue(undefined);
      const updateModelContext = vi.fn(() => {
        order.push("updateModelContext");
        return Promise.resolve();
      });
      const close = vi.fn(() => {
        order.push("close");
      });
      const { api, emit } = createMockReveal(true);

      const mounted = await mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: (method: string) => {
              if (method === "finish") {
                return Promise.resolve({ bundleCid: "bafy-end", revision: 1 });
              }
              return Promise.resolve(makeState(1, "Dedup Deck"));
            },
            scheduleModelContext,
            updateModelContext,
            close,
          }),
        createReveal: () => api,
        pollIntervalMs: 5000,
      });

      scheduleModelContext.mockClear();

      // 1. Same-value dedup: repeated slidechanged(0) and redundant HUD hide in play view
      emit("slidechanged", { indexh: 0 });
      document.getElementById("btn-toggle-hud")!.click();
      expect(scheduleModelContext).not.toHaveBeenCalled();

      // Outline click navigateToSlide(1) followed by slidechanged(1) -> only 1 call
      document.getElementById("btn-show-hud")!.click();
      const slideTriggers = document.querySelectorAll<HTMLButtonElement>(
        ".plan-slide-trigger",
      );
      slideTriggers[1]!.click();
      emit("slidechanged", { indexh: 1 });
      expect(scheduleModelContext).toHaveBeenCalledTimes(1);

      // 2. Error isolation & key rollback retry (rejected Promise)
      scheduleModelContext.mockRejectedValueOnce(new Error("RPC failed"));
      emit("slidechanged", { indexh: 0 });
      await Promise.resolve();
      await Promise.resolve();
      expect(document.getElementById("hud-status")?.hidden).toBe(true);
      expect(document.getElementById("hud-section")?.textContent).toBe(
        "Section 1",
      );

      // Retry with same state succeeds after rollback
      scheduleModelContext.mockResolvedValueOnce(undefined);
      emit("slidechanged", { indexh: 0 });
      expect(scheduleModelContext).toHaveBeenCalledTimes(3);

      // Synchronous throw isolation & rollback
      scheduleModelContext.mockImplementationOnce(() => {
        throw new Error("sync boom");
      });
      emit("slidechanged", { indexh: 1 });
      scheduleModelContext.mockResolvedValueOnce(undefined);
      emit("slidechanged", { indexh: 1 });
      expect(scheduleModelContext).toHaveBeenCalledTimes(5);

      // 3. finish clears context before close and prevents further updates
      scheduleModelContext.mockClear();
      document.getElementById("btn-finish")!.click();
      await vi.waitFor(() => {
        expect(close).toHaveBeenCalledTimes(1);
      });
      expect(updateModelContext).toHaveBeenCalledTimes(1);
      expect(updateModelContext).toHaveBeenCalledWith(null);
      expect(order).toEqual(["updateModelContext", "close"]);

      emit("slidechanged", { indexh: 0 });
      expect(scheduleModelContext).not.toHaveBeenCalled();
      mounted.destroy();
      expect(updateModelContext).toHaveBeenCalledTimes(1);

      // 4a. destroy clears before close and is idempotent
      document.documentElement.innerHTML = INDEX_HTML;
      const destroyOrder: string[] = [];
      const destroyUpdate = vi.fn(() => {
        destroyOrder.push("updateModelContext");
        return Promise.resolve();
      });
      const destroyClose = vi.fn(() => {
        destroyOrder.push("close");
      });
      const revealA = createMockReveal(true);
      const instanceA = await mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: () => Promise.resolve(makeState(1, "Instance A")),
            scheduleModelContext: vi.fn().mockResolvedValue(undefined),
            updateModelContext: destroyUpdate,
            close: destroyClose,
          }),
        createReveal: () => revealA.api,
        pollIntervalMs: 5000,
      });

      instanceA.destroy();
      instanceA.destroy();
      expect(destroyUpdate).toHaveBeenCalledTimes(1);
      expect(destroyUpdate).toHaveBeenCalledWith(null);
      expect(destroyClose).toHaveBeenCalledTimes(1);
      expect(destroyOrder).toEqual(["updateModelContext", "close"]);

      // 4b. pagehide clears before close and silently swallows rejected updateModelContext
      document.documentElement.innerHTML = INDEX_HTML;
      const pagehideOrder: string[] = [];
      const pagehideUpdate = vi.fn(() => {
        pagehideOrder.push("updateModelContext");
        return Promise.reject(new Error("Host closed"));
      });
      const pagehideClose = vi.fn(() => {
        pagehideOrder.push("close");
      });
      const revealB = createMockReveal(true);
      await mountSlidesApp(document, window, {
        connect: () =>
          Promise.resolve({
            request: () => Promise.resolve(makeState(1, "Instance B")),
            scheduleModelContext: vi.fn().mockResolvedValue(undefined),
            updateModelContext: pagehideUpdate,
            close: pagehideClose,
          }),
        createReveal: () => revealB.api,
        pollIntervalMs: 5000,
      });

      window.dispatchEvent(new Event("pagehide"));
      await Promise.resolve();
      expect(pagehideUpdate).toHaveBeenCalledTimes(1);
      expect(pagehideUpdate).toHaveBeenCalledWith(null);
      expect(pagehideClose).toHaveBeenCalledTimes(1);
      expect(pagehideOrder).toEqual(["updateModelContext", "close"]);
    });
  });
});
