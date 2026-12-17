import type { SlideTemplateManifest } from "@ipab/slides-spec";
import { z } from "zod";

export const previewDataSchema = z
  .json()
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).byteLength <= 64 * 1024,
    "Preview data exceeds 64 KiB",
  );

export const templateViewStateSchema = z
  .object({
    theme: z.enum(["light", "dark"]),
    sourceOpen: z.boolean(),
    preview: z.object({ data: previewDataSchema }).strict().nullable(),
  })
  .strict();

export type TemplateViewState = z.infer<typeof templateViewStateSchema>;

export const DEFAULT_TEMPLATE_VIEW_STATE: TemplateViewState = {
  theme: "light",
  sourceOpen: false,
  preview: null,
};

export type PreviewRenderState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly html: string }
  | { readonly status: "error"; readonly message: string };

export interface TemplateViewData {
  readonly manifest: SlideTemplateManifest;
  readonly exampleHtml: string;
  readonly templateCss: string;
  readonly entrySource: string;
  readonly lightThemeCss: string;
  readonly darkThemeCss: string;
  readonly formattedSchema: string;
  readonly formattedExample: string;
}
