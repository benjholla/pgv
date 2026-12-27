/**
 * @packageDocumentation
 * Frontend-only graph visualization primitives for immutable attributed program-analysis graphs.
 * @module @pgv/graph-core
 */
export type {
  AttributeMap,
  AttributeValue,
  GraphEdge,
  GraphEdgeJson,
  GraphNode,
  GraphNodeJson,
  GraphSchema,
  GraphSchemaJson,
  GraphSnapshot,
  GraphSnapshotJson,
  SupportedSchemaVersion,
} from "./model";
export type {
  GraphDiff,
  GraphDiffJson,
} from "./model";
export {
  CURRENT_SCHEMA_VERSION,
  XCSG_SCHEMA,
  mergeSchemas,
  GraphModelError,
  createGraphSnapshot,
  graphSnapshotToJson,
  createGraphDiff,
  graphDiffToJson,
  applyGraphDiff,
  invertGraphDiff,
  serializeJsonForHtml,
} from "./model";
export type {
  EdgeRoutingHint,
  LayoutSnapshot,
  Point,
  Size,
  VerticalLayoutOptions,
} from "./layout";
export type { EdgeEndpointsResult } from "./layout";
export { edgeEndpoints, verticalLayout } from "./layout";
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
} from "./renderer";
export { GraphView } from "./renderer";
