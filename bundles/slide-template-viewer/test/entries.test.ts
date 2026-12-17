// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  bootViewer,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import { runViewer } from "@ipab/viewer-sdk";
import type * as ViewerSdk from "@ipab/viewer-sdk";
import type * as ViewerView from "@ipab/viewer-sdk/view";
import {
  DEFAULT_TEMPLATE_VIEW_STATE,
  type TemplateViewData,
} from "../src/shared/model.js";
import { makeState, makeViewData, NEXT_CID } from "./fixtures.js";

vi.mock("@ipab/viewer-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof ViewerSdk>()),
  runViewer: vi.fn(),
}));
vi.mock("@ipab/viewer-sdk/view", async (importOriginal) => ({
  ...(await importOriginal<typeof ViewerView>()),
  bootViewer: vi.fn(),
}));

const originalExitCode = process.exitCode;
let cleanup: (() => void) | undefined;
afterEach(() => {
  act(() => {
    cleanup?.();
  });
  cleanup = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  process.exitCode = originalExitCode;
});

function makeRuntime(initial = makeState()) {
  let state = initial;
  const listeners = new Set<
    (state: ViewerSessionState<TemplateViewData>) => void
  >();
  const scheduleModelContext = vi
    .fn<ViewerRuntime<TemplateViewData>["scheduleModelContext"]>()
    .mockResolvedValue(undefined);
  const query = vi.fn<ViewerRuntime<TemplateViewData>["query"]>();
  const setViewState = vi
    .fn<ViewerRuntime<TemplateViewData>["setViewState"]>()
    .mockImplementation((next) => {
      state = {
        ...state,
        meta: {
          ...state.meta,
          viewState: next,
          viewStateSeq: (state.meta.viewStateSeq ?? 0) + 1,
        },
      };
      for (const listener of listeners) listener(state);
      return Promise.resolve(state);
    });
  const runtime: ViewerRuntime<TemplateViewData> = {
    get current() {
      return state;
    },
    hostContext: {},
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeHostContext: () => () => {},
    scheduleModelContext,
    setViewState,
    sendMessage: vi.fn(),
    query,
    close: vi.fn(),
    createEmbeddedSessionHostBridge: vi.fn(),
  };
  return {
    runtime,
    scheduleModelContext,
    setViewState,
    query,
    listeners,
    update(next: typeof state) {
      state = next;
      act(() => {
        for (const listener of listeners) listener(next);
      });
    },
  };
}

async function settle(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

async function loadWeb() {
  vi.resetModules();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = '<div id="ipab-viewer"></div>';
  const dispose = vi.fn();
  vi.mocked(bootViewer).mockResolvedValue({ dispose });
  const module = await import("../src/web/main.js");
  await vi.waitFor(() => {
    expect(bootViewer).toHaveBeenCalled();
  });
  return {
    module,
    dispose,
    container: document.getElementById("ipab-viewer")!,
  };
}

describe("SDK entrypoints", { tags: ["mock"] }, () => {
  test("delegates the server lifecycle and surfaces SDK failures", async () => {
    vi.resetModules();
    vi.mocked(runViewer).mockResolvedValue({ status: "aborted" });
    await import("../src/server/main.js");
    expect(runViewer).toHaveBeenCalledWith({
      viewer: expect.objectContaining({
        name: "ipab-slide-template-viewer",
      }) as unknown,
    });

    vi.resetModules();
    const failure = new Error("Missing Bundle CID");
    vi.mocked(runViewer).mockRejectedValue(failure);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../src/server/main.js");
    await vi.waitFor(() => {
      expect(process.exitCode).toBe(1);
    });
    expect(error).toHaveBeenCalledWith(failure);
  });

  test("boots the SDK mount and disposes on pagehide or explicit teardown", async () => {
    const { module, dispose, container } = await loadWeb();
    expect(bootViewer).toHaveBeenCalledWith({
      appInfo: { name: "ipab-slide-template-view", version: "0.0.0" },
      container,
      mount: module.mountTemplateViewer,
    });
    window.dispatchEvent(new Event("pagehide"));
    expect(dispose).toHaveBeenCalledTimes(1);
    const handle = await module.startTemplateViewer();
    handle.dispose();
    window.dispatchEvent(new Event("pagehide"));
    expect(dispose).toHaveBeenCalledTimes(2);
    container.remove();
    await expect(module.startTemplateViewer()).rejects.toThrow(
      "Missing viewer container",
    );
  });

  test.each([new Error("Handshake failed"), "failed"])(
    "reports browser startup failure: %s",
    async (failure) => {
      vi.resetModules();
      document.body.innerHTML = '<div id="ipab-viewer"></div>';
      vi.mocked(bootViewer).mockRejectedValue(failure);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../src/web/main.js");
      await vi.waitFor(() => {
        expect(document.querySelector('[role="alert"]')).not.toBeNull();
      });
      expect(error).toHaveBeenCalledWith(failure);
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        failure instanceof Error ? failure.message : "Viewer startup failed.",
      );
    },
  );
});

describe("temporary preview viewState", { tags: ["mock"] }, () => {
  test("renders Agent data, keeps example unchanged, syncs citations and resets without editing", async () => {
    const { module, container } = await loadWeb();
    const host = makeRuntime();
    const query = host.query.mockResolvedValue({
      content: [],
      structuredContent: { html: "<h1>A much longer heading</h1>" },
    });
    act(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    const data = { heading: "A much longer heading" };
    await settle(() => {
      host.update({
        ...host.runtime.current,
        meta: {
          ...host.runtime.current.meta,
          viewState: { theme: "dark", sourceOpen: true, preview: { data } },
          viewStateSeq: 1,
        },
      });
    });
    expect(query).toHaveBeenCalledExactlyOnceWith("template_preview", { data });
    expect(container.querySelector(".ipab-slide-canvas")?.textContent).toBe(
      data.heading,
    );
    expect(container.textContent).toContain("Temporary preview");
    expect(
      container.querySelector('[data-ipab-target="template/example"]')
        ?.textContent,
    ).toContain("Hello World");
    expect(
      container.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("dark");
    expect(
      container
        .querySelector("details:not(.preview-data)")
        ?.hasAttribute("open"),
    ).toBe(true);
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        citations: {
          seq: 1,
          citations: [{ locator: "template/preview/element/1" }],
          panelOpen: true,
          scroll: false,
        },
      },
    });
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )!.shadowRoot!;
    expect(shadow.querySelector('[data-ref="1"]')?.textContent).toContain(
      data.heading,
    );
    const reset = container.querySelector<HTMLButtonElement>(".preview-reset")!;
    await settle(() => {
      reset.click();
    });
    expect(host.setViewState).toHaveBeenLastCalledWith({
      theme: "dark",
      sourceOpen: true,
      preview: null,
    });
    expect(
      container.querySelector(".ipab-slide-canvas")?.textContent,
    ).toContain("Hello World");
    expect(container.textContent).toContain("Bundle example");
    expect(container.querySelector(".preview-reset")).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    expect(host.runtime.current.meta).toMatchObject({
      revision: 0,
      dirty: false,
    });
  });

  test("does not re-render custom data for theme/source changes and serializes UI patches", async () => {
    const { module, container } = await loadWeb();
    const base = makeState();
    const data = { heading: "Preview" };
    const host = makeRuntime({
      ...base,
      meta: {
        ...base.meta,
        viewState: { ...DEFAULT_TEMPLATE_VIEW_STATE, preview: { data } },
      },
    });
    const query = host.query.mockResolvedValue({
      content: [],
      structuredContent: { html: "<h1>Preview</h1>" },
    });
    await settle(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    await settle(() => {
      container
        .querySelector<HTMLButtonElement>(".theme-toggle button:last-child")!
        .click();
      const source = container.querySelector<HTMLDetailsElement>(
        ".source-section details",
      )!;
      source.open = true;
      source.dispatchEvent(new Event("toggle", { bubbles: true }));
    });
    expect(host.runtime.current.meta.viewState).toEqual({
      theme: "dark",
      sourceOpen: true,
      preview: { data },
    });
    expect(query).toHaveBeenCalledTimes(1);
    await settle(() => {
      container
        .querySelector<HTMLButtonElement>(".theme-toggle button:last-child")!
        .click();
    });
    expect(host.setViewState).toHaveBeenCalledTimes(2);
  });

  test("ignores stale query results across new preview data, Bundle replacement and reset", async () => {
    const { module, container } = await loadWeb();
    const host = makeRuntime();
    const resolvers: ((html: string) => void)[] = [];
    host.query.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push((html) => {
            resolve({ content: [], structuredContent: { html } });
          });
        }),
    );
    act(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    const show = (
      heading: string,
      cid = host.runtime.current.meta.bundle.cid,
    ) => {
      host.update({
        ...host.runtime.current,
        meta: {
          ...host.runtime.current.meta,
          bundle: { ...host.runtime.current.meta.bundle, cid },
          viewState: {
            ...DEFAULT_TEMPLATE_VIEW_STATE,
            preview: { data: { heading } },
          },
        },
      });
    };
    show("First");
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Rendering preview...",
    );
    expect(container.querySelector(".ipab-slide-canvas")).toBeNull();
    show("Second");
    await settle(() => {
      resolvers[1]!("<h1>Second</h1>");
    });
    await settle(() => {
      resolvers[0]!("<h1>Stale First</h1>");
    });
    expect(container.querySelector(".ipab-slide-canvas")?.textContent).toBe(
      "Second",
    );
    show("Second", NEXT_CID);
    expect(container.querySelector(".ipab-slide-canvas")).toBeNull();
    await settle(() => {
      container.querySelector<HTMLButtonElement>(".preview-reset")!.click();
    });
    await settle(() => {
      resolvers[2]!("<h1>Stale Bundle</h1>");
    });
    expect(
      container.querySelector(".ipab-slide-canvas")?.textContent,
    ).toContain("Hello World");
  });

  test("waits for preview DOM before Agent focus and reveals Preview Data without changing sourceOpen", async () => {
    const { module, container } = await loadWeb();
    const host = makeRuntime();
    let finish!: (
      value: Awaited<ReturnType<ViewerRuntime<TemplateViewData>["query"]>>,
    ) => void;
    host.query.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    act(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        viewState: {
          ...DEFAULT_TEMPLATE_VIEW_STATE,
          preview: { data: { heading: "Focused" } },
        },
        citations: {
          seq: 1,
          citations: [{ locator: "template/preview/element/1" }],
          panelOpen: true,
          focus: 1,
        },
      },
    });
    expect(container.querySelector(".ipab-slide-canvas")).toBeNull();
    await settle(() => {
      finish({ content: [], structuredContent: { html: "<h1>Focused</h1>" } });
    });
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )!.shadowRoot!;
    expect(
      shadow.querySelector('[data-ref="1"][data-focused="true"]'),
    ).not.toBeNull();
    expect(container.querySelector("h1[data-ipab-target]")?.textContent).toBe(
      "Focused",
    );
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        citations: {
          seq: 2,
          citations: [{ locator: "template/preview/data" }],
          focus: 1,
        },
      },
    });
    expect(
      container.querySelector<HTMLDetailsElement>(".preview-data")!.open,
    ).toBe(true);
    expect(host.runtime.current.meta.viewState).toMatchObject({
      sourceOpen: false,
    });
  });

  test.each(["reject", "dispose"])(
    "ignores stale rendering after %s",
    async (mode) => {
      const { module, container } = await loadWeb();
      const host = makeRuntime();
      let reject!: (error: unknown) => void;
      host.query.mockImplementation(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail;
          }),
      );
      act(() => {
        cleanup = module.mountTemplateViewer(container, host.runtime);
      });
      host.update({
        ...host.runtime.current,
        meta: {
          ...host.runtime.current.meta,
          viewState: {
            ...DEFAULT_TEMPLATE_VIEW_STATE,
            preview: { data: null },
          },
        },
      });
      if (mode === "dispose") {
        act(() => {
          cleanup!();
        });
        cleanup = undefined;
      } else {
        await settle(() => {
          container.querySelector<HTMLButtonElement>(".preview-reset")!.click();
        });
      }
      await settle(() => {
        reject("Late rendering failure");
      });
      expect(document.querySelector('[role="alert"]')).toBeNull();
    },
  );

  test.each([
    {
      content: [{ type: "text" as const, text: "Invalid slide data" }],
      isError: true,
    },
    { content: [], structuredContent: { invalid: "No HTML" } },
  ])(
    "shows explicit preview errors instead of a success-shaped fallback: %j",
    async (result) => {
      const { module, container } = await loadWeb();
      const host = makeRuntime();
      host.query.mockResolvedValue(result);
      act(() => {
        cleanup = module.mountTemplateViewer(container, host.runtime);
      });
      await settle(() => {
        host.update({
          ...host.runtime.current,
          meta: {
            ...host.runtime.current.meta,
            viewState: {
              ...DEFAULT_TEMPLATE_VIEW_STATE,
              preview: { data: {} },
            },
          },
        });
      });
      expect(
        container.querySelector(".preview-error")?.textContent,
      ).toBeTruthy();
      expect(container.querySelector(".ipab-slide-canvas")).toBeNull();
      expect(container.querySelector(".preview-reset")).not.toBeNull();
    },
  );

  test("surfaces viewState write errors and preserves authoritative presentation", async () => {
    const { module, container } = await loadWeb();
    const host = makeRuntime();
    host.setViewState.mockRejectedValueOnce(
      new Error("Host refused view state"),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    act(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    await settle(() => {
      container
        .querySelector<HTMLButtonElement>(".theme-toggle button:last-child")!
        .click();
    });
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Host refused view state",
    );
    expect(error).toHaveBeenCalled();
    expect(
      container.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("light");
    await settle(() => {
      container
        .querySelector<HTMLButtonElement>(".theme-toggle button:last-child")!
        .click();
    });
    expect(
      container.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("dark");
  });
});

describe("DOM selection integration", { tags: ["mock"] }, () => {
  test.each(["template/source", "template/preview/data"])(
    "hides collapsed content overlays for %s but preserves its citation and Locate",
    async (locator) => {
      const { module, container } = await loadWeb();
      const initial = makeState();
      const host = makeRuntime({
        ...initial,
        meta: {
          ...initial.meta,
          viewState: {
            ...DEFAULT_TEMPLATE_VIEW_STATE,
            preview: { data: { heading: "Preview" } },
          },
          citations: {
            seq: 1,
            citations: [{ locator, ref: 3 }],
            panelOpen: true,
            focus: 3,
          },
        },
      });
      host.query.mockResolvedValue({
        content: [],
        structuredContent: { html: "<h1>Preview</h1>" },
      });
      // Closed native details can retain non-zero bounds for hidden descendants.
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
        new DOMRect(10, 20, 400, 200),
      );
      await settle(() => {
        cleanup = module.mountTemplateViewer(container, host.runtime);
      });
      const shadow = document.querySelector(
        "[data-ipab-selection-host]",
      )!.shadowRoot!;
      const details = container.querySelector<HTMLDetailsElement>(
        locator === "template/source"
          ? ".source-section details"
          : ".preview-data",
      )!;
      expect(details.open).toBe(true);
      expect(shadow.querySelector(".box-selected")).not.toBeNull();

      await settle(() => {
        details.open = false;
        details.dispatchEvent(new Event("toggle"));
      });
      expect(shadow.querySelector(".box-selected")).toBeNull();
      expect(shadow.querySelector(".box-pulse")).toBeNull();
      expect(shadow.querySelector('[data-ref="3"]')).not.toBeNull();

      await settle(() => {
        shadow
          .querySelector<HTMLButtonElement>(
            '[data-ref="3"] [data-action="focus"]',
          )!
          .click();
      });
      expect(details.open).toBe(true);
      expect(shadow.querySelector(".box-selected")).not.toBeNull();
    },
  );

  test("picks annotated targets, sends numbered context and applies Agent regions/panel/focus", async () => {
    const { module, container } = await loadWeb();
    const host = makeRuntime();
    const scrollIntoView = vi.fn();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      x: 10,
      y: 20,
      top: 20,
      left: 10,
      right: 410,
      bottom: 220,
      width: 400,
      height: 200,
      toJSON: () => ({}),
    });
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    act(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )!.shadowRoot!;
    expect(shadow.querySelector("style")!.textContent).toContain("z-index: 20");
    expect(shadow.querySelector("style")!.textContent).toContain("z-index: 30");
    shadow
      .querySelector<HTMLButtonElement>('[data-action="toggle-panel"]')!
      .click();
    const heading = container.querySelector("h1[data-ipab-target]")!;
    heading.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => {
      expect(host.scheduleModelContext).toHaveBeenCalledWith(
        expect.objectContaining({
          structuredContent: expect.objectContaining({
            citations: [
              expect.objectContaining({
                ref: 1,
                locator: "template/preview/element/1",
              }) as unknown,
            ],
          }) as unknown,
        }),
        undefined,
      );
    });
    expect(shadow.querySelector('[data-ref="1"]')).not.toBeNull();
    const region = { x: 0.1, y: 0.2, width: 0.5, height: 0.3 };
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        citations: {
          seq: 1,
          citations: [{ locator: "template/preview/canvas", ref: 2, region }],
          panelOpen: true,
          picking: false,
          focus: 2,
        },
      },
    });
    expect(
      shadow.querySelector('[data-ref="2"]')?.getAttribute("data-focused"),
    ).toBe("true");
    const highlight = shadow.querySelector<HTMLElement>(".box-selected");
    expect(highlight?.style.left).toBe("50px");
    expect(highlight?.style.top).toBe("60px");
    expect(highlight?.style.width).toBe("200px");
    expect(highlight?.style.height).toBe("60px");
    expect(scrollIntoView).toHaveBeenCalled();

    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        citations: {
          seq: 2,
          citations: [{ locator: "template/source", ref: 7 }],
          focus: 7,
          panelOpen: true,
          picking: true,
        },
      },
    });
    expect(container.querySelector("details")!.open).toBe(true);
    await act(async () => {
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(
        shadow.querySelector('[data-ref="7"]')?.getAttribute("data-focused"),
      ).toBe("true");
    });
    expect(
      shadow
        .querySelector('[data-action="pick"]')!
        .getAttribute("aria-pressed"),
    ).toBe("true");
    container.querySelector("details")!.open = false;
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        citations: { seq: 3, focus: 7, scroll: false },
      },
    });
    expect(container.querySelector("details")!.open).toBe(true);
    container.querySelector("details")!.open = false;
    shadow
      .querySelector<HTMLButtonElement>('[data-ref="7"] [data-action="focus"]')!
      .click();
    expect(container.querySelector("details")!.open).toBe(true);

    // Bidirectional viewState synchronization
    act(() => {
      container
        .querySelector<HTMLButtonElement>(".theme-toggle button:last-child")!
        .click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(host.setViewState).toHaveBeenCalledWith({
      theme: "dark",
      sourceOpen: true,
      preview: null,
    });
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        viewState: { theme: "light", sourceOpen: true, preview: null },
        viewStateSeq: 99,
      },
    });
    expect(
      container.querySelector(".slide-stage")!.getAttribute("data-theme"),
    ).toBe("light");
    expect(container.querySelector("details")!.open).toBe(true);
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        citations: { seq: 4, citations: [], panelOpen: false, picking: false },
      },
    });
    expect(shadow.querySelector('[data-ref="7"]')).toBeNull();
    const callsBefore = scrollIntoView.mock.calls.length;
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        citations: {
          seq: 5,
          citations: [
            {
              locator: "template/preview/canvas",
              region: { x: 12, y: 8, width: 100, height: 40, unit: "px" },
            },
          ],
          panelOpen: true,
          scroll: false,
        },
      },
    });
    const pixelHighlight = shadow.querySelector<HTMLElement>(".box-selected")!;
    expect(pixelHighlight.style.left).toBe("22px");
    expect(pixelHighlight.style.top).toBe("28px");
    expect(pixelHighlight.style.width).toBe("100px");
    expect(pixelHighlight.style.height).toBe("40px");
    expect(scrollIntoView).toHaveBeenCalledTimes(callsBefore);
    act(() => {
      cleanup!();
    });
    cleanup = undefined;
    expect(host.listeners.size).toBe(0);
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
    expect(container.childElementCount).toBe(0);
  });

  test("expands initial source citations and synchronizes labels, theme, model and Bundle changes", async () => {
    const { module, container } = await loadWeb();
    const base = makeState();
    const state = {
      ...base,
      meta: {
        ...base.meta,
        citations: {
          seq: 1,
          citations: [{ locator: "template/source" }],
          focus: 1,
        },
      },
    };
    const host = makeRuntime(state);
    await settle(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    const shadow = document.querySelector(
      "[data-ipab-selection-host]",
    )!.shadowRoot!;
    expect(container.querySelector("details")!.open).toBe(true);
    await settle(() => {
      const details = container.querySelector("details")!;
      details.open = false;
      details.dispatchEvent(new Event("toggle"));
    });
    host.update({
      ...host.runtime.current,
      meta: { ...host.runtime.current.meta, revision: 1 },
    });
    expect(container.querySelector("details")!.open).toBe(false);
    await settle(() => {
      host.update({
        ...host.runtime.current,
        meta: {
          ...host.runtime.current.meta,
          citations: {
            seq: 2,
            focus: "template/source",
          },
        },
      });
    });
    expect(container.querySelector("details")!.open).toBe(true);
    host.update({
      ...state,
      meta: {
        ...state.meta,
        citations: {
          seq: 3,
          citations: [{ locator: "template/preview/element/1", ref: 2 }],
        },
      },
    });
    const buttons = container.querySelectorAll("button");
    await settle(() => {
      buttons[1]!.click();
    });
    expect(shadow.querySelector('[data-ref="2"]')).not.toBeNull();
    host.update({
      model: makeViewData({ exampleHtml: "<h1>Updated Heading</h1>" }),
      meta: { ...state.meta, revision: 1, citations: null },
    });
    expect(shadow.querySelector('[data-ref="2"]')!.textContent).toContain(
      "Updated Heading",
    );
    host.update({
      ...host.runtime.current,
      meta: {
        ...host.runtime.current.meta,
        revision: 2,
        confirmedCid: NEXT_CID,
        bundle: { ...state.meta.bundle, cid: NEXT_CID },
      },
    });
    expect(shadow.querySelector("[data-ref]")).toBeNull();
    expect(container.textContent).toContain(`Confirmed CID: ${NEXT_CID}`);
    expect(container.textContent).toContain("Revision: 2");
  });

  test("reports live render failures and cleans up failed initial mounts", async () => {
    const { module, container } = await loadWeb();
    const state = makeState();
    const host = makeRuntime(state);
    act(() => {
      cleanup = module.mountTemplateViewer(container, host.runtime);
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const readMeta = vi
      .fn(() => state.meta)
      .mockImplementationOnce(() => {
        throw new Error("Unreadable session state");
      });
    const invalid = {
      ...state,
      get meta() {
        return readMeta();
      },
    };
    host.update(invalid);
    expect(error).toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    act(() => {
      cleanup!();
    });
    cleanup = undefined;
    expect(() =>
      module.mountTemplateViewer(container, {
        ...host.runtime,
        get current(): never {
          throw new Error("Unreadable initial state");
        },
      }),
    ).toThrow("Unreadable initial state");
    expect(host.listeners.size).toBe(0);
  });
});
