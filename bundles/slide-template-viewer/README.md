# Slide Template Viewer App

Private read-only IPAB App Bundle for inspecting `slide-template` v1 Bundles
defined by `@ipab/slides-spec`.

It displays template metadata, Agent selection guidance (`whenToUse`), a live
16:9 reveal.js-styled preview of the template's `example` payload with Light and
Dark theme switching, the JSON Schema and example payload, an interactive
client-side JSON payload validator, and the template's implementation source.

## Build and use

From the repository root, using the configured Node and pnpm versions:

```powershell
pnpm exec turbo run build --filter=@ipab/slide-template-viewer
pnpm --filter @ipab/slide-template-viewer exec ipab bundle import dist/app.car
pnpm --filter @ipab/slide-template-viewer exec ipab exec <viewer-app-cid> <template-cid-or-folder>
```

The App accepts one `slide-template` Bundle CID or local folder (`--folder PATH`
is also supported). Content is loaded once when the session starts; reopen the
viewer to pick up local folder changes. CID mode is immutable.

The viewer uses `@ipab/app-sdk` for Bundle reads and `@ipab/mcp-apps-sdk` for a
zero-port `ipab.mcp` connection. The `view_template` tool opens the
self-contained `ui://ipab-slide-template/index.html` resource. Its browser
client calls the app-only `renderPreview` tool through `connectMcpAppView`;
there is no local HTTP server. The legacy `--no-open` argument is accepted for
compatibility but browser presentation is now controlled by the MCP Host.

While open, the browser client reports lightweight template metadata and live
preview state (template ID/title/version, Light/Dark theme, example/custom
payload mode, and validation status/error count — excluding large schema,
source, HTML, or payload text) to the MCP Host via `scheduleModelContext`. On
`close()`, `pagehide`, or `AbortSignal` teardown, it clears the context with
`updateModelContext(null)` before closing the connection.

## Limits

- `implementation.entry` is bounded to 2 MiB of valid UTF-8.
- Each stylesheet in `implementation.styles` is bounded to 512 KiB of valid
  UTF-8.

## Validation

```powershell
pnpm --filter @ipab/slide-template-viewer typecheck
pnpm --filter @ipab/slide-template-viewer test-ci
pnpm --filter @ipab/slide-template-viewer test-coverage
```
