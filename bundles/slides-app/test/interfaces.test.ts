import { createOpenSession } from "@ipab/open-sdk/editor";
import { createEditorMcpServer } from "@ipab/open-sdk/mcp-apps";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { slidesEditor, SLIDES_VIEW_URI } from "../src/app.js";
import {
  createMemoryStorage,
  createOutlineOnlyDeck,
  createSampleFiles,
  DECK_PLAN_SENTINEL,
  SAMPLE_SVG,
  SECTION_PLAN_SENTINEL,
  SLIDE_PLAN_SENTINEL,
} from "./fixtures.js";

const MOCK_VIEW_HTML = "<!doctype html><html><body>Slides View</body></html>";

function mockReadAppAsset(path: string): Promise<Uint8Array> {
  if (path === "resources/web/index.html") {
    return Promise.resolve(new TextEncoder().encode(MOCK_VIEW_HTML));
  }
  return Promise.reject(new Error(`Missing app asset: ${path}`));
}

function parseResultJson<T>(result: unknown): T {
  const record = result as {
    content?: { type: string; text?: string }[];
    structuredContent?: unknown;
  };
  if (record.structuredContent !== undefined) {
    return record.structuredContent as T;
  }
  const text = record.content?.[0]?.text;
  if (typeof text !== "string") {
    throw new Error("Expected text or structuredContent in tool result");
  }
  return JSON.parse(text) as T;
}

describe("MCP Apps Editor interface", { tags: ["unit"] }, () => {
  it("exposes all queries, operators, built-in save/close tools, and ui:// view resource", async () => {
    const { storage, bundleCid, savedCids, submitted } = createMemoryStorage();
    const session = await createOpenSession({
      editor: slidesEditor,
      bundleCid,
      storage,
    });

    const server = createEditorMcpServer(slidesEditor, session, {
      readAppAsset: mockReadAppAsset,
    });
    const client = new Client({ name: "test-client", version: "0.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name).sort()).toEqual([
        "close",
        "delete_section",
        "delete_slide",
        "export_html",
        "list_templates",
        "read_deck",
        "render_deck",
        "reorder_sections",
        "reorder_slides",
        "save",
        "session_state",
        "session_suspend",
        "update_deck_meta",
        "upsert_section",
        "upsert_slide",
      ]);

      // Declared MCP Apps view resource is readable via ui:// URI
      const resources = await client.listResources();
      expect(resources.resources.map((r) => r.uri)).toContain(SLIDES_VIEW_URI);
      const viewResource = await client.readResource({ uri: SLIDES_VIEW_URI });
      const firstContent = viewResource.contents[0];
      expect(
        firstContent && "text" in firstContent ? firstContent.text : undefined,
      ).toBe(MOCK_VIEW_HTML);

      const readRes = await client.callTool({
        name: "read_deck",
        arguments: {},
      });
      const readData = parseResultJson<{
        deck: {
          title: string;
          plan?: string;
          sections: { id: string; plan?: string; slides: { id: string }[] }[];
        };
        templates: unknown[];
      }>(readRes);
      expect(readData.deck.title).toBe("Quarterly Architecture Review");
      expect(readData.deck.plan).toContain(DECK_PLAN_SENTINEL);
      expect(readData.deck.sections).toHaveLength(2);
      expect(readData.templates).toHaveLength(2);

      const listRes = await client.callTool({
        name: "list_templates",
        arguments: {},
      });
      const listData = parseResultJson<{ templates: { alias: string }[] }>(
        listRes,
      );
      expect(listData.templates.map((t) => t.alias)).toEqual([
        "bullet-list",
        "title-hero",
      ]);

      const expectedSvgB64 = Buffer.from(SAMPLE_SVG, "utf8").toString("base64");
      const renderRes = await client.callTool({
        name: "render_deck",
        arguments: { revision: 0 },
      });
      const rendered = parseResultJson<{
        title: string;
        sectionsHtml: string;
        slides: { id: string; sectionId: string; sectionTitle: string }[];
      }>(renderRes);
      expect(rendered.slides).toHaveLength(2);
      expect(rendered.sectionsHtml).toContain(
        `data:image/svg+xml;base64,${expectedSvgB64}`,
      );
      expect(rendered.sectionsHtml).not.toContain(DECK_PLAN_SENTINEL);
      expect(rendered.sectionsHtml).not.toContain(SECTION_PLAN_SENTINEL);
      expect(rendered.sectionsHtml).not.toContain(SLIDE_PLAN_SENTINEL);

      const exportRes = await client.callTool({
        name: "export_html",
        arguments: {},
      });
      const exported = parseResultJson<{ filename: string; html: string }>(
        exportRes,
      );
      expect(exported.filename).toBe("quarterly-architecture-review.html");
      expect(exported.html).toContain("<!doctype html>");
      expect(exported.html).toContain(
        `data:image/svg+xml;base64,${expectedSvgB64}`,
      );
      expect(exported.html).toContain("Welcome everyone to the review.");
      expect(exported.html).not.toContain(DECK_PLAN_SENTINEL);
      expect(exported.html).not.toContain(SECTION_PLAN_SENTINEL);
      expect(exported.html).not.toContain(SLIDE_PLAN_SENTINEL);
      expect(exported.html).toContain("ipab-standalone-shell");
      expect(exported.html).toContain("ArrowRight");

      const metaRes = await client.callTool({
        name: "update_deck_meta",
        arguments: { title: "MCP Updated Deck", plan: "MCP planned arc" },
      });
      expect(metaRes.isError).toBeFalsy();

      const upsertSectionRes = await client.callTool({
        name: "upsert_section",
        arguments: {
          id: "sec-mcp",
          title: "MCP Section",
          plan: "Section created via MCP",
        },
      });
      expect(upsertSectionRes.isError).toBeFalsy();

      const reorderSectionsRes = await client.callTool({
        name: "reorder_sections",
        arguments: { ids: ["sec-intro", "sec-mcp", "sec-deep-dive"] },
      });
      expect(reorderSectionsRes.isError).toBeFalsy();

      const upsertRes = await client.callTool({
        name: "upsert_slide",
        arguments: {
          id: "mcp-slide",
          sectionId: "sec-intro",
          template: "bullet-list",
          plan: "Slide plan via MCP",
          data: { heading: "Added via MCP", items: ["Item 1"] },
        },
      });
      expect(upsertRes.isError).toBeFalsy();

      // Deleting a non-empty section without force returns clean MCP error
      const badDeleteSection = await client.callTool({
        name: "delete_section",
        arguments: { id: "sec-intro" },
      });
      expect(badDeleteSection.isError).toBe(true);

      // Deleting an empty section succeeds
      const deleteSectionRes = await client.callTool({
        name: "delete_section",
        arguments: { id: "sec-mcp" },
      });
      expect(deleteSectionRes.isError).toBeFalsy();

      // Invalid slide data returns clean MCP error
      const badUpsert = await client.callTool({
        name: "upsert_slide",
        arguments: {
          id: "bad-slide",
          sectionId: "sec-intro",
          template: "title-hero",
          data: {},
        },
      });
      expect(badUpsert.isError).toBe(true);

      const reorderRes = await client.callTool({
        name: "reorder_slides",
        arguments: {
          sectionId: "sec-intro",
          ids: ["mcp-slide", "cover", "agenda"],
        },
      });
      expect(reorderRes.isError).toBeFalsy();

      const deleteRes = await client.callTool({
        name: "delete_slide",
        arguments: { id: "agenda" },
      });
      expect(deleteRes.isError).toBeFalsy();

      // Unified save creates immutable checkpoint
      const saveRes = await client.callTool({
        name: "save",
        arguments: {},
      });
      expect(saveRes.isError).toBeFalsy();
      const savePayload = parseResultJson<{
        status: string;
        bundleCid: string;
        revision: number;
      }>(saveRes);
      expect(savePayload.status).toBe("saved");
      expect(savedCids).toEqual([savePayload.bundleCid]);

      // Graceful close submits confirmedCid
      const closeRes = await client.callTool({
        name: "close",
        arguments: {},
      });
      expect(closeRes.isError).toBeFalsy();
      expect(submitted).toEqual([savePayload.bundleCid]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("supports CAS save write-back and conflict detection on writable target URIs", async () => {
    const { storage, bundleCid } = createMemoryStorage(createSampleFiles(), {
      target: {
        uri: "ipab://swarm/decks/review.deck",
        writable: true,
        remoteCid:
          "bafybeiremoteconflict00000000000000000000000000000000000000",
      },
    });
    const session = await createOpenSession({
      editor: slidesEditor,
      bundleCid,
      storage,
    });
    await session.apply("update_deck_meta", { title: "Conflict Deck" });
    const conflict = await session.save();
    expect(conflict.status).toBe("conflict");
    if (conflict.status === "conflict") {
      expect(conflict.uri).toBe("ipab://swarm/decks/review.deck");
      expect(conflict.remoteCid).toContain("bafybeiremoteconflict");
    }
    await session.close();
  });

  it("handles empty slug, outline-only (0-slide) deck, and render cache errors", async () => {
    // Punctuation-only title + no description + no reveal width/height
    const { storage, bundleCid } = createMemoryStorage();
    const session = await createOpenSession({
      editor: slidesEditor,
      bundleCid,
      storage,
    });
    await session.apply("update_deck_meta", {
      title: "!!!",
      description: null,
      reveal: null,
    });
    const exported = parseResultJson<{ filename: string; html: string }>(
      await session.query("export_html", {}),
    );
    expect(exported.filename).toBe("slides-deck.html");
    expect(exported.html).toContain("1280px");
    await session.close();

    // Outline-only (0-slide) deck works cleanly in render_deck and export_html
    const outlineStore = createMemoryStorage(
      createSampleFiles(createOutlineOnlyDeck()),
    );
    const outlineSession = await createOpenSession({
      editor: slidesEditor,
      bundleCid: outlineStore.bundleCid,
      storage: outlineStore.storage,
    });
    const outlineRendered = parseResultJson<{
      sectionsHtml: string;
      slides: unknown[];
    }>(await outlineSession.query("render_deck", {}));
    expect(outlineRendered.sectionsHtml).toBe("");
    expect(outlineRendered.slides).toEqual([]);
    const outlineExport = parseResultJson<{ html: string }>(
      await outlineSession.query("export_html", {}),
    );
    expect(outlineExport.html).not.toContain(DECK_PLAN_SENTINEL);
    expect(outlineExport.html).not.toContain(SECTION_PLAN_SENTINEL);
    await outlineSession.close();

    // Failing template source clears component cache
    const { loadCachedTemplateComponent, getHostModules } =
      await import("../src/render.js");
    await expect(
      loadCachedTemplateComponent("export default 123;", getHostModules()),
    ).rejects.toThrow();
  });

  it("handles large decks (> 120 KiB inline) over MCP render_deck and export_html", async () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    const baseFiles = createSampleFiles();
    const files: Record<string, Uint8Array> = { ...baseFiles };
    for (let i = 1; i <= 12; i += 1) {
      const padded = String(i).padStart(2, "0");
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"><!-- ${"d".repeat(3200)} --><text x="10" y="20">Diagram ${padded}</text></svg>`;
      files[`assets/diagram-${padded}.svg`] = encode(svg);
    }
    const largeBinarySvg = `<svg xmlns="http://www.w3.org/2000/svg"><!-- ${"z".repeat(80_000)} --></svg>`;
    files["assets/huge.svg"] = encode(largeBinarySvg);

    const slides = Array.from({ length: 25 }, (_, idx) => {
      const n = idx + 1;
      if (n <= 12) {
        const padded = String(n).padStart(2, "0");
        return {
          id: `slide-${padded}`,
          template: "title-hero",
          notes: `Notes for slide ${padded}`,
          data: {
            headline: `Slide ${padded}: Architecture Deep Dive`,
            subtitle: `Detailed discussion ${"summary ".repeat(20)}`,
            logo: `assets/diagram-${padded}.svg`,
          },
        };
      }
      return {
        id: `slide-${String(n).padStart(2, "0")}`,
        template: "bullet-list",
        notes: `Bullet notes ${n}`,
        data: {
          heading: `Section Topic ${n}`,
          items: [
            `Point A for slide ${n}`,
            `Point B for slide ${n}`,
            `Point C for slide ${n}`,
          ],
        },
      };
    });

    files["deck.yaml"] = encode(
      YAML.stringify({
        version: 2,
        title: "Large Silvermoon Sharing Deck",
        description: "25 slides + 12 large SVGs",
        reveal: { transition: "slide", width: 1280, height: 720 },
        sections: [
          {
            id: "sec-main",
            title: "Main Presentation",
            slides,
          },
        ],
      }),
    );

    const { storage, bundleCid } = createMemoryStorage(files);
    const session = await createOpenSession({
      editor: slidesEditor,
      bundleCid,
      storage,
    });
    const server = createEditorMcpServer(slidesEditor, session, {
      readAppAsset: mockReadAppAsset,
    });
    const client = new Client({ name: "large-deck-client", version: "0.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const renderRes = await client.callTool({
        name: "render_deck",
        arguments: { revision: 0 },
      });
      expect(renderRes.isError).toBeFalsy();
      const rendered = parseResultJson<{
        slides: unknown[];
        sectionsHtml: string;
      }>(renderRes);
      expect(rendered.slides).toHaveLength(25);
      expect(rendered.sectionsHtml).toContain("data:image/svg+xml;base64,");
      expect(rendered.sectionsHtml).toContain(
        "Slide 12: Architecture Deep Dive",
      );

      const exportRes = await client.callTool({
        name: "export_html",
        arguments: {},
      });
      expect(exportRes.isError).toBeFalsy();
      const exported = parseResultJson<{ filename: string; html: string }>(
        exportRes,
      );
      expect(exported.filename).toBe("large-silvermoon-sharing-deck.html");
      expect(Buffer.byteLength(exported.html, "utf8")).toBeGreaterThan(
        64 * 1024,
      );
      expect(exported.html).toContain("data:image/svg+xml;base64,");
    } finally {
      await client.close();
      await server.close();
      await session.close();
    }
  });
});
