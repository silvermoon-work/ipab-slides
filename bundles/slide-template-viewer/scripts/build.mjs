import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { slideTemplateType } from "@ipab/slides-spec";
import { prepareApp } from "@ipab/cli/devtools";

await prepareApp(fileURLToPath(new URL("../", import.meta.url)), {
  replace: true,
  supportedTypes: [slideTemplateType],
});
const work = mkdtempSync(
  join(process.cwd(), ".ipab-slide-template-viewer-build-"),
);
const cli = join(
  dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
  "dist",
  "main.js",
);
try {
  const result = spawnSync(
    process.execPath,
    [
      cli,
      "--state-dir",
      join(work, "state"),
      "bundle",
      "build",
      fileURLToPath(new URL("../dist/prepared-app/", import.meta.url)),
      "--output",
      fileURLToPath(new URL("../dist/app.car", import.meta.url)),
      "--no-import",
      "--replace",
    ],
    { stdio: "inherit", shell: false },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
