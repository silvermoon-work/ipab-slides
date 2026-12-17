import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { supportedTypes } from "@ipab/viewer-sdk";
import { prepareApp } from "@ipab/cli/devtools";

const distDir = fileURLToPath(new URL("../dist", import.meta.url));
mkdirSync(distDir, { recursive: true });
const work = mkdtempSync(join(distDir, ".ipab-slide-template-viewer-build-"));
const cli = join(
  dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
  "dist",
  "main.js",
);
try {
  const definitionPath = join(work, "viewer.mjs");
  await build({
    entryPoints: [
      fileURLToPath(new URL("../src/server/runtime.ts", import.meta.url)),
    ],
    outfile: definitionPath,
    platform: "node",
    format: "esm",
    bundle: true,
    packages: "external",
  });
  const { slideTemplateViewer } = await import(
    pathToFileURL(definitionPath).href
  );
  const types = await supportedTypes(slideTemplateViewer);
  await prepareApp(fileURLToPath(new URL("../", import.meta.url)), {
    replace: true,
    supportedTypes: types.map(({ type }) => type),
  });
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
