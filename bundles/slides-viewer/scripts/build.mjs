import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { prepareApp } from "@ipab/cli/devtools";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = join(
  dirname(fileURLToPath(import.meta.resolve("@ipab/cli/package.json"))),
  "dist",
  "main.js",
);
const distDir = join(root, "dist");
await mkdir(distDir, { recursive: true });
const work = await mkdtemp(join(distDir, ".ipab-slides-build-"));

try {
  const definition = join(work, "definition.mjs");
  await build({
    entryPoints: [join(root, "src", "app.ts")],
    outfile: definition,
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    target: "node22.20",
  });
  const { slidesViewer, supportedTypes } = await import(
    pathToFileURL(definition).href
  );
  await prepareApp(root, {
    replace: true,
    supportedTypes: (await supportedTypes(slidesViewer)).map(
      (item) => item.type,
    ),
  });
  const result = spawnSync(
    process.execPath,
    [
      cli,
      "--state-dir",
      join(work, "state"),
      "bundle",
      "build",
      join(root, "dist", "prepared-app"),
      "--output",
      join(root, "dist", "app.car"),
      "--no-import",
      "--replace",
    ],
    { stdio: "inherit", shell: false },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Bundle build failed (${result.status})`);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
