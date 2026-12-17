import {
  defineViewer,
  type CallToolResult,
  type ViewerCodec,
  type ViewerOperator,
  type ViewerQuery,
  type ViewerQueryContext,
} from "@ipab/viewer-sdk";
import type { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  discoverMountedTemplates,
  isSafeRelativePath,
  parseSlideDeck,
  parseSlideTemplate,
  slideDeckType,
  stringifySlideDeck,
  validateSlideData,
  type SlideDeckDocument,
  type SlideDeckItem,
  type SlideDeckSection,
} from "@ipab/slides-spec";
import YAML from "yaml";
import {
  applyExactPermutation,
  deleteSectionInputSchema,
  deleteSlideInputSchema,
  emptyInputSchema,
  listTemplateSummaries,
  listTemplatesOutputSchema,
  MAX_TEXT_FILE_BYTES,
  readBoundedText,
  readDeckOutputSchema,
  registerSlideResources,
  resourcesFor,
  reorderSectionsInputSchema,
  reorderSlidesInputSchema,
  resolveOptionalField,
  slidesModel,
  stripUndefinedReveal,
  stripUndefinedTheme,
  updateDeckMetaInputSchema,
  upsertSectionInputSchema,
  upsertSlideInputSchema,
  validateDeckSlides,
  type MountedTemplateEntry,
  type SlidesWorkingModel,
} from "./model.js";
import {
  getHostModules,
  loadCachedTemplateComponent,
  renderModelDeck,
  readBundleAsset,
  buildStandaloneHtml,
  type CachedAsset,
} from "./render.js";
import {
  projectionInputSchema,
  slidesViewStateSchema,
  type SlidesViewState,
} from "./view-state.js";

export { supportedTypes } from "@ipab/viewer-sdk";

export const SLIDES_VIEW_URI = "ui://ipab-slides/index.html";

function toolData(value: object): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: { ...value },
  };
}

function deckResult(
  model: Readonly<SlidesWorkingModel>,
  deck: SlideDeckDocument,
) {
  return { model: { ...model, deck }, result: toolData(deck) };
}

function pagedProjection(
  description: string,
  project: (
    model: Readonly<SlidesWorkingModel>,
    context: ViewerQueryContext,
  ) => Promise<object>,
): ViewerQuery<SlidesWorkingModel, z.infer<typeof projectionInputSchema>> {
  const pending = new Map<
    string,
    { json: string; revision: number; sessionId: string | null }
  >();
  return {
    description: `${description} Returns immutable JSON pages. Concatenate json; continue with resultId, revision and offset=nextOffset until null. Restart on expiry or revision changes.`,
    input: projectionInputSchema,
    viewUri: SLIDES_VIEW_URI,
    async execute(model, input, context) {
      const { revision, sessionId, signal } = context;
      signal.throwIfAborted();
      if (input.revision !== undefined && input.revision !== revision) {
        throw new Error("Deck revision changed; restart the projection query");
      }
      const offset = input.offset ?? 0;
      let resultId = input.resultId;
      let json: string;
      if (resultId !== undefined) {
        if (input.revision === undefined)
          throw new Error("Continuation queries require revision");
        const result = pending.get(resultId);
        if (
          !result ||
          result.revision !== revision ||
          result.sessionId !== sessionId
        ) {
          throw new Error("Projection expired; restart the query");
        }
        json = result.json;
      } else {
        if (offset !== 0)
          throw new Error("Continuation queries require resultId and revision");
        json = JSON.stringify(await project(model, context));
        signal.throwIfAborted();
        resultId = randomUUID();
        pending.set(resultId, { json, revision, sessionId });
        if (pending.size > 4) pending.delete(pending.keys().next().value!);
      }
      if (offset >= json.length)
        throw new Error("Projection offset is out of range");
      // Leave room for JSON escaping and the MCP envelope in a 1 MiB IPC frame.
      const end = Math.min(offset + 64 * 1024, json.length);
      return {
        content: [
          {
            type: "text",
            text: `Deck projection at revision ${revision}, offset ${offset}.`,
          },
        ],
        structuredContent: {
          resultId,
          revision,
          json: json.slice(offset, end),
          nextOffset: end < json.length ? end : null,
        },
      };
    },
  };
}

export const slideDeckCodec: ViewerCodec<SlidesWorkingModel> = {
  type: slideDeckType,
  async load(bundle, { signal }) {
    signal?.throwIfAborted();
    const deckText = await readBoundedText(
      await bundle.readFile(bundle.manifest.entry, signal ? { signal } : {}),
      MAX_TEXT_FILE_BYTES,
      `Deck entry "${bundle.manifest.entry}"`,
      signal,
    );
    const deck = parseSlideDeck(YAML.parse(deckText) as unknown);

    const aliases = discoverMountedTemplates(bundle.files);
    const host = getHostModules();
    const templates: Record<string, MountedTemplateEntry> = {};
    const consumed = new Set([
      bundle.manifest.entry,
      bundle.manifest.type,
      ".bundle.yaml",
    ]);

    for (const alias of aliases) {
      signal?.throwIfAborted();
      const manifestPath = `templates/${alias}/template.yaml`;
      consumed.add(manifestPath);
      const manifestText = await readBoundedText(
        await bundle.readFile(manifestPath, signal ? { signal } : {}),
        MAX_TEXT_FILE_BYTES,
        `Template manifest "${manifestPath}"`,
        signal,
      );
      const manifest = parseSlideTemplate(YAML.parse(manifestText) as unknown);

      if (!isSafeRelativePath(manifest.implementation.entry)) {
        throw new Error(
          `Template "${alias}" has unsafe entry path "${manifest.implementation.entry}"`,
        );
      }
      const entryPath = `templates/${alias}/${manifest.implementation.entry}`;
      consumed.add(entryPath);
      const sourceCode = await readBoundedText(
        await bundle.readFile(entryPath, signal ? { signal } : {}),
        MAX_TEXT_FILE_BYTES,
        `Template entry "${entryPath}"`,
        signal,
      );

      const styles: string[] = [];
      for (const styleRel of manifest.implementation.styles ?? []) {
        if (!isSafeRelativePath(styleRel)) {
          throw new Error(
            `Template "${alias}" has unsafe style path "${styleRel}"`,
          );
        }
        const stylePath = `templates/${alias}/${styleRel}`;
        consumed.add(stylePath);
        const css = await readBoundedText(
          await bundle.readFile(stylePath, signal ? { signal } : {}),
          MAX_TEXT_FILE_BYTES,
          `Template style "${stylePath}"`,
          signal,
        );
        styles.push(css);
      }

      await loadCachedTemplateComponent(sourceCode, host);

      templates[alias] = {
        alias,
        manifest,
        sourceCode,
        styles,
      };
    }

    validateDeckSlides(deck, templates);
    const assets: Record<string, string> = {};
    const cache = new Map<string, CachedAsset>();
    for (const path of bundle.files) {
      if (consumed.has(path)) continue;
      signal?.throwIfAborted();
      assets[path] = (
        await readBundleAsset(bundle, path, cache, signal)
      ).dataUri;
    }
    return {
      deck,
      resourcesKey: registerSlideResources({ templates, assets }),
    };
  },
  save(model, { bundle, signal }) {
    signal?.throwIfAborted();
    validateDeckSlides(model.deck, resourcesFor(model).templates);
    const yaml = stringifySlideDeck(model.deck);
    const encoded = new TextEncoder().encode(yaml);
    if (encoded.byteLength > MAX_TEXT_FILE_BYTES) {
      throw new Error(
        `Serialized deck entry exceeds ${MAX_TEXT_FILE_BYTES} bytes`,
      );
    }
    return { [bundle.manifest.entry]: encoded };
  },
};

export const readDeck: ViewerQuery<SlidesWorkingModel, object> = {
  description: "Read the deck, sections, plans and mounted template summaries.",
  input: emptyInputSchema,
  viewUri: SLIDES_VIEW_URI,
  execute: (model) =>
    toolData(
      readDeckOutputSchema.parse({
        deck: model.deck,
        templates: listTemplateSummaries(resourcesFor(model).templates),
      }),
    ),
};

export const renderDeck = pagedProjection(
  "Render an isolated deck snapshot with inline assets.",
  (model, { revision }) => renderModelDeck(model, { revision }),
);

export const listTemplates: ViewerQuery<SlidesWorkingModel, object> = {
  description:
    "List mounted templates with JSON Schemas, examples and usage guidance.",
  input: emptyInputSchema,
  execute: (model) =>
    toolData(
      listTemplatesOutputSchema.parse({
        templates: listTemplateSummaries(resourcesFor(model).templates),
      }),
    ),
};

export const exportHtml = pagedProjection(
  "Export an offline standalone HTML presentation, excluding planning notes.",
  async (model, { revision }) => {
    const rendered = await renderModelDeck(model, { revision });
    const slug = model.deck.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return {
      filename: `${slug || "slides-deck"}.html`,
      html: buildStandaloneHtml(rendered),
    };
  },
);

export const updateDeckMeta: ViewerOperator<
  SlidesWorkingModel,
  z.infer<typeof updateDeckMetaInputSchema>
> = {
  description:
    "Update deck metadata, theme or reveal config. Null clears optional fields. Use save to persist.",
  input: updateDeckMetaInputSchema,
  apply: (model, input) => {
    const current = model.deck;
    const nextTitle = input.title ?? current.title;
    const nextDescription = resolveOptionalField(
      current.description,
      input.description,
    );
    const nextPlan = resolveOptionalField(current.plan, input.plan);
    const nextTheme =
      input.theme === undefined
        ? current.theme
        : input.theme === null
          ? undefined
          : stripUndefinedTheme(input.theme);
    const nextReveal =
      input.reveal === undefined
        ? current.reveal
        : input.reveal === null
          ? undefined
          : stripUndefinedReveal(input.reveal);

    const nextDeck: SlideDeckDocument = parseSlideDeck({
      version: current.version,
      title: nextTitle,
      ...(nextDescription !== undefined
        ? { description: nextDescription }
        : {}),
      ...(nextPlan !== undefined ? { plan: nextPlan } : {}),
      ...(nextTheme !== undefined ? { theme: nextTheme } : {}),
      ...(nextReveal !== undefined ? { reveal: nextReveal } : {}),
      sections: current.sections,
    });

    return deckResult(model, nextDeck);
  },
};

export const upsertSection: ViewerOperator<
  SlidesWorkingModel,
  z.infer<typeof upsertSectionInputSchema>
> = {
  description:
    "Create or update a section, preserving slides and omitted optional fields.",
  input: upsertSectionInputSchema,
  apply: (model, input) => {
    const sections = [...model.deck.sections];
    const existingIndex = sections.findIndex(
      (section) => section.id === input.id,
    );
    const existing = existingIndex >= 0 ? sections[existingIndex] : undefined;

    const nextDescription = resolveOptionalField(
      existing?.description,
      input.description,
    );
    const nextPlan = resolveOptionalField(existing?.plan, input.plan);

    const nextSection: SlideDeckSection = {
      id: input.id,
      title: input.title,
      ...(nextDescription !== undefined
        ? { description: nextDescription }
        : {}),
      ...(nextPlan !== undefined ? { plan: nextPlan } : {}),
      slides: existing ? existing.slides : [],
    };

    if (existingIndex >= 0) {
      if (input.index === undefined) {
        sections[existingIndex] = nextSection;
      } else {
        sections.splice(existingIndex, 1);
        const targetIndex = Math.min(input.index, sections.length);
        sections.splice(targetIndex, 0, nextSection);
      }
    } else if (input.index !== undefined) {
      const targetIndex = Math.min(input.index, sections.length);
      sections.splice(targetIndex, 0, nextSection);
    } else {
      sections.push(nextSection);
    }

    const nextDeck = parseSlideDeck({
      ...model.deck,
      sections,
    });
    return deckResult(model, nextDeck);
  },
};

export const deleteSection: ViewerOperator<
  SlidesWorkingModel,
  z.infer<typeof deleteSectionInputSchema>
> = {
  description: "Delete a section. Non-empty sections require force: true.",
  input: deleteSectionInputSchema,
  apply: (model, input) => {
    const existing = model.deck.sections.find(
      (section) => section.id === input.id,
    );
    if (!existing) {
      throw new Error(`Section "${input.id}" not found`);
    }
    if (existing.slides.length > 0 && input.force !== true) {
      throw new Error(
        `Section "${input.id}" is not empty (${existing.slides.length} slides); pass force: true to delete it and its slides`,
      );
    }
    const sections = model.deck.sections.filter(
      (section) => section.id !== input.id,
    );
    const nextDeck = parseSlideDeck({
      ...model.deck,
      sections,
    });
    return deckResult(model, nextDeck);
  },
};

export const reorderSections: ViewerOperator<
  SlidesWorkingModel,
  z.infer<typeof reorderSectionsInputSchema>
> = {
  description: "Reorder sections using an exact permutation of section ids.",
  input: reorderSectionsInputSchema,
  apply: (model, input) => {
    const reordered = applyExactPermutation(
      model.deck.sections,
      input.ids,
      "section",
    );
    const nextDeck = parseSlideDeck({
      ...model.deck,
      sections: reordered,
    });
    return deckResult(model, nextDeck);
  },
};

export const upsertSlide: ViewerOperator<
  SlidesWorkingModel,
  z.infer<typeof upsertSlideInputSchema>
> = {
  description:
    "Create, update or move a slide. New slides require sectionId. Omitted notes/plan are preserved; null clears them.",
  input: upsertSlideInputSchema,
  apply: (model, input) => {
    const template = resourcesFor(model).templates[input.template];
    if (!template) {
      throw new Error(`Template "${input.template}" is not mounted in bundle`);
    }
    validateSlideData(template.manifest, input.data);

    let existingSectionIndex = -1;
    let existingSlideIndex = -1;
    for (const [secIdx, section] of model.deck.sections.entries()) {
      const idx = section.slides.findIndex((slide) => slide.id === input.id);
      if (idx >= 0) {
        existingSectionIndex = secIdx;
        existingSlideIndex = idx;
        break;
      }
    }

    const existingSlide =
      existingSectionIndex >= 0
        ? model.deck.sections[existingSectionIndex]!.slides[existingSlideIndex]
        : undefined;

    const targetSectionId =
      existingSectionIndex >= 0
        ? (input.sectionId ?? model.deck.sections[existingSectionIndex]!.id)
        : input.sectionId;

    if (!targetSectionId) {
      throw new Error(
        `sectionId is required when creating a new slide "${input.id}"`,
      );
    }

    const targetSectionIndex = model.deck.sections.findIndex(
      (section) => section.id === targetSectionId,
    );
    if (targetSectionIndex < 0) {
      throw new Error(`Section "${targetSectionId}" not found`);
    }

    const nextNotes = resolveOptionalField(existingSlide?.notes, input.notes);
    const nextPlan = resolveOptionalField(existingSlide?.plan, input.plan);

    const nextSlide: SlideDeckItem = {
      id: input.id,
      template: input.template,
      ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
      ...(nextPlan !== undefined ? { plan: nextPlan } : {}),
      data: input.data,
    };

    const sections = model.deck.sections.map((section) => ({
      ...section,
      slides: [...section.slides],
    }));

    if (existingSectionIndex >= 0) {
      if (existingSectionIndex === targetSectionIndex) {
        const targetSlides = sections[targetSectionIndex]!.slides;
        if (input.index === undefined) {
          targetSlides[existingSlideIndex] = nextSlide;
        } else {
          targetSlides.splice(existingSlideIndex, 1);
          const insertIndex = Math.min(input.index, targetSlides.length);
          targetSlides.splice(insertIndex, 0, nextSlide);
        }
      } else {
        sections[existingSectionIndex]!.slides.splice(existingSlideIndex, 1);
        const targetSlides = sections[targetSectionIndex]!.slides;
        if (input.index !== undefined) {
          const insertIndex = Math.min(input.index, targetSlides.length);
          targetSlides.splice(insertIndex, 0, nextSlide);
        } else {
          targetSlides.push(nextSlide);
        }
      }
    } else {
      const targetSlides = sections[targetSectionIndex]!.slides;
      if (input.index !== undefined) {
        const insertIndex = Math.min(input.index, targetSlides.length);
        targetSlides.splice(insertIndex, 0, nextSlide);
      } else {
        targetSlides.push(nextSlide);
      }
    }

    const nextDeck = parseSlideDeck({
      ...model.deck,
      sections,
    });
    return deckResult(model, nextDeck);
  },
};

export const deleteSlide: ViewerOperator<
  SlidesWorkingModel,
  z.infer<typeof deleteSlideInputSchema>
> = {
  description: "Delete a slide by its globally unique id.",
  input: deleteSlideInputSchema,
  apply: (model, input) => {
    const exists = model.deck.sections.some((section) =>
      section.slides.some((slide) => slide.id === input.id),
    );
    if (!exists) {
      throw new Error(`Slide "${input.id}" not found`);
    }
    const sections = model.deck.sections.map((section) => ({
      ...section,
      slides: section.slides.filter((slide) => slide.id !== input.id),
    }));
    const nextDeck = parseSlideDeck({
      ...model.deck,
      sections,
    });
    return deckResult(model, nextDeck);
  },
};

export const reorderSlides: ViewerOperator<
  SlidesWorkingModel,
  z.infer<typeof reorderSlidesInputSchema>
> = {
  description:
    "Reorder slides in one section using an exact permutation of slide ids.",
  input: reorderSlidesInputSchema,
  apply: (model, input) => {
    const sectionIndex = model.deck.sections.findIndex(
      (section) => section.id === input.sectionId,
    );
    if (sectionIndex < 0) {
      throw new Error(`Section "${input.sectionId}" not found`);
    }
    const targetSection = model.deck.sections[sectionIndex]!;
    const reorderedSlides = applyExactPermutation(
      targetSection.slides,
      input.ids,
      "slide",
    );
    const sections = model.deck.sections.map((section, idx) =>
      idx === sectionIndex ? { ...section, slides: reorderedSlides } : section,
    );
    const nextDeck = parseSlideDeck({
      ...model.deck,
      sections,
    });
    return deckResult(model, nextDeck);
  },
};

export const slidesViewer = defineViewer({
  name: "ipab-slides-viewer",
  version: "0.0.0",
  model: slidesModel,
  codecs: [slideDeckCodec],
  queries: {
    read_deck: readDeck,
    render_deck: renderDeck,
    list_templates: listTemplates,
    export_html: exportHtml,
  },
  operators: {
    update_deck_meta: updateDeckMeta,
    upsert_section: upsertSection,
    delete_section: deleteSection,
    reorder_sections: reorderSections,
    upsert_slide: upsertSlide,
    delete_slide: deleteSlide,
    reorder_slides: reorderSlides,
  },
  views: [
    {
      name: "slides",
      resourceUri: SLIDES_VIEW_URI,
      assetRoot: "resources/web",
      entry: "resources/web/index.html",
    },
  ],
  viewState: {
    schema: slidesViewStateSchema,
    initial(model): SlidesViewState {
      const firstSlide = model.deck.sections.flatMap(
        (section) => section.slides,
      )[0];
      return {
        slideIndex: 0,
        slideId: firstSlide?.id ?? null,
      };
    },
    description:
      "Currently displayed slide in the presentation viewer (slideIndex and slideId). Updating viewState navigates the viewer without modifying the deck or dirty state.",
  },
});
