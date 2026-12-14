import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import {
  connectMcpAppView,
  type McpAppModelContextParams,
  type McpAppViewClient,
} from "@ipab/mcp-apps-sdk/view";
import {
  IDENTIFIER_PREFIX,
  type RenderPreviewResult,
  type TemplateViewData,
} from "../shared/model.js";
import { TemplateViewer } from "../shared/viewer.js";
import "reveal.js/reveal.css";
import "./style.css";

const MAX_STATE_BYTES = 6 * 1024 * 1024;

export function parseRenderPreviewResult(value: unknown): RenderPreviewResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid renderPreview response");
  }
  const record = value as Record<string, unknown>;
  if (record.ok === true && typeof record.html === "string") {
    return { ok: true, html: record.html };
  }
  if (
    record.ok === false &&
    Array.isArray(record.errors) &&
    record.errors.every((item): item is string => typeof item === "string")
  ) {
    return { ok: false, errors: record.errors };
  }
  throw new Error("Malformed renderPreview response");
}

export async function hydrateTemplateViewer(
  options: {
    readonly connect?: () => Promise<
      Pick<McpAppViewClient, "callTool" | "close"> &
        Partial<
          Pick<McpAppViewClient, "scheduleModelContext" | "updateModelContext">
        >
    >;
    readonly signal?: AbortSignal;
    readonly onRecoverableError?: (error: unknown) => void;
  } = {},
): Promise<{ close(this: void): void }> {
  const container = document.getElementById("ipab-viewer");
  const stateElement = document.getElementById("ipab-viewer-state");
  if (!container || !stateElement) {
    throw new Error("Missing SSR viewer or state");
  }
  const source = stateElement.textContent;
  if (new TextEncoder().encode(source).byteLength > MAX_STATE_BYTES) {
    throw new Error("Viewer state exceeds its encoded byte limit");
  }
  const data = JSON.parse(source) as TemplateViewData;

  const connection = await (
    options.connect ??
    (() =>
      connectMcpAppView({
        appInfo: { name: "ipab-slide-template-view", version: "0.0.0" },
      }))
  )();
  if (options.signal?.aborted) {
    connection.close();
    options.signal.throwIfAborted();
  }

  let closed = false;
  let lastContextKey: string | null = null;

  const onModelContextChange = (params: McpAppModelContextParams): void => {
    if (closed) return;
    const scheduleModelContext = connection.scheduleModelContext;
    if (!scheduleModelContext) return;
    const nextKey = JSON.stringify(params);
    if (nextKey === lastContextKey) return;
    lastContextKey = nextKey;
    const rollback = () => {
      if (lastContextKey === nextKey) {
        lastContextKey = null;
      }
    };
    try {
      const pending = scheduleModelContext.call(connection, params);
      void Promise.resolve(pending).catch(rollback);
    } catch {
      rollback();
    }
  };

  const onRenderPayload = async (
    payloadText: string,
  ): Promise<RenderPreviewResult> => {
    const raw = await connection.callTool("renderPreview", { payloadText });
    if (raw.isError) throw new Error(JSON.stringify(raw.content));
    return parseRenderPreviewResult(raw.structuredContent);
  };

  let root: ReturnType<typeof hydrateRoot>;
  try {
    root = hydrateRoot(
      container,
      createElement(TemplateViewer, {
        ...data,
        onRenderPayload,
        onModelContextChange,
      }),
      {
        identifierPrefix: IDENTIFIER_PREFIX,
        onRecoverableError(error) {
          if (options.onRecoverableError) {
            options.onRecoverableError(error);
          } else {
            console.error("Slide Template Viewer hydration failed", error);
          }
        },
      },
    );
  } catch (error) {
    connection.close();
    throw error;
  }

  const close = () => {
    if (closed) return;
    closed = true;
    lastContextKey = null;
    window.removeEventListener("pagehide", close);
    options.signal?.removeEventListener("abort", close);
    try {
      const pending = connection.updateModelContext?.(null);
      void Promise.resolve(pending).catch(() => {});
    } catch {
      // Ignore model-context clear failures during teardown.
    }
    try {
      root.unmount();
    } finally {
      connection.close();
    }
  };
  window.addEventListener("pagehide", close, { once: true });
  options.signal?.addEventListener("abort", close, { once: true });
  return { close };
}

void hydrateTemplateViewer().catch((error: unknown) => {
  console.error(error);
  const alert = document.createElement("p");
  alert.setAttribute("role", "alert");
  alert.textContent =
    error instanceof Error ? error.message : "Viewer startup failed.";
  document.body.append(alert);
});
