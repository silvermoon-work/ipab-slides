// @vitest-environment jsdom
import { act, createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  connectMcpAppView,
  type McpAppModelContextParams,
  type McpAppViewClient,
} from "@ipab/mcp-apps-sdk/view";
import { runSlideTemplateViewer } from "../src/server/runtime.js";
import {
  IDENTIFIER_PREFIX,
  type TemplateViewData,
} from "../src/shared/model.js";
import { TemplateViewer } from "../src/shared/viewer.js";

vi.mock("../src/server/runtime.js", () => ({
  runSlideTemplateViewer: vi.fn(),
}));
vi.mock("@ipab/mcp-apps-sdk/view", () => ({
  connectMcpAppView: vi.fn(),
}));

const argv = process.argv;
const exitCode = process.exitCode;

function makeViewData(): TemplateViewData {
  const schema = {
    type: "object",
    required: ["heading"],
    properties: { heading: { type: "string", minLength: 1 } },
  };
  const example = { heading: "Hello World" };
  return {
    manifest: {
      version: 1,
      id: "hero",
      title: "Hero",
      description: "Hero slide",
      whenToUse: "Opening slide",
      runtime: { react: "^19.0.0" },
      implementation: { entry: "template.mjs" },
      schema,
      example,
    },
    exampleHtml: '<div class="hero"><h1>Hello World</h1></div>',
    templateCss: "",
    entrySource: "export default () => () => null;",
    lightThemeCss: ":root { --slide-bg: #fff; }\n",
    darkThemeCss: ":root { --slide-bg: #000; }\n",
    formattedSchema: JSON.stringify(schema, null, 2),
    formattedExample: JSON.stringify(example, null, 2),
  };
}

afterEach(() => {
  process.argv = argv;
  process.exitCode = exitCode;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  document.body.replaceChildren();
});

describe("standard Viewer entry points", { tags: ["unit"] }, () => {
  test.each([["a-cid"], ["--folder", ".\\template", "--no-open"]])(
    "uses standard source mode %j",
    async (...args) => {
      vi.resetModules();
      process.argv = [process.execPath, "app.cjs", ...args];
      vi.stubGlobal("ipab", {});
      await import("../src/server/main.js");
      expect(runSlideTemplateViewer).toHaveBeenCalledWith(
        expect.objectContaining(
          args[0] === "--folder"
            ? { folder: ".\\template" }
            : { source: "a-cid" },
        ),
      );
    },
  );

  test.each([{ args: [] }, { args: ["--folder"] }, { args: ["one", "two"] }])(
    "rejects invalid source arguments %j",
    async ({ args }) => {
      vi.resetModules();
      process.argv = [process.execPath, "app.cjs", ...args];
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../src/server/main.js");
      await vi.waitFor(() => {
        expect(process.exitCode).toBe(1);
      });
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "Expected one slide-template Bundle CID or folder, or --folder PATH.",
        }),
      );
      expect(runSlideTemplateViewer).not.toHaveBeenCalled();
    },
  );

  test("surfaces App loading failures", async () => {
    vi.resetModules();
    process.argv = [process.execPath, "app.cjs", "a-cid"];
    vi.stubGlobal("ipab", {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runSlideTemplateViewer).mockRejectedValue(
      new Error("Missing source"),
    );
    await import("../src/server/main.js");
    await vi.waitFor(() => {
      expect(process.exitCode).toBe(1);
    });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Missing source" }),
    );
  });

  test("hydrates SSR markup, calls renderPreview RPC on edit, and cleans up on pagehide", async () => {
    vi.resetModules();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const data = makeViewData();
    const ssrHtml = renderToString(createElement(TemplateViewer, data), {
      identifierPrefix: IDENTIFIER_PREFIX,
    });
    document.body.innerHTML = `<div id="ipab-viewer">${ssrHtml}</div><script id="ipab-viewer-state" type="application/json">${JSON.stringify(data)}</script>`;

    const close = vi.fn();
    const request = vi.fn().mockResolvedValue({
      structuredContent: {
        ok: true,
        html: '<div class="hero"><h1>Updated</h1></div>',
      },
    });
    vi.mocked(connectMcpAppView).mockResolvedValue({
      hostContext: {},
      hostCapabilities: {},
      closed: false,
      callTool: request,
      readResource: vi.fn(),
      updateModelContext: vi.fn(),
      scheduleModelContext: vi.fn(),
      sendMessage: vi.fn(),
      notifySizeChanged: vi.fn(),
      startPolling: vi.fn(),
      close,
    } satisfies McpAppViewClient);

    const mod = await import("../src/web/main.js");
    await vi.waitFor(() => {
      expect(connectMcpAppView).toHaveBeenCalled();
    });
    // Allow React hydrateRoot to commit and attach event handlers
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    });

    const editor =
      document.querySelector<HTMLTextAreaElement>("#payload-editor")!;
    const nextPayload = JSON.stringify({ heading: "Updated" }, null, 2);
    act(() => {
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      );
      descriptor?.set?.call(editor, nextPayload);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      await vi.waitFor(() => {
        expect(request).toHaveBeenCalledWith("renderPreview", {
          payloadText: nextPayload,
        });
      });
    });
    await vi.waitFor(() => {
      expect(document.querySelector(".ipab-slide-canvas")?.innerHTML).toContain(
        "Updated",
      );
    });

    expect(mod.parseRenderPreviewResult({ ok: true, html: "<div/>" })).toEqual({
      ok: true,
      html: "<div/>",
    });
    expect(
      mod.parseRenderPreviewResult({ ok: false, errors: ["bad"] }),
    ).toEqual({
      ok: false,
      errors: ["bad"],
    });
    expect(() => mod.parseRenderPreviewResult(null)).toThrow(
      "Invalid renderPreview response",
    );
    expect(() => mod.parseRenderPreviewResult({ ok: true })).toThrow(
      "Malformed renderPreview response",
    );

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(close).toHaveBeenCalled();

    // Missing SSR elements rejects cleanly
    document.body.replaceChildren();
    await expect(mod.hydrateTemplateViewer()).rejects.toThrow(
      "Missing SSR viewer or state",
    );

    // Pre-aborted signal closes connection and throws AbortError
    document.body.innerHTML = `<div id="ipab-viewer">${ssrHtml}</div><script id="ipab-viewer-state" type="application/json">${JSON.stringify(data)}</script>`;
    const abortClose = vi.fn();
    const controller = new AbortController();
    controller.abort();
    await expect(
      mod.hydrateTemplateViewer({
        signal: controller.signal,
        connect: () =>
          Promise.resolve({
            callTool: vi.fn(),
            close: abortClose,
          }),
      }),
    ).rejects.toThrow();
    expect(abortClose).toHaveBeenCalled();
  });

  test.each([new Error("Hydration failed"), "failed"])(
    "reports browser failure %s",
    async (failure) => {
      vi.resetModules();
      const data = makeViewData();
      document.body.innerHTML = `<div id="ipab-viewer"></div><script id="ipab-viewer-state" type="application/json">${JSON.stringify(data)}</script>`;
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(connectMcpAppView).mockRejectedValue(failure);
      await import("../src/web/main.js");
      await vi.waitFor(() => {
        expect(document.querySelector('[role="alert"]')).not.toBeNull();
      });
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        failure instanceof Error ? failure.message : "Viewer startup failed.",
      );
    },
  );

  test("syncs lightweight model context, isolates errors, clears before close/pagehide, and supports legacy stubs", async () => {
    vi.resetModules();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["title", "left", "right"],
      properties: {
        title: { type: "string", minLength: 1 },
        left: { type: "string", minLength: 1 },
        right: { type: "string", minLength: 1 },
      },
    };
    const example = {
      title: "Before vs After",
      left: "Manual decks",
      right: "Open HTML Slides",
    };
    const data: TemplateViewData = {
      manifest: {
        version: 1,
        id: "two-column",
        title: "Two Column Comparison",
        description: "Side-by-side comparison",
        whenToUse: "Compare two options",
        runtime: { react: "^19.0.0" },
        implementation: { entry: "template.mjs" },
        schema,
        example,
      },
      exampleHtml: '<div class="two-col"><h1>Before vs After</h1></div>',
      templateCss: "",
      entrySource: "export default () => () => null;",
      lightThemeCss: ":root { --slide-bg: #fff; }\n",
      darkThemeCss: ":root { --slide-bg: #000; }\n",
      formattedSchema: JSON.stringify(schema, null, 2),
      formattedExample: JSON.stringify(example, null, 2),
    };
    const ssrHtml = renderToString(createElement(TemplateViewer, data), {
      identifierPrefix: IDENTIFIER_PREFIX,
    });
    const mountSsr = () => {
      document.body.innerHTML = `<div id="ipab-viewer">${ssrHtml}</div><script id="ipab-viewer-state" type="application/json">${JSON.stringify(data)}</script>`;
    };

    // Suppress module top-level auto-hydration by leaving DOM empty during import
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mod = await import("../src/web/main.js");
    await act(async () => {
      await Promise.resolve();
    });

    // Instance 1: full lifecycle + close() ordering
    mountSsr();
    const events: string[] = [];
    const scheduleModelContext = vi
      .fn<(params: McpAppModelContextParams | null) => Promise<void>>()
      .mockResolvedValue(undefined);
    const lastScheduled = () => scheduleModelContext.mock.calls.at(-1)?.[0];
    const updateModelContext = vi.fn().mockImplementation(() => {
      events.push("clear");
      return Promise.reject(new Error("Host teardown"));
    });
    const closeSpy = vi.fn().mockImplementation(() => {
      events.push("close");
    });
    const callTool = vi.fn().mockResolvedValue({
      structuredContent: {
        ok: true,
        html: '<div class="two-col"><h1>Custom</h1></div>',
      },
    });

    const handle = await mod.hydrateTemplateViewer({
      connect: () =>
        Promise.resolve({
          callTool,
          close: closeSpy,
          scheduleModelContext,
          updateModelContext,
        }),
    });

    await vi.waitFor(() => {
      expect(scheduleModelContext).toHaveBeenCalledTimes(1);
    });
    expect(lastScheduled()).toEqual({
      content: [
        {
          type: "text",
          text: 'Slide Template Viewer — Template "Two Column Comparison" (id="two-column", v1). Preview: theme=light, payload=example, validation=valid.',
        },
      ],
      structuredContent: {
        app: "ipab-slide-template-viewer",
        template: {
          id: "two-column",
          title: "Two Column Comparison",
          version: 1,
        },
        preview: {
          theme: "light",
          payloadMode: "example",
          validationStatus: "valid",
          errorCount: 0,
        },
      },
    });

    // Switch to Dark theme
    const themeButtons = document.querySelectorAll<HTMLButtonElement>(
      ".theme-toggle button",
    );
    act(() => {
      themeButtons[1]!.click();
    });
    expect(lastScheduled()?.structuredContent?.preview).toEqual({
      theme: "dark",
      payloadMode: "example",
      validationStatus: "valid",
      errorCount: 0,
    });

    // Valid custom JSON payload
    const editor =
      document.querySelector<HTMLTextAreaElement>("#payload-editor")!;
    const setEditor = (value: string) => {
      act(() => {
        const descriptor = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value",
        );
        descriptor?.set?.call(editor, value);
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const validCustom = JSON.stringify(
      { title: "Custom", left: "L", right: "R" },
      null,
      2,
    );
    setEditor(validCustom);
    await vi.waitFor(() => {
      expect(callTool).toHaveBeenCalledWith("renderPreview", {
        payloadText: validCustom,
      });
    });
    expect(lastScheduled()?.structuredContent?.preview).toEqual({
      theme: "dark",
      payloadMode: "custom",
      validationStatus: "valid",
      errorCount: 0,
    });

    // Invalid payload
    setEditor(JSON.stringify({ title: "Only title" }));
    expect(lastScheduled()?.structuredContent?.preview).toEqual({
      theme: "dark",
      payloadMode: "custom",
      validationStatus: "invalid",
      errorCount: 2,
    });

    // Reset to Example
    const resetBtn =
      document.querySelector<HTMLButtonElement>(".reset-button")!;
    act(() => {
      resetBtn.click();
    });
    expect(lastScheduled()?.structuredContent?.preview).toEqual({
      theme: "dark",
      payloadMode: "example",
      validationStatus: "valid",
      errorCount: 0,
    });

    // Rejected scheduleModelContext is silently isolated and rolls back dedupe key
    scheduleModelContext.mockRejectedValueOnce(new Error("RPC rejected"));
    act(() => {
      themeButtons[0]!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      document.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("light");

    // Synchronous throw in scheduleModelContext is also silently isolated
    scheduleModelContext.mockImplementationOnce(() => {
      throw new Error("Sync context error");
    });
    act(() => {
      themeButtons[1]!.click();
    });
    expect(
      document.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("dark");

    // close() clears context before connection.close(), idempotent on second call
    act(() => {
      handle.close();
      handle.close();
    });
    expect(updateModelContext).toHaveBeenCalledTimes(1);
    expect(updateModelContext).toHaveBeenCalledWith(null);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["clear", "close"]);

    // Instance 2: pagehide clears context before connection.close(), even on sync throw
    mountSsr();
    const pagehideEvents: string[] = [];
    const pagehideUpdate = vi.fn().mockImplementation(() => {
      pagehideEvents.push("clear");
      throw new Error("Sync clear failure");
    });
    const pagehideClose = vi.fn().mockImplementation(() => {
      pagehideEvents.push("close");
    });
    await mod.hydrateTemplateViewer({
      connect: () =>
        Promise.resolve({
          callTool: vi.fn(),
          close: pagehideClose,
          scheduleModelContext: vi.fn().mockResolvedValue(undefined),
          updateModelContext: pagehideUpdate,
        }),
    });
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(pagehideUpdate).toHaveBeenCalledTimes(1);
    expect(pagehideUpdate).toHaveBeenCalledWith(null);
    expect(pagehideClose).toHaveBeenCalledTimes(1);
    expect(pagehideEvents).toEqual(["clear", "close"]);

    // Instance 3: legacy stub without optional model-context methods
    mountSsr();
    const legacyClose = vi.fn();
    const legacyHandle = await mod.hydrateTemplateViewer({
      connect: () =>
        Promise.resolve({
          callTool: vi.fn(),
          close: legacyClose,
        }),
    });
    const legacyButtons = document.querySelectorAll<HTMLButtonElement>(
      ".theme-toggle button",
    );
    act(() => {
      legacyButtons[1]!.click();
    });
    expect(
      document.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("dark");
    act(() => {
      legacyHandle.close();
    });
    expect(legacyClose).toHaveBeenCalledTimes(1);
  });
});
