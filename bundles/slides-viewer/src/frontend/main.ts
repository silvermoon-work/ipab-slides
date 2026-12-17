import {
  bootViewer,
  mountViewerSelection,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import Reveal, { type RevealApi, type RevealConfig } from "reveal.js";
import type { SlidesWorkingModel } from "../model.js";
import {
  projectionPageSchema,
  renderDeckOutputSchema,
  slidesViewStateSchema,
  type DeckView,
  type SlidesViewState,
} from "../view-state.js";
import "reveal.js/reveal.css";
import "./style.css";

type SlidesState = ViewerSessionState<SlidesWorkingModel>;

function requireElement(document: Document, id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing slides element: ${id}`);
  return element;
}

function revealConfig(view: DeckView): RevealConfig {
  const config = view.reveal;
  return {
    embedded: true,
    // Keep paginated slide anchors stable even in narrow MCP panels.
    scrollActivationWidth: 0,
    hash: false,
    controls: config.controls ?? true,
    progress: config.progress ?? true,
    slideNumber: config.slideNumber ?? true,
    center: config.center ?? false,
    width: config.width ?? 1280,
    height: config.height ?? 720,
    transition: config.transition ?? "fade",
  };
}

function target(
  element: Element,
  locator: string,
  kind: string,
  label: string,
): void {
  element.setAttribute("data-ipab-target", locator);
  element.setAttribute("data-ipab-label", label.slice(0, 100));
  element.setAttribute("data-ipab-kind", kind);
  element.setAttribute(
    "data-ipab-excerpt",
    (element.textContent.trim() || label).slice(0, 240),
  );
}

export function annotateSlides(container: HTMLElement): void {
  for (const section of container.querySelectorAll<HTMLElement>(
    ":scope > section[data-slide-id]",
  )) {
    const id = section.dataset.slideId!;
    const locator = `slide:${id}`;
    target(section, locator, "slide", id);
    const canvas = section.querySelector(".ipab-slide-canvas");
    if (canvas) {
      target(canvas, `${locator}/canvas`, "canvas", `${id} canvas`);
      section.setAttribute(
        "data-ipab-excerpt",
        (canvas.textContent.trim() || id).slice(0, 240),
      );
    }
    const counts = new Map<string, number>();
    for (const element of section.querySelectorAll(
      "h1, h2, h3, h4, p, li, blockquote, pre, table, img, svg, article, figure, ul, ol, div:not(.ipab-slide-canvas)",
    )) {
      if (element.closest("aside.notes")) continue;
      const kind = /^H[1-4]$/.test(element.tagName)
        ? "title"
        : ["IMG", "svg"].includes(element.tagName)
          ? "image"
          : ["P", "LI"].includes(element.tagName)
            ? "content"
            : "block";
      const index = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, index);
      target(
        element,
        `${locator}/${kind}:${index}`,
        kind,
        element.getAttribute("alt") ||
          element.textContent.trim() ||
          `${id} ${kind} ${index}`,
      );
    }
  }
}

function resolveSlideIndexForLocator(
  locator: string,
  targetSlides: ReadonlyMap<string, number>,
  view: DeckView | undefined,
): number {
  if (!view?.slides.length) return -1;
  const match = /^slide:([^/]+)(?:\/|$)/.exec(locator);
  if (match) {
    const byId = view.slides.findIndex((slide) => slide.id === match[1]);
    if (byId >= 0) return byId;
  }
  return targetSlides.get(locator) ?? -1;
}

export function mountSlidesView(
  container: HTMLElement,
  runtime: ViewerRuntime<SlidesWorkingModel>,
  options: { readonly createReveal?: (root: HTMLElement) => RevealApi } = {},
): () => void {
  const document = container.ownerDocument;
  const root = requireElement(document, "reveal-root");
  const slides = requireElement(document, "slides-container");
  const title = requireElement(document, "hud-title");
  const meta = requireElement(document, "session-state");
  const current = requireElement(document, "current-slide");
  const status = requireElement(document, "hud-status");
  const hud = container.querySelector<HTMLElement>(".slides-hud");
  if (!hud) throw new Error("Missing slides HUD");
  const hudContent = requireElement(document, "hud-content");
  const hudButton = requireElement(document, "btn-hud");
  const notes = requireElement(document, "notes");
  const notesPanel = requireElement(document, "notes-panel");
  const notesButton = requireElement(document, "btn-notes");
  const empty = requireElement(document, "empty-deck-view");
  const overview = requireElement(document, "btn-overview");
  const reveal = options.createReveal?.(root) ?? new Reveal(root, {});
  const selectionHost = document.createElement("div");
  container.append(selectionHost);
  let latest = runtime.current;
  let selectionState: SlidesState | undefined;
  const selectionListeners = new Set<(state: unknown) => void>();
  let view: DeckView | undefined;
  let activeIndex = 0;
  let activeId: string | undefined;
  let initialized = false;
  let stopped = false;
  const isStopped = () => stopped;
  let renderedKey = "";
  let renderedBundleCid: string | undefined;
  let requestedKey = "";
  let lastViewStateSeq = -1;
  let lastSyncedViewState: SlidesViewState | undefined;
  const targetSlides = new Map<string, number>();

  const syncOverviewVisibility = () => {
    if (!reveal.isOverview()) return;
    // Reveal keeps hidden/aria-hidden on noncurrent thumbnails in Overview;
    // clear them while Overview is active so viewer-sdk renders all overlays.
    for (const section of slides.querySelectorAll<HTMLElement>(
      ":scope > section[data-slide-id]",
    )) {
      section.removeAttribute("hidden");
      section.removeAttribute("aria-hidden");
    }
  };
  const isSameViewState = (
    a: SlidesViewState | undefined,
    b: SlidesViewState,
  ) =>
    a !== undefined && a.slideIndex === b.slideIndex && a.slideId === b.slideId;
  const reportViewState = (next: SlidesViewState) => {
    if (isStopped() || isSameViewState(lastSyncedViewState, next)) return;
    lastSyncedViewState = next;
    void runtime.setViewState(next).catch(() => {});
  };
  const syncNavigation = (report = true) => {
    const slide = view?.slides[activeIndex];
    activeId = slide?.id;
    current.textContent = slide
      ? `${activeIndex + 1} / ${view!.slides.length} · ${slide.sectionTitle}`
      : "0 slides";
    notes.textContent = slide?.notes || "No speaker notes.";
    if (report && view) {
      reportViewState({
        slideIndex: view.slides.length > 0 ? activeIndex : 0,
        slideId: slide?.id ?? null,
      });
    }
    syncOverviewVisibility();
    selection.syncDom();
  };
  const navigate = (index: number, report = true) => {
    if (!view?.slides.length) return;
    activeIndex = Math.max(0, Math.min(index, view.slides.length - 1));
    reveal.slide(activeIndex, 0, 0);
    syncNavigation(report);
  };
  const selection = mountViewerSelection(
    {
      get current() {
        return (
          selectionState ?? {
            meta: {
              revision: latest.meta.revision,
              bundle: latest.meta.bundle,
            },
          }
        );
      },
      get hostContext() {
        return runtime.hostContext;
      },
      subscribe(listener) {
        selectionListeners.add(listener);
        return () => {
          selectionListeners.delete(listener);
        };
      },
      subscribeHostContext: (listener) =>
        runtime.subscribeHostContext(listener),
      scheduleModelContext: (params, config) =>
        runtime.scheduleModelContext(params, config),
    },
    {
      strategy: {
        type: "dom",
        root: slides,
        onFocusTarget(locator) {
          const index = resolveSlideIndexForLocator(
            locator,
            targetSlides,
            view,
          );
          if (index >= 0) {
            navigate(index);
          }
        },
        isTargetValid(locator) {
          if (!view) return true;
          return targetSlides.has(locator);
        },
        isTargetVisible(_locator, element) {
          if (reveal.isOverview()) return true;
          return (
            activeId !== undefined &&
            element.closest<HTMLElement>("section[data-slide-id]")?.dataset
              .slideId === activeId
          );
        },
      },
      document,
      host: selectionHost,
      // HUD is at 40 and status messages at 45.
      zIndex: { overlay: 50, dock: 60 },
    },
  );

  const showError = (error: unknown) => {
    status.textContent =
      error instanceof Error ? error.message : "Slides operation failed";
    status.hidden = false;
  };
  const readProjection = async (
    name: string,
    revision: number,
  ): Promise<unknown> => {
    const parts: string[] = [];
    let offset = 0;
    let resultId: string | undefined;
    for (;;) {
      const result = await runtime.query(name, {
        revision,
        offset,
        ...(resultId !== undefined ? { resultId } : {}),
      });
      if (isStopped()) throw new Error("Slides view disposed");
      if (result.isError) throw new Error(JSON.stringify(result.content));
      const page = projectionPageSchema.parse(result.structuredContent);
      if (
        page.revision !== revision ||
        (resultId !== undefined && resultId !== page.resultId) ||
        (page.nextOffset !== null &&
          page.nextOffset !== offset + page.json.length)
      ) {
        throw new Error("Invalid deck projection continuation");
      }
      parts.push(page.json);
      if (page.nextOffset === null)
        return JSON.parse(parts.join("")) as unknown;
      offset = page.nextOffset;
      resultId = page.resultId;
    }
  };
  const applyRemoteViewState = (state: SlidesState) => {
    const seq = state.meta.viewStateSeq ?? 0;
    if (state.meta.viewState === undefined || seq <= lastViewStateSeq) return;
    lastViewStateSeq = seq;
    const parsed = slidesViewStateSchema.safeParse(state.meta.viewState);
    if (!parsed.success || !view?.slides.length) return;
    const target = parsed.data;
    const byId =
      target.slideId !== null
        ? view.slides.findIndex((slide) => slide.id === target.slideId)
        : -1;
    const targetIndex =
      byId >= 0
        ? byId
        : Math.max(0, Math.min(target.slideIndex, view.slides.length - 1));
    const resolvedSlide = view.slides[targetIndex];
    lastSyncedViewState = {
      slideIndex: targetIndex,
      slideId: resolvedSlide?.id ?? null,
    };
    if (targetIndex !== activeIndex) {
      navigate(targetIndex, false);
    }
  };
  const syncSelection = (state: SlidesState) => {
    applyRemoteViewState(state);
    // Deliver state only after the new DOM exists, so revision pruning sees live targets.
    if (
      selectionState &&
      selectionState.meta.bundle.cid !== state.meta.bundle.cid
    ) {
      selectionState = { ...state, meta: { ...state.meta, citations: null } };
      for (const listener of selectionListeners) listener(selectionState);
    }
    selectionState = state;
    for (const listener of selectionListeners) listener(state);
    selection.syncDom();
  };
  const updateMeta = (state: SlidesState) => {
    title.textContent = state.model.deck.title;
    document.title = state.model.deck.title;
    meta.textContent = `revision ${state.meta.revision} · dirty ${String(state.meta.dirty)} · confirmedCid ${state.meta.confirmedCid} · ${state.meta.status}`;
    meta.title = meta.textContent;
  };
  const update = async (state: SlidesState) => {
    if (isStopped()) return;
    const key = `${state.meta.bundle.cid}:${state.meta.revision}`;
    if (key === renderedKey) {
      syncSelection(state);
      return;
    }
    if (key === requestedKey) return;
    requestedKey = key;
    try {
      const result = await readProjection("render_deck", state.meta.revision);
      if (stopped || requestedKey !== key) return;
      if (`${latest.meta.bundle.cid}:${latest.meta.revision}` !== key) return;
      const next = renderDeckOutputSchema.parse(result);
      if (next.revision !== state.meta.revision)
        throw new Error("Deck snapshot changed while rendering");
      const previousIndex = activeIndex;
      const sameBundle = renderedBundleCid === state.meta.bundle.cid;
      const matchedIndex = sameBundle
        ? next.slides.findIndex((slide) => slide.id === activeId)
        : -1;
      view = next;
      slides.innerHTML = next.sectionsHtml;
      annotateSlides(slides);
      targetSlides.clear();
      for (const [index, section] of slides
        .querySelectorAll<HTMLElement>(":scope > section[data-slide-id]")
        .entries()) {
        for (const element of [
          section,
          ...section.querySelectorAll<HTMLElement>("[data-ipab-target]"),
        ]) {
          targetSlides.set(element.dataset.ipabTarget!, index);
        }
      }
      for (const [id, css] of [
        ["ipab-theme-css", next.themeCss],
        [
          "ipab-template-css",
          next.templateStyles.map((item) => item.css).join("\n"),
        ],
      ] as const) {
        let style = document.getElementById(id);
        if (!style) {
          style = document.createElement("style");
          style.id = id;
          document.head.append(style);
        }
        style.textContent = css;
      }
      root.hidden = next.slides.length === 0;
      empty.hidden = !root.hidden;
      empty.textContent = `${next.title}: ${latest.model.deck.sections.length} sections, 0 slides.`;
      overview.toggleAttribute("disabled", root.hidden);
      if (!initialized) {
        await reveal.initialize(revealConfig(next));
        if (isStopped()) return;
        initialized = true;
      } else {
        reveal.configure(revealConfig(next));
        reveal.sync();
      }
      if (`${latest.meta.bundle.cid}:${latest.meta.revision}` !== key) return;
      if (!sameBundle) {
        lastViewStateSeq = -1;
        lastSyncedViewState = undefined;
      }
      activeIndex = Math.max(
        0,
        Math.min(
          matchedIndex >= 0 ? matchedIndex : sameBundle ? previousIndex : 0,
          next.slides.length - 1,
        ),
      );
      if (next.slides.length > 0) {
        reveal.layout();
        navigate(activeIndex, false);
      } else syncNavigation(false);
      renderedKey = key;
      renderedBundleCid = state.meta.bundle.cid;
      status.hidden = true;
      syncSelection(latest);
    } catch (error) {
      if (
        !stopped &&
        requestedKey === key &&
        `${latest.meta.bundle.cid}:${latest.meta.revision}` === key
      ) {
        requestedKey = "";
        showError(error);
      }
    }
  };
  const onSlideChanged = () => {
    activeIndex = reveal.getIndices().h;
    syncNavigation();
  };
  const onLayout = () => {
    syncOverviewVisibility();
    selection.syncDom();
  };
  reveal.on("slidechanged", onSlideChanged);
  reveal.on("slidetransitionend", onLayout);
  reveal.on("resize", onLayout);
  const layout = () => {
    reveal.layout();
    selection.syncDom();
  };
  const toggleNotes = () => {
    notesPanel.hidden = !notesPanel.hidden;
    notesButton.setAttribute("aria-expanded", String(!notesPanel.hidden));
    layout();
  };
  const toggleHud = () => {
    hudContent.hidden = !hudContent.hidden;
    hud.classList.toggle("is-collapsed", hudContent.hidden);
    hudButton.textContent = hudContent.hidden ? "HUD" : "Hide";
    hudButton.setAttribute("aria-expanded", String(!hudContent.hidden));
    hudButton.setAttribute(
      "aria-label",
      hudContent.hidden ? "Expand HUD" : "Collapse HUD",
    );
    layout();
  };
  const syncOverview = () => {
    overview.setAttribute("aria-pressed", String(reveal.isOverview()));
    syncOverviewVisibility();
    layout();
  };
  const toggleOverview = () => {
    if (view?.slides.length) reveal.toggleOverview();
  };
  reveal.on("overviewshown", syncOverview);
  reveal.on("overviewhidden", syncOverview);
  notesButton.addEventListener("click", toggleNotes);
  hudButton.addEventListener("click", toggleHud);
  overview.addEventListener("click", toggleOverview);
  let updates = Promise.resolve();
  const scheduleUpdate = (state: SlidesState) => {
    latest = state;
    updateMeta(state);
    updates = updates.then(() => update(latest));
  };
  const unsubscribe = runtime.subscribe(scheduleUpdate);
  scheduleUpdate(latest);
  return () => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
    selection.dispose();
    reveal.off("slidechanged", onSlideChanged);
    reveal.off("slidetransitionend", onLayout);
    reveal.off("resize", onLayout);
    reveal.off("overviewshown", syncOverview);
    reveal.off("overviewhidden", syncOverview);
    reveal.destroy();
    targetSlides.clear();
    notesButton.removeEventListener("click", toggleNotes);
    hudButton.removeEventListener("click", toggleHud);
    overview.removeEventListener("click", toggleOverview);
  };
}

export async function startSlidesViewer(document: Document, window: Window) {
  const container = requireElement(document, "slides-viewer");
  return bootViewer<SlidesWorkingModel, HTMLElement>({
    appInfo: { name: "ipab-slides-viewer", version: "0.0.0" },
    container,
    document,
    window,
    mount: mountSlidesView,
  });
}

if (
  typeof document !== "undefined" &&
  document.getElementById("slides-viewer")
) {
  void startSlidesViewer(document, window).catch((error: unknown) => {
    const status = requireElement(document, "hud-status");
    status.textContent =
      error instanceof Error ? error.message : "Failed to start slides viewer";
    status.hidden = false;
  });
}
