import { runEditor } from "@ipab/open-sdk/editor";
import { slidesEditor } from "./app.js";

void runEditor({
  editor: slidesEditor,
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Slides App failed");
  process.exitCode = 1;
});
