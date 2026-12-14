import type { OpenSession } from "@ipab/open-sdk";
import {
  createMcpAppServer,
  defineMcpApp,
  type McpAppToolBinding,
} from "@ipab/open-sdk/mcp-apps";
import {
  deleteSectionInputSchema,
  deleteSlideInputSchema,
  emptyInputSchema,
  reorderSectionsInputSchema,
  reorderSlidesInputSchema,
  updateDeckMetaInputSchema,
  upsertSectionInputSchema,
  upsertSlideInputSchema,
} from "./model.js";
import { slidesViewTools } from "./web.js";

export const SLIDES_VIEW_URI = "ui://ipab-slides/index.html";

export function slidesMcpApp(session: OpenSession<unknown>) {
  const actions = [
    [
      "read_deck",
      "readDeck",
      emptyInputSchema,
      "Read the slide deck, including sections, planning notes and template summaries.",
    ],
    [
      "list_templates",
      "listTemplates",
      emptyInputSchema,
      "List mounted templates with metadata, whenToUse guidance, JSON Schema and examples.",
    ],
    [
      "update_deck_meta",
      "updateDeckMeta",
      updateDeckMetaInputSchema,
      "Update title, description, plan, theme or reveal config. Null clears optional fields. Save with checkpoint_deck or finish_deck.",
    ],
    [
      "upsert_section",
      "upsertSection",
      upsertSectionInputSchema,
      "Create an empty section or update its title, description, plan or index.",
    ],
    [
      "delete_section",
      "deleteSection",
      deleteSectionInputSchema,
      "Delete a section. Non-empty sections require force: true.",
    ],
    [
      "reorder_sections",
      "reorderSections",
      reorderSectionsInputSchema,
      "Reorder sections using an exact permutation of section ids.",
    ],
    [
      "upsert_slide",
      "upsertSlide",
      upsertSlideInputSchema,
      "Insert or update a slide. New slides require sectionId; omitted sectionId keeps the existing section. Omitted notes/plan are preserved; null clears them.",
    ],
    [
      "delete_slide",
      "deleteSlide",
      deleteSlideInputSchema,
      "Delete a slide by globally unique id.",
    ],
    [
      "reorder_slides",
      "reorderSlides",
      reorderSlidesInputSchema,
      "Reorder slides in one section using an exact permutation of slide ids.",
    ],
    [
      "checkpoint_deck",
      "checkpoint",
      emptyInputSchema,
      "Save an immutable Bundle snapshot and continue editing.",
    ],
    [
      "finish_deck",
      "finish",
      emptyInputSchema,
      "Save the final Bundle, submit it and close the editing session.",
    ],
  ] as const;

  const tools: McpAppToolBinding[] = actions.map(
    ([name, action, inputSchema, description]) => ({
      name,
      description,
      inputSchema,
      viewUri: SLIDES_VIEW_URI,
      visibility: ["model", "app"],
      annotations: {
        readOnlyHint: action === "readDeck" || action === "listTemplates",
        destructiveHint: name.startsWith("delete_"),
        idempotentHint: !name.startsWith("delete_"),
        openWorldHint: false,
      },
      async handler(input, { signal }) {
        try {
          const value: unknown =
            action === "checkpoint"
              ? await session.checkpoint(signal ? { signal } : {})
              : action === "finish"
                ? await session.finish(signal ? { signal } : {})
                : await session.invoke(action, input, signal);
          return {
            content: [{ type: "text", text: JSON.stringify(value) }],
          };
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "Slides tool execution failed";
          return {
            isError: true,
            content: [
              { type: "text", text: JSON.stringify({ error: message }) },
            ],
          };
        }
      },
    }),
  );

  return defineMcpApp({
    serverInfo: { name: "ipab-slides-app", version: "0.0.0" },
    views: [
      {
        name: "slides",
        resourceUri: SLIDES_VIEW_URI,
        async renderHtml(_session, { readAppAsset, signal }) {
          if (!readAppAsset) throw new Error("Missing App asset reader");
          const bytes = await readAppAsset(
            "resources/web/index.html",
            signal ? { signal } : {},
          );
          return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        },
      },
    ],
    tools: [...tools, ...slidesViewTools(session)],
    lifecycleTools: {
      stateToolName: "getDeckRevision",
      exposeWriteLifecycle: false,
    },
  });
}

export function slidesMcp(session: OpenSession<unknown>) {
  return createMcpAppServer(slidesMcpApp(session), session);
}
