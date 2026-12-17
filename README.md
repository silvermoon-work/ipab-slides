# IPAB Slides

Open HTML Slides specification, built-in templates, Slide Template Viewer, and
reveal.js + MCP Slides Viewer on IPAB.

## Packages and Bundles

- [`@ipab/slides-spec`](packages/slides-spec/README.md)
- [`@ipab/slides-templates`](bundles/slides-templates/README.md)
- [`@ipab/slides-viewer`](bundles/slides-viewer/README.md)
- [`@ipab/slide-template-viewer`](bundles/slide-template-viewer/README.md)

## Development

```sh
pnpm install
pnpm check
```

The apps target `@ipab/viewer-sdk@0.2.1` (with `@ipab/cli@0.1.0-rc.21`). Both
UIs are read-only, self-contained MCP Apps views with bidirectional citations
and non-dirty `viewState` served over the zero-port `ipab.mcp` channel, while
Agent-only operators handle editing and saving.
