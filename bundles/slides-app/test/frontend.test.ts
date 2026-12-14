// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  CallToolResult,
  OpenSaveResult,
  OpenSessionViewState,
} from "@ipab/open-sdk/editor/view";
import type { RevealApi } from "reveal.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mountSlidesApp,
  type FrontendDeckState,
  type SlidesEditorRuntime,
} from "../src/frontend/main.js";
import type { SlidesWorkingModel } from "../src/model.js";

const INDEX_HTML = readFileSync(resolve(process.cwd(), "index.html"), "utf8");

function toolJson(value: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

function makeState(
  revision: number,
  title = "Demo Deck",
  flags: { readonly dirty?: boolean; readonly readOnly?: boolean } = {},
): FrontendDeckState {
  return {
    title,
    plan: "Deck-level narrative plan",
    revision,
    dirty: flags.dirty ?? false,
    readOnly: flags.readOnly ?? false,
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
    dirty: false,
    readOnly: false,
    reveal: { transition: "slide", width: 1280, height: 720 },
    themeCss: `:root { --slide-bg: #111; }`,
    templateStyles: [],
    sectionsHtml: "",
    slides: [],
    sections,
  };
}

function toSessionViewState(
  state: FrontendDeckState,
): OpenSessionViewState<SlidesWorkingModel> {
  return {
    model: {
      deck: {
        version: 2,
        title: state.title,
        ...(state.description !== undefined
          ? { description: state.description }
          : {}),
        ...(state.plan !== undefined ? { plan: state.plan } : {}),
        reveal: state.reveal,
        sections: state.sections.map((section) => ({
          id: section.id,
          title: section.title,
          ...(section.description !== undefined
            ? { description: section.description }
            : {}),
          ...(section.plan !== undefined ? { plan: section.plan } : {}),
          slides: section.slides.map((slide) => ({
            id: slide.id,
            template: slide.template,
            ...(slide.plan !== undefined ? { plan: slide.plan } : {}),
            data: {},
          })),
        })),
      },
      templates: {},
      assets: {},
    },
    meta: {
      revision: state.revision,
      confirmedCid: "bafy-confirmed",
      dirty: state.dirty,
      readOnly: state.readOnly,
      status: "open",
      target: null,
      pendingDraft: null,
    },
  };
}

function createMockRuntime(
  initial: FrontendDeckState,
  overrides: {
    readonly query?: SlidesEditorRuntime["query"];
    readonly save?: SlidesEditorRuntime["save"];
    readonly close?: SlidesEditorRuntime["close"];
  } = {},
) {
  let active = initial;
  const listeners = new Set<
    (state: OpenSessionViewState<SlidesWorkingModel>) => void
  >();

  const query = vi.fn(
    overrides.query ??
      ((name: string) => {
        if (name === "render_deck") {
          return Promise.resolve(
            toolJson({
              title: active.title,
              revision: active.revision,
              reveal: active.reveal,
              themeCss: active.themeCss,
              templateStyles: active.templateStyles,
              sectionsHtml: active.sectionsHtml,
              slides: active.slides,
            }),
          );
        }
        if (name === "export_html") {
          return Promise.resolve(
            toolJson({
              filename: "demo-deck.html",
              html: "<!doctype html><html></html>",
            }),
          );
        }
        return Promise.reject(new Error(`Unexpected query: ${name}`));
      }),
  );

  const save = vi.fn<SlidesEditorRuntime["save"]>(
    overrides.save ??
      (() =>
        Promise.resolve({
          status: "saved",
          bundleCid: "bafy-saved",
          revision: active.revision,
          uri: null,
        } satisfies OpenSaveResult)),
  );

  const close = vi.fn<SlidesEditorRuntime["close"]>(
    overrides.close ?? (() => Promise.resolve()),
  );

  const runtime: SlidesEditorRuntime = {
    get current() {
      return toSessionViewState(active);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    query,
    save,
    close,
  };

  const pushState = (next: FrontendDeckState) => {
    active = next;
    const viewState = toSessionViewState(next);
    for (const listener of [...listeners]) {
      listener(viewState);
    }
  };

  return { runtime, query, save, close, pushState, listeners };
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

describe(
  "Slides frontend HUD and MCP Apps view runtime",
  { tags: ["unit"] },
  () => {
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

    it("mounts reveal.js, handles HUD controls, exports HTML, syncs remote updates, saves, and closes", async () => {
      const mock = createMockRuntime(makeState(0, "Initial Deck"));
      const { api, spies } = createMockReveal(true);

      const mounted = await mountSlidesApp(document, window, {
        runtime: mock.runtime,
        createReveal: () => api,
      });

      expect(document.getElementById("hud-title")?.textContent).toBe(
        "Initial Deck",
      );
      expect(document.getElementById("hud-slide-count")?.textContent).toBe(
        "2 slides",
      );
      expect(document.getElementById("hud-revision")?.textContent).toBe(
        "rev 0",
      );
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

      // Save (checkpoint)
      document.getElementById("btn-save")!.click();
      await vi.waitFor(() => {
        expect(document.getElementById("hud-status")?.textContent).toContain(
          "bafy-saved",
        );
      });

      // Save (target URI, unchanged, conflict)
      mock.save.mockResolvedValueOnce({
        status: "saved",
        bundleCid: "bafy-uri",
        revision: 1,
        uri: "ipab://swarm/deck",
      });
      document.getElementById("btn-save")!.click();
      await vi.waitFor(() => {
        expect(document.getElementById("hud-status")?.textContent).toContain(
          "Saved to ipab://swarm/deck",
        );
      });

      mock.save.mockResolvedValueOnce({
        status: "unchanged",
        bundleCid: "bafy-uri",
        revision: 1,
        uri: null,
      });
      document.getElementById("btn-save")!.click();
      await vi.waitFor(() => {
        expect(document.getElementById("hud-status")?.textContent).toContain(
          "No changes to save",
        );
      });

      mock.save.mockResolvedValueOnce({
        status: "conflict",
        uri: "ipab://swarm/deck",
        baseCid: "bafy-base",
        localCid: "bafy-local",
        remoteCid: "bafy-remote",
        revision: 1,
      });
      document.getElementById("btn-save")!.click();
      await vi.waitFor(() => {
        expect(document.getElementById("hud-status")?.textContent).toContain(
          "Save conflict on ipab://swarm/deck",
        );
      });

      // Remote state push when revision increments (s1 stays at index 0)
      mock.pushState(makeState(1, "Agent Updated Deck", { dirty: true }));
      await vi.waitFor(() => {
        expect(document.getElementById("hud-title")?.textContent).toBe(
          "Agent Updated Deck",
        );
      });
      expect(document.getElementById("hud-revision")?.textContent).toBe(
        "rev 1 *",
      );
      expect(spies.sync).toHaveBeenCalledTimes(1);
      expect(spies.layout).toHaveBeenCalledTimes(1);
      expect(spies.slide).toHaveBeenCalledWith(0, 0, 0);

      // Status toast auto-hides after 3500ms
      await vi.advanceTimersByTimeAsync(3600);
      expect(document.getElementById("hud-status")?.hidden).toBe(true);

      // Close disables buttons and unsubscribes
      document.getElementById("btn-close")!.click();
      await vi.waitFor(() => {
        expect(document.getElementById("hud-status")?.textContent).toContain(
          "Session closed",
        );
      });
      expect(
        (document.getElementById("btn-close") as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(
        (document.getElementById("btn-save") as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(mock.close).toHaveBeenCalledTimes(1);
      expect(mock.listeners.size).toBe(0);

      mounted.destroy();
    });

    it("handles missing DOM, malformed tool payloads, readOnly mode, sync errors, and destroy cleanup", async () => {
      const emptyMock = createMockRuntime(makeState(0, "Empty"));
      document.body.innerHTML = "";
      await expect(
        mountSlidesApp(document, window, { runtime: emptyMock.runtime }),
      ).rejects.toThrow(/missing/i);

      // Restore DOM and test initial invalid response
      document.documentElement.innerHTML = INDEX_HTML;
      const badStringMock = createMockRuntime(makeState(0), {
        query: () =>
          Promise.resolve({
            content: [{ type: "text", text: JSON.stringify("bad") }],
          }),
      });
      await expect(
        mountSlidesApp(document, window, { runtime: badStringMock.runtime }),
      ).rejects.toThrow(/Invalid render_deck/i);

      // Mount with malformed render_deck object
      const badObjMock = createMockRuntime(makeState(0), {
        query: () => Promise.resolve(toolJson({ title: 123 })),
      });
      await expect(
        mountSlidesApp(document, window, { runtime: badObjMock.runtime }),
      ).rejects.toThrow(/Malformed render_deck/i);

      // Mount with readOnly mode, malformed export response, and failing sync
      let renderCalls = 0;
      const singleSlideState: FrontendDeckState = {
        ...makeState(0, "Single Slide", { readOnly: true }),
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
            slides: [{ id: "only", template: "title-hero", globalIndex: 0 }],
          },
        ],
      };
      const { api, spies } = createMockReveal(false);
      spies.destroy.mockImplementation(() => {
        throw new Error("destroy boom");
      });
      const mock = createMockRuntime(singleSlideState, {
        query: (name: string) => {
          if (name === "render_deck") {
            renderCalls += 1;
            if (renderCalls === 1) {
              return Promise.resolve(
                toolJson({
                  title: singleSlideState.title,
                  revision: 0,
                  reveal: {},
                  themeCss: singleSlideState.themeCss,
                  templateStyles: singleSlideState.templateStyles,
                  sectionsHtml: singleSlideState.sectionsHtml,
                  slides: singleSlideState.slides,
                }),
              );
            }
            return Promise.reject(new Error("Network hiccup"));
          }
          if (name === "export_html") {
            return Promise.resolve(toolJson({ bad: true }));
          }
          return Promise.reject(new Error(`Unexpected: ${name}`));
        },
      });

      const mounted = await mountSlidesApp(document, window, {
        runtime: mock.runtime,
        createReveal: () => api,
      });

      expect(document.getElementById("hud-slide-count")?.textContent).toBe(
        "1 slide",
      );
      expect(
        (document.getElementById("btn-save") as HTMLButtonElement).disabled,
      ).toBe(true);

      // Invalid export_html response
      document.getElementById("btn-export")!.click();
      await vi.waitFor(() => {
        expect(document.getElementById("hud-status")?.textContent).toContain(
          "Invalid export HTML response",
        );
      });

      // Failing remote sync shows error
      mock.pushState({ ...singleSlideState, revision: 1 });
      await vi.waitFor(() => {
        expect(document.getElementById("hud-status")?.textContent).toContain(
          "Network hiccup",
        );
      });

      mounted.destroy();
      mounted.destroy(); // idempotent
      expect(spies.destroy).toHaveBeenCalledTimes(1);
      expect(mock.listeners.size).toBe(0);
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
      const mock = createMockRuntime(xssState);
      const { api, spies, emit } = createMockReveal(true);
      const mounted = await mountSlidesApp(document, window, {
        runtime: mock.runtime,
        createReveal: () => api,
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

    it("handles 0-slide outline mode and live sync transitions (0->N, slideId preservation, deletion fallback, N->0)", async () => {
      const mock = createMockRuntime(makeOutlineState(0, 0));
      const { api, spies, emit } = createMockReveal(true);
      const mounted = await mountSlidesApp(document, window, {
        runtime: mock.runtime,
        createReveal: () => api,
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
      mock.pushState(makeOutlineState(1, 1));
      await vi.waitFor(() => {
        expect(document.getElementById("hud-section")?.textContent).toBe(
          "1 section",
        );
      });
      expect(spies.slide).not.toHaveBeenCalled();

      // Transition 0 -> 2 slides
      mock.pushState(makeState(2, "Populated"));
      await vi.waitFor(() => {
        expect(emptyView.hidden).toBe(true);
      });
      expect(revealRoot.hidden).toBe(false);
      expect(btnOverview.disabled).toBe(false);
      expect(spies.slide).toHaveBeenLastCalledWith(0, 0, 0);

      // Move to s1 (index 0), then reorder slides to [s2, s1] -> preserves s1 at index 1
      emit("slidechanged", { indexh: 0 });
      spies.getIndices.mockReturnValue({ h: 0, v: 0, f: 0 });
      mock.pushState({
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
      });
      await vi.waitFor(() => {
        expect(spies.slide).toHaveBeenLastCalledWith(1, 0, 0);
      });

      // Delete current slide s1 -> falls back to Math.min(1, 0) === 0
      spies.getIndices.mockReturnValue({ h: 1, v: 0, f: 0 });
      mock.pushState({
        ...makeState(4, "Deleted Current"),
        slides: [
          {
            id: "s2",
            template: "bullet-list",
            sectionId: "sec-2",
            sectionTitle: "Section 2",
          },
        ],
      });
      await vi.waitFor(() => {
        expect(spies.slide).toHaveBeenLastCalledWith(0, 0, 0);
      });

      // Transition N -> 0 slides returns to empty outline view without calling slide()
      const callsBeforeEmpty = spies.slide.mock.calls.length;
      mock.pushState(makeOutlineState(5, 2));
      await vi.waitFor(() => {
        expect(document.getElementById("empty-deck-view")?.hidden).toBe(false);
      });
      expect(document.getElementById("reveal-root")?.hidden).toBe(true);
      expect(document.getElementById("hud-section")?.textContent).toBe(
        "2 sections",
      );
      expect(spies.slide).toHaveBeenCalledTimes(callsBeforeEmpty);

      mounted.destroy();
    });
  },
);
