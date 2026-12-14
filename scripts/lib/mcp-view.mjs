export function mcpView() {
  return {
    name: "ipab-inline-mcp-view",
    enforce: "post",
    generateBundle(_options, bundle) {
      const page = bundle["index.html"];
      if (!page || page.type !== "asset" || typeof page.source !== "string") {
        throw new Error("MCP view build requires index.html");
      }
      page.source = page.source
        .replace(
          /<script\b[^>]*\bsrc="\.\/([^"]+)"[^>]*><\/script>/g,
          (_tag, path) => {
            const chunk = bundle[path];
            if (!chunk || chunk.type !== "chunk") {
              throw new Error(`Missing MCP view script: ${path}`);
            }
            if (chunk.imports.length || chunk.dynamicImports.length) {
              throw new Error("MCP view must not depend on external chunks");
            }
            return `<script type="module">${chunk.code.replaceAll("</script", "<\\/script")}</script>`;
          },
        )
        .replace(
          /<link\b[^>]*\bhref="\.\/([^"]+\.css)"[^>]*>/g,
          (_tag, path) => {
            const css = bundle[path];
            if (
              !css ||
              css.type !== "asset" ||
              typeof css.source !== "string"
            ) {
              throw new Error(`Missing MCP view stylesheet: ${path}`);
            }
            return `<style>${css.source.replaceAll("</style", "<\\/style")}</style>`;
          },
        );
    },
  };
}
