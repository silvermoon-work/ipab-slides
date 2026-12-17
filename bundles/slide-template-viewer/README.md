# Slide Template Viewer

Private, read-only IPAB App Bundle for inspecting `slide-template` v1 Bundles
defined by `@ipab/slides-spec`, powered by `@ipab/viewer-sdk@0.2.0`.

The UI shows template metadata, selection guidance (`whenToUse`), the example
layout in a 16:9 reveal.js-styled canvas with Light/Dark themes, JSON Schema,
example payload and implementation source. Agents can also try temporary preview
data without editing the template. A sticky session bar displays `revision`,
`dirty`, `confirmedCid` and session status. There are no editing, payload
playground or save controls.

## Build and use

Use the repository's configured Node and pnpm versions:

```sh
pnpm --filter @ipab/slide-template-viewer build
pnpm --filter @ipab/slide-template-viewer exec ipab bundle import dist/app.car
pnpm --filter @ipab/slide-template-viewer exec ipab exec <viewer-app-cid> <template-cid>
```

The SDK entrypoint accepts exactly one content Bundle CID (and optional
`--no-open`). Build and import local template folders with
`ipab bundle build <folder>` first; direct folder input and `--folder` are no
longer supported.

## Viewer contract

- `defineViewer` declares a serializable model and a load-only Codec. Existing
  template parsing, schema validation, bounded UTF-8 reads and example rendering
  are reused. Omitting Codec `save` makes the session read-only; no operators or
  save tool are exposed.
- `runViewer` owns the zero-port `ipab.mcp` lifecycle. Queries `view_template`,
  `template_metadata` and `template_preview` are read-only and available to both
  Agent and UI. `view_template` opens `ui://ipab-slide-template/index.html`.
- SDK tools `session_state`, `load_bundle` and `set_citations` supply live
  state, in-place Bundle replacement and citation directives. `load_bundle`
  retains the SDK's unsaved-state/pending-draft guard and optional
  `force: true`.
- Build metadata derives exact supported types from `supportedTypes(viewer)`.
  The self-contained HTML is declared at `resources/web/index.html` with
  `assetRoot: "resources/web"`, matching `ipab.yaml`'s `resources: [web]`.
- `bootViewer` loads and subscribes to session state; there is no SSR state
  injection, direct MCP client or local HTTP server.

## Non-dirty view state and temporary previews

The SDK synchronizes this complete, session-local `viewState` between the Agent
and every attached View:

```json
{
  "theme": "light",
  "sourceOpen": false,
  "preview": null
}
```

- `theme`: `"light"` or `"dark"`.
- `sourceOpen`: whether implementation source is expanded. Opening source by
  Citation focus also synchronizes this field, including panel **Locate**.
- `preview`: `null` uses the immutable Bundle example. `{ "data": JSON }`
  temporarily tries another payload; even a JSON `null` payload is expressible
  as `{ "data": null }`.

Agent workflow:

1. Optionally call `template_preview` with `{ "data": ... }` to validate and
   render candidate data headlessly. Omitting `data` returns the Bundle example.
2. Read `get_view_state`, preserve its other fields, and call `set_view_state`
   with the complete state, for example:

   ```json
   {
     "state": {
       "theme": "dark",
       "sourceOpen": false,
       "preview": { "data": { "heading": "A much longer opening headline" } }
     }
   }
   ```

   Candidate fields must match the loaded template's JSON Schema; the example
   above only suits a template accepting a `heading` field.

3. Use `set_citations` to discuss the preview. Focusing a preview target waits
   for asynchronous rendering to commit its DOM before the SDK resolves and
   highlights it.
4. Set `preview` back to `null`, or use the UI's **Reset**, to restore the
   Bundle example without changing theme or source disclosure.

The UI shows **Temporary preview**, loading/errors and a read-only **Preview
Data** disclosure. Invalid data or rendering failures display an error instead
of silently falling back to the example. There is no payload editor or save
button. The **Example Payload** panel always remains the Bundle's original
example, separate from the temporary data.

Custom payloads are validated on the server with the existing template Schema
validator and rendering runtime. View state's JSON/size checks do not replace
that template-specific validation: invalid candidate data can be synchronized
but produces a visible preview error. Payloads are limited to 64 KiB of
serialized UTF-8 JSON, rendered HTML to 1 MiB. Stale responses after data
changes, Bundle replacement, reset or teardown are ignored. Theme/source changes
do not re-run custom rendering.

View state changes do **not** change the model, document revision, dirty flag or
confirmed CID. They are not saved to the Bundle or restored across sessions.
`load_bundle` resets all view state to the defaults. UI changes merge only the
changed fields with the latest SDK state, serialize writes, and surface
failures.

## Bidirectional citations

`mountViewerSelection` provides picking, numbered references, relative-region
highlights and the Citations panel. UI selection context is sent to the Agent
through the SDK. Agent `set_citations` directives can replace/clear citations,
open/collapse the panel, enable/disable picking and focus by locator or ref.
Focusing implementation source automatically opens its disclosure via the SDK's
`onFocusTarget` hook. The Citations panel remains draggable (SDK default).
Collapsed Source and Preview Data content is unmounted so hidden content cannot
leave stale highlight boxes. Citations keep their numbers in the panel, and
**Locate** or Agent focus expands and remounts the content before highlighting
it.

Stable `data-ipab-target` locators:

- `template`, `template/metadata`, `template/guidance`
- `template/preview` (example layout card), `template/preview/canvas`
- `template/preview/element/N` (1-based semantic elements in DOM order)
- `template/preview/data` (temporary payload, only while a custom preview is
  active)
- `template/schema`, `template/example`, `template/source`

Every target also supplies `data-ipab-label`, `data-ipab-kind` and a bounded
`data-ipab-excerpt`. Template v1 defines one example layout, not a layout
collection. Theme changes only affect presentation. DOM changes call
`selection.syncDom()`; SDK 0.2 preserves temporarily unmounted citations while a
preview is loading, and replacing the Bundle clears stale citations.
Overlay/dock z-indices are 20/30, above the sticky session bar at 10.

Example Agent directive (region coordinates are relative to the target):

```json
{
  "citations": [
    {
      "locator": "template/preview/canvas",
      "region": { "x": 0.1, "y": 0.1, "width": 0.5, "height": 0.3 }
    }
  ],
  "panelOpen": true,
  "picking": true,
  "focus": 1
}
```

`region.unit` defaults to `"ratio"`; `"px"` is also supported. Disposing or
leaving the page removes subscriptions, the selection UI and React root.

## Limits

- Manifest entry: 1 MiB.
- Template implementation: 2 MiB of valid UTF-8.
- Each stylesheet: 512 KiB of valid UTF-8.
- Serialized viewer model: 1 MiB.
- Temporary preview data: 64 KiB of serialized UTF-8 JSON.
- Rendered preview HTML: 1 MiB.

## Validation

From the repository root:

```sh
pnpm --filter @ipab/slide-template-viewer build
pnpm --filter @ipab/slide-template-viewer typecheck
pnpm --filter @ipab/slide-template-viewer test-ci
pnpm --filter @ipab/slide-template-viewer test-coverage
npx eslint bundles/slide-template-viewer --max-warnings=0
npx prettier --check bundles/slide-template-viewer
```

All four coverage thresholds (branches/functions/lines/statements) are 90%.
