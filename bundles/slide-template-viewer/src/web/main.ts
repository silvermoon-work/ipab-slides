import { createElement, createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import {
  bootViewer,
  mountViewerSelection,
  type ViewerRuntime,
  type ViewerSelectionController,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import {
  DEFAULT_TEMPLATE_VIEW_STATE,
  templateViewStateSchema,
  type PreviewRenderState,
  type TemplateViewData,
  type TemplateViewState,
} from "../shared/model.js";
import { TemplateViewer, type PreviewDataHandle } from "../shared/viewer.js";
import "reveal.js/reveal.css";
import "./style.css";

export function mountTemplateViewer(
  container: HTMLElement,
  runtime: ViewerRuntime<TemplateViewData>,
): () => void {
  const root = createRoot(container);
  const previewDataRef = createRef<PreviewDataHandle>();
  let selection: ViewerSelectionController | undefined;
  let disposed = false;
  let previewKey = "";
  let preview: PreviewRenderState = { status: "loading" };
  let pendingPreview = Promise.resolve();
  const syncDom = () => {
    // Let the SDK assign citation refs before pruning or relabeling selections.
    queueMicrotask(() => {
      selection?.syncDom();
    });
  };
  let viewStateQueue = Promise.resolve();
  const updateViewState = (patch: Partial<TemplateViewState>) => {
    const task = viewStateQueue.then(async () => {
      const current = templateViewStateSchema.parse(
        runtime.current.meta.viewState ?? DEFAULT_TEMPLATE_VIEW_STATE,
      );
      const next = { ...current, ...patch };
      if (JSON.stringify(current) !== JSON.stringify(next))
        await runtime.setViewState(next);
    });
    viewStateQueue = task.catch(reportViewerError);
    return task;
  };
  const onViewStateChange = (patch: Partial<TemplateViewState>) => {
    void updateViewState(patch);
  };
  const onRenderPreview = async (
    data: NonNullable<TemplateViewState["preview"]>["data"],
  ) => {
    const result = await runtime.query("template_preview", { data });
    if (result.isError) throw new Error(JSON.stringify(result.content));
    return z.object({ html: z.string() }).parse(result.structuredContent).html;
  };

  const render = (state: ViewerSessionState<TemplateViewData>) => {
    const viewState = templateViewStateSchema.parse(
      state.meta.viewState ?? DEFAULT_TEMPLATE_VIEW_STATE,
    );
    const key = JSON.stringify([state.meta.bundle.cid, viewState.preview]);
    if (key !== previewKey) {
      previewKey = key;
      preview = { status: "loading" };
      if (viewState.preview !== null) {
        const complete = (result: PreviewRenderState) => {
          if (disposed || key !== previewKey) return;
          preview = result;
          try {
            render(runtime.current);
          } catch (error) {
            reportViewerError(error);
          }
        };
        pendingPreview = onRenderPreview(viewState.preview.data).then(
          (html) => {
            complete({ status: "ready", html });
          },
          (error: unknown) => {
            complete({
              status: "error",
              message: error instanceof Error ? error.message : String(error),
            });
          },
        );
      } else {
        pendingPreview = Promise.resolve();
      }
    }
    flushSync(() => {
      root.render(
        createElement(TemplateViewer, {
          state,
          onDomChange: syncDom,
          onViewStateChange,
          preview,
          previewDataRef,
        }),
      );
    });
  };

  let unsubscribe: (() => void) | undefined;
  try {
    render(runtime.current);
    // Commit updated targets before the selection subscriber applies Agent focus.
    unsubscribe = runtime.subscribe((state) => {
      try {
        render(state);
      } catch (error) {
        reportViewerError(error);
      }
    });
    selection = mountViewerSelection(runtime, {
      strategy: {
        type: "dom",
        root: container,
        onFocusTarget(locator) {
          const findTarget = () =>
            Array.from(container.querySelectorAll("[data-ipab-target]")).find(
              (item) => item.getAttribute("data-ipab-target") === locator,
            );
          const reveal = () => {
            if (disposed) return;
            if (locator === "template/source") {
              const details = container.querySelector<HTMLDetailsElement>(
                ".source-section details",
              )!;
              details.open = true;
              return updateViewState({ sourceOpen: true }).then(() => {
                selection?.syncDom();
              });
            }
            if (locator === "template/preview/data") {
              flushSync(() => {
                previewDataRef.current?.reveal();
              });
              selection?.syncDom();
            }
            return undefined;
          };
          if (
            locator.startsWith("template/preview/") &&
            locator !== "template/preview/data" &&
            !findTarget()
          ) {
            return pendingPreview.then(reveal);
          }
          return reveal();
        },
      },
      zIndex: { overlay: 20, dock: 30 },
    });
    selection.syncDom();
  } catch (error) {
    disposed = true;
    unsubscribe?.();
    root.unmount();
    throw error;
  }
  return () => {
    disposed = true;
    unsubscribe();
    selection.dispose();
    root.unmount();
  };
}

export async function startTemplateViewer(): Promise<{ dispose(): void }> {
  const container = document.getElementById("ipab-viewer");
  if (!container) throw new Error("Missing viewer container");
  const viewer = await bootViewer<TemplateViewData, HTMLElement>({
    appInfo: { name: "ipab-slide-template-view", version: "0.0.0" },
    container,
    mount: mountTemplateViewer,
  });
  const dispose = () => {
    window.removeEventListener("pagehide", dispose);
    viewer.dispose();
  };
  window.addEventListener("pagehide", dispose, { once: true });
  return { dispose };
}

function reportViewerError(error: unknown): void {
  console.error(error);
  const alert = document.createElement("p");
  alert.setAttribute("role", "alert");
  alert.textContent =
    error instanceof Error ? error.message : "Viewer startup failed.";
  document.body.append(alert);
}

void startTemplateViewer().catch(reportViewerError);
