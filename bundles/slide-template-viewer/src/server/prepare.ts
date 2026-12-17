import {
  buildThemeCss,
  createDefaultHostModules,
  DARK_THEME_TOKENS,
  DEFAULT_THEME_TOKENS,
  loadSlideTemplateFromSource,
  normalizeAssetPath,
  parseSlideTemplate,
  renderSlideToHtml,
  validateSlideData,
} from "@ipab/slides-spec";
import type { TemplateViewData } from "../shared/model.js";

const MAX_ENTRY_BYTES = 2 * 1024 * 1024;
const MAX_STYLE_BYTES = 512 * 1024;

export async function renderTemplatePreview(
  model: Pick<TemplateViewData, "manifest" | "entrySource">,
  data: unknown,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  validateSlideData(model.manifest, data);
  const host = createDefaultHostModules();
  const component = await loadSlideTemplateFromSource(model.entrySource, host);
  signal.throwIfAborted();
  const html = renderSlideToHtml(
    component,
    {
      data,
      resolveAsset: normalizeAssetPath,
      meta: {
        slideId: "example",
        slideIndex: 0,
        slideCount: 1,
        deckTitle: model.manifest.title,
        templateId: model.manifest.id,
      },
    },
    host,
  );
  if (new TextEncoder().encode(html).byteLength > 1024 * 1024) {
    throw new Error("Preview HTML exceeds 1 MiB");
  }
  return html;
}

export interface PrepareTemplateContext {
  readonly signal: AbortSignal;
  readFile(path: string): Promise<ReadableStream<Uint8Array>>;
}

async function readBoundedText(
  context: PrepareTemplateContext,
  path: string,
  maxBytes: number,
  label: string,
): Promise<string> {
  const { signal } = context;
  signal.throwIfAborted();
  const stream = await context.readFile(path);
  const chunks: Uint8Array[] = [];
  let size = 0;
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        size += chunk.byteLength;
        if (size > maxBytes) {
          throw new Error(
            `${label} "${path}" exceeds the viewer's ${String(maxBytes / 1024)} KiB limit.`,
          );
        }
        chunks.push(chunk);
      },
    }),
    { signal },
  );
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function prepareTemplate(
  data: unknown,
  context: PrepareTemplateContext,
): Promise<TemplateViewData> {
  const { signal } = context;
  const manifest = parseSlideTemplate(data);
  signal.throwIfAborted();

  const entrySource = await readBoundedText(
    context,
    manifest.implementation.entry,
    MAX_ENTRY_BYTES,
    "Template entry",
  );

  const styleParts: string[] = [];
  for (const stylePath of manifest.implementation.styles ?? []) {
    const css = await readBoundedText(
      context,
      stylePath,
      MAX_STYLE_BYTES,
      "Template stylesheet",
    );
    styleParts.push(css);
  }
  const templateCss = styleParts.join("\n").trim();

  signal.throwIfAborted();
  const exampleHtml = await renderTemplatePreview(
    { manifest, entrySource },
    manifest.example,
    signal,
  );

  return {
    manifest,
    exampleHtml,
    templateCss,
    entrySource,
    lightThemeCss: buildThemeCss(DEFAULT_THEME_TOKENS),
    darkThemeCss: buildThemeCss(DARK_THEME_TOKENS),
    formattedSchema: JSON.stringify(manifest.schema, null, 2),
    formattedExample: JSON.stringify(manifest.example, null, 2),
  };
}
