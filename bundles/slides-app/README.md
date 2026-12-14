# `@ipab/slides-app`

Open App Bundle for presenting and collaboratively editing self-contained IPAB
slide-deck Bundles (`slideDeckType`) with `reveal.js` and MCP.

## Features

- **Codec (`slideDeckCodec`)**: Loads `deck.yaml` (`version: 2` with `sections`
  and optional deck/section/slide `plan` notes), mounted templates under
  `templates/<alias>/template.yaml`, and bundle assets, validates slide data
  against each template's JSON Schema, and writes updated `deck.yaml` back while
  preserving mounted templates and assets.
- **Queries**: `read_deck`, `list_templates`, `render_deck`, `export_html`.
- **Operators**: `update_deck_meta`, `upsert_section`, `delete_section`,
  `reorder_sections`, `upsert_slide`, `delete_slide`, `reorder_slides`.
- **Unified Lifecycle & MCP Apps View**: Built on `@ipab/open-sdk/editor` and
  `@ipab/open-sdk/editor/view` (`ui://slides/editor`) with unified `save` (CAS
  write-back or local Checkpoint) and `close`, bundled offline `reveal.js`
  presentation viewer, section-aware HUD, Author View (Plan & Outline + Speaker
  Notes), 0-slide outline support, incremental session-updated sync, inline
  data-URI asset resolution, and standalone HTML export (excluding authoring
  `plan` notes).

## Scripts

- `pnpm build` — Build frontend and server bundle, run `prepareApp` with derived
  `supportedTypes`, and package `dist/app.car`.
- `pnpm typecheck` — Run strict TypeScript checking.
- `pnpm test` / `pnpm test-ci` / `pnpm test-coverage` — Run Vitest test suites.
