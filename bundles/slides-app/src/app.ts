import {
  defineEditor,
  type BundleCodec,
  type CallToolResult,
  type EditorOperator,
  type EditorQuery,
} from "@ipab/open-sdk/editor";
import {
  discoverMountedTemplates,
  isSafeRelativePath,
  normalizeAssetPath,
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
import type { z } from "zod";
import {
  applyExactPermutation,
  deleteSectionInputSchema,
  deleteSlideInputSchema,
  emptyInputSchema,
  listTemplateSummaries,
  MAX_TEXT_FILE_BYTES,
  readBoundedText,
  renderDeckInputSchema,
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
  buildStandaloneHtml,
  getHostModules,
  loadCachedTemplateComponent,
  readBundleAsset,
  renderModelDeck,
  type CachedAsset,
} from "./render.js";

export { supportedTypes } from "@ipab/open-sdk/editor";

export const SLIDES_VIEW_URI = "ui://slides/editor" as const;

function jsonToolResult(value: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "slides-deck"}.html`;
}

export const slideDeckCodec: BundleCodec<SlidesWorkingModel> = {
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

    for (const alias of aliases) {
      signal?.throwIfAborted();
      const manifestPath = `templates/${alias}/template.yaml`;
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

    const assets: Record<string, string> = {};
    const assetCache = new Map<string, CachedAsset>();
    const reservedFiles = new Set([
      ".bundle.yaml",
      bundle.manifest.type,
      bundle.manifest.entry,
    ]);
    for (const filePath of bundle.files) {
      signal?.throwIfAborted();
      if (reservedFiles.has(filePath) || filePath.startsWith("templates/")) {
        continue;
      }
      let normalized: string;
      try {
        normalized = normalizeAssetPath(filePath);
      } catch {
        continue;
      }
      const asset = await readBundleAsset(
        bundle,
        normalized,
        assetCache,
        signal,
      );
      assets[asset.path] = asset.dataUri;
    }

    validateDeckSlides(deck, templates);
    return { deck, templates, assets };
  },
  save(model, { bundle, signal }) {
    signal?.throwIfAborted();
    validateDeckSlides(model.deck, model.templates);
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

export const readDeckQuery: EditorQuery<
  SlidesWorkingModel,
  z.infer<typeof emptyInputSchema>
> = {
  description:
    "Read the current slide deck document (including sections and deck/section/slide planning notes) and summaries of all mounted templates.",
  input: emptyInputSchema,
  viewUri: SLIDES_VIEW_URI,
  execute: (model) =>
    jsonToolResult({
      deck: model.deck,
      templates: listTemplateSummaries(model.templates),
    }),
};

export const listTemplatesQuery: EditorQuery<
  SlidesWorkingModel,
  z.infer<typeof emptyInputSchema>
> = {
  description:
    "List all mounted slide templates with their metadata, whenToUse guidance, JSON Schema, and example data.",
  input: emptyInputSchema,
  execute: (model) =>
    jsonToolResult({
      templates: listTemplateSummaries(model.templates),
    }),
};

export const renderDeckQuery: EditorQuery<
  SlidesWorkingModel,
  z.infer<typeof renderDeckInputSchema>
> = {
  description:
    "Render the current slide deck into reveal.js HTML sections, theme CSS, template styles, and slide metadata.",
  input: renderDeckInputSchema,
  execute: async (model, input) => {
    const rendered = await renderModelDeck(model, {
      ...(input.revision !== undefined ? { revision: input.revision } : {}),
      assetMap: input.assetMap ?? model.assets,
    });
    return jsonToolResult({ ...rendered });
  },
};

export const exportHtmlQuery: EditorQuery<
  SlidesWorkingModel,
  z.infer<typeof emptyInputSchema>
> = {
  description:
    "Export the current slide deck as a self-contained standalone HTML document with inline assets.",
  input: emptyInputSchema,
  execute: async (model) => {
    const rendered = await renderModelDeck(model, {
      assetMap: model.assets,
    });
    return jsonToolResult({
      filename: slugifyFilename(rendered.title),
      html: buildStandaloneHtml(rendered),
    });
  },
};

export const updateDeckMetaOperator: EditorOperator<
  SlidesWorkingModel,
  z.infer<typeof updateDeckMetaInputSchema>
> = {
  description:
    "Update deck-level metadata (title, description, plan, theme tokens, reveal config). Pass null to clear optional fields. Does not persist until save.",
  input: updateDeckMetaInputSchema,
  apply: (prev, input) => {
    const current = prev.deck;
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

    return {
      model: { ...prev, deck: nextDeck },
      result: jsonToolResult({ ...nextDeck }),
    };
  },
};

export const upsertSectionOperator: EditorOperator<
  SlidesWorkingModel,
  z.infer<typeof upsertSectionInputSchema>
> = {
  description:
    "Create a new section (with empty slides) or update an existing section's title, description, plan, or order index.",
  input: upsertSectionInputSchema,
  apply: (prev, input) => {
    const sections = [...prev.deck.sections];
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
      ...prev.deck,
      sections,
    });
    return {
      model: { ...prev, deck: nextDeck },
      result: jsonToolResult({ ...nextDeck }),
    };
  },
};

export const deleteSectionOperator: EditorOperator<
  SlidesWorkingModel,
  z.infer<typeof deleteSectionInputSchema>
> = {
  description:
    "Delete a section by id. Refuses non-empty sections unless force: true is passed.",
  input: deleteSectionInputSchema,
  apply: (prev, input) => {
    const existing = prev.deck.sections.find(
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
    const sections = prev.deck.sections.filter(
      (section) => section.id !== input.id,
    );
    const nextDeck = parseSlideDeck({
      ...prev.deck,
      sections,
    });
    return {
      model: { ...prev, deck: nextDeck },
      result: jsonToolResult({ ...nextDeck }),
    };
  },
};

export const reorderSectionsOperator: EditorOperator<
  SlidesWorkingModel,
  z.infer<typeof reorderSectionsInputSchema>
> = {
  description:
    "Reorder all sections in the deck using an exact permutation of existing section ids.",
  input: reorderSectionsInputSchema,
  apply: (prev, input) => {
    const reordered = applyExactPermutation(
      prev.deck.sections,
      input.ids,
      "section",
    );
    const nextDeck = parseSlideDeck({
      ...prev.deck,
      sections: reordered,
    });
    return {
      model: { ...prev, deck: nextDeck },
      result: jsonToolResult({ ...nextDeck }),
    };
  },
};

export const upsertSlideOperator: EditorOperator<
  SlidesWorkingModel,
  z.infer<typeof upsertSlideInputSchema>
> = {
  description:
    "Insert or update a slide by id. Requires sectionId when creating a new slide; omitting sectionId on update keeps the slide in its current section. notes and plan preserve existing values when omitted and clear when null.",
  input: upsertSlideInputSchema,
  apply: (prev, input) => {
    const template = prev.templates[input.template];
    if (!template) {
      throw new Error(`Template "${input.template}" is not mounted in bundle`);
    }
    validateSlideData(template.manifest, input.data);

    let existingSectionIndex = -1;
    let existingSlideIndex = -1;
    for (const [secIdx, section] of prev.deck.sections.entries()) {
      const idx = section.slides.findIndex((slide) => slide.id === input.id);
      if (idx >= 0) {
        existingSectionIndex = secIdx;
        existingSlideIndex = idx;
        break;
      }
    }

    const existingSlide =
      existingSectionIndex >= 0
        ? prev.deck.sections[existingSectionIndex]!.slides[existingSlideIndex]
        : undefined;

    const targetSectionId =
      existingSectionIndex >= 0
        ? (input.sectionId ?? prev.deck.sections[existingSectionIndex]!.id)
        : input.sectionId;

    if (!targetSectionId) {
      throw new Error(
        `sectionId is required when creating a new slide "${input.id}"`,
      );
    }

    const targetSectionIndex = prev.deck.sections.findIndex(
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

    const sections = prev.deck.sections.map((section) => ({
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
      ...prev.deck,
      sections,
    });
    return {
      model: { ...prev, deck: nextDeck },
      result: jsonToolResult({ ...nextDeck }),
    };
  },
};

export const deleteSlideOperator: EditorOperator<
  SlidesWorkingModel,
  z.infer<typeof deleteSlideInputSchema>
> = {
  description: "Delete a slide from its section by globally unique id.",
  input: deleteSlideInputSchema,
  apply: (prev, input) => {
    const exists = prev.deck.sections.some((section) =>
      section.slides.some((slide) => slide.id === input.id),
    );
    if (!exists) {
      throw new Error(`Slide "${input.id}" not found`);
    }
    const sections = prev.deck.sections.map((section) => ({
      ...section,
      slides: section.slides.filter((slide) => slide.id !== input.id),
    }));
    const nextDeck = parseSlideDeck({
      ...prev.deck,
      sections,
    });
    return {
      model: { ...prev, deck: nextDeck },
      result: jsonToolResult({ ...nextDeck }),
    };
  },
};

export const reorderSlidesOperator: EditorOperator<
  SlidesWorkingModel,
  z.infer<typeof reorderSlidesInputSchema>
> = {
  description:
    "Reorder all slides within a single section using an exact permutation of that section's slide ids.",
  input: reorderSlidesInputSchema,
  apply: (prev, input) => {
    const sectionIndex = prev.deck.sections.findIndex(
      (section) => section.id === input.sectionId,
    );
    if (sectionIndex < 0) {
      throw new Error(`Section "${input.sectionId}" not found`);
    }
    const targetSection = prev.deck.sections[sectionIndex]!;
    const reorderedSlides = applyExactPermutation(
      targetSection.slides,
      input.ids,
      "slide",
    );
    const sections = prev.deck.sections.map((section, idx) =>
      idx === sectionIndex ? { ...section, slides: reorderedSlides } : section,
    );
    const nextDeck = parseSlideDeck({
      ...prev.deck,
      sections,
    });
    return {
      model: { ...prev, deck: nextDeck },
      result: jsonToolResult({ ...nextDeck }),
    };
  },
};

export const slidesEditor = defineEditor({
  name: "ipab-slides-app",
  version: "0.0.0",
  assetRoot: "resources/web",
  model: slidesModel,
  codecs: [slideDeckCodec],
  queries: {
    read_deck: readDeckQuery,
    list_templates: listTemplatesQuery,
    render_deck: renderDeckQuery,
    export_html: exportHtmlQuery,
  },
  operators: {
    update_deck_meta: updateDeckMetaOperator,
    upsert_section: upsertSectionOperator,
    delete_section: deleteSectionOperator,
    reorder_sections: reorderSectionsOperator,
    upsert_slide: upsertSlideOperator,
    delete_slide: deleteSlideOperator,
    reorder_slides: reorderSlidesOperator,
  },
  views: [
    {
      resourceUri: SLIDES_VIEW_URI,
      name: "IPAB Slides",
      description: "Interactive reveal.js presentation and author view.",
      assetRoot: "resources/web",
      entry: "resources/web/index.html",
    },
  ],
});
