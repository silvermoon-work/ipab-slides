import { runViewer } from "@ipab/viewer-sdk";
import { slideTemplateViewer } from "./runtime.js";

void runViewer({ viewer: slideTemplateViewer }).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
