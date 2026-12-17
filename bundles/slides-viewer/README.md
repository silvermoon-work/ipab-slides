# `@ipab/slides-viewer`

An Agent-editable, human-readonly presentation Viewer built with
`@ipab/viewer-sdk@0.2.1`, reveal.js and the zero-port `ipab.mcp` channel.

## Backend

`slidesViewer` uses `defineViewer` / `runViewer` and the `slideDeckType` codec:

- `load` reads version 2 decks, mounted template manifests, implementation
  modules, styles and bounded assets. Slide data is validated with
  `@ipab/slides-spec`.
- `save` validates and serializes only the deck entry. SDK-derived Bundles
  preserve every other file, including templates and unused assets.
- Immutable templates and asset data are cached server-side by a content hash.
  The working model contains the deck and that resource key, not large inline
  attachments. The key is stable across save/load roundtrips and changes when
  resources change.
- Queries (`visibility: ["model", "app"]`): `read_deck`, `list_templates`,
  `render_deck`, `export_html`.
- Operators (`visibility: ["model"]`): `update_deck_meta`, `upsert_section`,
  `delete_section`, `reorder_sections`, `upsert_slide`, `delete_slide`,
  `reorder_slides`. They return new models; invalid edits leave the session
  unchanged. Nonempty section deletion requires `force: true`.
- SDK tools handle `save`, `load_bundle`, `set_citations` and session lifecycle.
  `load_bundle` rejects unsaved changes or pending drafts unless `force: true`.
  There are no legacy checkpoint/finish aliases or browser write tools.

`render_deck` and `export_html` return bounded JSON pages in
`structuredContent`:

```ts
{
  resultId: string;
  revision: number;
  json: string;
  nextOffset: number | null;
}
```

Start with `{}` or `{ revision }`. Continue with
`{ resultId, revision, offset: nextOffset }` until `nextOffset` is null,
concatenate `json` and parse it. The latest four immutable projections per query
remain available. Expiry or a changed revision rejects the continuation; restart
the query against the current revision. Pages contain at most 64 Ki UTF-16 code
units, leaving room for JSON escaping within the 1 MiB IPC frame budget.
Rendering and exports inline assets as data URIs; exports omit planning notes.

## Readonly view and citations

The self-contained `ui://ipab-slides/index.html` view declares
`assetRoot: "resources/web"` and `entry: "resources/web/index.html"`, matching
`resources: [web]` in `ipab.yaml`. `bootViewer` provides the readonly runtime,
initial state and live session updates.

The view shows presentation content and a compact HUD with `Notes`, `Overview`
and a collapse control. Notes toggle an inline speaker-notes panel. Collapsing
the HUD leaves only a small `HUD` button to expand it, without changing notes
visibility or introducing a separate playback mode. Overview uses reveal.js's
slide grid, rendering noncurrent slides as thumbnails that can be clicked to
navigate. Reveal.js retains its native keyboard navigation. The expanded HUD
shows `revision`, `dirty`, `confirmedCid` and session status. There is no Author
View, planning drawer, browser export, editing form, save or Session exit
control; planning and HTML export remain available to Agents. Narrow and
temporarily hidden MCP panels retain reveal.js pagination rather than switching
to scroll view. Same-bundle edits preserve the active slide by ID; bundle
replacement starts on the first slide.

`mountViewerSelection` supplies picking, numbered references, the Citations
panel and model-context synchronization. Semantic DOM targets include:

- `slide:<id>` — slide;
- `slide:<id>/canvas` — full layout canvas;
- `slide:<id>/title:<n>`, `content:<n>`, `image:<n>`, `block:<n>` — key nodes,
  numbered within each slide and kind in DOM order.

Targets carry `data-ipab-target`, `data-ipab-label`, `data-ipab-kind` and
`data-ipab-excerpt`. Speaker notes are not selectable slide content. Region
coordinates are relative to the selected anchor's bounding box; `unit: "ratio"`
(the default) scales with the viewport, while `"px"` uses CSS-pixel offsets.

All slides remain mounted inside reveal.js `<section>` elements so native slide
transitions (`fade`, `slide`, `convex`, `concave`, `zoom`, `none`) run smoothly
without detaching slide content. Citation overlay visibility is controlled via
`mountViewerSelection`'s `isTargetVisible(locator, element)` predicate: in
normal mode only targets on the active slide render highlight boxes and `[N]`
badges, while in Overview mode all slides are visible. A complete locator index
feeds `isTargetValid(locator)` so cross-slide references, numbers and regions
remain in the Citations panel across navigation and are pruned only when targets
are deleted. Clicking a citation row locates and navigates to its slide, and
`hostContext.theme` updates are forwarded so the Citations UI follows the host
theme automatically.

Agent `set_citations` directives support citation replacement/clearing,
`panelOpen`, `picking`, string/numeric `focus` and `scroll`. Focus automatically
navigates to a noncurrent slide, retaining reveal.js transitions;
`scroll: false` suppresses page scrolling, not slide navigation. DOM updates
precede selection state delivery, and `syncDom()` runs after navigation,
rerenders, layout and slide transitions so highlights and `[N]` badges remain
aligned. Citation overlays use z-index 50 and the dock 60, above the toolbar
(40) and alerts (45).

## Development

```sh
pnpm --filter @ipab/slides-viewer build
pnpm --filter @ipab/slides-viewer typecheck
pnpm --filter @ipab/slides-viewer test-ci
pnpm --filter @ipab/slides-viewer test-coverage
npx eslint bundles/slides-viewer --max-warnings=0
npx prettier --check bundles/slides-viewer
```

Run the above from the repository root. The build derives `supportedTypes` from
the Viewer codecs, prepares the offline resources and packages `dist/app.car`.
Tests cover codec roundtrips, queries/operators, real MCP messages, readonly
rendering, reveal.js resizing, bidirectional citations and cross-slide focus.
All four global coverage thresholds are 90%.
