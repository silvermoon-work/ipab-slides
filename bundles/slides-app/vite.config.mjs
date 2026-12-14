import { defineConfig } from "vite";
import { mcpView } from "../../scripts/lib/mcp-view.mjs";

export default defineConfig({
  base: "./",
  plugins: [mcpView()],
  build: {
    target: "es2022",
  },
});
