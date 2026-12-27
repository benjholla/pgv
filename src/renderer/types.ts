import type { LayoutSnapshot, VerticalLayoutOptions } from "../layout";
import type { GraphEdge, GraphNode, GraphSnapshot } from "../model";

/**
 * State representing the current smart view traversal configuration.
 */
export interface SmartTraversalState {
  /**
   * The currently selected graph type for traversal.
   */
  readonly graphType: string;
  /**
   * The IDs of the nodes acting as the origin for the traversal.
   */
  readonly originNodes: string[];
  /**
   * The IDs of the edges acting as the origin for the traversal.
   */
  readonly originEdges: string[];
  /**
   * The number of forward steps to traverse. If undefined, implies transitive walk (infinity).
   */
  readonly forwardSteps?: number;
  /**
   * The number of reverse steps to traverse. If undefined, implies transitive walk (infinity).
   */
  readonly reverseSteps?: number;
}

/**
 * State representing the current selection of nodes and edges within a GraphView.
 *
 * This state is intentionally decoupled from the immutable `GraphSnapshot` model.
 * It strictly uses stable, producer-assigned IDs to track selection. This allows
 * selection states to persist across historical undo/redo actions, animations,
 * or when fetching entirely new backend snapshots that contain the same IDs.
 */
export interface SelectionState {
  /**
   * The set of selected node IDs.
   */
  readonly nodes: ReadonlySet<string>;
  /**
   * The set of selected edge IDs.
   */
  readonly edges: ReadonlySet<string>;
}

/**
 * Supported theme preferences for `GraphView`.
 */
export type GraphViewTheme = "light" | "dark" | "auto";

/**
 * Supported export formats for `GraphView`.
 */
export type ExportFormat = "svg" | "png" | "jpeg" | "json";

/**
 * Payload produced when exporting a graph via the UI download button or programmatic export APIs.
 */
export interface ExportResult {
  /** The export format (`"svg"`, `"png"`, `"jpeg"`, or `"json"`). */
  readonly format: ExportFormat;
  /** Suggested filename with timestamp and extension. */
  readonly filename: string;
  /** MIME type of the exported data. */
  readonly mimeType: string;
  /** Data URL for image formats (`svg`, `png`, `jpeg`) or formatted JSON string for `json`. */
  readonly data: string;
}

/**
 * Granular visibility configuration for built-in `GraphView` toolbar controls.
 */
export interface GraphViewControlsOptions {
  /** Show or hide the entire controls panel. Defaults to `true`. */
  readonly visible?: boolean;
  /** Show or hide the search toggle button. Defaults to `true`. */
  readonly search?: boolean;
  /** Show or hide the fullscreen toggle button. Defaults to `true`. */
  readonly fullscreen?: boolean;
  /** Show or hide the download/export split button. Defaults to `true`. */
  readonly download?: boolean;
  /** Show or hide the minimap toggle button (when `usePanZoom` is enabled). Defaults to `true`. */
  readonly minimap?: boolean;
  /** Show or hide the zoom and pan button groups (when `usePanZoom` is enabled). Defaults to `true`. */
  readonly panZoom?: boolean;
  /** Show or hide the clear selection button. Defaults to `true`. */
  readonly clearSelection?: boolean;
  /** Show or hide the history toggle button (when `maxHistory > 0`). Defaults to `true`. */
  readonly history?: boolean;
  /** Show or hide the collapse controls button. Defaults to `true`. */
  readonly collapse?: boolean;
}

/**
 * Target descriptor passed to `GraphViewOptions.onContextMenu`.
 */
export type GraphContextMenuTarget =
  | {
      /** Indicates a node was targeted. */
      readonly type: "node";
      /** The ID of the targeted node. */
      readonly id: string;
    }
  | {
      /** Indicates an edge was targeted. */
      readonly type: "edge";
      /** The ID of the targeted edge. */
      readonly id: string;
    }
  | {
      /** Indicates the empty graph canvas/viewport was targeted. */
      readonly type: "canvas";
    };

/**
 * Camera transform state representing the viewport's translation and zoom scale.
 */
export interface ViewportState {
  /** Horizontal translation offset in physical pixels. */
  readonly x: number;
  /** Vertical translation offset in physical pixels. */
  readonly y: number;
  /** Zoom scale factor (`1` is 100%, clamped to `>= 0.1`). */
  readonly scale: number;
}

/**
 * Configuration options used to initialize or update a `GraphView`.
 *
 * This interface represents the primary public API for configuring visualization behavior.
 * It provides hooks to inject custom HTML renderers for nodes and edges, enable interactive
 * control layers (like minimaps, panning, searching, and history), and bind event listeners
 * to coordinate view state changes with a host application.
 */
export interface GraphViewOptions {
  /**
   * Additional CSS class names to apply to the root graph container.
   */
  readonly className?: string;

  /**
   * An optional pre-computed layout snapshot to use. If not provided, a default
   * vertical layout is generated.
   */
  readonly layout?: LayoutSnapshot;

  /**
   * Options to configure the default vertical layout if `layout` is not explicitly provided.
   */
  readonly layoutOptions?: VerticalLayoutOptions;

  /**
   * A function returning custom DOM content or a string for a given node.
   */
  readonly nodeContent?: (node: GraphNode) => HTMLElement | string;

  /**
   * A function returning the human-readable display title for a node.
   * Takes precedence over `schema.nodeTitleAttributes` and the default attribute
   * fallback (`label`, `name`, then `node.id`).
   */
  readonly nodeTitle?: (node: GraphNode) => string;

  /**
   * A function returning a custom string label for a given edge, or null to hide it.
   */
  readonly edgeLabel?: (edge: GraphEdge) => string | null | undefined;

  /**
   * The current selection state determining which elements appear active.
   */
  readonly selection?: SelectionState;

  /**
   * The initial theme mode. Defaults to `"auto"`, which follows the host's
   * `prefers-color-scheme` preference reactively.
   */
  readonly theme?: GraphViewTheme;

  /**
   * Optional initial set of collapsed node IDs to restore persisted view state.
   */
  readonly collapsedNodes?: Iterable<string>;

  /**
   * If true, enables interactive panning, zooming, and a minimap control layer.
   */
  readonly usePanZoom?: boolean;

  /**
   * If true, enables a built-in theme toggle control button.
   */
  readonly useThemeToggle?: boolean;

  /**
   * If true, initializes the graph with the controls panel collapsed.
   */
  readonly controlsCollapsed?: boolean;

  /**
   * Granular visibility toggles for built-in toolbar controls, useful for
   * restricted host environments (e.g. VS Code webviews or sandboxed MCP iframes).
   */
  readonly controls?: GraphViewControlsOptions;

  /**
   * The maximum number of historical `GraphDiff` changes to keep in memory for
   * undo/redo navigation. Set to 0 to disable history tracking.
   */
  readonly maxHistory?: number;

  /**
   * Callback invoked when the active resolved theme changes (either via the
   * built-in toggle button or a system `prefers-color-scheme` change in `"auto"` mode).
   */
  readonly onThemeChange?: (theme: "light" | "dark") => void;

  /**
   * Callback invoked when a node is clicked or activated via keyboard.
   */
  readonly onNodeClick?: (nodeId: string, event: Event) => void;

  /**
   * Callback invoked when a node is double-clicked.
   */
  readonly onNodeDoubleClick?: (nodeId: string, event: MouseEvent) => void;

  /**
   * Callback invoked when an edge is clicked or activated via keyboard.
   */
  readonly onEdgeClick?: (edgeId: string, event: Event) => void;

  /**
   * Callback invoked when an edge is double-clicked.
   */
  readonly onEdgeDoubleClick?: (edgeId: string, event: MouseEvent) => void;

  /**
   * Callback invoked when a context menu event is triggered on a node, edge, or canvas.
   */
  readonly onContextMenu?: (target: GraphContextMenuTarget, event: MouseEvent) => void;

  /**
   * Callback invoked when a search action or clear button changes the active selection.
   */
  readonly onSelectionChange?: (selection: SelectionState) => void;

  /**
   * Callback invoked when the user collapses or expands a node.
   */
  readonly onCollapseChange?: (collapsedNodes: ReadonlySet<string>) => void;

  /**
   * Callback invoked when the viewport pan/zoom transform changes.
   */
  readonly onViewportChange?: (viewport: ViewportState) => void;

  /**
   * Callback invoked when the host container is resized.
   */
  readonly onResize?: (size: { readonly width: number; readonly height: number }) => void;

  /**
   * Custom export hook invoked when the user triggers a download from the UI.
   * When provided, replaces the default `<a download>` browser download behavior so
   * sandboxed hosts (such as VS Code webviews and MCP apps) can handle exports directly.
   */
  readonly onExport?: (result: ExportResult) => void | Promise<void>;

  /**
   * Callback invoked when the active graph state changes (e.g., via history navigation).
   */
  readonly onGraphChange?: (graph: GraphSnapshot) => void;

  /**
   * Configuration for the smart view controls. If provided, the smart view controls will be displayed.
   */
  readonly smartView?: {
    /**
     * A list of available graph types for traversal.
     */
    readonly graphTypes: string[];
  };

  /**
   * Callback invoked when a smart traversal action is triggered.
   */
  readonly onSmartTraversal?: (state: SmartTraversalState) => void;
}
