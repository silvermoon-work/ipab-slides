import {
  runSlideTemplateViewer,
  type RunSlideTemplateViewerOptions,
} from "./runtime.js";

declare const ipab: RunSlideTemplateViewerOptions["context"];

void (async () => {
  const args = process.argv.slice(2).filter((value) => value !== "--no-open");
  const folder =
    args.length === 2 && args[0] === "--folder" ? args[1] : undefined;
  if (!folder && (args.length !== 1 || args[0] === "--folder")) {
    throw new Error(
      "Expected one slide-template Bundle CID or folder, or --folder PATH.",
    );
  }
  await runSlideTemplateViewer({
    ...(ipab !== undefined ? { context: ipab } : {}),
    ...(folder ? { folder } : { source: args[0]! }),
    frontendRoot: "resources/web",
  });
})().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
