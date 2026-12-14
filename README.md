# IPAB Slides

Open HTML Slides specification, built-in templates, Slide Template Viewer, and
collaborative reveal.js + MCP Slides App on IPAB.

## Packages and Bundles

- [`@ipab/slides-spec`](packages/slides-spec/README.md)
- [`@ipab/slides-templates`](bundles/slides-templates/README.md)
- [`@ipab/slides-app`](bundles/slides-app/README.md)
- [`@ipab/slide-template-viewer`](bundles/slide-template-viewer/README.md)

## Development

```sh
pnpm install
pnpm check
```

The apps target the IPAB RC SDK stack: `@ipab/cli@0.1.0-rc.21`,
`@ipab/open-sdk@0.1.0-rc.3` and `@ipab/mcp-apps-sdk@0.1.0-rc.0`. Both UIs are
self-contained MCP Apps resources served over the zero-port `ipab.mcp` channel,
rather than standalone local HTTP Web Apps.
