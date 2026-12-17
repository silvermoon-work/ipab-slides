import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { encodeSchema } from "@ipab/bundle/data";
import { slideDeckType, slideTemplateType } from "@ipab/slides-spec";
import {
  createViewerMcpServer,
  createViewerSession,
  supportedTypes,
  type ViewerStorage,
} from "@ipab/viewer-sdk";
import {
  slideTemplateCodec,
  slideTemplateViewer,
  TEMPLATE_VIEW_URI,
} from "../src/server/runtime.js";
import { INPUT_CID, NEXT_CID, makeBundle, manifest } from "./fixtures.js";

async function setup(pendingDraft = false) {
  const bundle = await makeBundle();
  const next = await makeBundle(NEXT_CID, {
    ...manifest,
    title: "Next Template",
  });
  const save = vi.fn(() => Promise.reject(new Error("Read-only")));
  const storage: ViewerStorage = {
    open: vi.fn((cid: string) =>
      Promise.resolve(cid === NEXT_CID ? next : bundle),
    ),
    save,
    submit: vi.fn(() => Promise.resolve()),
    getOpenDraft: () =>
      Promise.resolve(
        pendingDraft
          ? {
              baseCid: INPUT_CID,
              draftCid: NEXT_CID,
              remoteCid: INPUT_CID,
              updatedAt: "2026-12-17T00:00:00Z",
            }
          : null,
      ),
    clearOpenDraft: vi.fn(() => Promise.resolve()),
  };
  const session = await createViewerSession({
    viewer: slideTemplateViewer,
    bundleCid: INPUT_CID,
    storage,
    sessionId: "host-session",
  });
  return { session, save };
}

describe("read-only Viewer definition and Codec", { tags: ["unit"] }, () => {
  test("loads a serializable model and exposes metadata, preview and view queries", async () => {
    const { session, save } = await setup();
    expect(await supportedTypes(slideTemplateViewer)).toEqual([
      {
        type: slideTemplateType,
        typeCid: (await encodeSchema(slideTemplateType)).cid.toString(),
      },
    ]);
    expect(session.state().model.exampleHtml).toContain("<h1>Hello World</h1>");
    expect(session.state().meta).toMatchObject({
      revision: 0,
      dirty: false,
      confirmedCid: INPUT_CID,
      readOnly: true,
    });
    expect(slideTemplateCodec).not.toHaveProperty("save");
    for (const name of ["view_template", "template_metadata"]) {
      expect(await session.query(name, {})).toMatchObject({
        structuredContent: { template: manifest },
      });
    }
    expect(await session.query("template_preview", {})).toMatchObject({
      structuredContent: {
        html: "<h1>Hello World</h1>",
        templateCss: ".hero { color: red; }",
        lightThemeCss: expect.stringContaining("--slide-bg:") as unknown,
        darkThemeCss: expect.stringContaining("--slide-bg:") as unknown,
      },
    });
    await expect(
      session.query("template_metadata", { invalid: true }),
    ).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
    await session.close();
  });

  test("rejects malformed, oversized and aborted content", async () => {
    const bundle = await makeBundle(INPUT_CID, { ...manifest, id: "BAD ID" });
    await expect(slideTemplateCodec.load(bundle, {})).rejects.toThrow();
    const big = await makeBundle(INPUT_CID, manifest, {
      "template.yaml": " ".repeat(1024 * 1024 + 1),
    });
    await expect(slideTemplateCodec.load(big, {})).rejects.toThrow();
    const controller = new AbortController();
    controller.abort(new Error("Cancelled"));
    await expect(
      slideTemplateCodec.load(await makeBundle(), {
        signal: controller.signal,
      }),
    ).rejects.toThrow("Cancelled");
    const largeModel = await makeBundle(INPUT_CID, manifest, {
      "template.mjs": `export default ({React}) => () => React.createElement("p", null, "x".repeat(7 * 1024 * 1024));`,
    });
    await expect(slideTemplateCodec.load(largeModel, {})).rejects.toThrow(
      "Preview HTML exceeds 1 MiB",
    );
    const largeSource = await makeBundle(INPUT_CID, manifest, {
      "style.css": `/*${"x".repeat(512 * 1024 - 4)}*/`,
      "template.mjs": `/*${"x".repeat(600 * 1024)}*/ export default ({React}) => () => React.createElement("h1", null, "Small");`,
    });
    await expect(slideTemplateCodec.load(largeSource, {})).rejects.toThrow(
      "Viewer state exceeds 1 MiB",
    );
  });

  test("validates and renders temporary data without changing model, revision or confirmed CID", async () => {
    const { session, save } = await setup();
    const before = session.state();
    const data = { heading: "<Long & custom heading>".repeat(10) };
    expect(await session.query("template_preview", { data })).toMatchObject({
      structuredContent: {
        html: `<h1>${"&lt;Long &amp; custom heading&gt;".repeat(10)}</h1>`,
      },
    });
    await expect(
      session.query("template_preview", { data: {} }),
    ).rejects.toThrow("Invalid slide data");
    await expect(
      session.query("template_preview", {
        data: { heading: "x".repeat(64 * 1024) },
      }),
    ).rejects.toThrow("64 KiB");
    const exactData = "é".repeat((64 * 1024 - 2) / 2);
    expect(new TextEncoder().encode(JSON.stringify(exactData))).toHaveLength(
      64 * 1024,
    );
    session.setViewState({
      theme: "light",
      sourceOpen: false,
      preview: { data: exactData },
    });
    expect(() =>
      session.setViewState({
        theme: "light",
        sourceOpen: false,
        preview: { data: `${exactData}é` },
      }),
    ).toThrow("64 KiB");
    session.setViewState({
      theme: "dark",
      sourceOpen: true,
      preview: { data },
    });
    expect(session.state()).toMatchObject({
      model: before.model,
      meta: {
        revision: 0,
        dirty: false,
        confirmedCid: INPUT_CID,
        viewState: { preview: { data } },
      },
    });
    await session.loadBundle(NEXT_CID);
    expect(session.state().meta.viewState).toEqual({
      theme: "light",
      sourceOpen: false,
      preview: null,
    });
    expect(save).not.toHaveBeenCalled();
    await session.close();
  });

  test("rejects a different exact Bundle type before decoding", async () => {
    const bundle = await makeBundle();
    const typeCid = (await encodeSchema(slideDeckType)).cid.toString();
    await expect(
      createViewerSession({
        viewer: slideTemplateViewer,
        bundleCid: INPUT_CID,
        storage: {
          open: () =>
            Promise.resolve({
              ...bundle,
              type: slideDeckType,
              typeCid,
            }),
          save: () => Promise.reject(new Error("Read-only")),
          submit: () => Promise.resolve(),
        },
      }),
    ).rejects.toThrow("Unsupported exact type");
  });
});

describe("Viewer MCP integration", { tags: ["mock"] }, () => {
  test("advertises only read-only queries and SDK tools, serves the view and live-syncs Bundle/citations", async () => {
    const { session, save } = await setup(true);
    const readAppAsset = vi.fn(() =>
      Promise.resolve(
        new TextEncoder().encode(
          '<!doctype html><html><body><div id="ipab-viewer"></div></body></html>',
        ),
      ),
    );
    const server = createViewerMcpServer(slideTemplateViewer, session, {
      readAppAsset,
    });
    type Transport = Parameters<typeof server.connect>[0];
    const messages: Parameters<Transport["send"]>[0][] = [];
    const transport: Transport = {
      start: () => Promise.resolve(),
      close: () => Promise.resolve(),
      send: (message) => {
        messages.push(message);
        return Promise.resolve();
      },
    };
    let id = 0;
    async function request(
      method: string,
      params: Record<string, unknown> = {},
    ) {
      const requestId = ++id;
      transport.onmessage!({ jsonrpc: "2.0", id: requestId, method, params });
      await vi.waitFor(() => {
        expect(
          messages.some(
            (message) => "id" in message && message.id === requestId,
          ),
        ).toBe(true);
      });
      const response = messages.find(
        (message) => "id" in message && message.id === requestId,
      )!;
      if (!("result" in response)) throw new Error(JSON.stringify(response));
      return response.result;
    }
    await server.connect(transport);
    try {
      await request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: { extensions: { "io.modelcontextprotocol/ui": {} } },
        clientInfo: { name: "test", version: "1" },
      });
      const list = await request("tools/list");
      const { tools } = z
        .object({
          tools: z.array(z.looseObject({ name: z.string() })),
        })
        .parse(list);
      expect(tools.find(({ name }) => name === "view_template")).toMatchObject({
        annotations: { readOnlyHint: true },
        _meta: {
          ui: { resourceUri: TEMPLATE_VIEW_URI, visibility: ["model", "app"] },
        },
      });
      expect(tools.find(({ name }) => name === "load_bundle")).toMatchObject({
        inputSchema: { properties: { force: { type: "boolean" } } },
      });
      expect(tools.find(({ name }) => name === "set_citations")).toMatchObject({
        _meta: { ui: { visibility: ["model"] } },
      });
      expect(tools.some(({ name }) => name === "get_view_state")).toBe(true);
      expect(tools.some(({ name }) => name === "set_view_state")).toBe(true);
      expect(
        await request("tools/call", {
          name: "get_view_state",
          arguments: {},
        }),
      ).toMatchObject({
        structuredContent: {
          viewState: { theme: "light", sourceOpen: false, preview: null },
        },
      });
      expect(
        await request("tools/call", {
          name: "set_view_state",
          arguments: {
            state: {
              theme: "dark",
              sourceOpen: true,
              preview: { data: { heading: "Try a longer heading" } },
            },
          },
        }),
      ).toMatchObject({
        structuredContent: {
          viewState: {
            theme: "dark",
            sourceOpen: true,
            preview: { data: { heading: "Try a longer heading" } },
          },
        },
      });
      expect(session.revision).toBe(0);
      expect(session.dirty).toBe(false);
      expect(
        await request("tools/call", {
          name: "template_preview",
          arguments: { data: { heading: "Temporary" } },
        }),
      ).toMatchObject({ structuredContent: { html: "<h1>Temporary</h1>" } });
      expect(
        await request("tools/call", {
          name: "template_preview",
          arguments: { data: {} },
        }),
      ).toMatchObject({ isError: true });
      expect(
        await request("tools/call", {
          name: "set_view_state",
          arguments: {
            state: {
              theme: "dark",
              sourceOpen: true,
              preview: { data: "x".repeat(64 * 1024 + 1) },
            },
          },
        }),
      ).toMatchObject({ isError: true });
      expect(tools.some(({ name }) => name === "session_state")).toBe(true);
      expect(JSON.stringify(list)).not.toContain('"name":"save"');
      expect(
        await request("tools/call", {
          name: "template_metadata",
          arguments: {},
        }),
      ).toMatchObject({ structuredContent: { template: manifest } });
      expect(
        await request("resources/read", { uri: TEMPLATE_VIEW_URI }),
      ).toMatchObject({
        contents: [
          expect.objectContaining({
            text: expect.stringContaining('id="ipab-viewer"') as unknown,
          }) as unknown,
        ],
      });
      expect(readAppAsset).toHaveBeenCalledWith(
        "resources/web/index.html",
        expect.anything(),
      );
      const region = { x: 0.1, y: 0.2, width: 0.3, height: 0.4, unit: "ratio" };
      expect(
        await request("tools/call", {
          name: "set_citations",
          arguments: {
            citations: [{ locator: "template/preview", ref: 2, region }],
            focus: 2,
            panelOpen: true,
            picking: true,
          },
        }),
      ).toMatchObject({
        structuredContent: {
          revision: 0,
          citations: {
            panelOpen: true,
            picking: true,
            focus: 2,
            citations: [{ locator: "template/preview", ref: 2, region }],
          },
        },
      });
      expect(session.state().meta.dirty).toBe(false);
      expect(
        await request("tools/call", {
          name: "load_bundle",
          arguments: { bundleCid: NEXT_CID },
        }),
      ).toMatchObject({ isError: true });
      expect(
        await request("tools/call", {
          name: "load_bundle",
          arguments: { bundleCid: NEXT_CID, force: true },
        }),
      ).toMatchObject({
        structuredContent: {
          model: { manifest: { title: "Next Template" } },
          meta: {
            revision: 1,
            confirmedCid: NEXT_CID,
            dirty: false,
            readOnly: true,
            viewState: { theme: "light", sourceOpen: false, preview: null },
          },
        },
      });
      expect(
        await request("tools/call", { name: "session_state", arguments: {} }),
      ).toMatchObject({
        structuredContent: { meta: { revision: 1, confirmedCid: NEXT_CID } },
      });
      expect(save).not.toHaveBeenCalled();
    } finally {
      await server.close();
      await session.close();
    }
  });
});
