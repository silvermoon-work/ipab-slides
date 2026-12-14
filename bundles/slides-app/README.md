# `@ipab/slides-app`

Open App Bundle for presenting and collaboratively editing self-contained IPAB
slide-deck Bundles (`slideDeckType`) with `reveal.js` and MCP.

## Features

- **Format (`slideDeckFormat`)**: Loads `deck.yaml` (`version: 2` with
  `sections` and optional deck/section/slide `plan` notes) and mounted templates
  under `templates/<alias>/template.yaml`, validates slide data against each
  template's JSON Schema, and writes updated `deck.yaml` back while preserving
  mounted templates and assets.
- **Shared Actions**: `readDeck`, `renderDeck`, `listTemplates`,
  `updateDeckMeta`, `upsertSection`, `deleteSection`, `reorderSections`,
  `upsertSlide`, `deleteSlide`, `reorderSlides`.
- **MCP Interface**: Exposes `read_deck`, `list_templates`, `update_deck_meta`,
  `upsert_section`, `delete_section`, `reorder_sections`, `upsert_slide`,
  `delete_slide`, `reorder_slides`, `checkpoint_deck`, and `finish_deck`.
- **MCP App View**: A self-contained `ui://ipab-slides/index.html` resource,
  served through `@ipab/open-sdk/mcp-apps` over the zero-port `ipab.mcp`
  channel. The browser uses `connectMcpAppView`, with no local HTTP server or
  Web RPC. Bundled offline `reveal.js` presentation viewer with section-aware
  HUD, read-only collapsible Plan & Outline drawer, Notes plugin, 0-slide
  outline support, live polling sync on revision changes, inline data-URI asset
  resolution, standalone HTML export (excluding authoring `plan` notes),
  checkpoint, and finish controls. Presentations stay paginated in narrow MCP
  App side panels instead of automatically switching to reveal.js scroll view,
  preserving slide navigation and live revision updates.
- **Model Selection Context**: Synchronizes page-level selection context
  (`app: "ipab-slides"`, `viewMode`, deck summary, active slide metadata or
  `null` on empty decks, and section outline) to the MCP App host via
  `scheduleModelContext` after `reveal.js` initialization and on slide changes,
  outline navigation, revision polling updates, and Author/Play View toggles,
  with same-value deduplication and silent error isolation. Context summaries
  start with the page number and slide ID (for example,
  `2/5: why-open-slides (play)`) so truncated host attachment labels remain
  identifiable; the full structured context is retained. Clears context via
  `updateModelContext(null)` before closing on `finish`, `destroy`, and
  `pagehide`.

View-only tools are marked with `visibility: ["app"]`. Their structured results
contain JSON chunks (`resultId`, `json`, `nextOffset`); use `readViewResult` to
continue until `nextOffset` is null, then concatenate and parse. Each chunk has
at most 128 Ki characters, keeping even escaped JSON below the 1 MiB IPC frame
limit. The latest four immutable results are retained per session; an expired
result reports an error and must be requested again. Assets remain inline data
URIs, and exports are downloaded as browser Blobs without HTTP resource URLs.

## Scripts

- `pnpm build` — Build frontend and server bundle, run `prepareApp` with derived
  `supportedTypes`, and package `dist/app.car`.
- `pnpm typecheck` — Run strict TypeScript checking.
- `pnpm test` / `pnpm test-ci` / `pnpm test-coverage` — Run Vitest test suites.
