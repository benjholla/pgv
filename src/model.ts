/**
 * @module
 * @packageDocumentation
 * Core immutable models for representing graphs and their differences.
 */

/**
 * Represents a primitive value that can be assigned to an attribute on a graph element.
 *
 * This type acts as a disjoint union to ensure unambiguous serialization and type safety
 * when transferring data from external analysis systems into the visualization layer.
 * Supported types include strings, booleans, and specific object wrappers for numbers and byte arrays.
 */
export type AttributeValue =
  | string
  | boolean
  /** Represents a signed integer, wrapped to avoid JavaScript floating-point ambiguity during serialization. */
  | {
      /** The signed integer value. */
      integer: number;
    }
  /** Represents a floating-point number. */
  | {
      /** The floating-point value. */
      float: number;
    }
  /** Represents a base64 encoded byte array for embedding raw data. */
  | {
      /** The base64 encoded byte string. */
      bytes: string;
    };

/**
 * An immutable key-value map representing domain-specific data attached to a graph element.
 *
 * This structure allows arbitrary metadata (e.g., source file lines, analysis weights, types)
 * to be associated with nodes and edges without interfering with the core graph topology.
 * The map is entirely immutable to guarantee predictable rendering and safe caching.
 */
export type AttributeMap = Readonly<Record<string, AttributeValue>>;

/**
 * Represents a single node within a graph.
 *
 * Nodes are the primary entities in a graph.
 */
export interface GraphNode {
  /**
   * The globally unique identifier for this node within the graph.
   * Producer-assigned IDs are sacred and determine identity.
   */
  readonly id: string;

  /**
   * An immutable list of semantic tags.
   * Tags are converted into CSS classes during rendering for styling.
   */
  readonly tags: readonly string[];

  /**
   * Domain-specific metadata attached to this node.
   */
  readonly attributes: AttributeMap;
}

/**
 * Represents a directed connection between two nodes in a graph.
 *
 * Edges model relationships or flows between nodes.
 *
 * **Invariants**:
 * - `source` must refer to a valid node ID in the same graph.
 * - `target` must refer to a valid node ID in the same graph.
 */
export interface GraphEdge {
  /**
   * The globally unique identifier for this edge within the graph.
   * Producer-assigned IDs are sacred and determine identity.
   */
  readonly id: string;

  /**
   * An immutable list of semantic tags.
   * Tags are converted into CSS classes during rendering for styling.
   */
  readonly tags: readonly string[];

  /**
   * Domain-specific metadata attached to this edge.
   */
  readonly attributes: AttributeMap;

  /**
   * The ID of the node where this edge originates.
   */
  readonly source: string;

  /**
   * The ID of the node where this edge terminates.
   */
  readonly target: string;
}

/**
 * The current wire-format schema version for serialized `GraphSnapshotJson` and `GraphDiffJson` payloads.
 */
export const CURRENT_SCHEMA_VERSION = 1 as const;

/**
 * Supported wire-format schema versions accepted by `createGraphSnapshot` and `createGraphDiff`.
 */
export type SupportedSchemaVersion = typeof CURRENT_SCHEMA_VERSION;

/**
 * Represents domain presentation semantics for a graph (such as containment edges
 * and display-title attribute resolution), independent of layout or rendering state.
 */
export interface GraphSchema {
  /**
   * Tags that should be treated as containment relationships.
   */
  readonly containment?: readonly string[];

  /**
   * Ordered list of node attribute keys to inspect when resolving a node's display title.
   * The first attribute key whose value is a non-empty string is used; falls back to `node.id`.
   * When omitted, the renderer checks `["label", "name"]` before falling back to `node.id`.
   */
  readonly nodeTitleAttributes?: readonly string[];
}

/**
 * JSON serialization representation of a graph schema.
 */
export interface GraphSchemaJson {
  /**
   * Tags that should be treated as containment relationships.
   */
  readonly containment?: readonly string[];

  /**
   * Ordered list of node attribute keys to inspect when resolving a node's display title.
   */
  readonly nodeTitleAttributes?: readonly string[];
}

/**
 * Built-in schema preset for Atlas / XCSG program-analysis graphs.
 *
 * Configures `XCSG.Contains` as the containment edge tag and `XCSG.name`
 * (falling back to `label`, `name`, then `node.id`) as the node display title attribute.
 *
 * @example
 * ```ts
 * import { GraphView, XCSG_SCHEMA } from "@pgv/graph-core";
 *
 * const view = new GraphView(container, XCSG_SCHEMA, { usePanZoom: true });
 * view.setGraph(snapshot);
 * ```
 */
export const XCSG_SCHEMA: GraphSchema = Object.freeze({
  containment: Object.freeze(["XCSG.Contains"]),
  nodeTitleAttributes: Object.freeze(["XCSG.name", "label", "name"]),
});

/**
 * Combines one or more {@link GraphSchema} objects from left to right into a frozen schema.
 *
 * - `containment` tags are combined into a deduplicated union preserving order.
 * - `nodeTitleAttributes` uses the last defined list (allowing explicit overrides while
 *   inheriting presets like {@link XCSG_SCHEMA} when omitted).
 *
 * @param schemas One or more optional schemas to merge.
 * @returns A new frozen `GraphSchema`.
 */
export function mergeSchemas(...schemas: ReadonlyArray<GraphSchema | GraphSchemaJson | undefined>): GraphSchema {
  const containmentSet = new Set<string>();
  let hasContainment = false;
  let nodeTitleAttributes: readonly string[] | undefined;

  for (const schema of schemas) {
    if (!schema) continue;
    if (schema.containment !== undefined) {
      hasContainment = true;
      for (const tag of schema.containment) {
        containmentSet.add(tag);
      }
    }
    if (schema.nodeTitleAttributes !== undefined) {
      nodeTitleAttributes = Object.freeze([...schema.nodeTitleAttributes]);
    }
  }

  const merged: { containment?: readonly string[]; nodeTitleAttributes?: readonly string[] } = {};
  if (hasContainment) {
    merged.containment = Object.freeze(Array.from(containmentSet));
  }
  if (nodeTitleAttributes !== undefined) {
    merged.nodeTitleAttributes = nodeTitleAttributes;
  }
  return Object.freeze(merged);
}

/**
 * Represents a specific, immutable point-in-time version of a graph.
 *
 * Since graphs are immutable in this library, any changes to a graph result
 * in a new `GraphSnapshot`.
 *
 * **Usage**: Use this type when interacting with the renderer or layout engines,
 * as it ensures the data cannot be mutated out-from-under the view state.
 */
export interface GraphSnapshot {
  /**
   * Optional wire-format schema version when provided by the producer.
   */
  readonly schemaVersion?: SupportedSchemaVersion;

  /**
   * A read-only map of all nodes in the graph, keyed by their unique IDs.
   */
  readonly nodes: ReadonlyMap<string, GraphNode>;

  /**
   * A read-only map of all edges in the graph, keyed by their unique IDs.
   */
  readonly edges: ReadonlyMap<string, GraphEdge>;
  /**
   * Optional schema definition for the graph.
   */
  readonly schema?: GraphSchema;
}

/**
 * A JSON-serializable representation of a graph node.
 */
export interface GraphNodeJson {
  /**
   * The unique identifier for this node.
   */
  readonly id: string;

  /**
   * Optional semantic tags for the node.
   */
  readonly tags?: readonly string[];

  /**
   * Optional domain-specific metadata.
   */
  readonly attributes?: Readonly<Record<string, AttributeValue>>;
}

/**
 * A JSON-serializable representation of a directed graph edge.
 */
export interface GraphEdgeJson {
  /**
   * The unique identifier for this edge.
   */
  readonly id: string;

  /**
   * Optional semantic tags for the edge.
   */
  readonly tags?: readonly string[];

  /**
   * Optional domain-specific metadata.
   */
  readonly attributes?: Readonly<Record<string, AttributeValue>>;

  /**
   * The ID of the node where this edge originates.
   */
  readonly source: string;

  /**
   * The ID of the node where this edge terminates.
   */
  readonly target: string;
}

/**
 * A JSON-serializable representation of an entire `GraphSnapshot`.
 */
export interface GraphSnapshotJson {
  /**
   * Optional wire-format version (`1` for the current schema).
   * Omitted payloads are treated as version `1` for backwards compatibility.
   */
  readonly schemaVersion?: SupportedSchemaVersion;

  /**
   * Optional schema definition for the graph.
   */
  readonly schema?: GraphSchemaJson;

  /**
   * The list of nodes in this snapshot.
   */
  readonly nodes: readonly GraphNodeJson[];

  /**
   * The list of edges in this snapshot.
   */
  readonly edges: readonly GraphEdgeJson[];
}

/**
 * Represents an incremental set of changes (additions and removals) to be applied
 * to a `GraphSnapshot`.
 *
 * This exists to support incremental rendering and updates without needing to
 * transmit or reconstruct the entire graph layout.
 *
 * **Invariants**:
 * - Removals are processed before additions.
 * - Added elements must not share an ID with existing elements after removals are processed.
 */
export interface GraphDiff {
  /**
   * Optional wire-format schema version when provided by the producer.
   */
  readonly schemaVersion?: SupportedSchemaVersion;

  /**
   * The list of new nodes to insert into the graph.
   */
  readonly addedNodes: readonly GraphNode[];

  /**
   * The list of new edges to insert into the graph.
   */
  readonly addedEdges: readonly GraphEdge[];

  /**
   * The list of node IDs to remove from the graph.
   */
  readonly removedNodes: readonly string[];

  /**
   * The list of edge IDs to remove from the graph.
   */
  readonly removedEdges: readonly string[];

}

/**
 * A JSON-serializable representation of a `GraphDiff`.
 */
export interface GraphDiffJson {
  /**
   * Optional wire-format version (`1` for the current schema).
   * Omitted payloads are treated as version `1` for backwards compatibility.
   */
  readonly schemaVersion?: SupportedSchemaVersion;

  /**
   * The list of new nodes to insert.
   */
  readonly addedNodes?: readonly GraphNodeJson[];

  /**
   * The list of new edges to insert.
   */
  readonly addedEdges?: readonly GraphEdgeJson[];

  /**
   * The list of node IDs to remove.
   */
  readonly removedNodes?: readonly string[];

  /**
   * The list of edge IDs to remove.
   */
  readonly removedEdges?: readonly string[];

}

/**
 * Error thrown when a graph model invariant or structural constraint is violated.
 *
 * Common causes include:
 * - Duplicate element IDs.
 * - Edges referencing non-existent source or target nodes.
 * - Containment cycles or nodes with multiple containment parents.
 * - Unsupported attribute types, non-finite numbers, or strings exceeding the maximum length limit.
 */
export class GraphModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GraphModelError";
  }
}

/**
 * Validates that the node containment hierarchy does not contain cycles.
 *
 * @param nodes A map of graph nodes to validate.
 * @throws {GraphModelError} If a containment cycle is detected.
 */
function validateStructuralInvariants(
  nodes: Map<string, GraphNode>,
  edges: IterableIterator<GraphEdge>,
  schema?: GraphSchema | GraphSchemaJson
) {
  // Build adjacency list for containment edges
  const containmentAdjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const nodeId of nodes.keys()) {
    containmentAdjacency.set(nodeId, []);
    inDegree.set(nodeId, 0);
  }

  // PERF(Bolt): Consolidate structural validation and containment adjacency building
  // into a single pass over the edge iterable to avoid Array.from() allocation.
  const containmentSet = schema?.containment && schema.containment.length > 0 ? new Set(schema.containment) : null;

  for (const edge of edges) {
    if (!nodes.has(edge.source)) {
      throw new GraphModelError(`Edge "${edge.id}" references missing source "${edge.source}".`);
    }
    if (!nodes.has(edge.target)) {
      throw new GraphModelError(`Edge "${edge.id}" references missing target "${edge.target}".`);
    }

    if (containmentSet && isContainmentEdge(edge, containmentSet)) {
      containmentAdjacency.get(edge.source)!.push(edge.target);

      const currentInDegree = inDegree.get(edge.target)! + 1;
      if (currentInDegree > 1) {
        throw new GraphModelError(`Containment invariant violation: Node "${edge.target}" has multiple parent nodes.`);
      }
      inDegree.set(edge.target, currentInDegree);
    }
  }

  const roots: string[] = [];
  for (const [nodeId, degree] of inDegree.entries()) {
    if (degree === 0) {
      roots.push(nodeId);
    }
  }

  // A generic reachability traversal (traverseDfs) safely detects cycles here because
  // the graph is constrained to a maximum in-degree of 1 (a forest).
  // In a forest, any node in a cycle will have exactly an in-degree of 1 from within the cycle.
  // Therefore, no node in a cycle is reachable from any root (in-degree 0).
  // If the number of visited nodes from all roots is less than the total nodes,
  // the unvisited nodes must be part of (or downstream from) a disjoint cycle.
  const visited = traverseDfs(roots, (id) => containmentAdjacency.get(id));

  if (visited.size !== nodes.size) {
    for (const nodeId of nodes.keys()) {
      if (!visited.has(nodeId)) {
        throw new GraphModelError(`Containment cycle detected involving node "${nodeId}".`);
      }
    }
  }
}

/**
 * Creates an immutable `GraphSnapshot` from a JSON payload, validating all structural invariants.
 *
 * This function enforces uniqueness of IDs, verifies that all edge endpoints point to valid
 * nodes, and validates attribute types and string length limits.
 *
 * @example
 * ```typescript
 * const snapshot = createGraphSnapshot({
 *   nodes: [
 *     { id: "A", tags: ["start"], attributes: { label: "Start Node" } },
 *     { id: "B", tags: ["end"] }
 *   ],
 *   edges: [
 *     { id: "e1", source: "A", target: "B" }
 *   ]
 * });
 * console.log(snapshot.nodes.get("A")?.attributes.label); // "Start Node"
 * ```
 *
 * @param input The JSON payload representing the graph.
 * @returns A frozen, validated `GraphSnapshot`.
 * @throws {GraphModelError} If duplicate IDs are found, or references (edges) are invalid.
 */
function buildItemMap<T, U extends { id: string }>(
  items: readonly T[],
  normalize: (item: T) => U,
  itemTypeName: string
): Map<string, U> {
  const map = new Map<string, U>();
  for (const item of items) {
    const normalized = normalize(item);
    if (map.has(normalized.id)) {
      throw new GraphModelError(`Duplicate ${itemTypeName} id "${normalized.id}".`);
    }
    map.set(normalized.id, normalized);
  }
  return map;
}

function validateSchemaVersion(version: unknown): SupportedSchemaVersion | undefined {
  if (version === undefined) {
    return undefined;
  }
  if (version !== CURRENT_SCHEMA_VERSION) {
    throw new GraphModelError(
      `Unsupported schemaVersion ${JSON.stringify(version)}. Supported version: ${CURRENT_SCHEMA_VERSION}.`
    );
  }
  return version;
}

function isRecord(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeSchema(schema: GraphSchema | GraphSchemaJson): GraphSchema {
  if (!isRecord(schema)) {
    throw new GraphModelError("schema must be an object.");
  }
  const normalized: { containment?: readonly string[]; nodeTitleAttributes?: readonly string[] } = {};
  if (schema.containment !== undefined) {
    if (!Array.isArray(schema.containment)) {
      throw new GraphModelError("schema.containment must be an array of non-empty strings.");
    }
    const containment: string[] = [];
    for (let i = 0; i < schema.containment.length; i++) {
      assertNonEmptyString(schema.containment[i], `schema.containment[${i}]`);
      containment.push(schema.containment[i]);
    }
    normalized.containment = Object.freeze(containment);
  }
  if (schema.nodeTitleAttributes !== undefined) {
    if (!Array.isArray(schema.nodeTitleAttributes)) {
      throw new GraphModelError("schema.nodeTitleAttributes must be an array of non-empty strings.");
    }
    const attrs: string[] = [];
    for (let i = 0; i < schema.nodeTitleAttributes.length; i++) {
      assertNonEmptyString(schema.nodeTitleAttributes[i], `schema.nodeTitleAttributes[${i}]`);
      attrs.push(schema.nodeTitleAttributes[i]);
    }
    normalized.nodeTitleAttributes = Object.freeze(attrs);
  }
  return Object.freeze(normalized);
}

/**
 * Creates an immutable {@link GraphSnapshot} from a JSON representation.
 *
 * This function validates the structural invariants of the graph before returning
 * the snapshot. Specifically, it ensures that:
 * - Any provided `schemaVersion` matches {@link CURRENT_SCHEMA_VERSION}.
 * - All edge endpoints (source and target) reference valid nodes in the graph.
 * - Any specified containment hierarchies (defined in the schema) are strictly acyclic.
 *
 * @param input - The JSON representation of the graph snapshot.
 * @returns A structurally validated, immutable graph snapshot.
 * @throws {@link GraphModelError} if validation fails.
 */
export function createGraphSnapshot(input: GraphSnapshotJson): GraphSnapshot {
  if (!isRecord(input)) {
    throw new GraphModelError("Graph snapshot input must be an object.");
  }
  if (!Array.isArray(input.nodes)) {
    throw new GraphModelError("Graph snapshot nodes must be an array.");
  }
  if (!Array.isArray(input.edges)) {
    throw new GraphModelError("Graph snapshot edges must be an array.");
  }

  const schemaVersion = validateSchemaVersion(input.schemaVersion);
  const schema = input.schema !== undefined ? normalizeSchema(input.schema) : undefined;
  const nodes = buildItemMap(input.nodes, normalizeNode, "node");
  const edges = buildItemMap(input.edges, normalizeEdge, "edge");

  validateStructuralInvariants(nodes, edges.values(), schema);

  const base: {
    schemaVersion?: SupportedSchemaVersion;
    nodes: Map<string, GraphNode>;
    edges: Map<string, GraphEdge>;
    schema?: GraphSchema;
  } = {
    nodes,
    edges,
  };
  if (schemaVersion !== undefined) {
    base.schemaVersion = schemaVersion;
  }
  if (schema) {
    base.schema = schema;
  }

  return Object.freeze(base as GraphSnapshot);
}


/**
 * Serializes a `GraphSnapshot` into a JSON-compatible object.
 *
 * @param snapshot The graph snapshot to serialize.
 * @returns A plain `GraphSnapshotJson` object.
 */
export function graphSnapshotToJson(snapshot: GraphSnapshot): GraphSnapshotJson {
  const result: {
    schemaVersion?: SupportedSchemaVersion;
    schema?: GraphSchemaJson;
    nodes?: GraphNodeJson[];
    edges?: GraphEdgeJson[];
  } = {};
  if (snapshot.schemaVersion !== undefined) {
    result.schemaVersion = snapshot.schemaVersion;
  }
  if (snapshot.schema) {
    const schemaJson: { containment?: readonly string[]; nodeTitleAttributes?: readonly string[] } = {};
    if (snapshot.schema.containment !== undefined) {
      schemaJson.containment = [...snapshot.schema.containment];
    }
    if (snapshot.schema.nodeTitleAttributes !== undefined) {
      schemaJson.nodeTitleAttributes = [...snapshot.schema.nodeTitleAttributes];
    }
    result.schema = schemaJson;
  }

  // PERF(Bolt): Avoid intermediate arrays and closures generated by Array.from
  // by using a pre-allocated array and a for...of loop for iteration
  const nodes = new Array(snapshot.nodes.size);
  let i = 0;
  for (const node of snapshot.nodes.values()) {
    nodes[i++] = nodeToJson(node);
  }
  // Sort deterministically
  nodes.sort((a, b) => a.id.localeCompare(b.id));
  result.nodes = nodes;

  const edges = new Array(snapshot.edges.size);
  let j = 0;
  for (const edge of snapshot.edges.values()) {
    edges[j++] = edgeToJson(edge);
  }
  // Sort deterministically
  edges.sort((a, b) => a.id.localeCompare(b.id));
  result.edges = edges;

  return result as GraphSnapshotJson;
}

/**
 * Validates and freezes a JSON representation of a graph difference.
 *
 * @example
 * ```typescript
 * const diff = createGraphDiff({
 *   addedNodes: [{ id: "C", tags: ["middle"] }],
 *   removedEdges: ["e1"],
 *   addedEdges: [
 *     { id: "e2", source: "A", target: "C" },
 *     { id: "e3", source: "C", target: "B" }
 *   ]
 * });
 * console.log(diff.addedNodes.length); // 1
 * ```
 *
 * @param input The JSON payload representing the diff.
 * @returns An immutable `GraphDiff`.
 * @throws {GraphModelError} If the diff contains invalid data.
 */
function parseAddedItems<T, U extends { id: string }>(
  items: readonly T[] | undefined,
  normalize: (item: T) => U,
  itemTypeName: string
): U[] {
  const result: U[] = [];
  if (items !== undefined) {
    if (!Array.isArray(items)) {
      throw new GraphModelError(`added ${itemTypeName}s must be an array.`);
    }
    const ids = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const item = normalize(items[i]);
      if (ids.has(item.id)) {
        throw new GraphModelError(`Duplicate ${itemTypeName} id "${item.id}".`);
      }
      ids.add(item.id);
      result.push(item);
    }
  }
  return result;
}

function parseRemovedItems(
  items: readonly string[] | undefined,
  itemTypeName: string
): string[] {
  const result: string[] = [];
  if (items !== undefined) {
    if (!Array.isArray(items)) {
      throw new GraphModelError(`removed ${itemTypeName}s must be an array.`);
    }
    const ids = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const id = items[i];
      assertNonEmptyString(id, `${itemTypeName} id`);
      if (ids.has(id)) {
        throw new GraphModelError(`Duplicate ${itemTypeName} id "${id}".`);
      }
      ids.add(id);
      result.push(id);
    }
  }
  return result;
}

/**
 * Creates an immutable {@link GraphDiff} from a JSON representation.
 *
 * This function processes the JSON input, normalizes the added elements,
 * and ensures that the returned diff object and all its properties are deeply immutable.
 *
 * @param input - The JSON representation of the graph diff.
 * @returns An immutable graph diff containing additions and removals.
 * @throws {@link GraphModelError} if duplicate IDs or unsupported `schemaVersion` are encountered.
 */
export function createGraphDiff(input: GraphDiffJson): GraphDiff {
  if (!isRecord(input)) {
    throw new GraphModelError("Graph diff input must be an object.");
  }
  const schemaVersion = validateSchemaVersion(input.schemaVersion);
  const addedNodes = parseAddedItems(input.addedNodes, normalizeNode, "node");
  const addedEdges = parseAddedItems(input.addedEdges, normalizeEdge, "edge");
  const removedNodes = parseRemovedItems(input.removedNodes, "node");
  const removedEdges = parseRemovedItems(input.removedEdges, "edge");

  const base: {
    schemaVersion?: SupportedSchemaVersion;
    addedNodes: readonly GraphNode[];
    addedEdges: readonly GraphEdge[];
    removedNodes: readonly string[];
    removedEdges: readonly string[];
  } = {
    addedNodes: Object.freeze(addedNodes),
    addedEdges: Object.freeze(addedEdges),
    removedNodes: Object.freeze(removedNodes),
    removedEdges: Object.freeze(removedEdges),
  };
  if (schemaVersion !== undefined) {
    base.schemaVersion = schemaVersion;
  }

  return Object.freeze(base);
}

/**
 * Serializes a `GraphDiff` into a JSON-compatible object.
 *
 * @param diff The diff to serialize.
 * @returns A plain `GraphDiffJson` object.
 */
export function graphDiffToJson(diff: GraphDiff): GraphDiffJson {
  const addedNodes: GraphNodeJson[] = [];
  for (let i = 0; i < diff.addedNodes.length; i++) {
    const node = diff.addedNodes[i];
    addedNodes.push(nodeToJson(node));
  }

  const addedEdges: GraphEdgeJson[] = [];
  for (let i = 0; i < diff.addedEdges.length; i++) {
    const edge = diff.addedEdges[i];
    addedEdges.push(edgeToJson(edge));
  }

  addedNodes.sort((a, b) => a.id.localeCompare(b.id));
  addedEdges.sort((a, b) => a.id.localeCompare(b.id));

  const result: {
    schemaVersion?: SupportedSchemaVersion;
    addedNodes: GraphNodeJson[];
    addedEdges: GraphEdgeJson[];
    removedNodes: string[];
    removedEdges: string[];
  } = {
    addedNodes,
    addedEdges,
    removedNodes: [...diff.removedNodes].sort((a, b) => a.localeCompare(b)),
    removedEdges: [...diff.removedEdges].sort((a, b) => a.localeCompare(b)),
  };
  if (diff.schemaVersion !== undefined) {
    result.schemaVersion = diff.schemaVersion;
  }

  return result;
}

function nodeToJson(node: GraphNode): GraphNodeJson {
  // PERF(Bolt): Replaced object spread syntax (...(condition ? { key: val } : {}))
  // with explicit assignment to avoid excessive object allocations and GC churn
  // when processing a large number of nodes.
  const n: { id: string; tags: readonly string[]; attributes: Readonly<Record<string, unknown>> } = {
    id: node.id,
    tags: node.tags,
    attributes: node.attributes,
  };
  return n as GraphNodeJson;
}

function edgeToJson(edge: GraphEdge): GraphEdgeJson {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    tags: edge.tags,
    attributes: edge.attributes,
  };
}

/**
 * Applies a set of structural changes (`GraphDiff`) to an existing `GraphSnapshot`,
 * returning a new, immutable `GraphSnapshot`.
 *
 * This operation is functional; it does not mutate the original snapshot.
 *
 * @example
 * ```typescript
 * const nextSnapshot = applyGraphDiff(snapshot, diff);
 * console.log(nextSnapshot.nodes.has("C")); // true
 * console.log(nextSnapshot.edges.has("e1")); // false
 * ```
 *
 * @param snapshot The starting graph state.
 * @param diff The incremental changes to apply (removals happen before additions).
 * @returns A new, frozen `GraphSnapshot` incorporating the changes.
 * @throws {GraphModelError} If the diff introduces duplicate IDs or invalid references.
 */
export function applyGraphDiff(
  snapshot: GraphSnapshot,
  diff: GraphDiff
): GraphSnapshot {
  const nodes = new Map(snapshot.nodes);
  const edges = new Map(snapshot.edges);

  for (const id of diff.removedEdges) {
    edges.delete(id);
  }

  for (const id of diff.removedNodes) {
    nodes.delete(id);
  }

  for (const node of diff.addedNodes) {
    if (nodes.has(node.id)) {
      throw new GraphModelError(`Cannot add node: duplicate node id "${node.id}".`);
    }
    nodes.set(node.id, node);
  }

  for (const edge of diff.addedEdges) {
    if (edges.has(edge.id)) {
      throw new GraphModelError(`Cannot add edge: duplicate edge id "${edge.id}".`);
    }
    edges.set(edge.id, edge);
  }

  // Validate structural invariants across the ENTIRE new graph state,
  // not just the newly added elements. This ensures removals didn't orphan anything.
  validateStructuralInvariants(nodes, edges.values(), snapshot.schema);

  const base: {
    schemaVersion?: SupportedSchemaVersion;
    nodes: Map<string, GraphNode>;
    edges: Map<string, GraphEdge>;
    schema?: GraphSchema;
  } = {
    nodes,
    edges,
  };
  if (snapshot.schemaVersion !== undefined) {
    base.schemaVersion = snapshot.schemaVersion;
  }
  if (snapshot.schema) {
    base.schema = normalizeSchema(snapshot.schema);
  }

  return Object.freeze(base as GraphSnapshot);
}

/**
 * Computes the exact mathematical inverse of a diff given the base snapshot it was applied to.
 *
 * What was removed by the original diff is added back (with identical data from the original state).
 * What was added by the original diff is removed.
 *
 * @param base The starting graph state before the diff was applied.
 * @param diff The incremental changes that were applied.
 * @returns A new, frozen `GraphDiff` representing the inverse operation.
 * @throws {GraphModelError} If the diff removes elements that do not exist in the base snapshot.
 */
export function invertGraphDiff(base: GraphSnapshot, diff: GraphDiff): GraphDiff {
  // PERF(Bolt): Avoid Array.map() closures and dynamic allocations in hot diffing loops
  const addedNodes = new Array(diff.removedNodes.length);
  for (let i = 0; i < diff.removedNodes.length; i++) {
    const id = diff.removedNodes[i];
    const node = base.nodes.get(id);
    if (!node) throw new GraphModelError(`Cannot invert diff: Node "${id}" not found in base snapshot.`);
    addedNodes[i] = node;
  }

  const addedEdges = new Array(diff.removedEdges.length);
  for (let i = 0; i < diff.removedEdges.length; i++) {
    const id = diff.removedEdges[i];
    const edge = base.edges.get(id);
    if (!edge) throw new GraphModelError(`Cannot invert diff: Edge "${id}" not found in base snapshot.`);
    addedEdges[i] = edge;
  }

  const removedNodes = new Array(diff.addedNodes.length);
  for (let i = 0; i < diff.addedNodes.length; i++) {
    removedNodes[i] = diff.addedNodes[i].id;
  }

  const removedEdges = new Array(diff.addedEdges.length);
  for (let i = 0; i < diff.addedEdges.length; i++) {
    removedEdges[i] = diff.addedEdges[i].id;
  }

  return createGraphDiff({
    ...(diff.schemaVersion !== undefined ? { schemaVersion: diff.schemaVersion } : {}),
    removedNodes,
    removedEdges,
    addedNodes,
    addedEdges
  });
}

function normalizeNode(node: GraphNodeJson): GraphNode {
  if (!isRecord(node)) {
    throw new GraphModelError("Node entry must be an object.");
  }
  assertNonEmptyString(node.id, "node.id");

  return Object.freeze({
    id: node.id,
    tags: freezeTags(node.tags),
    attributes: freezeAttributes(node.attributes),
  });
}

function normalizeEdge(edge: GraphEdgeJson): GraphEdge {
  if (!isRecord(edge)) {
    throw new GraphModelError("Edge entry must be an object.");
  }
  assertNonEmptyString(edge.id, "edge.id");
  assertNonEmptyString(edge.source, `edge "${edge.id}" source`);
  assertNonEmptyString(edge.target, `edge "${edge.id}" target`);

  return Object.freeze({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    tags: freezeTags(edge.tags),
    attributes: freezeAttributes(edge.attributes),
  });
}

function freezeTags(tags: readonly string[] = []): readonly string[] {
  if (!Array.isArray(tags)) {
    throw new GraphModelError("tags must be an array of non-empty strings.");
  }
  const result: string[] = [];
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    assertNonEmptyString(tag, `tag at index ${i}`);
    result.push(tag);
  }
  return Object.freeze(result);
}

const MAX_STRING_LENGTH = 100_000;

function assertStringLength(value: string, fieldName: string): string {
  if (value.length > MAX_STRING_LENGTH) {
    throw new GraphModelError(`${fieldName} exceeds maximum allowed length (${MAX_STRING_LENGTH}) to prevent denial of service.`);
  }
  return value;
}

function freezeAttributes(
  attributes: Readonly<Record<string, AttributeValue>> = {},
): AttributeMap {
  if (!isRecord(attributes)) {
    throw new GraphModelError("attributes must be a plain object.");
  }
  // Use a null-prototype object to prevent prototype pollution via keys like "__proto__".
  const validatedAttributes: Record<string, AttributeValue> = Object.create(null);

  for (const key in attributes) {
    if (!Object.prototype.hasOwnProperty.call(attributes, key)) continue;
    const value = attributes[key];

    assertNonEmptyString(key, "attribute key");

    if (typeof value === "string") {
      validatedAttributes[key] = assertStringLength(value, `Attribute "${key}"`);
    } else if (typeof value === "boolean") {
      validatedAttributes[key] = value;
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      // PERF(Bolt): Avoid intermediate arrays generated by Object.keys in attribute validation
      let keyCount = 0;
      let innerKey = undefined;
      for (const k in value) {
        if (Object.prototype.hasOwnProperty.call(value, k)) {
          keyCount++;
          innerKey = k;
        }
      }
      if (keyCount === 1) {
        if (innerKey === "integer") {
          const intVal = (value as { integer: unknown }).integer;
          if (typeof intVal !== "number") {
            throw new GraphModelError(`Attribute "${key}" has unsupported value type for "integer" (expected a safe finite integer number).`);
          }
          if (!Number.isSafeInteger(intVal)) {
            throw new GraphModelError(`Attribute "${key}" integer value must be a safe finite integer.`);
          }
          validatedAttributes[key] = Object.freeze({ integer: intVal });
        } else if (innerKey === "float") {
          const floatVal = (value as { float: unknown }).float;
          if (typeof floatVal !== "number") {
            throw new GraphModelError(`Attribute "${key}" has unsupported value type for "float" (expected a finite number).`);
          }
          if (!Number.isFinite(floatVal)) {
            throw new GraphModelError(`Attribute "${key}" float value must be a finite number.`);
          }
          validatedAttributes[key] = Object.freeze({ float: floatVal });
        } else if (innerKey === "bytes") {
          const bytesVal = (value as { bytes: unknown }).bytes;
          if (typeof bytesVal !== "string") {
            throw new GraphModelError(`Attribute "${key}" has unsupported value type for "bytes" (expected a base64 string).`);
          }
          validatedAttributes[key] = Object.freeze({
            bytes: assertStringLength(bytesVal, `Attribute "${key}" bytes`),
          });
        } else {
          throw new GraphModelError(
            `Attribute "${key}" has unsupported value type (unknown wrapper key "${innerKey}"). Expected string, boolean, { "integer": number }, { "float": number }, or { "bytes": string }.`
          );
        }
      } else {
        throw new GraphModelError(
          `Attribute "${key}" has unsupported value type. Expected string, boolean, { "integer": number }, { "float": number }, or { "bytes": string }.`
        );
      }
    } else if (typeof value === "number") {
      throw new GraphModelError(
        `Attribute "${key}" has unsupported value type (bare number). Wrap numbers as { "integer": <safe int> } or { "float": <number> }.`
      );
    } else {
      throw new GraphModelError(
        `Attribute "${key}" has unsupported value type. Expected string, boolean, { "integer": number }, { "float": number }, or { "bytes": string }.`
      );
    }
  }

  return Object.freeze(validatedAttributes);
}

const HTML_JSON_ESCAPE_REGEX = /[<>&\u2028\u2029]/g;
const HTML_JSON_ESCAPE_MAP: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

/**
 * Serializes a JSON-compatible value (such as the output of {@link graphSnapshotToJson}
 * or {@link graphDiffToJson}) into a JSON string that is safe to embed directly inside
 * an HTML `<script>` element.
 *
 * Standard `JSON.stringify` does not escape `</script>` or HTML comment sequences (`<!--`),
 * which can allow untrusted graph attributes to break out of an inline `<script>` tag in
 * host integrations (such as Jupyter notebooks, static HTML exports, or MCP HTML resources).
 * This helper escapes `<`, `>`, `&`, U+2028, and U+2029 as JSON Unicode escape sequences
 * while preserving exact `JSON.parse()` round-trip fidelity.
 *
 * @param value The JSON-compatible value to serialize.
 * @returns An HTML-safe JSON string.
 */
export function serializeJsonForHtml(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new TypeError("Value cannot be serialized to JSON.");
  }
  return serialized.replace(HTML_JSON_ESCAPE_REGEX, (ch) => HTML_JSON_ESCAPE_MAP[ch]);
}

function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new GraphModelError(`${fieldName} must be a non-empty string.`);
  }
  assertStringLength(value, fieldName);
}

/**
 * @internal
 * @param edge The edge to check.
 * @param tags The set of tags that indicate a containment relationship.
 * @returns True if the edge is a containment edge, false otherwise.
 */
export function isContainmentEdge(edge: GraphEdge, tags: ReadonlySet<string>): boolean {
  if (tags.size === 0) return false;
  if (edge.tags.length === 0) return false;
  for (let i = 0; i < edge.tags.length; i++) {
    if (tags.has(edge.tags[i])) {
      return true;
    }
  }
  return false;
}

/**
 * Performs an iterative depth-first search starting from the provided root nodes.
 *
 * @internal
 * @param roots An iterable of root node IDs to start the traversal from.
 * @param getChildren A function that returns the children of a given node ID.
 * @param onVisit An optional callback invoked when a node is visited for the first time.
 * @returns A Set containing all visited node IDs.
 */
export function traverseDfs(
  roots: Iterable<string>,
  getChildren: (id: string) => readonly string[] | undefined,
  onVisit?: (id: string) => void
): Set<string> {
  const visited = new Set<string>();
  const stack = [...roots];

  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (!visited.has(curr)) {
      visited.add(curr);
      if (onVisit) {
        onVisit(curr);
      }
      const children = getChildren(curr);
      if (children && children.length > 0) {
        stack.push(...children);
      }
    }
  }

  return visited;
}

const DEFAULT_NODE_TITLE_ATTRIBUTES = ["label", "name"] as const;

/**
 * Resolves the schema-driven display title for a node without any DOM dependency.
 *
 * Resolution order:
 * 1. First non-empty string attribute matching `schema.nodeTitleAttributes` (or `["label", "name"]` if omitted).
 * 2. `node.id`.
 *
 * @internal
 */
export function resolveNodeTitle(node: GraphNode, schema?: GraphSchema): string {
  const titleAttrs = schema?.nodeTitleAttributes ?? DEFAULT_NODE_TITLE_ATTRIBUTES;
  for (let i = 0; i < titleAttrs.length; i++) {
    const candidate = node.attributes[titleAttrs[i]];
    if (typeof candidate === "string" && candidate.length > 0) {
      return candidate;
    }
  }
  return node.id;
}

