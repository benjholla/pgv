# Architecture Overview

The Property Graph Viewer (`@pgv/graph-core`) is an embeddable, interactive TypeScript library for visualizing immutable, attributed, compound directed graphs. While the data model and renderer are domain-agnostic, the layout and routing heuristics are tuned for the topological structures common in program-analysis graphs (such as control-flow graphs, call graphs, and execution traces).

The library separates logical graph snapshots, pure geometric layout, and interactive DOM/SVG rendering into distinct layers with no built-in network or transport layer. Host integrations (such as VS Code extensions, Jupyter notebooks, MCP Apps, or web applications) live outside this repository and supply their own transport (HTTP, WebSockets, `postMessage`, etc.).

This document explicitly distinguishes between:
- **Implemented Architecture** — modules, data structures, algorithms, and APIs currently shipped in this repository.
- **Design Rationale** — why key architectural boundaries and algorithms were chosen.
- **External Integrations & Future Design Directions** — out-of-repo integrations and unimplemented ideas that are *not* part of the current implementation.

---

## Implemented Architecture

### 1. Public Entrypoints & Packaging (`src/index.ts`, `src/standalone.ts`, `schemas/`)

- **Curated Barrel (`src/index.ts`):** Re-exports the public data models (`GraphSnapshot`, `GraphDiff`, `GraphSchema`, `XCSG_SCHEMA`, `mergeSchemas`, `CURRENT_SCHEMA_VERSION`, `serializeJsonForHtml`), layout primitives (`verticalLayout`, `edgeEndpoints`, `LayoutSnapshot`), and the `GraphView` renderer and option/state types. Internal utilities are marked `@internal` and omitted from `src/index.ts`.
- **Subpath Exports (`package.json`):** Exposes clean ESM entrypoints so headless runtimes (Node.js, MCP servers, workers) can import `@pgv/graph-core/model` and `@pgv/graph-core/layout` without any DOM dependency, while browser hosts can import `@pgv/graph-core`, `@pgv/graph-core/renderer`, and `@pgv/graph-core/style.css`.
- **Standalone Bundle (`src/standalone.ts` → `dist/standalone/pgv-bundle.js`):** Bundles the full library as a self-contained IIFE exposing `window.pgv` alongside `PGV_STYLE_CSS` and an idempotent `injectStyles(target?: Document | ShadowRoot)` helper for notebooks, webviews, and HTML embeds.
- **Formal Wire Schemas (`schemas/`):** Ships self-contained Draft 2020-12 JSON Schemas (`graph-snapshot.schema.json`, `graph-diff.schema.json`, `graph-schema.schema.json`) and the Atlas/XCSG preset (`presets/xcsg.json`).

### 2. Immutable Data Model (`src/model.ts`)

Provides the foundational graph and diff representations, enforcing strict immutability and structural invariants.

- **Producer-Defined String IDs & Deep Immutability:** Every `GraphNode` and `GraphEdge` is identified by a non-empty producer-assigned `id: string` stored in `ReadonlyMap<string, ...>`. All snapshots, diffs, nodes, edges, tag arrays, and attribute maps are deeply frozen via `Object.freeze()`.
- **Tagged `AttributeValue` & Wire Versioning:** Attributes accept `string` and `boolean` directly and wrap numbers/binary data in `{ integer: number }`, `{ float: number }`, or `{ bytes: string }` to preserve cross-language numeric and binary fidelity. Bare JSON numbers are rejected with `GraphModelError`. Payloads support an optional `schemaVersion` (`CURRENT_SCHEMA_VERSION = 1`; omitted payloads default to `1`).
- **Domain-Agnostic Schemas & Presets:** `GraphSchema` defines `containment` edge tags and `nodeTitleAttributes` without hardcoding any domain ontology in core. `XCSG_SCHEMA` and `mergeSchemas()` provide a low-friction preset for Atlas/XCSG graphs.
- **Incremental Graph Diffs:** `createGraphDiff`, `applyGraphDiff` (applying removals before additions, supporting entity replacement within a single diff), and `invertGraphDiff` allow incremental updates and undo/redo history without mutating existing snapshots.
- **Structural Invariant Validation:** `validateStructuralInvariants` enforces unique node/edge IDs, valid edge endpoints, and an iterative DFS check verifying that containment edges form a valid DAG (rejecting cycles with `GraphModelError`).
- **Lossless Safe-Sink Security Boundary:** String and `bytes` values are never rewritten with lossy regexes (preserving source code syntax like `vector<object>`, `one = 0`, `expression(...)`, and base64 payloads). Instead, `src/model.ts` enforces DoS/integrity bounds (`MAX_STRING_LENGTH`, null-prototype `Object.create(null)` attribute maps, `Number.isSafeInteger`, `Number.isFinite`), provides `serializeJsonForHtml()` for `<script>` embedding, and relies on non-HTML DOM sinks in the renderer.

### 3. Geometric Layout Engine (`src/layout.ts`)

Computes deterministic hierarchical geometry completely independently of the DOM.

- **Stateless Deterministic Pipeline (`verticalLayout`):** Given the same `GraphSnapshot`, `VerticalLayoutOptions`, and `GraphSchema`, `verticalLayout` always returns the exact same `LayoutSnapshot` (positions, sizes, compound hierarchy, and edge routing hints).
- **Cycle Breaking & Longest-Path Layering (`assignVerticalDepths`):** Runs an iterative DFS pass to temporarily ignore back-edges and break cycles, then uses Kahn's algorithm to assign each node its longest-path vertical depth layer.
- **Deterministic Layer Ordering (`groupByDepth`):** Orders nodes in the first layer lexicographically by ID, and orders subsequent layers using a barycenter heuristic over incoming neighbor positions in earlier layers with lexicographical ID (`localeCompare`) tie-breaking.
- **Compound Hierarchy & Collapse (`identifyCompoundNodes`, `computeCompoundNodeBounds`, `getHiddenNodes`):** Groups children under containment parents defined by `schema.containment` / `containmentTags`, hides descendants of `collapsedNodes`, and computes bottom-up bounding boxes for compound containers.
- **A* Orthogonal Edge Routing (`routeEdgeOrthogonal`, `edgeEndpoints`):** Builds a symmetric obstacle grid from node bounding boxes (including both horizontal and vertical node centerlines) and runs A* search backed by a module-scoped binary `RouteMinHeap` with direction-change penalties and `EdgeRoutingHint` endpoint staggering.

### 4. Interactive DOM/SVG Renderer (`src/renderer.ts` and `src/renderer/*`)

Mounts a `LayoutSnapshot` into an interactive browser view. `src/renderer.ts` owns the `GraphView` class lifecycle and coordinates 9 focused internal modules under `src/renderer/`:

- `src/renderer/types.ts` — Exported option, state, viewport, export, and context-menu interfaces.
- `src/renderer/dom.ts` — SVG/DOM creation helpers, `tagToClassName`, `attributeToText`, domain-agnostic `getNodeTitle`, and dropdown menu keyboard/dismissal helpers.
- `src/renderer/elements.ts` — Hybrid HTML/SVG node and edge rendering (`renderNodes`, `defaultNodeContent`, `renderEdges`).
- `src/renderer/pan-zoom.ts` — Pure viewport math (`computeZoomViewport`, `computeFitViewport`, `computeFocusElementViewport`) and mouse/wheel/touch pan-zoom event wiring.
- `src/renderer/minimap.ts` — Canvas minimap rendering, viewport indicator updates, and minimap drag/wheel navigation.
- `src/renderer/search.ts` — Search modes (ID, tag, attribute key/value, exact/case-sensitive/regex), result traversal, preview counting, and search UI.
- `src/renderer/controls.ts` — Toolbar controls, dropdown menus, theme toggle, fullscreen toggle, and history panel UI.
- `src/renderer/smart-view.ts` — Smart View traversal controls (`smartView` options and `onSmartTraversal` host callback).
- `src/renderer/export.ts` — Snapshot JSON serialization (`buildExportJson`), theme-preserving SVG/PNG/JPEG capture via `html-to-image` (`exportGraphImage`), and download/`onExport` dispatch.

Key renderer mechanisms:
- **Hybrid HTML/SVG Layers:** Leaf and compound nodes render as native HTML `<div>` elements (with child nodes nested inside parent `.pgv-compound-node` elements using parent-relative `translate(...)` coordinates), while edges render into an underlying `<svg class="pgv-edge-layer">` with wide transparent `.pgv-edge-hitarea` paths for forgiving click targeting.
- **FLIP Transitions:** Incremental updates (`applyDiff`, collapse/expand, history navigation) animate retained nodes smoothly using DOM FLIP (First, Last, Invert, Play) transforms and `.entering` / `.exiting` opacity transitions, while keeping `verticalLayout` pure and stateless.
- **Diff-Replay History:** `GraphView` retains the pre-history base snapshot (`#preHistoryGraph`) and a bounded list of `{ diff: GraphDiff }` entries (`#history`), replaying diffs forward when stepping backward/forward through history.
- **Multi-Instance & Shadow DOM Isolation:** Generated DOM IDs are scoped per `GraphView` instance (`pgv-<n>`), listeners and observers are torn down cleanly in `destroy()` via `AbortController`, and active/fullscreen/outside-click lookups use `getRootNode()` and `composedPath()`.
- **Programmatic Host APIs:** Exposes camera methods (`getViewport`, `setViewport`, `fitToView`, `resetView`, `focusNode`, `focusEdge`, `onViewportChange`), state APIs (`getGraph`, `getLayout`, `getSelection`, in-place `setSelection`, `getCollapsedNodes`, `setCollapsedNodes`, `onCollapseChange`), reactive theming (`theme: "auto" | "light" | "dark"`, `getTheme`, `setTheme`), `ResizeObserver` / `onResize`, interaction callbacks (`onNodeClick`, `onNodeDoubleClick`, `onEdgeClick`, `onEdgeDoubleClick`, `onContextMenu`), and sandbox-friendly export hooks (`exportJson`, `exportImage`, `onExport`, `controls` visibility flags).
- **Theme-Preserving Image Export:** Before invoking `html-to-image` (`toSvg`, `toPng`, `toJpeg`), `exportGraphImage` reads computed `--pgv-*` CSS variables from the container and temporarily inlines resolved styles onto functional node/edge layers so cloned exports retain the active theme, then restores original inline styles in a `finally` block.

### 5. Presentation Layer (`src/style.css`)

- **CSS Custom Property Theming:** All colors, shadows, and dimensions are driven by `--pgv-*` custom properties on `.pgv-graph-view`, with built-in light, dark (`.pgv-dark`), and `@media (prefers-color-scheme: dark)` rules and straightforward host token mapping (e.g., `--vscode-*` or `--jp-*`).
- **Container-Query Responsiveness:** Uses `container-type: inline-size` and `@container (max-width: 640px)` rules so narrow sidebars, notebook cells, and split panes adapt independently of the browser window width.
- **Coordinate-Preserving Compound Borders:** Compound containers (`.pgv-compound-node`) use `border: none` and simulate borders with inset `box-shadow` so child `translate(...)` coordinates align cleanly with the layout engine's bounding boxes; `:focus-visible` rules restate base and inset shadows to preserve those borders.
- **Safe-Sink Styling Hooks:** Semantic graph tags are normalized into `tag-*` CSS classes via `tagToClassName()` and scoped under `.pgv-graph-node` / `.pgv-graph-edge`.

---

## Design Rationale

- **Sugiyama-Style Layering + Kahn's Algorithm:** Combining iterative DFS back-edge breaking with longest-path Kahn's layering gives clean top-to-bottom control-flow readability even in cyclic program graphs, while barycenter ordering + lexicographical ID tie-breaking guarantees deterministic output.
- **A* Pathfinding for Orthogonal Edge Routing:** Routing over a symmetric obstacle grid with direction-change penalties avoids curved-edge "hairballs" and prevents edges from cutting across node text.
- **Stateless Layout + DOM FLIP Animations:** Keeping `verticalLayout` stateless ensures that reloading any saved snapshot always reproduces the exact same geometry regardless of diff arrival order, while FLIP animations in the renderer preserve the user's visual mental map across incremental transitions.
- **Safe-Sink XSS Defense:** Escaping at HTML/DOM boundaries instead of mutating strings in `src/model.ts` avoids both bypassable regex sanitization and corruption of valid source-code expressions in graph attributes.

---

## External Integrations & Future Design Directions (Not Implemented in Core)

The items below are **not** implemented in `@pgv/graph-core` today; they are documented here to preserve architectural intent without conflating plans with existing code:

### External Host Integrations (Separate Repositories)
- **Jupyter Notebook Widgets** (e.g., `ipywidgets` / standalone bundle embedding over Jupyter comms, maintained in dedicated notebook integration repositories).
- **VS Code Extensions** (webview wrapper communicating with `GraphView` via `postMessage`, mapping `--vscode-*` theme tokens and bridging source-correspondence navigation).
- **MCP Apps & Backend Producers** (LLM tool definitions validating against `schemas/*.schema.json` and graph analysis backends streaming `GraphSnapshotJson` / `GraphDiffJson`).

### Potential Future Core Design Ideas (Unimplemented)
- **Schema Anchor Hints:** Optional schema metadata (e.g., pinning terminal exit nodes to the maximum vertical rank) without injecting synthetic nodes into the graph topology.
- **Viewport Virtualization / Culling:** Skipping or deferring off-screen DOM/SVG work for very large graphs.
- **Additional Layout Engines:** Alternative pure layout functions producing `LayoutSnapshot` (e.g., horizontal or radial layouts) pluggable via `GraphViewOptions.layout`.
