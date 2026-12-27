# @pgv/graph-core

[![CI](https://github.com/benjholla/pgv/actions/workflows/ci.yml/badge.svg)](https://github.com/benjholla/pgv/actions/workflows/ci.yml)

## What is this?
**@pgv/graph-core** is an embeddable, interactive frontend library designed to visualize immutable, attributed, compound graphs. It acts as a high-performance presentation layer, completely decoupling logical graph models from geometric layouts and DOM/SVG rendering.

While the core models are graph-agnostic, the layout and rendering heuristics are tuned specifically for the complex topological structures commonly found in program-analysis (e.g., control-flow graphs, call graphs, execution traces).

This repository represents the `graph-core` package. It owns the mathematical graph models, the geometric layout calculations, and the hybrid HTML/SVG renderer. Host integrations—whether a VSCode extension, Jupyter Notebook widget, Vue app, or static blog—are intended to be extremely thin layers that simply pipe data into this library.

## Why does it exist?
This project exists to bridge the gap between heavy, sophisticated graph analysis backends and rich frontend visualization.

By representing graphs as strictly immutable snapshots, and explicitly separating layout mathematics from visualization logic, `@pgv/graph-core` guarantees:
- **Topological Determinism:** Rendering the exact same graph data always produces the exact same layout, preserving the user's mental map.
- **Portability:** Agnostic of the transport layer (WebSockets, `postMessage`, HTTP).
- **Extensibility:** Features like incremental rendering, time-travel historical diffs, and context projections become dramatically simpler to build when the graph state cannot be mutated out from under them.

It intentionally delegates heavy algorithmic graph analysis to backends, acting strictly as a high-performance presentation workspace where users can navigate, pan, zoom, search, and visually compare snapshots.

## Architecture Overview
The implemented core pipeline is unidirectional and pure from data to geometry:

```mermaid
flowchart LR
    JSON[JSON Data] --> Snapshot[GraphSnapshot]
    Snapshot --> Layout[LayoutSnapshot]
    Layout --> Render[GraphView]
    Diff[GraphDiff] -. incremental update .-> Snapshot
```
- **GraphSnapshot (`src/model.ts`)**: Immutable, validated storage of nodes, edges, and optional `GraphSchema` (pure data). Incremental updates arrive as `GraphDiff`s via `applyGraphDiff`.
- **LayoutSnapshot (`src/layout.ts`)**: Pure, deterministic geometric layout and orthogonal edge routing (including compound containment hierarchy and collapsed subgraphs) without mutating graph logic.
- **GraphView (`src/renderer.ts`, `src/renderer/*`)**: Renders layout geometry and graph data into hybrid HTML/SVG, managing transient UI state (pan/zoom, selection, search, diff history, minimap, FLIP animations). Host applications can supply subgraph projections or respond to `onSmartTraversal` callbacks externally.

## Public APIs

The `@pgv/graph-core` package exposes focused primitives across model, layout, and rendering:

- `GraphSnapshot` / `createGraphSnapshot` / `graphSnapshotToJson`: Immutable graph snapshots and JSON serialization.
- `GraphDiff` / `createGraphDiff` / `applyGraphDiff` / `invertGraphDiff`: Incremental graph deltas and reversible updates.
- `GraphSchema` / `XCSG_SCHEMA` / `mergeSchemas`: Domain presentation semantics (containment tags and node title attribute lookup).
- `LayoutSnapshot` / `verticalLayout` / `edgeEndpoints`: Stateless hierarchical layout and orthogonal edge routing.
- `GraphView`: Interactive DOM/SVG renderer with programmatic camera, selection, collapse, theme, and export APIs.

For full details, generate the TypeDoc API reference via `pnpm run docs` or explore the exported definitions in `src/index.ts`.

## Quick Start

### Install

```bash
pnpm install @pgv/graph-core
```

### Basic Usage

```ts
import {
  createGraphSnapshot,
  GraphView,
  verticalLayout,
  type GraphSchema,
  type GraphSnapshotJson,
} from "@pgv/graph-core";
import "@pgv/graph-core/style.css";

const json = { nodes: [], edges: [] };
const schema: GraphSchema = { containment: [] };

// 1. Create an immutable graph snapshot from backend JSON data
const graph = createGraphSnapshot(json as GraphSnapshotJson);

// 2. Compute a layout snapshot for the graph
const layout = verticalLayout(graph);

// 3. Initialize the interactive graph view
const view = new GraphView(document.querySelector("#graph")!, schema, {
  layout,
  usePanZoom: true,
  useThemeToggle: true,
  theme: "auto", // or "light", "dark"
});

// 4. Render the graph
view.setGraph(graph);
```

<details>
<summary><b>Contributing & Development</b></summary>

Please see [CONTRIBUTING.md](CONTRIBUTING.md) for environment setup, verification commands (`typecheck`, `test`, `test:packaging`, `test:e2e`, `build`, `docs`), and pull request guidelines.

## Development & Examples

| Command | Description |
| :--- | :--- |
| `pnpm run docs` | Generate the full HTML API documentation (using TypeDoc) in `docs/` |
| `pnpm run dev:static` | Run the static Vite frontend demo |
| `pnpm run dev:blog` | Run the multi-instance static Vite blog demo |
| `pnpm run dev:static-history` | Run the static history diff demo |
| `pnpm run dev:backend` | Install `examples/pgv-exporter` and start the Spring Boot graph producer example |
| `pnpm run dev:dynamic` | Run the dynamic Vite demo (requires `dev:backend` running in another terminal) |

After starting the backend, fetch from: `http://localhost:8080/api/graphs/cfg-main`

</details>

<details>
<summary><b>Features</b></summary>

- **Pan, Zoom & Minimap**: Mouse, wheel, and pinch-to-zoom navigation with an interactive overview minimap.
- **Compound Nodes**: Hierarchical containment rendering with expand/collapse toggles and hidden-element indicators.
- **Search & Smart View**: Filter/cycle nodes and edges by ID, tag, or attribute (exact, case-sensitive, regex) and trigger host-backed smart traversals.
- **Graph History & FLIP Transitions**: Step backward and forward through applied `GraphDiff`s with smooth FLIP layout animations.
- **Theming & Isolation**: Built-in `light`, `dark`, and reactive `auto` themes via `--pgv-*` CSS custom properties, with per-instance DOM ID scoping and Shadow DOM support.
- **Export & Host APIs**: Export SVG, PNG, JPEG, or JSON (with `onExport` hooks for sandboxed hosts) and drive camera, selection, collapse state, and theme programmatically.
</details>

<details>
<summary><b>Project Layout</b></summary>

```text
src/
  index.ts        Public package barrel entrypoint
  model.ts        Immutable graph, diff engine, schema versioning, and XCSG_SCHEMA preset
  layout.ts       Frontend-owned vertical layout and orthogonal edge routing
  renderer.ts     GraphView lifecycle and orchestration entrypoint
  renderer/       Focused internal modules (controls, dom, elements, export, minimap, pan-zoom, search, smart-view, types)
  standalone.ts   Standalone bundle entrypoint with inlined CSS helpers
  style.css       Base graph visualization theme

schemas/          Draft 2020-12 JSON Schemas and XCSG preset JSON

examples/
  vite-blog/                Multi-instance static blog post frontend demo
  vite-static/              Static TypeScript frontend demo
  vite-static-history/      Static demo showcasing graph diff history navigation
  vite-dynamic/             Dynamic demo fetching from backend
  spring-boot-producer/     Spring Boot JSON producer demo
  pgv-exporter/             Dependency-free Java JSON exporter used by spring-boot-producer
```
</details>

## Host Theming & CSS Variables

`GraphView` supports `theme: "auto"` (default, reactively tracks `prefers-color-scheme`), `"light"`, and `"dark"`, as well as programmatic updates via `view.setTheme(...)`. All visual tokens are exposed as `--pgv-*` CSS custom properties on `.pgv-graph-view`, making it straightforward to inherit host themes in VS Code webviews and JupyterLab:

<details>
<summary><b>VS Code Webview (<code>--vscode-*</code>) &amp; JupyterLab (<code>--jp-*</code>) variable mapping</b></summary>

**VS Code Webview:**

```css
.pgv-graph-view {
  --pgv-color-bg: var(--vscode-editor-background);
  --pgv-color-fg: var(--vscode-editor-foreground);
  --pgv-color-border: var(--vscode-panel-border);
  --pgv-controls-bg: var(--vscode-editorWidget-background);
  --pgv-controls-border: var(--vscode-editorWidget-border);
  --pgv-control-button-bg: var(--vscode-button-secondaryBackground);
  --pgv-control-button-fg: var(--vscode-button-secondaryForeground);
  --pgv-control-button-border: var(--vscode-panel-border);
  --pgv-node-bg: var(--vscode-sideBar-background);
  --pgv-node-border: var(--vscode-panel-border);
  --pgv-node-title-fg: var(--vscode-editor-foreground);
  --pgv-node-id-fg: var(--vscode-descriptionForeground);
  --pgv-node-attr-key-fg: var(--vscode-descriptionForeground);
  --pgv-node-attr-val-fg: var(--vscode-editor-foreground);
  --pgv-edge-color: var(--vscode-descriptionForeground);
  --pgv-edge-label-fg: var(--vscode-editor-foreground);
  --pgv-edge-label-bg: var(--vscode-editor-background);
  --pgv-selected-color: var(--vscode-focusBorder);
  --pgv-focus-color: var(--vscode-focusBorder);
}
```

**JupyterLab:**

```css
.pgv-graph-view {
  --pgv-color-bg: var(--jp-layout-color0);
  --pgv-color-fg: var(--jp-ui-font-color1);
  --pgv-color-border: var(--jp-border-color1);
  --pgv-controls-bg: var(--jp-layout-color2);
  --pgv-controls-border: var(--jp-border-color2);
  --pgv-control-button-bg: var(--jp-layout-color1);
  --pgv-control-button-fg: var(--jp-ui-font-color1);
  --pgv-control-button-border: var(--jp-border-color1);
  --pgv-node-bg: var(--jp-layout-color1);
  --pgv-node-border: var(--jp-border-color1);
  --pgv-node-title-fg: var(--jp-ui-font-color0);
  --pgv-node-id-fg: var(--jp-ui-font-color2);
  --pgv-node-attr-key-fg: var(--jp-ui-font-color2);
  --pgv-node-attr-val-fg: var(--jp-ui-font-color1);
  --pgv-edge-color: var(--jp-ui-font-color2);
  --pgv-edge-label-fg: var(--jp-ui-font-color1);
  --pgv-edge-label-bg: var(--jp-layout-color0);
  --pgv-selected-color: var(--jp-brand-color1);
  --pgv-focus-color: var(--jp-brand-color1);
}
```

</details>

## Wire Format, Schemas & Node Titles

### Formal JSON Schemas (Draft 2020-12) & Versioning

Serialized `GraphSnapshotJson` and `GraphDiffJson` payloads support an optional `schemaVersion` field (currently `CURRENT_SCHEMA_VERSION = 1`; omitted payloads default to version `1` for backwards compatibility). Self-contained Draft 2020-12 JSON Schemas are shipped with the package for MCP tool definitions, Python bindings, and backend validators:

- `@pgv/graph-core/schemas/graph-snapshot.schema.json`
- `@pgv/graph-core/schemas/graph-diff.schema.json`
- `@pgv/graph-core/schemas/graph-schema.schema.json`
- `@pgv/graph-core/schemas/presets/xcsg.json`

### Tagged `AttributeValue` Format

To preserve integer/float/binary precision unambiguously across Java, Python, TypeScript, and LLM JSON producers, node and edge `attributes` accept strings and booleans directly, while numbers and byte arrays **must** be wrapped in single-key objects:

```json
{
  "label": "Entry",
  "isLoop": true,
  "line": { "integer": 42 },
  "weight": { "float": 0.75 },
  "digest": { "bytes": "AQID" }
}
```

Bare JSON numbers (e.g. `"line": 42`) are rejected with a `GraphModelError`.

### Domain-Agnostic Node Titles & Atlas / XCSG Preset

Node titles are resolved in order: `options.nodeTitle(node)` → `schema.nodeTitleAttributes` → default `["label", "name"]` → `node.id`.

For Atlas / XCSG exports (which store display names in `XCSG.name` and containment in `XCSG.Contains`), load the built-in `XCSG_SCHEMA` preset directly (or import `@pgv/graph-core/schemas/presets/xcsg.json` from Python/JSON tooling):

```ts
import { GraphView, XCSG_SCHEMA, mergeSchemas } from "@pgv/graph-core";

// Direct Atlas / XCSG usage:
const view = new GraphView(container, XCSG_SCHEMA, { usePanZoom: true });

// Or extend XCSG_SCHEMA with a graph's own schema:
const combined = mergeSchemas(XCSG_SCHEMA, snapshot.schema);
```

## Content Security Policy (CSP) for Webviews & MCP Apps

When embedding `GraphView` inside a VS Code webview or sandboxed MCP App iframe, the following minimal CSP directives allow full rendering and image export (`html-to-image` renders SVG/PNG/JPEG via `data:`/`blob:` URLs and canvas):

```text
default-src 'none';
script-src 'nonce-<NONCE>' <WEBVIEW_CSP_SOURCE>;
style-src 'unsafe-inline' <WEBVIEW_CSP_SOURCE>;
img-src 'self' data: blob: <WEBVIEW_CSP_SOURCE>;
font-src 'self' data: <WEBVIEW_CSP_SOURCE>;
```

- **`img-src data: blob:`** is required for `exportImage("svg" | "png" | "jpeg")` and the UI download button.
- **`style-src 'unsafe-inline'`** is required for dynamic element transforms (`translate(...) scale(...)`) and `injectStyles()`.
- In restricted hosts where `<a download>` or `requestFullscreen()` are disallowed, pass `controls: { fullscreen: false }` and an `onExport` callback to bridge exports over `postMessage`.

## Package Notes

The package is configured for ESM publishing with generated TypeScript declarations and clean subpath exports:

- `@pgv/graph-core` — Full browser/bundler barrel (`model`, `layout`, `renderer`).
- `@pgv/graph-core/model` — Pure, DOM-free immutable graph model, diff engine, `CURRENT_SCHEMA_VERSION`, `XCSG_SCHEMA`, `mergeSchemas`, and `serializeJsonForHtml` (safe for Node.js, MCP servers, and workers).
- `@pgv/graph-core/layout` — Pure, DOM-free vertical layout and orthogonal edge routing.
- `@pgv/graph-core/renderer` — Interactive DOM/SVG `GraphView` renderer.
- `@pgv/graph-core/style.css` — Base light/dark stylesheet.
- `@pgv/graph-core/standalone` (`dist/standalone/pgv-bundle.js`) — Self-contained IIFE bundle with inlined CSS (`window.pgv`, `PGV_STYLE_CSS`, `injectStyles`) for Jupyter notebooks, VS Code webviews, and HTML/MCP embeds.
- `@pgv/graph-core/schemas/*` — Formal Draft 2020-12 JSON Schemas (`graph-snapshot.schema.json`, `graph-diff.schema.json`, `graph-schema.schema.json`) and the Atlas/XCSG preset (`presets/xcsg.json`).

The current package name is `@pgv/graph-core`; update the scope before publishing if your npm organization uses a different name.
