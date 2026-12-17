import { encodeSchema } from "@ipab/bundle/data";
import {
  slideTemplateType,
  type SlideTemplateManifest,
} from "@ipab/slides-spec";
import type { ViewerBundleReader, ViewerSessionState } from "@ipab/viewer-sdk";
import { stringify } from "yaml";
import {
  DEFAULT_TEMPLATE_VIEW_STATE,
  type TemplateViewData,
} from "../src/shared/model.js";

export const INPUT_CID =
  "bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const NEXT_CID =
  "bafkreiabaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const manifest: SlideTemplateManifest = {
  version: 1,
  id: "hero",
  title: "Hero",
  description: "Opening layout",
  whenToUse: "Use for opening slides.",
  runtime: { react: "^19.0.0", modules: ["react"] },
  implementation: { entry: "template.mjs", styles: ["style.css"] },
  schema: {
    type: "object",
    required: ["heading"],
    properties: { heading: { type: "string" } },
  },
  example: { heading: "Hello World" },
};

export const entrySource = `export default function createTemplate({ React }) {
  return function Hero({ data }) {
    return React.createElement("h1", null, data.heading);
  };
}`;

export function stream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

export async function makeBundle(
  cid = INPUT_CID,
  data: unknown = manifest,
  extraFiles: Record<string, string> = {},
): Promise<ViewerBundleReader> {
  const files: Record<string, string> = {
    "template.yaml": stringify(data),
    "template.mjs": entrySource,
    "style.css": ".hero { color: red; }",
    ...extraFiles,
  };
  return {
    cid,
    typeCid: (await encodeSchema(slideTemplateType)).cid.toString(),
    type: slideTemplateType,
    manifest: {
      title: "Hero",
      description: "Opening layout",
      type: ".bundle-type.yaml",
      entry: "template.yaml",
    },
    files: Object.keys(files),
    readFile(path, options) {
      options?.signal?.throwIfAborted();
      const source = files[path];
      if (source === undefined) throw new Error(`Missing file: ${path}`);
      return Promise.resolve(stream(source));
    },
  };
}

export function makeViewData(
  overrides: Partial<TemplateViewData> = {},
): TemplateViewData {
  return {
    manifest,
    exampleHtml:
      '<div><h1>Hello World</h1><p>Opening</p><img alt="Diagram" /><svg aria-label="Icon"></svg><pre></pre></div>',
    templateCss: ".hero { color: red; }",
    entrySource,
    lightThemeCss: ":root { --slide-bg: #fff; }",
    darkThemeCss: ":root { --slide-bg: #000; }",
    formattedSchema: JSON.stringify(manifest.schema, null, 2),
    formattedExample: JSON.stringify(manifest.example, null, 2),
    ...overrides,
  };
}

export function makeState(
  model = makeViewData(),
): ViewerSessionState<TemplateViewData> {
  return {
    model,
    meta: {
      revision: 0,
      confirmedCid: INPUT_CID,
      dirty: false,
      readOnly: true,
      status: "open",
      bundle: { cid: INPUT_CID, typeCid: "template-type" },
      target: null,
      pendingDraft: null,
      viewState: DEFAULT_TEMPLATE_VIEW_STATE,
      viewStateSeq: 0,
    },
  };
}
