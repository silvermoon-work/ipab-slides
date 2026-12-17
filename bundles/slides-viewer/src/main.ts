import { runViewer } from "@ipab/viewer-sdk";
import { slidesViewer } from "./app.js";

declare const ipab: NonNullable<Parameters<typeof runViewer>[0]["context"]>;

void runViewer({
  context: ipab,
  viewer: slidesViewer,
}).catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Slides Viewer failed",
  );
  process.exitCode = 1;
});
