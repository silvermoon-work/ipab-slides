import { defineConfig } from "vite";
import { mcpView } from "../../scripts/lib/mcp-view.mjs";

export default defineConfig({
  base: "./",
  plugins: [mcpView()],
  resolve: { dedupe: ["react", "react-dom"] },
  build: { target: "es2022" },
});
