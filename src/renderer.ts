/**
 * @module
 * @packageDocumentation
 * Interactive graph view and rendering logic using DOM and SVG.
 */

import { getHiddenNodes, verticalLayout, type LayoutSnapshot, type Point } from "./layout";
import { applyGraphDiff, mergeSchemas, type GraphDiff, type GraphSchema, type GraphSnapshot } from "./model";
import { renderControls } from "./renderer/controls";
import { getNodeTitle, PGV_VIEWPORT_CLASS, tagToClassName } from "./renderer/dom";
import { renderEdges, renderNodes } from "./renderer/elements";
import { buildExportJson, exportGraphImage, runDownloadAction } from "./renderer/export";
import { drawMinimap, setupMinimap, updateMinimapViewport } from "./renderer/minimap";
import {
  computeFitViewport,
  computeFocusElementViewport,
  computeZoomViewport,
  setupPanZoomEvents,
} from "./renderer/pan-zoom";
import {
  ATTRIBUTE_SEARCH_MODES,
  compileMatcher,
  createInitialSearchState,
  renderSearchControls,
  traverseSearchResults,
  type SearchState,
} from "./renderer/search";
import {
  createInitialSmartViewState,
  renderSmartViewControls,
  type SmartViewState,
} from "./renderer/smart-view";
import type {
  ExportFormat,
  ExportResult,
  GraphContextMenuTarget,
  GraphViewControlsOptions,
  GraphViewOptions,
  GraphViewTheme,
  SelectionState,
  SmartTraversalState,
  ViewportState,
} from "./renderer/types";

export type {
  ExportFormat,
  ExportResult,
  GraphContextMenuTarget,
  GraphViewControlsOptions,
  GraphViewOptions,
  GraphViewTheme,
  SelectionState,
  SmartTraversalState,
  ViewportState,
};
export { getNodeTitle, tagToClassName };

let viewInstanceSequence = 0;

/**
 * The primary class responsible for mounting and managing the interactive
 * DOM representation of a graph.
 *
 * It coordinates the layout, HTML nodes, SVG edges, viewport transformations
 * (pan/zoom), control panels (minimap, search), and event listeners.
 *
 * **Important**: Be sure to call `destroy()` when removing the view to prevent memory leaks.
 *
 * @example
 * ```typescript
 * const container = document.getElementById("graph-container");
 * const view = new GraphView(container, { containment: ["contains"] }, {
 *   usePanZoom: true,
 *   theme: "light",
 *   onNodeClick: (nodeId) => console.log(`Clicked node ${nodeId}`)
 * });
 * view.setGraph(snapshot);
 *
 * // Later, when navigating away or unmounting:
 * // view.destroy();
 * ```
 */
export class GraphView {
  #clearSelectionBtn: HTMLButtonElement | null = null;
  #collapsedNodes: Set<string> = new Set();

  /**
   * The root DOM element containing the graph visualization.
   */
  readonly container: HTMLElement;

  readonly #instanceId: string = `pgv-${++viewInstanceSequence}`;
  readonly #schema: GraphSchema;
  #options: GraphViewOptions;
  #graph: GraphSnapshot | null = null;
  #layout: LayoutSnapshot | null = null;
  #viewportState: { x: number; y: number; scale: number } = { x: 0, y: 0, scale: 1 };
  #lastNotifiedViewport: ViewportState | null = null;

  #eventsAbortController: AbortController | null = null;
  #panZoomAbortController: AbortController | null = null;
  #viewportResizeObserver: ResizeObserver | null = null;
  #lastContainerSize: { width: number; height: number } = { width: 0, height: 0 };

  #themePreference: GraphViewTheme = "auto";
  #currentTheme: "light" | "dark";
  #themeAbortController: AbortController | null = null;
  #legacyThemeCleanup: (() => void) | null = null;

  #minimapOpen: boolean = false;
  #historyOpen: boolean = false;
  #firstRender: boolean = true;
  #minimapResizeObserver: ResizeObserver | null = null;
  #minimapAbortController: AbortController | null = null;
  #downloadFormat: ExportFormat = "svg";
  #downloadDropdownOpen: boolean = false;
  #downloadAbortController: AbortController | null = null;
  #searchAbortController: AbortController | null = null;
  #smartDropdownAbortController: AbortController | null = null;

  #preHistoryGraph: GraphSnapshot | null = null;
  #latestGraph: GraphSnapshot | null = null;
  #history: Array<{ diff: GraphDiff }> = [];
  #historyIndex: number = -1;

  #controlsCollapsed: boolean = false;
  #isFullscreen: boolean = false;

  #searchState: SearchState = createInitialSearchState();
  #searchInputRef: HTMLInputElement | null = null;
  #searchKeyInputRef: HTMLInputElement | null = null;
  #updateSearchUI: (() => void) | null = null;

  #smartState: SmartViewState = createInitialSmartViewState();
  #updateSmartOriginHighlight: (() => void) | null = null;

  #flipTimeoutId: ReturnType<typeof setTimeout> | null = null;
  #flipRafId: number | null = null;
  #resetRafId: number | null = null;
  #focusRafId: number | null = null;

  #isDragging: boolean = false;

  /**
   * Initializes a new interactive graph visualization within the given DOM container.
   *
   * @param container The root DOM element where the graph view will be mounted.
   * @param schema Graph schema defining structural presentation semantics (e.g., containment edge tags).
   * @param options Optional configuration overrides to customize layout, behavior, and styling.
   */
  constructor(container: HTMLElement, schema: GraphSchema = {}, options: GraphViewOptions = {}) {
    this.container = container;
    this.#schema = schema;
    this.#options = options;
    this.#themePreference = options.theme ?? "auto";
    this.#currentTheme = this.#themePreference === "auto" ? this.#resolveSystemTheme() : this.#themePreference;
    if (options.collapsedNodes !== undefined) {
      this.#collapsedNodes = new Set(options.collapsedNodes);
    }
    if (options.controlsCollapsed !== undefined) {
      this.#controlsCollapsed = options.controlsCollapsed;
    }
    this.#setupThemeListener();
  }

  #effectiveSchema(graph: GraphSnapshot | null = this.#graph): GraphSchema {
    return mergeSchemas(graph?.schema, this.#schema);
  }

  #computeLayout(graph: GraphSnapshot): LayoutSnapshot {
    const schema = this.#effectiveSchema(graph);
    return verticalLayout(
      graph,
      {
        ...this.#options.layoutOptions,
        collapsedNodes: this.#collapsedNodes,
        containmentTags: new Set(schema.containment || []),
      },
      schema
    );
  }

  #syncSmartGraphType(): void {
    const graphTypes = this.#options.smartView?.graphTypes;
    if (graphTypes && graphTypes.length > 0) {
      if (!this.#smartState.graphType || !graphTypes.includes(this.#smartState.graphType)) {
        this.#smartState.graphType = graphTypes[0];
      }
    }
  }

  #clearSearchResults(): void {
    this.#searchState.results = [];
    this.#searchState.cycleIndex = -1;
  }

  #scheduleReset(): void {
    if (this.#resetRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.#resetRafId);
    }
    this.#resetRafId = requestAnimationFrame(() => {
      this.#resetRafId = null;
      if (!this.#graph) return;
      this.#reset();
    });
  }

  #scheduleFocus(fn: () => void): void {
    if (this.#focusRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.#focusRafId);
    }
    this.#focusRafId = requestAnimationFrame(() => {
      this.#focusRafId = null;
      if (!this.#graph) return;
      fn();
    });
  }

  /**
   * Completely replaces the current graph snapshot and resets view history.
   *
   * @param graph The new graph state to render.
   * @param options Optional configuration overrides.
   */
  setGraph(graph: GraphSnapshot, options: GraphViewOptions = {}): void {
    this.#preHistoryGraph = graph;
    this.#latestGraph = graph;
    this.#history = [];
    this.#historyIndex = -1;
    this.#graph = graph;
    this.#clearSearchResults();
    this.#options = { ...this.#options, ...options };
    this.#syncSmartGraphType();
    if (options.theme !== undefined) {
      this.#themePreference = options.theme;
      this.#currentTheme = this.#themePreference === "auto" ? this.#resolveSystemTheme() : this.#themePreference;
    }
    if (options.collapsedNodes !== undefined) {
      this.#collapsedNodes = new Set(options.collapsedNodes);
    }
    if (options.controlsCollapsed !== undefined) {
      this.#controlsCollapsed = options.controlsCollapsed;
    }
    this.#setupThemeListener();
    this.#layout = this.#options.layout ?? this.#computeLayout(graph);

    const isInitialRender = this.#firstRender;
    this.#render();

    if (isInitialRender && this.#options.usePanZoom) {
      this.#scheduleReset();
    }
  }

  /**
   * Updates display options and selectively re-renders without destroying the
   * current graph state or diff history.
   *
   * @param options The specific configuration values to override.
   */
  updateOptions(options: Partial<GraphViewOptions>): void {
    const oldLayout = this.#options.layout;
    const oldLayoutOptions = this.#options.layoutOptions;

    this.#options = { ...this.#options, ...options };

    const keys = Object.keys(options) as Array<keyof GraphViewOptions>;
    const onlySelectionUpdated =
      keys.length > 0 &&
      keys.every((k) => k === "selection") &&
      this.container.querySelector(".pgv-graph-stage:not(.old-stage):not(.exiting)") !== null;
    if (onlySelectionUpdated) {
      this.#applySelectionToDom();
      return;
    }

    if (options.smartView !== undefined) {
      this.#syncSmartGraphType();
    }

    if (options.theme !== undefined) {
      this.#themePreference = options.theme;
      this.#currentTheme = this.#themePreference === "auto" ? this.#resolveSystemTheme() : this.#themePreference;
      this.#setupThemeListener();
    }

    if (options.collapsedNodes !== undefined) {
      this.#collapsedNodes = new Set(options.collapsedNodes);
    }

    if (options.controlsCollapsed !== undefined) {
      this.#controlsCollapsed = options.controlsCollapsed;
    }

    if (options.layout !== undefined && options.layout !== oldLayout) {
      this.#layout = options.layout;
    } else if (
      ((options.layoutOptions !== undefined && options.layoutOptions !== oldLayoutOptions) ||
        options.collapsedNodes !== undefined) &&
      this.#graph
    ) {
      this.#layout = this.#computeLayout(this.#graph);
    }
    this.#updateClearSelectionButton();
    this.#render();
  }

  /**
   * Returns the currently rendered graph snapshot, or `null` if no graph has been set.
   */
  getGraph(): GraphSnapshot | null {
    return this.#graph;
  }

  /**
   * Returns the current layout snapshot, or `null` if no graph has been set.
   */
  getLayout(): LayoutSnapshot | null {
    return this.#layout;
  }

  /**
   * Returns a defensive copy of the current node and edge selection state.
   */
  getSelection(): SelectionState {
    return {
      nodes: new Set(this.#options.selection?.nodes),
      edges: new Set(this.#options.selection?.edges),
    };
  }

  /**
   * Updates the active node and edge selection in place without rebuilding the DOM.
   *
   * @param selection The new node and edge selection state.
   */
  setSelection(selection: SelectionState): void {
    this.#options = {
      ...this.#options,
      selection: {
        nodes: new Set(selection.nodes),
        edges: new Set(selection.edges),
      },
    };
    this.#applySelectionToDom();
  }

  /**
   * Returns a defensive copy of the currently collapsed node IDs.
   */
  getCollapsedNodes(): ReadonlySet<string> {
    return new Set(this.#collapsedNodes);
  }

  /**
   * Programmatically replaces the set of collapsed nodes, recomputing layout and re-rendering if a graph is mounted.
   *
   * @param nodeIds Iterable of node IDs that should be collapsed.
   */
  setCollapsedNodes(nodeIds: Iterable<string>): void {
    this.#collapsedNodes = new Set(nodeIds);
    if (this.#graph) {
      this.#layout = this.#computeLayout(this.#graph);
      this.#render(true);
    }
  }

  /**
   * Returns the currently active resolved theme (`"light"` or `"dark"`).
   */
  getTheme(): "light" | "dark" {
    return this.#currentTheme;
  }

  /**
   * Updates the view's theme preference (`"light"`, `"dark"`, or `"auto"`).
   * When set to `"auto"`, the view follows `prefers-color-scheme` changes reactively.
   *
   * @param theme The new theme preference.
   */
  setTheme(theme: GraphViewTheme): void {
    this.#themePreference = theme;
    this.#currentTheme = theme === "auto" ? this.#resolveSystemTheme() : theme;
    this.#setupThemeListener();
    if (this.#graph && this.#layout) {
      this.#render();
    }
  }

  /**
   * Returns a copy of the current viewport pan and zoom transform.
   */
  getViewport(): ViewportState {
    return {
      x: this.#viewportState.x,
      y: this.#viewportState.y,
      scale: this.#viewportState.scale,
    };
  }

  /**
   * Programmatically updates the viewport pan (`x`, `y`) and/or zoom (`scale`).
   * Scale values are clamped to a minimum of `0.1`.
   *
   * @param viewport Partial viewport transform values to apply.
   */
  setViewport(viewport: Partial<ViewportState>): void {
    if (typeof viewport.x === "number" && Number.isFinite(viewport.x)) {
      this.#viewportState.x = viewport.x;
    }
    if (typeof viewport.y === "number" && Number.isFinite(viewport.y)) {
      this.#viewportState.y = viewport.y;
    }
    if (typeof viewport.scale === "number" && Number.isFinite(viewport.scale)) {
      this.#viewportState.scale = Math.max(0.1, viewport.scale);
    }
    this.#applyViewport();
  }

  /**
   * Fits and centers the entire graph within the current viewport bounds.
   */
  fitToView(): void {
    this.#reset();
  }

  /**
   * Resets the camera transform so the full graph fits centered within the viewport.
   * Alias for {@link fitToView}.
   */
  resetView(): void {
    this.#reset();
  }

  /**
   * Centers the viewport on the specified node.
   *
   * @param nodeId The ID of the node to focus.
   * @returns `true` if the node exists in the current layout and was focused; otherwise `false`.
   */
  focusNode(nodeId: string): boolean {
    return this.#centerOnGraphElement("node", nodeId);
  }

  /**
   * Centers the viewport on the specified edge.
   *
   * @param edgeId The ID of the edge to focus.
   * @returns `true` if the edge exists in the current graph and layout and was focused; otherwise `false`.
   */
  focusEdge(edgeId: string): boolean {
    return this.#centerOnGraphElement("edge", edgeId);
  }

  /**
   * Applies an incremental structural change to the current graph, tracking it in
   * the view history (if `maxHistory > 0`), and animating the transition.
   *
   * @param diff The incremental changes to apply.
   */
  applyDiff(diff: GraphDiff): void {
    if (!this.#graph || !this.#preHistoryGraph || !this.#latestGraph) {
      throw new Error("Cannot apply diff to an empty graph view.");
    }
    const maxHistory = this.#options.maxHistory ?? 0;

    if (maxHistory <= 0) {
      const nextGraph = applyGraphDiff(this.#graph, diff);
      this.#graph = nextGraph;
      this.#preHistoryGraph = nextGraph;
      this.#latestGraph = nextGraph;
      this.#history = [];
      this.#historyIndex = -1;
      this.#clearSearchResults();
      this.#layout = this.#computeLayout(this.#graph);
      this.#options.onGraphChange?.(this.#graph);
      this.#render(true);
      return;
    }

    const wasAtLatest = this.#historyIndex === this.#history.length - 1;
    if (!wasAtLatest) {
      // "If the graph view is viewing a previous result and applying another graph diff would expire the current view then do not apply the graph diff"
      const expireCount = this.#history.length + 1 - maxHistory;
      if (expireCount > 0 && this.#historyIndex < expireCount - 1) {
        throw new Error("Graph view is blocked. Applying diff would expire the currently viewed state.");
      }
    }

    // Validate and compute the next latest snapshot atomically before mutating history state.
    const nextLatestGraph = applyGraphDiff(this.#latestGraph, diff);

    this.#history.push({ diff });

    while (this.#history.length > maxHistory) {
      // Compress oldest history into preHistoryGraph
      const oldest = this.#history.shift()!;
      this.#preHistoryGraph = applyGraphDiff(this.#preHistoryGraph, oldest.diff);
      if (this.#historyIndex > -1) {
        this.#historyIndex--;
      }
    }

    this.#latestGraph = nextLatestGraph;

    if (wasAtLatest) {
      this.#historyIndex = this.#history.length - 1;
      this.#graph = nextLatestGraph;
      this.#clearSearchResults();
      this.#layout = this.#computeLayout(this.#graph);
      this.#options.onGraphChange?.(this.#graph);
      this.#render(true);
    } else {
      // The view does not update if we are viewing a previous result,
      // but the control panel buttons might need to re-render (right arrow might become enabled).
      this.#render();
    }
  }

  /**
   * Converts physical pixel coordinates (relative to the viewport container) into logical layout coordinates.
   *
   * @param x The physical X coordinate relative to the viewport container.
   * @param y The physical Y coordinate relative to the viewport container.
   * @returns The corresponding logical layout point.
   */
  viewportToLogical(x: number, y: number): Point {
    return {
      x: (x - this.#viewportState.x) / this.#viewportState.scale,
      y: (y - this.#viewportState.y) / this.#viewportState.scale,
    };
  }

  /**
   * Converts logical layout coordinates into physical pixel coordinates (relative to the viewport container).
   *
   * @param x The logical X coordinate.
   * @param y The logical Y coordinate.
   * @returns The corresponding physical pixel point relative to the viewport container.
   */
  logicalToViewport(x: number, y: number): Point {
    return {
      x: x * this.#viewportState.scale + this.#viewportState.x,
      y: y * this.#viewportState.scale + this.#viewportState.y,
    };
  }

  /**
   * Serializes the currently mounted graph snapshot (plus active selection, if any)
   * as a formatted JSON string.
   *
   * @throws Error if no graph is currently loaded in the view.
   */
  exportJson(): string {
    if (!this.#graph) {
      throw new Error("Cannot export JSON from an empty graph view.");
    }
    return buildExportJson(this.#graph, this.#options.selection);
  }

  /**
   * Renders the full graph stage (ignoring current pan/zoom transforms) to a data URL
   * in the requested image format (`"svg"`, `"png"`, or `"jpeg"`).
   *
   * @param format Target image format. Defaults to `"svg"`.
   * @returns A Promise resolving to the exported image data URL.
   * @throws Error if no graph or rendered stage is currently mounted.
   */
  async exportImage(format: "svg" | "png" | "jpeg" = "svg"): Promise<string> {
    const stage = this.container.querySelector<HTMLElement>(".pgv-graph-stage:not(.old-stage):not(.exiting)");
    if (!stage || !this.#layout || !this.#graph) {
      throw new Error("Cannot export image from an empty graph view.");
    }
    return exportGraphImage(this.container, stage, this.#layout, format);
  }

  #cancelPendingAnimations(): void {
    if (this.#flipTimeoutId !== null) {
      clearTimeout(this.#flipTimeoutId);
      this.#flipTimeoutId = null;
    }
    if (this.#flipRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.#flipRafId);
      this.#flipRafId = null;
    }
  }

  #teardownMinimap(): void {
    this.#minimapResizeObserver?.disconnect();
    this.#minimapResizeObserver = null;
    this.#minimapAbortController?.abort();
    this.#minimapAbortController = null;
  }

  /**
   * Cleans up all resources, abort controllers, observers, and removes DOM elements.
   * Must be called when the view is no longer needed to prevent memory leaks.
   */
  destroy(): void {
    this.#graph = null;
    this.#preHistoryGraph = null;
    this.#latestGraph = null;
    this.#history = [];
    this.#historyIndex = -1;
    this.#layout = null;
    this.#firstRender = true;
    this.#lastNotifiedViewport = null;

    this.#cancelPendingAnimations();
    if (this.#resetRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.#resetRafId);
      this.#resetRafId = null;
    }
    if (this.#focusRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.#focusRafId);
      this.#focusRafId = null;
    }

    this.#eventsAbortController?.abort();
    this.#eventsAbortController = null;
    this.#panZoomAbortController?.abort();
    this.#panZoomAbortController = null;
    this.#viewportResizeObserver?.disconnect();
    this.#viewportResizeObserver = null;
    this.#teardownThemeListener();
    this.#teardownMinimap();
    this.#downloadAbortController?.abort();
    this.#downloadAbortController = null;
    this.#smartDropdownAbortController?.abort();
    this.#smartDropdownAbortController = null;
    this.#searchAbortController?.abort();
    this.#searchAbortController = null;

    this.#clearSelectionBtn = null;
    this.#searchInputRef = null;
    this.#searchKeyInputRef = null;
    this.#updateSearchUI = null;
    this.#updateSmartOriginHighlight = null;

    this.container.replaceChildren();
  }

  #updateClearSelectionButton(): void {
    if (!this.#clearSelectionBtn) return;
    const isEmpty = !this.#options.selection || (this.#options.selection.nodes.size === 0 && this.#options.selection.edges.size === 0);
    this.#clearSelectionBtn.setAttribute("aria-disabled", isEmpty ? "true" : "false");
    if (isEmpty) {
      this.#clearSelectionBtn.title = "No nodes or edges selected";
      this.#clearSelectionBtn.setAttribute("aria-label", "No nodes or edges selected");
    } else {
      this.#clearSelectionBtn.title = "Clear Selection";
      this.#clearSelectionBtn.setAttribute("aria-label", "Clear Selection");
    }
  }

  #applySelectionToDom(): void {
    const selectedNodes = this.#options.selection?.nodes;
    const selectedEdges = this.#options.selection?.edges;

    const nodeElements = this.container.querySelectorAll<HTMLElement>(".pgv-graph-node, .pgv-compound-node");
    for (let i = 0; i < nodeElements.length; i++) {
      const el = nodeElements[i];
      const nodeId = el.dataset.nodeId;
      const isSelected = Boolean(nodeId && selectedNodes?.has(nodeId));
      el.classList.toggle("pgv-selected", isSelected);
      el.setAttribute("aria-pressed", isSelected ? "true" : "false");
    }

    const edgeElements = this.container.querySelectorAll<SVGElement>(".pgv-graph-edge");
    for (let i = 0; i < edgeElements.length; i++) {
      const el = edgeElements[i];
      const edgeId = (el as unknown as HTMLElement).dataset.edgeId;
      const isSelected = Boolean(edgeId && selectedEdges?.has(edgeId));
      el.classList.toggle("pgv-selected", isSelected);
      el.setAttribute("aria-pressed", isSelected ? "true" : "false");
    }

    this.#updateClearSelectionButton();
    this.#updateSmartOriginHighlight?.();

    if (this.#minimapOpen && this.#graph && this.#layout) {
      const canvas = this.container.querySelector<HTMLCanvasElement>(".pgv-minimap-canvas");
      if (canvas) {
        this.#drawMinimapCanvas(canvas);
      }
    }
  }

  #resolveSystemTheme(): "light" | "dark" {
    return typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  #setupThemeListener(): void {
    this.#teardownThemeListener();
    if (this.#themePreference !== "auto") {
      return;
    }
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    if (!mql) {
      return;
    }
    const handleChange = (event: MediaQueryListEvent) => {
      if (this.#themePreference !== "auto") return;
      const nextTheme: "light" | "dark" = event.matches ? "dark" : "light";
      if (nextTheme !== this.#currentTheme) {
        this.#currentTheme = nextTheme;
        this.#options.onThemeChange?.(this.#currentTheme);
        if (this.#graph && this.#layout) {
          this.#render();
        }
      }
    };
    if (typeof mql.addEventListener === "function") {
      this.#themeAbortController = new AbortController();
      mql.addEventListener("change", handleChange, { signal: this.#themeAbortController.signal });
    } else if (typeof mql.addListener === "function") {
      mql.addListener(handleChange);
      this.#legacyThemeCleanup = () => mql.removeListener(handleChange);
    }
  }

  #teardownThemeListener(): void {
    this.#themeAbortController?.abort();
    this.#themeAbortController = null;
    this.#legacyThemeCleanup?.();
    this.#legacyThemeCleanup = null;
  }

  #executeSearch(): void {
    if (!this.#graph) return;

    const isAttributeMode = ATTRIBUTE_SEARCH_MODES.has(this.#searchState.mode);
    const isQueryEmpty = isAttributeMode
      ? !this.#searchState.keyQuery && !this.#searchState.query
      : !this.#searchState.query;

    if (isQueryEmpty) {
      this.#searchState.results = [];
      this.#searchState.cycleIndex = -1;
      this.#options.onSelectionChange?.({ nodes: new Set(), edges: new Set() });
      this.#render();
      this.#updateSearchUI?.();
      return;
    }

    const valueMatcher = compileMatcher(
      this.#searchState.query,
      this.#searchState.exactValue,
      this.#searchState.caseSensitiveValue,
      this.#searchState.regexValue
    );
    const keyMatcher = compileMatcher(
      this.#searchState.keyQuery,
      this.#searchState.exactKey,
      this.#searchState.caseSensitiveKey,
      this.#searchState.regexKey
    );

    const matchedNodes = new Set<string>();
    const matchedEdges = new Set<string>();
    this.#searchState.results = [];

    traverseSearchResults(this.#graph, this.#searchState, valueMatcher, keyMatcher, (type, id) => {
      if (type === "node") matchedNodes.add(id);
      else matchedEdges.add(id);
      this.#searchState.results.push({ type, id });
    });

    this.#searchState.cycleIndex = this.#searchState.results.length > 0 ? 0 : -1;
    this.#options.onSelectionChange?.({ nodes: matchedNodes, edges: matchedEdges });

    if (this.#searchState.results.length > 0) {
      this.#focusSearchResult();
    }

    this.#render();
    this.#updateSearchUI?.();
  }

  #cycleSearch(): void {
    if (this.#searchState.results.length === 0) return;
    this.#searchState.cycleIndex = (this.#searchState.cycleIndex + 1) % this.#searchState.results.length;
    this.#focusSearchResult();
    this.#render();
    this.#updateSearchUI?.();
  }

  #focusSearchResult(): void {
    if (
      !this.#layout ||
      this.#searchState.cycleIndex < 0 ||
      this.#searchState.cycleIndex >= this.#searchState.results.length
    ) {
      return;
    }
    const result = this.#searchState.results[this.#searchState.cycleIndex];
    this.#centerOnGraphElement(result.type, result.id);
  }

  #centerOnGraphElement(type: "node" | "edge", id: string): boolean {
    const targetViewport = computeFocusElementViewport(this.container, this.#graph, this.#layout, type, id);
    if (!targetViewport) return false;
    this.#viewportState = { ...targetViewport };
    this.#applyViewport();
    return true;
  }

  #navigateHistory(direction: "left" | "right" | "fast-forward" | "fast-rewind"): void {
    if (!this.#preHistoryGraph) return;

    if (direction === "left") {
      if (this.#historyIndex > -1) {
        this.#historyIndex--;
      }
    } else if (direction === "right") {
      if (this.#historyIndex < this.#history.length - 1) {
        this.#historyIndex++;
      }
    } else if (direction === "fast-forward") {
      this.#historyIndex = this.#history.length - 1;
    } else if (direction === "fast-rewind") {
      this.#historyIndex = -1;
    }

    let current = this.#preHistoryGraph;
    for (let i = 0; i <= this.#historyIndex; i++) {
      const h = this.#history[i];
      current = applyGraphDiff(current, h.diff);
    }

    this.#graph = current;
    this.#clearSearchResults();
    this.#layout = this.#computeLayout(this.#graph);
    this.#options.onGraphChange?.(this.#graph);
    this.#render(true);
  }

  #toggleNodeCollapse(id: string): void {
    const isCollapsing = !this.#collapsedNodes.has(id);
    if (isCollapsing) {
      this.#collapsedNodes.add(id);
    } else {
      this.#collapsedNodes.delete(id);
    }

    if (this.#graph && this.#layout) {
      if (isCollapsing && this.#options.selection) {
        const hiddenNodes = getHiddenNodes([id], (nodeId) => this.#layout?.hierarchy?.get(nodeId)?.children);

        let selectionChanged = false;
        const newSelectedNodes = new Set(this.#options.selection.nodes);
        const newSelectedEdges = new Set(this.#options.selection.edges);

        for (const hiddenNodeId of hiddenNodes) {
          if (newSelectedNodes.has(hiddenNodeId)) {
            newSelectedNodes.delete(hiddenNodeId);
            selectionChanged = true;
          }
        }

        for (const edge of this.#graph.edges.values()) {
          if (hiddenNodes.has(edge.source) || hiddenNodes.has(edge.target)) {
            if (newSelectedEdges.has(edge.id)) {
              newSelectedEdges.delete(edge.id);
              selectionChanged = true;
            }
          }
        }

        if (selectionChanged) {
          this.#options.onSelectionChange?.({
            nodes: newSelectedNodes,
            edges: newSelectedEdges,
          });
        }
      }

      this.#options.onCollapseChange?.(new Set(this.#collapsedNodes));
      this.#layout = this.#computeLayout(this.#graph);
      this.#render(true);
    }
  }

  #getRootNode(): Document | ShadowRoot {
    if (typeof this.container.getRootNode === "function") {
      const root = this.container.getRootNode();
      if (root instanceof Document || (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot)) {
        return root;
      }
    }
    return document;
  }

  #getActiveElement(): Element | null {
    return this.#getRootNode().activeElement;
  }

  #getFullscreenElement(): Element | null {
    const root = this.#getRootNode();
    if ("fullscreenElement" in root && root.fullscreenElement != null) {
      return root.fullscreenElement;
    }
    return document.fullscreenElement;
  }

  #render(animate: boolean = false): void {
    const activeElement = this.#getActiveElement();
    const activePlaceholder =
      activeElement && this.container.contains(activeElement) && activeElement.tagName === "INPUT"
        ? (activeElement as HTMLInputElement).placeholder
        : null;
    const activeCollapseToggleNodeId =
      activeElement &&
      this.container.contains(activeElement) &&
      activeElement.classList.contains("pgv-node-collapse-toggle")
        ? activeElement.closest<HTMLElement>(".pgv-graph-node, .pgv-compound-node")?.dataset.nodeId
        : null;

    if (!this.#graph || !this.#layout) {
      return;
    }

    // Cancel any in-flight FLIP animation cleanup before taking new stage measurements.
    this.#cancelPendingAnimations();

    const graph = this.#graph;
    const layout = this.#layout;
    const root = document.createElement("div");

    // FLIP Step 0 & 1
    const oldPanZoomLayer = animate ? this.container.querySelector<HTMLElement>(".pgv-pan-zoom-layer") : null;
    const oldStage = oldPanZoomLayer
      ? oldPanZoomLayer.querySelector<HTMLElement>(".pgv-graph-stage:not(.old-stage):not(.exiting)")
      : null;
    const oldNodeRects = new Map<string, DOMRect>();

    if (animate && oldStage && oldPanZoomLayer) {
      oldStage.classList.remove("pgv-animating", "new-stage");
      const nodes = oldStage.querySelectorAll<HTMLElement>(".pgv-graph-node, .pgv-compound-node");
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const nodeId = node.dataset.nodeId;
        if (nodeId) {
          oldNodeRects.set(nodeId, node.getBoundingClientRect());
        }
      }

      oldStage.classList.add("old-stage");
      oldStage.style.pointerEvents = "none";
      oldStage.style.position = "absolute";
      oldStage.style.top = "0";
      oldStage.style.left = "0";

      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const nodeId = node.dataset.nodeId;
        if (nodeId && (!graph.nodes.has(nodeId) || !layout.positions.has(nodeId))) {
          node.classList.add("exiting");
        }
      }

      const oldEdges = oldStage.querySelectorAll<HTMLElement>(".pgv-graph-edge");
      for (let i = 0; i < oldEdges.length; i++) {
        const edge = oldEdges[i];
        const edgeId = edge.dataset.edgeId;
        if (edgeId && !graph.edges.has(edgeId)) {
          edge.classList.add("exiting");
        }
      }
    }

    let className = "pgv-graph-view";
    if (this.#options.usePanZoom) className += " pgv-pan-zoom";
    if (this.#currentTheme === "light") className += " pgv-light";
    if (this.#currentTheme === "dark") className += " pgv-dark";
    if (this.#options.className) className += " " + this.#options.className;
    root.className = className;
    root.style.setProperty("--pgv-canvas-width", `${layout.width}px`);
    root.style.setProperty("--pgv-canvas-height", `${layout.height}px`);
    root.style.setProperty("--pgv-node-width", `${layout.nodeSize.width}px`);
    root.style.setProperty("--pgv-node-height", `${layout.nodeSize.height}px`);

    const stage = document.createElement("div");
    stage.className = "pgv-graph-stage";
    stage.style.width = `${layout.width}px`;
    stage.style.height = `${layout.height}px`;

    // Append nodes first then edges in the DOM for natural keyboard tabbing order
    const effectiveSchema = this.#effectiveSchema(graph);
    const renderedNodes = renderNodes(
      graph,
      layout,
      this.#options,
      this.#collapsedNodes,
      effectiveSchema,
      (id) => this.#toggleNodeCollapse(id),
      this.#instanceId
    );
    for (const node of renderedNodes) {
      if (node) stage.appendChild(node);
    }
    stage.appendChild(renderEdges(graph, layout, this.#options, effectiveSchema, this.#collapsedNodes));

    const hasInteractiveChrome = Boolean(
      this.#options.usePanZoom || this.#options.useThemeToggle || (this.#options.maxHistory && this.#options.maxHistory > 0)
    );

    if (hasInteractiveChrome) {
      const viewport = document.createElement("div");
      viewport.className = PGV_VIEWPORT_CLASS;

      const panZoomLayer = document.createElement("div");
      panZoomLayer.className = "pgv-pan-zoom-layer";
      panZoomLayer.style.transform = `translate(${this.#viewportState.x}px, ${this.#viewportState.y}px) scale(${this.#viewportState.scale})`;

      panZoomLayer.appendChild(stage);
      viewport.appendChild(panZoomLayer);

      // Append controls before viewport so tabbing enters controls first
      const topContainer = document.createElement("div");
      topContainer.className = "pgv-top-container";

      if (this.#searchState.open) {
        topContainer.appendChild(this.#renderSearchControls());
        root.appendChild(topContainer);
      } else {
        this.#searchAbortController?.abort();
        this.#searchAbortController = null;
        this.#searchInputRef = null;
        this.#searchKeyInputRef = null;
        this.#updateSearchUI = null;
      }

      const bottomContainer = document.createElement("div");
      bottomContainer.className = "pgv-bottom-container";

      if (this.#options.smartView) {
        const smartPanel = document.createElement("div");
        smartPanel.className = "pgv-smart-view-panel";
        smartPanel.appendChild(this.#renderSmartViewControls());
        bottomContainer.appendChild(smartPanel);
      } else {
        this.#smartDropdownAbortController?.abort();
        this.#smartDropdownAbortController = null;
        this.#updateSmartOriginHighlight = null;
      }

      if (this.#options.controls?.visible !== false) {
        bottomContainer.appendChild(this.#renderControls());
      } else {
        this.#downloadAbortController?.abort();
        this.#downloadAbortController = null;
        this.#clearSelectionBtn = null;
      }

      if (!this.#minimapOpen || !this.#options.usePanZoom || this.#controlsCollapsed || this.#options.controls?.visible === false) {
        this.#teardownMinimap();
      }

      if (bottomContainer.children.length > 0) {
        root.appendChild(bottomContainer);
      }

      root.appendChild(viewport);

      if (this.#options.usePanZoom) {
        this.#panZoomAbortController?.abort();
        this.#panZoomAbortController = new AbortController();
        setupPanZoomEvents({
          viewport,
          signal: this.#panZoomAbortController.signal,
          getIsDragging: () => this.#isDragging,
          setIsDragging: (dragging) => {
            this.#isDragging = dragging;
          },
          onPan: (dx, dy) => this.#pan(dx, dy),
          onZoom: (delta, cx, cy) => this.#zoom(delta, cx, cy),
        });
      } else {
        this.#panZoomAbortController?.abort();
        this.#panZoomAbortController = null;
      }
    } else {
      this.#panZoomAbortController?.abort();
      this.#panZoomAbortController = null;
      this.#searchAbortController?.abort();
      this.#searchAbortController = null;
      this.#searchInputRef = null;
      this.#searchKeyInputRef = null;
      this.#updateSearchUI = null;
      this.#smartDropdownAbortController?.abort();
      this.#smartDropdownAbortController = null;
      this.#updateSmartOriginHighlight = null;
      this.#downloadAbortController?.abort();
      this.#downloadAbortController = null;
      this.#clearSelectionBtn = null;
      this.#teardownMinimap();
      root.appendChild(stage);
    }

    if (this.#firstRender) {
      this.#setupEvents(this.container);
      this.#setupViewportResizeObserver();
    }

    if (animate && oldStage && oldPanZoomLayer) {
      const newPanZoomLayer = root.querySelector<HTMLElement>(".pgv-pan-zoom-layer");
      if (newPanZoomLayer) {
        newPanZoomLayer.insertBefore(oldStage, newPanZoomLayer.firstChild);
      }
    }

    this.container.replaceChildren(root);

    if (animate && oldStage && oldPanZoomLayer) {
      // FLIP Step 2: Update retained nodes & crossfade edges
      stage.classList.add("new-stage");

      const newNodes = stage.querySelectorAll<HTMLElement>(".pgv-graph-node, .pgv-compound-node");
      const enterNodes: HTMLElement[] = [];
      const flipNodesMap = new Map<HTMLElement, { dx: number; dy: number }>();

      const scale = this.#viewportState.scale || 1;

      for (let i = 0; i < newNodes.length; i++) {
        const node = newNodes[i];
        const nodeId = node.dataset.nodeId;
        if (!nodeId) continue;

        const oldRect = oldNodeRects.get(nodeId);
        if (oldRect) {
          const newRect = node.getBoundingClientRect();
          let dx = (oldRect.left - newRect.left) / scale;
          let dy = (oldRect.top - newRect.top) / scale;

          if (dx !== 0 || dy !== 0) {
            const parentCompound = node.parentElement?.closest<HTMLElement>(".pgv-compound-node");
            if (parentCompound && parentCompound.dataset.nodeId) {
              const parentFlip = flipNodesMap.get(parentCompound);
              if (parentFlip) {
                dx -= parentFlip.dx;
                dy -= parentFlip.dy;
              }
            }

            flipNodesMap.set(node, { dx, dy });
            const currentTransform = node.style.transform;
            node.dataset.layoutTransform = currentTransform;
            node.style.transform = `${currentTransform} translate(${dx}px, ${dy}px)`;
          }
        } else {
          enterNodes.push(node);
          node.classList.add("entering");
        }
      }

      const oldEdges = oldStage.querySelectorAll<HTMLElement>(".pgv-graph-edge:not(.exiting)");
      for (let i = 0; i < oldEdges.length; i++) {
        oldEdges[i].classList.add("exiting");
      }
      const newEdges = stage.querySelectorAll<HTMLElement>(".pgv-graph-edge");
      for (let i = 0; i < newEdges.length; i++) {
        newEdges[i].classList.add("entering");
        enterNodes.push(newEdges[i]);
      }

      // Force reflow
      stage.offsetHeight;

      stage.classList.add("pgv-animating");
      for (const element of flipNodesMap.keys()) {
        const layoutTransform = element.dataset.layoutTransform || "";
        element.style.transform = layoutTransform;
      }

      this.#flipRafId = requestAnimationFrame(() => {
        this.#flipRafId = null;
        for (let i = 0; i < enterNodes.length; i++) {
          enterNodes[i].classList.remove("entering");
        }
      });

      this.#flipTimeoutId = setTimeout(() => {
        this.#flipTimeoutId = null;
        oldStage.remove();
        stage.classList.remove("pgv-animating", "new-stage");
        for (const element of flipNodesMap.keys()) {
          element.removeAttribute("data-layout-transform");
        }
      }, 300);
    }

    // Restore focus to avoid interrupting typing or collapse toggles
    if (activePlaceholder) {
      if (activePlaceholder.endsWith("Key...") && this.#searchKeyInputRef) {
        this.#searchKeyInputRef.focus();
        this.#searchKeyInputRef.setSelectionRange(this.#searchKeyInputRef.value.length, this.#searchKeyInputRef.value.length);
      } else if (this.#searchInputRef) {
        this.#searchInputRef.focus();
        this.#searchInputRef.setSelectionRange(this.#searchInputRef.value.length, this.#searchInputRef.value.length);
      }
    } else if (activeCollapseToggleNodeId) {
      const nodeElements = root.querySelectorAll<HTMLElement>(".pgv-graph-node, .pgv-compound-node");
      for (let i = 0; i < nodeElements.length; i++) {
        if (nodeElements[i].dataset.nodeId === activeCollapseToggleNodeId) {
          let toggle: HTMLElement | null = null;
          const children = nodeElements[i].children;
          for (let c = 0; c < children.length && !toggle; c++) {
            const child = children[c] as HTMLElement;
            if (child.classList.contains("pgv-node-collapse-toggle")) {
              toggle = child;
            } else if (
              child.classList.contains("pgv-compound-node-header") ||
              child.classList.contains("pgv-node-header-collapsed")
            ) {
              for (let h = 0; h < child.children.length; h++) {
                const headerChild = child.children[h] as HTMLElement;
                if (headerChild.classList.contains("pgv-node-collapse-toggle")) {
                  toggle = headerChild;
                  break;
                }
              }
            }
          }
          if (toggle) {
            toggle.focus();
          }
          break;
        }
      }
    }

    this.#firstRender = false;
  }

  #renderSearchControls(): HTMLElement {
    return renderSearchControls({
      instanceId: this.#instanceId,
      container: this.container,
      state: this.#searchState,
      getGraph: () => this.#graph,
      setSearchAbortController: (controller) => {
        this.#searchAbortController?.abort();
        this.#searchAbortController = controller;
      },
      setSearchInputRef: (input) => {
        this.#searchInputRef = input;
      },
      setSearchKeyInputRef: (input) => {
        this.#searchKeyInputRef = input;
      },
      setUpdateSearchUI: (updater) => {
        this.#updateSearchUI = updater;
      },
      onExecuteSearch: () => this.#executeSearch(),
      onCycleSearch: () => this.#cycleSearch(),
      onClearSelection: () => {
        this.#options.onSelectionChange?.({ nodes: new Set(), edges: new Set() });
      },
      onCloseSearch: () => {
        this.#searchState.open = false;
        this.#render();
        this.#scheduleFocus(() => {
          const toggleBtn = this.container.querySelector(".pgv-search-toggle-btn") as HTMLButtonElement | null;
          toggleBtn?.focus();
        });
      },
    });
  }

  #renderControls(): HTMLElement {
    return renderControls({
      instanceId: this.#instanceId,
      container: this.container,
      options: this.#options,
      controlsCollapsed: this.#controlsCollapsed,
      currentTheme: this.#currentTheme,
      isFullscreen: this.#isFullscreen,
      searchOpen: this.#searchState.open,
      historyOpen: this.#historyOpen,
      historyIndex: this.#historyIndex,
      historyLength: this.#history.length,
      minimapOpen: this.#minimapOpen,
      downloadFormat: this.#downloadFormat,
      getDownloadDropdownOpen: () => this.#downloadDropdownOpen,
      setDownloadDropdownOpen: (open) => {
        this.#downloadDropdownOpen = open;
      },
      setDownloadFormat: (format) => {
        this.#downloadFormat = format;
      },
      setDownloadAbortController: (controller) => {
        this.#downloadAbortController?.abort();
        this.#downloadAbortController = controller;
      },
      setClearSelectionBtn: (btn) => {
        this.#clearSelectionBtn = btn;
      },
      updateClearSelectionButton: () => this.#updateClearSelectionButton(),
      onExpandControls: () => {
        this.#controlsCollapsed = false;
        this.#render();
      },
      onCollapseControls: () => {
        this.#controlsCollapsed = true;
        this.#render();
      },
      onZoom: (delta) => this.#zoom(delta),
      onPan: (dx, dy) => this.#pan(dx, dy),
      onReset: () => this.#reset(),
      onToggleSearch: () => {
        this.#searchState.open = !this.#searchState.open;
        this.#render();
        if (this.#searchState.open) {
          this.#scheduleFocus(() => {
            if (ATTRIBUTE_SEARCH_MODES.has(this.#searchState.mode)) {
              this.#searchKeyInputRef?.focus();
            } else {
              this.#searchInputRef?.focus();
            }
          });
        }
      },
      onToggleHistory: () => {
        this.#historyOpen = !this.#historyOpen;
        this.#render();
      },
      onNavigateHistory: (dir) => this.#navigateHistory(dir),
      onToggleMinimap: () => {
        this.#minimapOpen = !this.#minimapOpen;
        this.#render();
      },
      onClearSelection: () => {
        this.#options.onSelectionChange?.({ nodes: new Set(), edges: new Set() });
      },
      onToggleTheme: () => this.#toggleTheme(),
      onToggleFullscreen: () => {
        void this.#toggleFullscreen();
      },
      onDownloadGraph: () => {
        void this.#downloadGraph();
      },
      onMountMinimap: (minimap, canvas, _viewportBox) => {
        this.#mountMinimap(minimap, canvas);
      },
    });
  }

  #triggerSmartTraversal(): void {
    this.#options.onSmartTraversal?.({
      graphType: this.#smartState.graphType,
      originNodes: this.#smartState.originNodes,
      originEdges: this.#smartState.originEdges,
      forwardSteps: this.#smartState.forwardSteps,
      reverseSteps: this.#smartState.reverseSteps,
    });
  }

  #renderSmartViewControls(): HTMLElement {
    return renderSmartViewControls({
      instanceId: this.#instanceId,
      container: this.container,
      options: this.#options,
      state: this.#smartState,
      getSelection: () => this.#options.selection,
      setUpdateOriginHighlight: (updater) => {
        this.#updateSmartOriginHighlight = updater;
      },
      setSmartDropdownAbortController: (controller) => {
        this.#smartDropdownAbortController?.abort();
        this.#smartDropdownAbortController = controller;
      },
      onTriggerTraversal: () => this.#triggerSmartTraversal(),
      onRender: () => this.#render(),
    });
  }

  #zoom(delta: number, cx?: number, cy?: number): void {
    const viewport = this.container.querySelector<HTMLElement>(`.${PGV_VIEWPORT_CLASS}`);
    this.#viewportState = { ...computeZoomViewport(this.#viewportState, this.#layout, viewport, delta, cx, cy) };
    this.#applyViewport();
  }

  #pan(dx: number, dy: number): void {
    this.#viewportState.x += dx;
    this.#viewportState.y += dy;
    this.#applyViewport();
  }

  #reset(): void {
    const viewport = this.container.querySelector<HTMLElement>(`.${PGV_VIEWPORT_CLASS}`);
    this.#viewportState = { ...computeFitViewport(this.#layout, viewport) };
    this.#applyViewport();
  }

  #toggleTheme(): void {
    const nextTheme: "light" | "dark" = this.#currentTheme === "light" ? "dark" : "light";
    this.#themePreference = nextTheme;
    this.#teardownThemeListener();
    this.#currentTheme = nextTheme;
    this.#options.onThemeChange?.(this.#currentTheme);
    this.#render();
  }

  #applyViewport(): void {
    const panZoomLayer = this.container.querySelector<HTMLElement>(".pgv-pan-zoom-layer");
    if (panZoomLayer) {
      panZoomLayer.style.transform = `translate(${this.#viewportState.x}px, ${this.#viewportState.y}px) scale(${this.#viewportState.scale})`;
    } else {
      const stage = this.container.querySelector<HTMLElement>(".pgv-graph-stage");
      if (stage) {
        stage.style.transform = `translate(${this.#viewportState.x}px, ${this.#viewportState.y}px) scale(${this.#viewportState.scale})`;
      }
    }
    this.#updateMinimapViewport();

    const prev = this.#lastNotifiedViewport;
    if (
      !prev ||
      prev.x !== this.#viewportState.x ||
      prev.y !== this.#viewportState.y ||
      prev.scale !== this.#viewportState.scale
    ) {
      const snapshot: ViewportState = {
        x: this.#viewportState.x,
        y: this.#viewportState.y,
        scale: this.#viewportState.scale,
      };
      this.#lastNotifiedViewport = snapshot;
      this.#options.onViewportChange?.(snapshot);
    }
  }

  #drawMinimapCanvas(canvas: HTMLCanvasElement): void {
    if (!this.#graph || !this.#layout) return;
    drawMinimap({
      container: this.container,
      canvas,
      graph: this.#graph,
      layout: this.#layout,
      collapsedNodes: this.#collapsedNodes,
      schema: this.#effectiveSchema(),
      selection: this.#options.selection,
    });
  }

  #updateMinimapViewport(): void {
    if (!this.#minimapOpen) return;
    updateMinimapViewport({
      container: this.container,
      layout: this.#layout,
      viewportState: this.#viewportState,
    });
  }

  #mountMinimap(minimap: HTMLElement, canvas: HTMLCanvasElement): void {
    if (!this.#graph || !this.#minimapOpen || !minimap.isConnected) return;
    this.#teardownMinimap();
    this.#minimapAbortController = new AbortController();

    this.#minimapResizeObserver = setupMinimap({
      container: this.container,
      minimap,
      canvas,
      signal: this.#minimapAbortController.signal,
      getLayout: () => this.#layout,
      getViewportState: () => this.#viewportState,
      onPanTo: (x, y) => {
        this.#viewportState.x = x;
        this.#viewportState.y = y;
        this.#applyViewport();
      },
      onRedraw: (c) => this.#drawMinimapCanvas(c),
      onUpdateViewportBox: () => this.#updateMinimapViewport(),
    });
  }

  async #downloadGraph(): Promise<void> {
    const stage = this.container.querySelector<HTMLElement>(".pgv-graph-stage:not(.old-stage):not(.exiting)");
    if (!stage || !this.#layout || !this.#graph) return;
    await runDownloadAction({
      container: this.container,
      format: this.#downloadFormat,
      exportJson: () => this.exportJson(),
      exportImage: (fmt) => this.exportImage(fmt),
      onExport: this.#options.onExport,
    });
  }

  async #toggleFullscreen(): Promise<void> {
    try {
      if (!this.#getFullscreenElement()) {
        await this.container.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error("Error attempting to toggle fullscreen:", err);
    }
  }

  #setupEvents(element: HTMLElement): void {
    this.#eventsAbortController?.abort();
    this.#eventsAbortController = new AbortController();
    const { signal } = this.#eventsAbortController;

    element.addEventListener("fullscreenchange", () => {
      this.#isFullscreen = this.#getFullscreenElement() === element;
      this.#render();
      if (this.#options.usePanZoom) {
        this.#scheduleReset();
      }
    }, { signal });

    const handleInteraction = (target: HTMLElement, event: Event) => {
      const nodeElement = target.closest<HTMLElement>(".pgv-graph-node, .pgv-compound-node");
      if (nodeElement && nodeElement.dataset.nodeId) {
        this.#options.onNodeClick?.(nodeElement.dataset.nodeId, event);
        return;
      }

      const edgeElement = target.closest<HTMLElement>(".pgv-graph-edge");
      if (edgeElement && edgeElement.dataset.edgeId) {
        this.#options.onEdgeClick?.(edgeElement.dataset.edgeId, event);
      }
    };

    element.addEventListener("click", (event) => {
      if (this.#isDragging) {
        return;
      }
      handleInteraction(event.target as HTMLElement, event);
    }, { signal });

    element.addEventListener("dblclick", (event) => {
      const target = event.target as HTMLElement;
      if (target.closest(".pgv-node-collapse-toggle")) {
        return;
      }
      const nodeElement = target.closest<HTMLElement>(".pgv-graph-node, .pgv-compound-node");
      if (nodeElement && nodeElement.dataset.nodeId) {
        this.#options.onNodeDoubleClick?.(nodeElement.dataset.nodeId, event);
        return;
      }
      const edgeElement = target.closest<HTMLElement>(".pgv-graph-edge");
      if (edgeElement && edgeElement.dataset.edgeId) {
        this.#options.onEdgeDoubleClick?.(edgeElement.dataset.edgeId, event);
      }
    }, { signal });

    element.addEventListener("contextmenu", (event) => {
      if (!this.#options.onContextMenu) {
        return;
      }
      const target = event.target as HTMLElement;
      const nodeElement = target.closest<HTMLElement>(".pgv-graph-node, .pgv-compound-node");
      if (nodeElement && nodeElement.dataset.nodeId) {
        this.#options.onContextMenu({ type: "node", id: nodeElement.dataset.nodeId }, event);
        return;
      }
      const edgeElement = target.closest<HTMLElement>(".pgv-graph-edge");
      if (edgeElement && edgeElement.dataset.edgeId) {
        this.#options.onContextMenu({ type: "edge", id: edgeElement.dataset.edgeId }, event);
        return;
      }
      if (target.closest(".pgv-controls, .pgv-search-bar, .pgv-smart-view-panel")) {
        return;
      }
      this.#options.onContextMenu({ type: "canvas" }, event);
    }, { signal });

    element.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        const target = event.target as HTMLElement;
        if (target.closest(".pgv-node-collapse-toggle")) {
          return;
        }

        const isGraphElement =
          target.closest(".pgv-graph-node, .pgv-compound-node") || target.closest(".pgv-graph-edge");

        if (isGraphElement) {
          event.preventDefault();
          handleInteraction(target, event);
        }
      }
    }, { signal });

    element.addEventListener("focus", (event) => {
      const target = event.target as HTMLElement;

      let isKeyboardFocus = true;
      try {
        isKeyboardFocus = target.matches(":focus-visible");
      } catch (_e) {
        // Fallback for older browsers
      }

      if (isKeyboardFocus) {
        if ((target.classList.contains("pgv-graph-node") || target.classList.contains("pgv-compound-node")) && target.dataset.nodeId) {
          this.#centerOnGraphElement("node", target.dataset.nodeId);
        } else if (target.classList.contains("pgv-graph-edge") && target.dataset.edgeId) {
          this.#centerOnGraphElement("edge", target.dataset.edgeId);
        }
      }
    }, { capture: true, signal });
  }

  #setupViewportResizeObserver(): void {
    this.#viewportResizeObserver?.disconnect();
    this.#viewportResizeObserver = null;

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const initialRect = this.container.getBoundingClientRect();
    this.#lastContainerSize = {
      width: initialRect.width,
      height: initialRect.height,
    };

    this.#viewportResizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const rect = entry?.contentRect ?? this.container.getBoundingClientRect();
      const width = rect.width;
      const height = rect.height;

      if (width === this.#lastContainerSize.width && height === this.#lastContainerSize.height) {
        return;
      }

      const wasZero = this.#lastContainerSize.width === 0 || this.#lastContainerSize.height === 0;
      this.#lastContainerSize = { width, height };

      if (wasZero && width > 0 && height > 0 && this.#options.usePanZoom && this.#layout) {
        this.#reset();
      } else if (this.#minimapOpen) {
        this.#updateMinimapViewport();
      }

      this.#options.onResize?.({ width, height });
    });

    this.#viewportResizeObserver.observe(this.container);
  }
}
