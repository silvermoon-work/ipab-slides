import { createViewerSession } from "@ipab/viewer-sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { stringifySlideDeck } from "@ipab/slides-spec";
import { slidesViewer, SLIDES_VIEW_URI } from "../src/app.js";
import {
  getHostModules,
  loadCachedTemplateComponent,
  readBundleAsset,
  type CachedAsset,
} from "../src/render.js";
import {
  connectViewer,
  createMemoryBundle,
  createMemoryStorage,
  createSampleFiles,
  createOutlineOnlyDeck,
  DECK_PLAN_SENTINEL,
  SECTION_PLAN_SENTINEL,
  SLIDE_PLAN_SENTINEL,
  SAMPLE_SVG,
  readProjection,
  createSampleDeck,
} from "./fixtures.js";

describe("ViewerDefinition and MCP integration", { tags: ["unit"] }, () => {
  it("declares the offline view and exposes edits and SDK lifecycle to the Agent only", async () => {
    const memory = createMemoryStorage();
    const session = await createViewerSession({
      viewer: slidesViewer,
      ...memory,
    });
    const rpc = await connectViewer(session);
    try {
      expect(slidesViewer.views).toEqual([
        {
          name: "slides",
          resourceUri: SLIDES_VIEW_URI,
          assetRoot: "resources/web",
          entry: "resources/web/index.html",
        },
      ]);
      const { tools } = z
        .object({
          tools: z.array(
            z.object({
              name: z.string(),
              annotations: z
                .object({ readOnlyHint: z.boolean().optional() })
                .optional(),
              _meta: z.object({
                ui: z.object({
                  visibility: z.array(z.string()),
                  resourceUri: z.string().optional(),
                }),
              }),
            }),
          ),
        })
        .parse(await rpc.request("tools/list"));
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "close",
        "delete_section",
        "delete_slide",
        "export_html",
        "get_view_state",
        "list_templates",
        "load_bundle",
        "read_deck",
        "render_deck",
        "reorder_sections",
        "reorder_slides",
        "save",
        "session_state",
        "session_suspend",
        "set_citations",
        "set_view_state",
        "update_deck_meta",
        "upsert_section",
        "upsert_slide",
      ]);
      for (const tool of tools) {
        expect(tool._meta.ui.visibility).toEqual(
          Object.hasOwn(slidesViewer.queries!, tool.name) ||
            ["get_view_state", "set_view_state"].includes(tool.name)
            ? ["model", "app"]
            : ["session_state", "close", "session_suspend"].includes(tool.name)
              ? ["app"]
              : ["model"],
        );
        if (Object.hasOwn(slidesViewer.queries!, tool.name))
          expect(tool.annotations?.readOnlyHint).toBe(true);
      }
      expect(
        (await rpc.call("get_view_state")).structuredContent,
      ).toMatchObject({
        viewState: { slideIndex: 0, slideId: "cover" },
      });
      expect(
        (
          await rpc.call("set_view_state", {
            state: { slideIndex: 1, slideId: "slide-arch" },
          })
        ).structuredContent,
      ).toMatchObject({
        viewState: { slideIndex: 1, slideId: "slide-arch" },
      });
      expect(session.revision).toBe(0);
      expect(session.dirty).toBe(false);
      expect(
        tools.find((tool) => tool.name === "read_deck")?._meta.ui.resourceUri,
      ).toBe(SLIDES_VIEW_URI);
      expect(await rpc.request("resources/list")).toMatchObject({
        resources: [
          expect.objectContaining({
            uri: SLIDES_VIEW_URI,
            mimeType: "text/html;profile=mcp-app",
          }),
        ],
      });
      expect(
        await rpc.request("resources/read", { uri: SLIDES_VIEW_URI }),
      ).toMatchObject({
        contents: [
          expect.objectContaining({ text: "<html>slides view</html>" }),
        ],
      });
      expect((await rpc.call("read_deck")).structuredContent).toMatchObject({
        deck: { title: "Quarterly Architecture Review" },
      });
      expect(
        (await rpc.call("list_templates")).structuredContent?.templates,
      ).toHaveLength(2);
      expect(
        (await rpc.call("update_deck_meta", { title: "Agent edit" })).isError,
      ).toBeFalsy();
      expect(session.dirty).toBe(true);
      expect(
        (await rpc.call("delete_section", { id: "sec-intro" })).isError,
      ).toBe(true);
      expect((await rpc.call("save")).structuredContent).toMatchObject({
        status: "saved",
        revision: 1,
      });
      expect(session.dirty).toBe(false);
      expect((await rpc.call("session_state")).structuredContent).toMatchObject(
        {
          meta: {
            revision: 1,
            dirty: false,
            confirmedCid: session.confirmedCid,
          },
        },
      );
      expect((await rpc.call("close")).isError).toBeFalsy();
      expect(memory.submitted).toEqual([session.confirmedCid]);
    } finally {
      await rpc.close();
    }
  });

  it("inlines assets, exports without plans and supports Agent references without changing the model", async () => {
    const memory = createMemoryStorage();
    const session = await createViewerSession({
      viewer: slidesViewer,
      ...memory,
    });
    const rpc = await connectViewer(session);
    try {
      const rendered = await readProjection((input) =>
        rpc.call("render_deck", input),
      );
      const dataUri = `data:image/svg+xml;base64,${Buffer.from(SAMPLE_SVG).toString("base64")}`;
      expect(rendered.sectionsHtml).toContain(dataUri);
      const exported = await readProjection((input) =>
        rpc.call("export_html", input),
      );
      expect(exported.filename).toBe("quarterly-architecture-review.html");
      expect(exported.html).toContain(dataUri);
      expect(exported.html).toContain("Welcome everyone to the review.");
      for (const sentinel of [
        DECK_PLAN_SENTINEL,
        SECTION_PLAN_SENTINEL,
        SLIDE_PLAN_SENTINEL,
      ]) {
        expect(rendered.sectionsHtml).not.toContain(sentinel);
        expect(exported.html).not.toContain(sentinel);
      }
      for (const unit of ["ratio", "px"]) {
        const directive = {
          citations: [
            {
              locator: "slide:agenda/canvas",
              ref: 4,
              region: { x: 0.1, y: 0.2, width: 0.3, height: 0.4, unit },
            },
          ],
          focus: 4,
          panelOpen: true,
          picking: true,
          scroll: false,
        };
        expect(
          (await rpc.call("set_citations", directive)).structuredContent,
        ).toMatchObject({
          citations: directive,
          revision: 0,
        });
      }
      expect(session.dirty).toBe(false);
      expect(
        (await rpc.call("set_citations", { citations: [] })).isError,
      ).toBeFalsy();
      expect(
        (
          await rpc.call("set_citations", {
            citations: [
              { locator: "x", region: { x: 0, y: 0, width: 0, height: 1 } },
            ],
          })
        ).isError,
      ).toBe(true);
    } finally {
      await rpc.close();
    }
  });

  it("uses SDK force protection for load_bundle, preserves snapshots and supports readonly sessions", async () => {
    const memory = createMemoryStorage();
    const nextCid =
      "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzda";
    memory.savedFiles.set(nextCid, createSampleFiles(createOutlineOnlyDeck()));
    const session = await createViewerSession({
      viewer: slidesViewer,
      ...memory,
    });
    const rpc = await connectViewer(session);
    try {
      await session.apply("update_deck_meta", { title: "Unsaved" });
      expect(
        (await rpc.call("load_bundle", { bundleCid: nextCid })).isError,
      ).toBe(true);
      expect(session.model.deck.title).toBe("Unsaved");
      expect(
        (await rpc.call("load_bundle", { bundleCid: nextCid, force: true }))
          .isError,
      ).toBeFalsy();
      expect(session.model.deck.title).toBe("Planned Architecture Talk");
      expect(session.dirty).toBe(false);
      await session.apply("update_deck_meta", { title: "!!!", reveal: null });
      const exported = await readProjection((input) =>
        rpc.call("export_html", input),
      );
      expect(exported.filename).toBe("slides-deck.html");
      expect(exported.html).toContain("1280px");
      expect(
        await readProjection((input) => rpc.call("render_deck", input)),
      ).toMatchObject({ slides: [], sectionsHtml: "" });
    } finally {
      await rpc.close();
    }
    const readonly = await createViewerSession({
      viewer: slidesViewer,
      ...memory,
      readOnly: true,
    });
    const readRpc = await connectViewer(readonly);
    try {
      const tools = z
        .object({ tools: z.array(z.object({ name: z.string() })) })
        .parse(await readRpc.request("tools/list"));
      expect(tools.tools.map((tool) => tool.name)).not.toContain("save");
      expect(tools.tools.map((tool) => tool.name)).not.toContain(
        "upsert_slide",
      );
      await expect(
        readonly.apply("delete_slide", { id: "cover" }),
      ).rejects.toThrow();
    } finally {
      await readRpc.close();
    }
  });

  it("bounds and caches asset reads, retains unused assets for later edits, and reports template failures", async () => {
    const files = createSampleFiles();
    files["assets/later.svg"] = new TextEncoder().encode("<svg>later</svg>");
    const memory = createMemoryStorage(files);
    const session = await createViewerSession({
      viewer: slidesViewer,
      ...memory,
    });
    await session.apply("upsert_slide", {
      id: "cover",
      template: "title-hero",
      data: { headline: "Later", logo: "assets/later.svg" },
    });
    expect(
      (await readProjection((input) => session.query("render_deck", input)))
        .sectionsHtml,
    ).toContain(Buffer.from("<svg>later</svg>").toString("base64"));
    const bundle = await createMemoryBundle(files);
    const cache = new Map<string, CachedAsset>();
    const first = await readBundleAsset(bundle, "./assets/logo.svg", cache);
    expect(await readBundleAsset(bundle, "assets/logo.svg", cache)).toBe(first);
    await expect(readBundleAsset(bundle, "missing.svg", cache)).rejects.toThrow(
      "Asset not found",
    );
    await expect(readBundleAsset(bundle, "../secret", cache)).rejects.toThrow(
      "Unsafe asset path",
    );
    await expect(
      loadCachedTemplateComponent("export default 123;", getHostModules()),
    ).rejects.toThrow();
    await expect(
      loadCachedTemplateComponent("export default 123;", getHostModules()),
    ).rejects.toThrow();
    await session.abort();
  });

  it("transfers large inline presentations in bounded revision-checked pages over MCP", async () => {
    const files = createSampleFiles();
    files["assets/unused.png"] = new Uint8Array(2 * 1024 * 1024).fill(127);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><!--${"z".repeat(80_000)}--></svg>`;
    files["assets/huge.svg"] = new TextEncoder().encode(svg);
    files["deck.yaml"] = new TextEncoder().encode(
      stringifySlideDeck({
        ...createSampleDeck(),
        sections: [
          {
            id: "main",
            title: "Main",
            slides: Array.from({ length: 25 }, (_, index) => ({
              id: `slide-${index}`,
              template: "title-hero",
              data: { headline: `Slide ${index}`, logo: "assets/huge.svg" },
            })),
          },
        ],
      }),
    );
    const memory = createMemoryStorage(files);
    const session = await createViewerSession({
      viewer: slidesViewer,
      ...memory,
    });
    const rpc = await connectViewer(session);
    try {
      for (const name of ["render_deck", "export_html"]) {
        let pages = 0;
        const value = await readProjection(async (input) => {
          const result = await rpc.call(name, input);
          expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(
            1024 * 1024,
          );
          pages++;
          return result;
        });
        expect(pages).toBeGreaterThan(1);
        expect(JSON.stringify(value)).toContain(
          Buffer.from(svg).toString("base64"),
        );
      }
      for (const input of [
        { offset: 1 },
        { revision: 0, offset: 99_999_999 },
      ]) {
        expect((await rpc.call("render_deck", input)).isError).toBe(true);
      }
      const first = (await rpc.call("render_deck")).structuredContent!;
      const resultId = z.string().parse(first.resultId);
      expect(
        (await rpc.call("render_deck", { resultId, offset: 1 })).isError,
      ).toBe(true);
      expect(
        (
          await rpc.call("render_deck", {
            resultId,
            revision: 0,
            offset: 99_999_999,
          })
        ).isError,
      ).toBe(true);
      expect(
        (await rpc.call("render_deck", { resultId, revision: 0, offset: 0 }))
          .structuredContent,
      ).toEqual(first);
      for (let index = 0; index < 4; index++) await rpc.call("render_deck");
      const expired = await rpc.call("render_deck", {
        resultId,
        revision: 0,
        offset: 0,
      });
      expect(expired.isError).toBe(true);
      expect(JSON.stringify(expired.content)).toContain("Projection expired");
      await session.apply("update_deck_meta", { title: "New revision" });
      const stale = await rpc.call("render_deck", {
        resultId,
        revision: 0,
        offset: 64 * 1024,
      });
      expect(stale.isError).toBe(true);
      expect(JSON.stringify(stale.content)).toContain("Deck revision changed");
      expect(
        Buffer.byteLength(JSON.stringify(await rpc.call("session_state"))),
      ).toBeLessThan(1024 * 1024);
      expect(session.model).not.toHaveProperty("assets");
      expect(session.model).not.toHaveProperty("templates");
      const saved = await session.save();
      expect(saved.status).toBe("saved");
    } finally {
      await rpc.close();
    }
  });
});
