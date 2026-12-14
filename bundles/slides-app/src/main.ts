import { runMcpApp } from "@ipab/open-sdk/mcp-apps";
import { slidesApp } from "./app.js";
import { slidesMcpApp } from "./mcp.js";

declare const ipab: NonNullable<Parameters<typeof runMcpApp>[0]["context"]>;

void runMcpApp({
  context: ipab,
  app: slidesApp,
  mcpApp: slidesMcpApp,
})
  .then((app) => app.closed)
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Slides App failed");
    process.exitCode = 1;
  });
