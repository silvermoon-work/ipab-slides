import { createOpenSession, type OpenSession } from "@ipab/open-sdk";
import { createMcpAppServer } from "@ipab/open-sdk/mcp-apps";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { slidesApp } from "../src/app.js";
import { SLIDES_VIEW_URI, slidesMcp, slidesMcpApp } from "../src/mcp.js";
import {
  createMemoryStorage,
  createOutlineOnlyDeck,
  createSampleFiles,
  DECK_PLAN_SENTINEL,
  SAMPLE_SVG,
  SECTION_PLAN_SENTINEL,
  SLIDE_PLAN_SENTINEL,
} from "./fixtures.js";

async function connect(session: OpenSession<unknown>) {
  const server = createMcpAppServer(slidesMcpApp(session), session, {
    readAppAsset: (path) => {
      expect(path).toBe("resources/web/index.html");
      return Promise.resolve(
        new TextEncoder().encode("<html>slides view</html>"),
      );
    },
  });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(st), client.connect(ct)]);
  return {
    client,
    async close() {
      await client.close();
      await server.close();
      await session.close();
    },
    async call(name: string, args: Record<string, unknown> = {}) {
      let result = await client.callTool({ name, arguments: args });
      const parts: string[] = [];
      for (;;) {
        expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(
          1024 * 1024,
        );
        if (result.isError) throw new Error(JSON.stringify(result.content));
        const chunk = result.structuredContent as {
          resultId: string;
          json: string;
          nextOffset: number | null;
        };
        parts.push(chunk.json);
        if (chunk.nextOffset === null) break;
        result = await client.callTool({
          name: "readViewResult",
          arguments: {
            resultId: chunk.resultId,
            offset: chunk.nextOffset,
          },
        });
      }
      return JSON.parse(parts.join("")) as Record<string, unknown>;
    },
  };
}

describe("MCP Apps interfaces", { tags: ["unit"] }, () => {
  it("preserves editing tools, exposes a ui resource and saves through the same session", async () => {
    const { storage, bundleCid, checkpoints, submitted } =
      createMemoryStorage();
    const rpc = await connect(
      await createOpenSession({ app: slidesApp, bundleCid, storage }),
    );
    try {
      const tools = await rpc.client.listTools();
      expect(tools.tools.map((t) => t.name).sort()).toEqual([
        "checkpoint",
        "checkpoint_deck",
        "delete_section",
        "delete_slide",
        "exportHtml",
        "finish",
        "finish_deck",
        "getDeckRevision",
        "getDeckState",
        "list_templates",
        "readAsset",
        "readViewResult",
        "read_deck",
        "reorder_sections",
        "reorder_slides",
        "update_deck_meta",
        "upsert_section",
        "upsert_slide",
      ]);
      const readTool = tools.tools.find((t) => t.name === "read_deck");
      expect(readTool?._meta).toMatchObject({
        ui: { resourceUri: SLIDES_VIEW_URI },
      });
      expect(
        tools.tools.find((t) => t.name === "getDeckState")?._meta,
      ).toMatchObject({ ui: { visibility: ["app"] } });
      const resources = await rpc.client.listResources();
      expect(resources.resources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            uri: SLIDES_VIEW_URI,
            mimeType: "text/html;profile=mcp-app",
          }),
        ]),
      );
      const page = await rpc.client.readResource({ uri: SLIDES_VIEW_URI });
      expect(page.contents[0]).toMatchObject({
        text: "<html>slides view</html>",
      });

      const read = await rpc.client.callTool({
        name: "read_deck",
        arguments: {},
      });
      expect(JSON.stringify(read.content)).toContain(DECK_PLAN_SENTINEL);
      const templates = await rpc.client.callTool({
        name: "list_templates",
        arguments: {},
      });
      expect(JSON.stringify(templates.content)).toContain("bullet-list");

      for (const [name, args] of [
        [
          "update_deck_meta",
          { title: "MCP Updated Deck", plan: "MCP planned arc" },
        ],
        ["upsert_section", { id: "sec-mcp", title: "MCP Section" }],
        [
          "reorder_sections",
          { ids: ["sec-intro", "sec-mcp", "sec-deep-dive"] },
        ],
        [
          "upsert_slide",
          {
            id: "mcp-slide",
            sectionId: "sec-intro",
            template: "bullet-list",
            data: { heading: "Added", items: ["Item 1"] },
          },
        ],
        ["delete_section", { id: "sec-mcp" }],
        [
          "reorder_slides",
          { sectionId: "sec-intro", ids: ["mcp-slide", "cover", "agenda"] },
        ],
        ["delete_slide", { id: "agenda" }],
        ["checkpoint_deck", {}],
      ] as const) {
        expect(
          (await rpc.client.callTool({ name, arguments: args })).isError,
        ).toBeFalsy();
      }
      for (const [name, args] of [
        ["delete_section", { id: "sec-intro" }],
        [
          "upsert_slide",
          {
            id: "bad",
            sectionId: "sec-intro",
            template: "title-hero",
            data: {},
          },
        ],
      ] as const) {
        expect(
          (await rpc.client.callTool({ name, arguments: args })).isError,
        ).toBe(true);
      }
      expect(checkpoints).toHaveLength(1);
      expect(
        (await rpc.client.callTool({ name: "finish_deck", arguments: {} }))
          .isError,
      ).toBeFalsy();
      expect(submitted).toHaveLength(1);
    } finally {
      await rpc.close();
    }
  });

  it("serves view state, inline assets, exports and lifecycle tools without HTTP URLs", async () => {
    const { storage, bundleCid, checkpoints, submitted } =
      createMemoryStorage();
    const rpc = await connect(
      await createOpenSession({ app: slidesApp, bundleCid, storage }),
    );
    try {
      expect(await rpc.call("getDeckRevision")).toEqual({ revision: 0 });
      const state = await rpc.call("getDeckState");
      expect(state.title).toBe("Quarterly Architecture Review");
      expect(state.plan).toContain(DECK_PLAN_SENTINEL);
      expect(state.slides).toHaveLength(2);
      expect(state.slides).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "cover",
            sectionId: "sec-intro",
            sectionTitle: "Introduction",
          }),
        ]),
      );
      const html = state.sectionsHtml as string;
      const dataUri = `data:image/svg+xml;base64,${Buffer.from(SAMPLE_SVG).toString("base64")}`;
      expect(html).toContain(dataUri);
      expect(html).not.toContain("/resources/");
      for (const sentinel of [
        DECK_PLAN_SENTINEL,
        SECTION_PLAN_SENTINEL,
        SLIDE_PLAN_SENTINEL,
      ]) {
        expect(html).not.toContain(sentinel);
      }
      expect(
        await rpc.call("readAsset", { path: "./assets/logo.svg" }),
      ).toMatchObject({
        path: "assets/logo.svg",
        mimeType: "image/svg+xml",
        dataUri,
      });
      for (const path of ["assets/missing.png", "../secret.txt"]) {
        expect(
          (
            await rpc.client.callTool({
              name: "readAsset",
              arguments: { path },
            })
          ).isError,
        ).toBe(true);
      }
      const exported = await rpc.call("exportHtml");
      expect(exported.filename).toBe("quarterly-architecture-review.html");
      expect(exported.html).toContain(dataUri);
      expect(exported.html).toContain("Welcome everyone to the review.");
      expect(exported.html).toContain("ipab-standalone-shell");
      for (const sentinel of [
        DECK_PLAN_SENTINEL,
        SECTION_PLAN_SENTINEL,
        SLIDE_PLAN_SENTINEL,
      ]) {
        expect(exported.html).not.toContain(sentinel);
      }
      expect(await rpc.call("checkpoint")).toMatchObject({ revision: 0 });
      expect(checkpoints).toHaveLength(1);
      expect(await rpc.call("finish")).toMatchObject({ revision: 0 });
      expect(submitted).toHaveLength(1);
    } finally {
      await rpc.close();
    }
  });

  it("supports large inline decks and assets over real MCP messages", async () => {
    const files = createSampleFiles();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><!--${"z".repeat(80_000)}--></svg>`;
    files["assets/huge.svg"] = new TextEncoder().encode(svg);
    files["deck.yaml"] = new TextEncoder().encode(
      YAML.stringify({
        version: 2,
        title: "Large Deck",
        sections: [
          {
            id: "main",
            title: "Main",
            slides: Array.from({ length: 25 }, (_, i) => ({
              id: `slide-${i}`,
              template: "title-hero",
              data: { headline: `Slide ${i}`, logo: "assets/huge.svg" },
            })),
          },
        ],
      }),
    );
    const { storage, bundleCid } = createMemoryStorage(files);
    const rpc = await connect(
      await createOpenSession({ app: slidesApp, bundleCid, storage }),
    );
    try {
      const state = await rpc.call("getDeckState");
      expect(state.slides).toHaveLength(25);
      expect(Buffer.byteLength(JSON.stringify(state))).toBeGreaterThan(
        120 * 1024,
      );
      expect(state.sectionsHtml).toContain(
        `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
      );
      const asset = await rpc.call("readAsset", { path: "assets/huge.svg" });
      expect(Buffer.from(asset.base64 as string, "base64").toString()).toBe(
        svg,
      );
      const exported = await rpc.call("exportHtml");
      expect(Buffer.byteLength(exported.html as string)).toBeGreaterThan(
        120 * 1024,
      );
      expect(exported.html).not.toContain("/resources/");
    } finally {
      await rpc.close();
    }
  });

  it("reports invalid or evicted chunks without corrupting the current session", async () => {
    const { storage, bundleCid } = createMemoryStorage();
    const rpc = await connect(
      await createOpenSession({ app: slidesApp, bundleCid, storage }),
    );
    try {
      const first = await rpc.client.callTool({
        name: "getDeckRevision",
        arguments: {},
      });
      const { resultId } = first.structuredContent as { resultId: string };
      const invalid = await rpc.client.callTool({
        name: "readViewResult",
        arguments: { resultId, offset: 100_000 },
      });
      expect(invalid.isError).toBe(true);
      expect(JSON.stringify(invalid.content)).toContain("out of range");
      for (let i = 0; i < 4; i += 1) {
        expect(await rpc.call("getDeckRevision")).toEqual({ revision: 0 });
      }
      const evicted = await rpc.client.callTool({
        name: "readViewResult",
        arguments: { resultId, offset: 0 },
      });
      expect(evicted.isError).toBe(true);
      expect(JSON.stringify(evicted.content)).toContain("retry the operation");
      expect((await rpc.call("getDeckState")).title).toBe(
        "Quarterly Architecture Review",
      );
    } finally {
      await rpc.close();
    }
  });

  it("handles outline-only decks, empty filenames and failed finishes explicitly", async () => {
    const { storage, bundleCid } = createMemoryStorage(
      createSampleFiles(createOutlineOnlyDeck()),
    );
    const session = await createOpenSession({
      app: slidesApp,
      bundleCid,
      storage,
    });
    const rpc = await connect(session);
    try {
      await session.invoke("updateDeckMeta", {
        title: "!!!",
        description: null,
        reveal: null,
      });
      expect(await rpc.call("getDeckState")).toMatchObject({
        slides: [],
        sectionsHtml: "",
        plan: DECK_PLAN_SENTINEL,
      });
      const exported = await rpc.call("exportHtml");
      expect(exported.filename).toBe("slides-deck.html");
      expect(exported.html).toContain("1280px");
      expect(exported.html).not.toContain(DECK_PLAN_SENTINEL);
    } finally {
      await rpc.close();
    }

    const fakeSession = {
      readOnly: false,
      invoke() {
        throw new Error("Broken model");
      },
      finish: () => Promise.resolve({ status: "cancelled" }),
    } as never;
    const server = slidesMcp(fakeSession);
    const client = new Client({ name: "error-client", version: "0.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const result = await client.callTool({ name: "finish", arguments: {} });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("cancelled");
      expect(
        (await client.callTool({ name: "read_deck", arguments: {} })).isError,
      ).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
    const { loadCachedTemplateComponent, getHostModules } =
      await import("../src/render.js");
    await expect(
      loadCachedTemplateComponent("export default 123;", getHostModules()),
    ).rejects.toThrow();
  });
});
