import {
  parseData,
  validateSchemaValue,
  encodeSchema,
} from "@ipab/bundle/data";
import { parseSlideTemplate, slideTemplateType } from "@ipab/slides-spec";
import {
  defineViewer,
  readViewerFile,
  type ViewerCodec,
} from "@ipab/viewer-sdk";
import { z } from "zod";
import {
  DEFAULT_TEMPLATE_VIEW_STATE,
  previewDataSchema,
  templateViewStateSchema,
  type TemplateViewData,
} from "../shared/model.js";
import { prepareTemplate, renderTemplatePreview } from "./prepare.js";

export const TEMPLATE_VIEW_URI = "ui://ipab-slide-template/index.html";
const MAX_STATE_BYTES = 1024 * 1024;
const emptyInput = z.object({}).strict();
const templateViewDataSchema = z.object({
  manifest: z.unknown().transform(parseSlideTemplate),
  exampleHtml: z.string(),
  templateCss: z.string(),
  entrySource: z.string(),
  lightThemeCss: z.string(),
  darkThemeCss: z.string(),
  formattedSchema: z.string(),
  formattedExample: z.string(),
});

export const slideTemplateCodec: ViewerCodec<TemplateViewData> = {
  type: slideTemplateType,
  async load(bundle, { signal }) {
    const data = parseData(
      await readViewerFile(
        await bundle.readFile(bundle.manifest.entry, signal ? { signal } : {}),
        1024 * 1024,
        signal,
      ),
      bundle.type.contentType,
    );
    const schema = await encodeSchema(slideTemplateType);
    let work = 0;
    validateSchemaValue(schema, data, {
      depth: 64,
      charge() {
        if (++work > 100_000) {
          throw new Error("Viewer validation budget exceeded");
        }
      },
    });
    const model = await prepareTemplate(data, {
      signal: signal ?? new AbortController().signal,
      readFile: (path) => bundle.readFile(path, signal ? { signal } : {}),
    });
    signal?.throwIfAborted();
    if (
      new TextEncoder().encode(JSON.stringify(model)).byteLength >
      MAX_STATE_BYTES
    ) {
      throw new Error("Viewer state exceeds 1 MiB");
    }
    return model;
  },
};

export const slideTemplateViewer = defineViewer({
  name: "ipab-slide-template-viewer",
  version: "0.0.0",
  model: templateViewDataSchema,
  codecs: [slideTemplateCodec],
  queries: {
    view_template: {
      description:
        "Open the read-only template viewer with metadata, example preview, schema and source.",
      input: emptyInput,
      viewUri: TEMPLATE_VIEW_URI,
      execute(model) {
        return {
          content: [{ type: "text", text: model.manifest.title }],
          structuredContent: { template: model.manifest },
        };
      },
    },
    template_metadata: {
      description: "Read the template metadata, data contract and example.",
      input: emptyInput,
      execute(model) {
        return {
          content: [{ type: "text", text: model.manifest.whenToUse }],
          structuredContent: { template: model.manifest },
        };
      },
    },
    template_preview: {
      description:
        "Read the example preview, or validate and render optional data against the template schema without editing the Bundle. To show custom data in the UI, set viewState.preview to { data }; reset with preview: null.",
      input: z.object({ data: previewDataSchema.optional() }).strict(),
      async execute(model, input, { signal }) {
        const html =
          input.data === undefined
            ? model.exampleHtml
            : await renderTemplatePreview(model, input.data, signal);
        return {
          content: [{ type: "text", text: html }],
          structuredContent: {
            html,
            templateCss: model.templateCss,
            lightThemeCss: model.lightThemeCss,
            darkThemeCss: model.darkThemeCss,
          },
        };
      },
    },
  },
  views: [
    {
      resourceUri: TEMPLATE_VIEW_URI,
      name: "template",
      assetRoot: "resources/web",
      entry: "resources/web/index.html",
    },
  ],
  viewState: {
    schema: templateViewStateSchema,
    initial: DEFAULT_TEMPLATE_VIEW_STATE,
    description:
      "Temporary read-only presentation: theme ('light'|'dark'), sourceOpen (boolean), preview (null for the Bundle example, or { data: JSON } to try custom data, maximum 64 KiB). Set the complete state; use get_view_state to preserve other fields. Custom data is schema-validated by template_preview; invalid data shows an error, never modifies the template or dirty/revision.",
  },
});
