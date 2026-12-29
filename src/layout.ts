/**
 * @module
 * @packageDocumentation
 * Frontend-owned vertical layout and geometric routing calculations.
 */

/**
 * Performs an O(log N) binary search on a sorted array of strings.
 *
 * Maintained intentionally over native `Array.prototype.indexOf` (which is O(N))
 * to ensure scalable routing performance when processing "hub" nodes with
 * exceptionally high edge degrees (thousands of incoming/outgoing edges)
 * where the adjacency lists are explicitly pre-sorted.
 */
function binarySearch(arr: readonly string[], target: string): number {
  let left = 0;
  let right = arr.length - 1;
  while (left <= right) {
    const mid = (left + right) >> 1;
    if (arr[mid] === target) return mid;
    if (arr[mid] < target) left = mid + 1;
    else right = mid - 1;
  }
  return -1;
}

/**
 * PERF(Bolt): Replaced O(N) scan with O(log N) binary search since coordinate arrays are sorted
 */
function findClosestCoordinateIndex(arr: ArrayLike<number>, val: number): number {
  let low = 0;
  let high = arr.length - 1;

  if (val <= arr[0]) return 0;
  if (val >= arr[high]) return high;

  while (low <= high) {
      const mid = (low + high) >>> 1;
      const midVal = arr[mid];

      if (midVal === val) return mid;

      if (midVal < val) {
          low = mid + 1;
      } else {
          high = mid - 1;
      }
  }

  const dHigh = val - arr[high];
  const dLow = arr[low] - val;

  return dHigh <= dLow ? high : low;
}

import type { GraphSnapshot, GraphEdge, GraphSchema } from "./model";
import { isContainmentEdge, resolveNodeTitle, traverseDfs } from "./model";
import {
  countBilayerCrossings,
  insertDummyNodes,
  minimizeCrossings,
  type WorkingEdge,
} from "./layout/crossing";
import {
  assignCoordinates,
  COMPOUND_HEADER,
  COMPOUND_HEADER_TOGGLE_CLEAR,
  estimateCompoundHeaderTitleWidth,
} from "./layout/coordinates";
import { buildPrecomputedEdgeRoutes, planChannelRouting } from "./layout/routing";

export { countBilayerCrossings, insertDummyNodes };

/**
 * Represents an absolute 2D coordinate point in the rendering coordinate system.
 *
 * Used for positioning nodes, routing edge paths, and determining layout geometry.
 */
export interface Point {
  /**
   * The X coordinate.
   */
  readonly x: number;
  /**
   * The Y coordinate.
   */
  readonly y: number;
}

/**
 * Represents the absolute 2D dimensions of a bounding box.
 *
 * Typically used to explicitly specify variable node dimensions for the layout engine.
 */
export interface Size {
  /**
   * The width of the bounding box.
   */
  readonly width: number;
  /**
   * The height of the bounding box.
   */
  readonly height: number;
}

/**
 * Routing hints used during A* orthogonal edge routing to stagger overlapping paths.
 *
 * It helps distribute horizontal segments evenly, preventing visually merged lines
 * by supplying the computed horizontal offsets necessary for source and target endpoints.
 */
export interface EdgeRoutingHint {
  /**
   * The horizontal offset from the center of the source node (in pixels).
   */
  readonly sourceOffsetPx: number;

  /**
   * The horizontal offset from the center of the target node (in pixels).
   */
  readonly targetOffsetPx: number;

  /**
   * The relative ordering index of this edge among all edges leaving the same source node.
   */
  readonly outIndex: number;

  /**
   * The relative ordering index of this edge among all edges entering the same target node.
   */
  readonly inIndex: number;

  /**
   * The total number of edges leaving the same source node.
   */
  readonly outTotal: number;

  /**
   * The total number of edges entering the same target node.
   */
  readonly inTotal: number;
}

/**
 * An immutable snapshot of a computed graph layout.
 *
 * This provides the exact visual geometry for a graph (node positions, sizes, and edge routing hints)
 * completely disconnected from the logical graph model itself.
 *
 * **Why it exists**:
 * This explicit separation of layout geometry from the `GraphSnapshot` model ensures that operations
 * like logical diffing or subgraph projection do not accidentally invalidate rendering state.
 * It also enables trivial implementation of layout transitions, animations, and alternative views
 * (like minimaps) by sharing or interpolating layout coordinate snapshots.
 */
export interface LayoutSnapshot {
  /**
   * The hierarchical containment structure representing parent-child relationships.
   */
  readonly hierarchy?: ReadonlyMap<string, {
    /** The parent node ID, or null if it's a root node. */
    parent: string | null;
    /** The list of child node IDs. */
    children: string[]
  }>;
  /**
   * A map of node IDs to their absolute visual coordinates.
   */
  readonly positions: ReadonlyMap<string, Point>;

  /**
   * The total width of the graph layout.
   */
  readonly width: number;

  /**
   * The total height of the graph layout.
   */
  readonly height: number;

  /**
   * The dimensions allocated to each node in the layout.
   */
  readonly nodeSize: Size;

  /**
   * Custom sizes for nodes (e.g. collapsed nodes). Fallback to nodeSize if not present.
   */
  readonly nodeSizes?: ReadonlyMap<string, Size>;

  /**
   * Routing hints for staggering edge paths.
   */
  readonly edgeRouting?: ReadonlyMap<string, EdgeRoutingHint>;
}

/**
 * Configuration options for the built-in vertical hierarchical layout algorithm.
 *
 * Provides control over grid spacing, default node dimensions, and container margins.
 * This is particularly useful when nodes use custom HTML rendering that requires more
 * space than the default settings provide, or when aiming for a specific visual density.
 */
export interface VerticalLayoutOptions {
  /**
   * The width allocated for each node.
   */
  readonly nodeWidth?: number;

  /**
   * The height allocated for each node.
   */
  readonly nodeHeight?: number;

  /**
   * The vertical spacing between depth layers.
   */
  readonly layerSpacing?: number;

  /**
   * The horizontal spacing between adjacent nodes in the same layer.
   */
  readonly nodeSpacing?: number;

  /**
   * The minimum margin around the outer boundary of the layout.
   */
  readonly margin?: number;

  /**
   * A set of node IDs that are currently collapsed.
   */
  readonly collapsedNodes?: ReadonlySet<string>;
  /**
   * Tags that identify containment edges, which should be ignored during layout.
   */
  readonly containmentTags?: ReadonlySet<string>;
}

const DEFAULT_VERTICAL_LAYOUT: Required<VerticalLayoutOptions> = {
  nodeWidth: 220,
  nodeHeight: 88,
  layerSpacing: 148,
  nodeSpacing: 280,
  margin: 32,
  containmentTags: new Set(),
  collapsedNodes: new Set(),
};

/**
 * Computes a deterministic, compound-aware hierarchical vertical layout for a given graph.
 *
 * The layout runs a 7-stage pure pipeline inspired by Eclipse ELK Layered and Sander's
 * compound graph layout:
 * 1. **Cycle removal:** Linear-time Eades–Lin–Smyth greedy feedback arc set reverses backward
 *    edges for layout only (restoring original direction when drawing) and separates self-loops.
 * 2. **Ranking:** Sink-anchored longest-path ranking places callees at the bottom and each
 *    caller immediately above its highest callee, keeping isolated nodes top-aligned.
 * 3. **Dummy nodes:** Multi-rank edges are split with virtual waypoints assigned to each
 *    edge's lowest common ancestor (`LCA`) in the containment tree.
 * 4. **Crossing minimization:** Alternating barycenter/median sweeps and adjacent transposition
 *    evaluated with Barth–Jünger–Mutzel crossing counts keep compound children contiguous and
 *    multi-rank sibling compounds consistently ordered.
 * 5. **Coordinate assignment:** Iterative Brandes–Köpf horizontal alignment with variable widths,
 *    compound padding/headers, and multi-rank envelope separation prevents non-nested box overlaps.
 * 6. **Ports:** Outgoing and incoming ports are ordered left-to-right by adjacent waypoint X
 *    coordinates with smooth spacing compression on high-degree hubs.
 * 7. **Edge routing:** Inter-rank orthogonal channel routing with vertical constraint ordering
 *    precomputes non-overlapping paths (read by `edgeEndpoints`), falling back to obstacle-aware
 *    A* routing for reversed back-edges and custom layouts.
 *
 * @example
 * ```typescript
 * const layout = verticalLayout(snapshot, {
 *   nodeWidth: 150,
 *   nodeHeight: 50,
 *   layerSpacing: 100
 * });
 * const nodePos = layout.positions.get("A");
 * console.log(`Node A is at (${nodePos?.x}, ${nodePos?.y})`);
 * ```
 *
 * @param graph The logical graph to lay out.
 * @param options Dimensions and spacing parameters.
 * @param schema Optional graph schema, for handling specific structural features like compound nodes.
 * @returns A computed `LayoutSnapshot` containing absolute coordinates for all nodes.
 */
export function verticalLayout(
  graph: GraphSnapshot,
  options: VerticalLayoutOptions = {},
  schema?: GraphSchema
): LayoutSnapshot {
  const effectiveSchema = schema ?? graph.schema;
  const containmentTags = new Set<string>(options.containmentTags ?? []);
  if (effectiveSchema?.containment) {
    for (const tag of effectiveSchema.containment) {
      containmentTags.add(tag);
    }
  }
  const config: Required<VerticalLayoutOptions> = {
    ...DEFAULT_VERTICAL_LAYOUT,
    ...options,
    containmentTags,
  };
  const { nodeIds, parentNodes, hierarchyParent, fullHierarchy } = identifyCompoundNodes(graph, config);
  const { visibleEdges, edgeOutgoing, edgeIncoming } = buildAdjacencyLists(graph, nodeIds, parentNodes, config);

  const cycleFree = removeCyclesEadesLinSmyth(nodeIds, visibleEdges);
  const depths = assignVerticalDepths(nodeIds, cycleFree.acyclicOutgoing, cycleFree.acyclicIncoming);
  const layered = insertDummyNodes(nodeIds, depths, cycleFree.edges, hierarchyParent);
  const crossingResult = minimizeCrossings(layered);

  const realNodeHeights = new Map<string, number>();
  for (let i = 0; i < nodeIds.length; i++) {
    const id = nodeIds[i];
    realNodeHeights.set(id, estimateNodeHeight(graph, id, config));
  }

  const coordOptions = {
    nodeWidth: config.nodeWidth,
    nodeHeight: config.nodeHeight,
    layerSpacing: config.layerSpacing,
    nodeSpacing: config.nodeSpacing,
    margin: config.margin,
  };

  let coords = assignCoordinates(
    layered,
    crossingResult,
    realNodeHeights,
    fullHierarchy,
    config.collapsedNodes,
    coordOptions,
  );

  const edgeRouting = computeEdgeRoutingHints(
    graph,
    effectiveSchema,
    edgeOutgoing,
    edgeIncoming,
    coords.positions,
    coords.nodeSizes,
    coords.dummyPositions,
    coords.hierarchy,
    layered.ranks,
    layered.dummyNodes,
    layered.edgeChains,
    cycleFree.reversedEdgeIds,
    config,
  );

  // Stage 7A: Plan orthogonal channel tracks & check whether any channel needs extra vertical corridor height
  const routingPlan = planChannelRouting(
    layered,
    cycleFree.edges,
    coords.positions,
    coords.nodeSizes,
    coords.dummyPositions,
    edgeRouting,
    config.nodeWidth,
  );

  const baseLayerGap = Math.max(0, config.layerSpacing - config.nodeHeight);
  const needsExtraHeight = routingPlan.requiredCorridorHeights.some((h) => h > baseLayerGap);
  if (needsExtraHeight) {
    coords = assignCoordinates(
      layered,
      crossingResult,
      realNodeHeights,
      fullHierarchy,
      config.collapsedNodes,
      coordOptions,
      routingPlan.requiredCorridorHeights,
    );
  }

  const defaultNodeSize = Object.freeze({
    width: config.nodeWidth,
    height: config.nodeHeight,
  });

  const headerObstacles = computeCompoundHeaderObstacles(
    graph,
    effectiveSchema,
    coords.positions,
    coords.nodeSizes,
    coords.hierarchy,
    config.collapsedNodes,
  );

  // Stage 7B: Precompute orthogonal channel routes for forward edges and dedicated side-loops for self-loops
  const precomputedRoutes = buildPrecomputedEdgeRoutes(
    layered,
    crossingResult.orderedLayers,
    cycleFree.edges,
    cycleFree.selfLoops,
    coords,
    edgeRouting,
    routingPlan,
    defaultNodeSize,
    headerObstacles,
  );

  const snapshot: LayoutSnapshot = Object.freeze({
    positions: coords.positions,
    width: coords.width,
    height: coords.height,
    nodeSize: defaultNodeSize,
    nodeSizes: Object.freeze(coords.nodeSizes),
    edgeRouting,
    hierarchy: coords.hierarchy,
  });

  layoutCollapsedNodesCache.set(snapshot, new Set(config.collapsedNodes));
  layoutHeaderObstaclesCache.set(snapshot, headerObstacles);
  precomputedEdgeRoutesCache.set(snapshot, precomputedRoutes);
  return snapshot;
}

/**
 * Result of calculating the geometric endpoints and orthogonal routing path for a rendered edge.
 *
 * This structure holds the precise start, end, and intermediate joint points necessary
 * to draw an orthogonal line between two nodes, factoring in node bounds and staggering offsets.
 */
export interface EdgeEndpointsResult {
  /**
   * The start point of the edge.
   */
  readonly source: Point;
  /**
   * The end point of the edge.
   */
  readonly target: Point;
  /**
   * The routed path for the edge.
   */
  readonly path: readonly Point[];
}

/**
 * Calculates the exact `(x, y)` connection points and orthogonal routing path for a given edge
 * based on the layout of its source and target nodes.
 *
 * For layouts produced by `verticalLayout`, forward edges and unobstructed self-loops use
 * precomputed non-overlapping orthogonal channel paths; reversed back-edges and manually
 * constructed `LayoutSnapshot` objects fall back to obstacle-avoiding A* routing.
 *
 * Results are memoized per `LayoutSnapshot` (keyed by edge ID and endpoints), so
 * repeated calls for the same layout — e.g. re-renders triggered by search, selection,
 * theme, or minimap updates — do not recompute routes. The returned object is frozen
 * and shared between callers; treat both it and the layout snapshot as immutable.
 *
 * @param edge The edge to calculate endpoints for.
 * @param layout The layout containing the positions of the connected nodes.
 * @returns The geometric endpoints for the edge, or `null` if the connected nodes are missing from the layout.
 */
export function edgeEndpoints(
  edge: GraphEdge,
  layout: LayoutSnapshot,
): EdgeEndpointsResult | null {
  const source = layout.positions.get(edge.source);
  const target = layout.positions.get(edge.target);

  if (!source || !target) {
    return null;
  }

  const context = getRoutingContext(layout);
  const cached = context.edgeCache.get(edge.id);
  if (cached && cached.source === edge.source && cached.target === edge.target) {
    return cached.result;
  }

  // Check Stage 7 precomputed orthogonal channel route first (validating endpoints still match)
  const precomputed = precomputedEdgeRoutesCache.get(layout)?.get(edge.id);
  if (precomputed && precomputed.source === edge.source && precomputed.target === edge.target) {
    const routing = layout.edgeRouting?.get(edge.id);
    const sourceSize = layout.nodeSizes?.get(edge.source) || layout.nodeSize;
    const targetSize = layout.nodeSizes?.get(edge.target) || layout.nodeSize;
    const expectedSrcX = source.x + sourceSize.width / 2 + (routing?.sourceOffsetPx ?? 0);
    const expectedSrcY = source.y + sourceSize.height;
    const expectedTgtX = target.x + targetSize.width / 2 + (routing?.targetOffsetPx ?? 0);
    const expectedTgtY = target.y;
    if (
      Math.abs(precomputed.result.source.x - expectedSrcX) < 1e-6 &&
      Math.abs(precomputed.result.source.y - expectedSrcY) < 1e-6 &&
      Math.abs(precomputed.result.target.x - expectedTgtX) < 1e-6 &&
      Math.abs(precomputed.result.target.y - expectedTgtY) < 1e-6
    ) {
      context.edgeCache.set(edge.id, precomputed);
      return precomputed.result;
    }
  }

  const routing = layout.edgeRouting?.get(edge.id) || {
    sourceOffsetPx: 0, targetOffsetPx: 0, outIndex: 0, inIndex: 0, outTotal: 1, inTotal: 1
  };

  const sourceSize = layout.nodeSizes?.get(edge.source) || layout.nodeSize;
  const targetSize = layout.nodeSizes?.get(edge.target) || layout.nodeSize;

  const sourcePt = Object.freeze({
    x: source.x + sourceSize.width / 2 + routing.sourceOffsetPx,
    y: source.y + sourceSize.height,
  });

  const targetPt = Object.freeze({
    x: target.x + targetSize.width / 2 + routing.targetOffsetPx,
    y: target.y,
  });

  const path = routeEdgeOrthogonal(sourcePt, targetPt, layout, routing.outIndex, routing.inIndex, routing.outTotal, routing.inTotal);

  const result: EdgeEndpointsResult = Object.freeze({
    source: sourcePt,
    target: targetPt,
    path,
  });
  context.edgeCache.set(edge.id, { source: edge.source, target: edge.target, result });
  return result;
}

/**
 * Represents a node in the A* pathfinding open list for routing edges.
 * @internal
 */
export interface RouteNode {
  xIdx: number;
  yIdx: number;
  g: number;
  f: number;
  parent: RouteNode | null;
  dirX: number;
  dirY: number;
  dir: number;
}

/**
 * A specialized MinHeap priority queue for A* pathfinding.
 * Extracts the minimum 'f' score RouteNode in O(log N) time.
 * @internal
 */
export class RouteMinHeap {
  private data: RouteNode[] = [];

  public get length(): number {
    return this.data.length;
  }

  public push(val: RouteNode): void {
    this.data.push(val);
    this.bubbleUp(this.data.length - 1);
  }

  public pop(): RouteNode | undefined {
    if (this.data.length === 0) return undefined;
    const min = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      this.sinkDown(0);
    }
    return min;
  }

  private bubbleUp(index: number): void {
    const val = this.data[index];
    while (index > 0) {
      const parentIdx = (index - 1) >>> 1;
      const parent = this.data[parentIdx];
      if (val.f >= parent.f) break;
      this.data[index] = parent;
      index = parentIdx;
    }
    this.data[index] = val;
  }

  private sinkDown(index: number): void {
    const length = this.data.length;
    const val = this.data[index];

    while (true) {
      const leftChildIdx = (index << 1) + 1;
      const rightChildIdx = leftChildIdx + 1;
      let swapIdx = -1;
      let leftChild: RouteNode | undefined;

      if (leftChildIdx < length) {
        leftChild = this.data[leftChildIdx];
        if (leftChild.f < val.f) {
          swapIdx = leftChildIdx;
        }
      }

      if (rightChildIdx < length) {
        const rightChild = this.data[rightChildIdx];
        if (
          (swapIdx === -1 && rightChild.f < val.f) ||
          (swapIdx !== -1 && rightChild.f < leftChild!.f)
        ) {
          swapIdx = rightChildIdx;
        }
      }

      if (swapIdx === -1) break;

      this.data[index] = this.data[swapIdx];
      index = swapIdx;
    }
    this.data[index] = val;
  }
}

/** Margin (px) kept between routed edge corridors and node bounding boxes. */
const ROUTE_MARGIN = 20;

/**
 * Upper bound on spatial-index cells per axis, so pathological geometry (tiny nodes in a
 * huge canvas) cannot blow up index memory.
 */
const OBSTACLE_INDEX_MAX_CELLS_PER_AXIS = 256;

/**
 * Largest A* closed set (in entries) kept in the reusable module-scoped buffer.
 * Larger grids fall back to a transient allocation so one huge graph does not pin memory.
 */
const MAX_RETAINED_CLOSED_SET_ENTRIES = 1 << 22;

let retainedClosedSet = new Uint16Array(0);
let retainedClosedGeneration = 0;

/**
 * Uniform-grid spatial index over axis-aligned obstacle rectangles.
 *
 * `intersects` evaluates exactly the same strict-overlap predicate as a linear scan over
 * all obstacles, but only for obstacles bucketed in grid cells overlapping the query box,
 * turning each A* segment check from O(N) into roughly O(1) for layered layouts.
 *
 * @internal
 */
export class ObstacleIndex {
  readonly #rects: Float64Array;
  readonly #unindexed: readonly number[];
  readonly #originX: number;
  readonly #originY: number;
  readonly #cellW: number;
  readonly #cellH: number;
  readonly #cols: number;
  readonly #rows: number;
  readonly #cellStart: Int32Array;
  readonly #cellItems: Int32Array;

  /**
   * @param rects Flat `[x, y, width, height, ...]` obstacle rectangles.
   * @param preferredCellW Preferred cell width (typically the default node width).
   * @param preferredCellH Preferred cell height (typically the default node height).
   */
  constructor(rects: Float64Array, preferredCellW: number, preferredCellH: number) {
    this.#rects = rects;
    const count = rects.length >> 2;
    const unindexed: number[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < count; i++) {
      const x = rects[i * 4];
      const y = rects[i * 4 + 1];
      const w = rects[i * 4 + 2];
      const h = rects[i * 4 + 3];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
        // Degenerate geometry is still honoured, just checked linearly on every query.
        unindexed.push(i);
        continue;
      }
      minX = Math.min(minX, x, x + w);
      maxX = Math.max(maxX, x, x + w);
      minY = Math.min(minY, y, y + h);
      maxY = Math.max(maxY, y, y + h);
    }
    this.#unindexed = unindexed;

    if (minX === Infinity) {
      this.#originX = 0;
      this.#originY = 0;
      this.#cellW = 1;
      this.#cellH = 1;
      this.#cols = 1;
      this.#rows = 1;
      this.#cellStart = new Int32Array(2);
      this.#cellItems = new Int32Array(0);
      return;
    }

    const extentX = maxX - minX;
    const extentY = maxY - minY;
    const safeW = preferredCellW > 0 && Number.isFinite(preferredCellW) ? preferredCellW : 1;
    const safeH = preferredCellH > 0 && Number.isFinite(preferredCellH) ? preferredCellH : 1;
    this.#originX = minX;
    this.#originY = minY;
    this.#cellW = Math.max(safeW, extentX / OBSTACLE_INDEX_MAX_CELLS_PER_AXIS);
    this.#cellH = Math.max(safeH, extentY / OBSTACLE_INDEX_MAX_CELLS_PER_AXIS);
    this.#cols = Math.floor(extentX / this.#cellW) + 1;
    this.#rows = Math.floor(extentY / this.#cellH) + 1;

    // CSR (compressed sparse row) bucket construction: count, prefix-sum, fill.
    const cellStart = new Int32Array(this.#cols * this.#rows + 1);
    const forEachCell = (visit: (cell: number, obstacle: number) => void) => {
      for (let i = 0; i < count; i++) {
        const x = rects[i * 4];
        const y = rects[i * 4 + 1];
        const w = rects[i * 4 + 2];
        const h = rects[i * 4 + 3];
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue;
        const c0 = this.#col(Math.min(x, x + w));
        const c1 = this.#col(Math.max(x, x + w));
        const r0 = this.#row(Math.min(y, y + h));
        const r1 = this.#row(Math.max(y, y + h));
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            visit(r * this.#cols + c, i);
          }
        }
      }
    };
    forEachCell((cell) => {
      cellStart[cell + 1]++;
    });
    for (let k = 1; k < cellStart.length; k++) {
      cellStart[k] += cellStart[k - 1];
    }
    const cursor = cellStart.slice(0, cellStart.length - 1);
    const cellItems = new Int32Array(cellStart[cellStart.length - 1]);
    forEachCell((cell, obstacle) => {
      cellItems[cursor[cell]++] = obstacle;
    });
    this.#cellStart = cellStart;
    this.#cellItems = cellItems;
  }

  #col(x: number): number {
    return Math.max(0, Math.min(this.#cols - 1, Math.floor((x - this.#originX) / this.#cellW)));
  }

  #row(y: number): number {
    return Math.max(0, Math.min(this.#rows - 1, Math.floor((y - this.#originY) / this.#cellH)));
  }

  #hits(i: number, minX: number, maxX: number, minY: number, maxY: number): boolean {
    const rects = this.#rects;
    const x = rects[i * 4];
    const y = rects[i * 4 + 1];
    return minX < x + rects[i * 4 + 2] && maxX > x && minY < y + rects[i * 4 + 3] && maxY > y;
  }

  /**
   * Returns `true` if the open box `(minX, maxX) x (minY, maxY)` strictly overlaps any obstacle.
   */
  intersects(minX: number, maxX: number, minY: number, maxY: number): boolean {
    for (let k = 0; k < this.#unindexed.length; k++) {
      if (this.#hits(this.#unindexed[k], minX, maxX, minY, maxY)) return true;
    }
    if (this.#cellItems.length === 0) return false;

    const c0 = this.#col(minX);
    const c1 = this.#col(maxX);
    const r0 = this.#row(minY);
    const r1 = this.#row(maxY);
    const cellStart = this.#cellStart;
    const cellItems = this.#cellItems;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = r * this.#cols + c;
        for (let k = cellStart[cell]; k < cellStart[cell + 1]; k++) {
          if (this.#hits(cellItems[k], minX, maxX, minY, maxY)) return true;
        }
      }
    }
    return false;
  }
}

/**
 * Edge-independent routing state derived once per `LayoutSnapshot` and reused for every edge.
 * @internal
 */
interface RoutingContext {
  readonly positions: LayoutSnapshot["positions"];
  readonly nodeSizes: LayoutSnapshot["nodeSizes"];
  readonly hierarchy: LayoutSnapshot["hierarchy"];
  readonly positionCount: number;
  readonly width: number;
  readonly height: number;
  readonly nodeWidth: number;
  readonly nodeHeight: number;
  /** Sorted, de-duplicated node-derived and canvas-boundary grid lines. */
  readonly baseX: Float64Array;
  /** Sorted, de-duplicated node-derived and canvas-boundary grid lines. */
  readonly baseY: Float64Array;
  readonly obstacles: ObstacleIndex;
  readonly edgeCache: Map<string, { source: string; target: string; result: EdgeEndpointsResult }>;
}

const routingContextCache = new WeakMap<LayoutSnapshot, RoutingContext>();
const layoutCollapsedNodesCache = new WeakMap<LayoutSnapshot, ReadonlySet<string>>();
const layoutHeaderObstaclesCache = new WeakMap<
  LayoutSnapshot,
  readonly { x: number; y: number; w: number; h: number }[]
>();
const precomputedEdgeRoutesCache = new WeakMap<
  LayoutSnapshot,
  ReadonlyMap<string, { source: string; target: string; result: EdgeEndpointsResult }>
>();

function sortedUnique(values: number[]): Float64Array {
  const sorted = Float64Array.from(values).sort();
  let n = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (n === 0 || sorted[i] !== sorted[n - 1]) {
      sorted[n++] = sorted[i];
    }
  }
  return sorted.slice(0, n);
}

/**
 * Merges a small list of extra coordinates into a sorted, de-duplicated base array,
 * producing the same values a `Set` + numeric sort over the union would.
 */
function mergeSortedUnique(base: Float64Array, extras: number[]): Float64Array {
  extras.sort((a, b) => a - b);
  const out = new Float64Array(base.length + extras.length);
  let n = 0;
  let i = 0;
  let j = 0;
  while (i < base.length || j < extras.length) {
    const v = j >= extras.length || (i < base.length && base[i] <= extras[j]) ? base[i++] : extras[j++];
    if (n === 0 || v !== out[n - 1]) {
      out[n++] = v;
    }
  }
  return out.subarray(0, n);
}

/**
 * Returns the cached routing context for a layout, (re)building it when absent or when
 * the snapshot's top-level geometry no longer matches the cached state.
 */
function getRoutingContext(layout: LayoutSnapshot): RoutingContext {
  const defaultNodeWidth = layout.nodeSize?.width ?? 0;
  const defaultNodeHeight = layout.nodeSize?.height ?? 0;
  const cached = routingContextCache.get(layout);
  if (
    cached &&
    cached.positions === layout.positions &&
    cached.nodeSizes === layout.nodeSizes &&
    cached.hierarchy === layout.hierarchy &&
    cached.positionCount === layout.positions.size &&
    cached.width === layout.width &&
    cached.height === layout.height &&
    cached.nodeWidth === defaultNodeWidth &&
    cached.nodeHeight === defaultNodeHeight
  ) {
    return cached;
  }

  const margin = ROUTE_MARGIN;
  const rects: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];

  const collapsedSet = layoutCollapsedNodesCache.get(layout);
  const cachedHeaderObstacles = layoutHeaderObstaclesCache.get(layout);

  for (const [id, pos] of layout.positions.entries()) {
    const size = layout.nodeSizes?.get(id) || layout.nodeSize;
    if (!size) continue;

    // Expanded compound containers are transparent to edge routing so edges can reach inner children.
    // Collapsed compound nodes are solid boxes and MUST remain obstacles.
    const hierarchyEntry = layout.hierarchy?.get(id);
    const isExpandedCompound =
      hierarchyEntry !== undefined &&
      hierarchyEntry.children.length > 0 &&
      !(collapsedSet?.has(id) ?? false);
    if (!isExpandedCompound) {
      rects.push(pos.x, pos.y, size.width, size.height);
    } else {
      ys.push(pos.y + COMPOUND_HEADER + margin);
    }

    // Register both horizontal and vertical node centerlines so the grid stays symmetric.
    xs.push(pos.x - margin, pos.x + size.width + margin, pos.x + size.width / 2);
    ys.push(pos.y - margin, pos.y + size.height + margin, pos.y + size.height / 2);
  }

  if (cachedHeaderObstacles) {
    for (let i = 0; i < cachedHeaderObstacles.length; i++) {
      const obs = cachedHeaderObstacles[i];
      rects.push(obs.x, obs.y, obs.w, obs.h);
    }
  }

  xs.push(-margin, layout.width + margin);
  ys.push(-margin, layout.height + margin);

  const context: RoutingContext = {
    positions: layout.positions,
    nodeSizes: layout.nodeSizes,
    hierarchy: layout.hierarchy,
    positionCount: layout.positions.size,
    width: layout.width,
    height: layout.height,
    nodeWidth: defaultNodeWidth,
    nodeHeight: defaultNodeHeight,
    baseX: sortedUnique(xs),
    baseY: sortedUnique(ys),
    obstacles: new ObstacleIndex(Float64Array.from(rects), defaultNodeWidth || 100, defaultNodeHeight || 100),
    edgeCache: new Map(),
  };
  routingContextCache.set(layout, context);
  return context;
}

/**
 * Routes an edge orthogonally between two points while avoiding node obstacles.
 *
 * This function uses an A* pathfinding algorithm over a dynamically generated
 * orthogonal grid. The grid is constructed from the coordinates of the nodes,
 * start and end points, and routing margins. It uses `g` (distance + penalty)
 * and `f` (heuristic) scores, tracking open and closed sets to find the shortest
 * valid path. Directional penalties are applied to minimize unnecessary joints
 * and produce clean, predictable edge routing.
 *
 * Edge-independent work (obstacle extraction, node-derived grid lines, and a spatial
 * obstacle index) is computed once per `LayoutSnapshot` and cached, so routing E edges
 * costs O(E * (N + A*)) instead of O(E * N log N + segmentChecks * N).
 *
 * @internal
 * @param sourcePt The starting point of the edge.
 * @param targetPt The ending point of the edge.
 * @param layout The current layout containing node sizes and positions (obstacles).
 * @param outIndex The edge's ordering index among edges leaving the source node.
 * @param inIndex The edge's ordering index among edges entering the target node.
 * @param outTotal The total number of edges leaving the source node.
 * @param inTotal The total number of edges entering the target node.
 * @returns A readonly array of points defining the calculated orthogonal path.
 */
export function routeEdgeOrthogonal(
  sourcePt: Point,
  targetPt: Point,
  layout: LayoutSnapshot,
  outIndex: number = 0,
  inIndex: number = 0,
  outTotal: number = 1,
  inTotal: number = 1,
): readonly Point[] {
  const context = getRoutingContext(layout);

  const spacing = 15;
  const minOffset = 20;

  const physicalSpace = targetPt.y - sourcePt.y;
  let maxOffset = Infinity;
  if (physicalSpace > 0) {
    maxOffset = Math.max(minOffset, (physicalSpace / 2) - 4);
  }

  const maxRequiredSource = minOffset + (outTotal - 1) * spacing;
  let sourceVerticalOffset = minOffset + outIndex * spacing;
  if (maxRequiredSource > maxOffset && outTotal > 1) {
    const availableStagger = Math.max(0, maxOffset - minOffset);
    sourceVerticalOffset = minOffset + outIndex * (availableStagger / (outTotal - 1));
  } else {
    sourceVerticalOffset = Math.min(sourceVerticalOffset, maxOffset);
  }

  const maxRequiredTarget = minOffset + (inTotal - 1) * spacing;
  let targetVerticalOffset = minOffset + inIndex * spacing;
  if (maxRequiredTarget > maxOffset && inTotal > 1) {
    const availableStagger = Math.max(0, maxOffset - minOffset);
    targetVerticalOffset = minOffset + inIndex * (availableStagger / (inTotal - 1));
  } else {
    targetVerticalOffset = Math.min(targetVerticalOffset, maxOffset);
  }

  const xCoords = mergeSortedUnique(context.baseX, [sourcePt.x, targetPt.x]);
  const yCoords = mergeSortedUnique(context.baseY, [
    sourcePt.y,
    targetPt.y,
    sourcePt.y + sourceVerticalOffset,
    targetPt.y - targetVerticalOffset,
  ]);

  const startXIdx = findClosestCoordinateIndex(xCoords, sourcePt.x);
  const startYIdx = findClosestCoordinateIndex(yCoords, sourcePt.y);
  const endXIdx = findClosestCoordinateIndex(xCoords, targetPt.x);
  const endYIdx = findClosestCoordinateIndex(yCoords, targetPt.y);

  const obstacles = context.obstacles;
  const isSegmentValid = (x1: number, y1: number, x2: number, y2: number) => {
    // Add small epsilon to allow edges to route exactly on the boundary of nodes (or ports).
    // The +/- 0.1 epsilon ensures that edges routing exactly along the boundary of an obstacle
    // (like the source or target node) do not intersect it, while any segment that genuinely
    // crosses through the interior of an obstacle is detected and blocked.
    let minX = Math.min(x1, x2) + 0.1;
    let maxX = Math.max(x1, x2) - 0.1;
    let minY = Math.min(y1, y2) + 0.1;
    let maxY = Math.max(y1, y2) - 0.1;
    if (minX > maxX) { minX = x1 - 0.1; maxX = x1 + 0.1; }
    if (minY > maxY) { minY = y1 - 0.1; maxY = y1 + 0.1; }
    return !obstacles.intersects(minX, maxX, minY, maxY);
  };

  const openList = new RouteMinHeap();

  // Generation-stamped closed set: reusing one zeroed buffer avoids allocating (and GC-ing)
  // an X*Y*4 array for every routed edge.
  const closedSize = xCoords.length * yCoords.length * 4;
  let closedSet: Uint16Array;
  let closedGeneration: number;
  if (closedSize > MAX_RETAINED_CLOSED_SET_ENTRIES) {
    closedSet = new Uint16Array(closedSize);
    closedGeneration = 1;
  } else {
    if (retainedClosedSet.length < closedSize) {
      retainedClosedSet = new Uint16Array(Math.max(closedSize, retainedClosedSet.length * 2));
      retainedClosedGeneration = 0;
    }
    if (retainedClosedGeneration === 0xffff) {
      retainedClosedSet.fill(0);
      retainedClosedGeneration = 0;
    }
    closedSet = retainedClosedSet;
    closedGeneration = ++retainedClosedGeneration;
  }

  openList.push({ xIdx: startXIdx, yIdx: startYIdx, g: 0, f: 0, parent: null as RouteNode | null, dirX: 0, dirY: 1, dir: 1 });

  const allowedY1 = sourcePt.y + sourceVerticalOffset;
  const allowedY2 = targetPt.y - targetVerticalOffset;

  while (openList.length > 0) {
    const curr = openList.pop()!;

    if (curr.xIdx === endXIdx && curr.yIdx === endYIdx) {
      const path: Point[] = [];
      let c: RouteNode | null = curr;
      while (c) {
        path.push(Object.freeze({ x: xCoords[c.xIdx], y: yCoords[c.yIdx] }));
        c = c.parent;
      }
      return Object.freeze(path.reverse());
    }

    const key = (curr.xIdx * yCoords.length + curr.yIdx) * 4 + curr.dir;
    if (closedSet[key] === closedGeneration) continue;
    closedSet[key] = closedGeneration;

    for (let i = 0; i < 4; i++) {
      let dx = 0;
      let dy = 0;
      if (i === 0) {
        dy = -1;
      } else if (i === 1) {
        dy = 1;
      } else if (i === 2) {
        dx = -1;
      } else {
        dx = 1;
      }
      const nxIdx = curr.xIdx + dx;
      const nyIdx = curr.yIdx + dy;

      if (nxIdx >= 0 && nxIdx < xCoords.length && nyIdx >= 0 && nyIdx < yCoords.length) {
        if (curr.parent === null && (dx !== 0 || dy !== 1)) {
            continue;
        }

        if (nxIdx === endXIdx && nyIdx === endYIdx) {
             if (curr.xIdx === nxIdx && curr.yIdx === nyIdx - 1) {
                // OK
             } else {
                 if (dx !== 0 || dy !== 1) continue;
             }
        }

        const x1 = xCoords[curr.xIdx];
        const y1 = yCoords[curr.yIdx];
        const x2 = xCoords[nxIdx];
        const y2 = yCoords[nyIdx];

        if (!isSegmentValid(x1, y1, x2, y2)) continue;

        const dist = Math.abs(x2 - x1) + Math.abs(y2 - y1);
        let penalty = 0;
        if (curr.parent !== null && (curr.dirX !== dx || curr.dirY !== dy)) {
          penalty = 50;
        }

        if (dx !== 0) {
          if (y1 !== allowedY1 && y1 !== allowedY2) {
            penalty += 5000;
          } else {
            if (outIndex > inIndex && y1 === allowedY2) penalty += 10;
            else if (inIndex > outIndex && y1 === allowedY1) penalty += 10;
            else if (outIndex === inIndex && y1 === allowedY2) penalty += 10;
          }
        }

        const g = curr.g + dist + penalty;
        const dx1 = xCoords[endXIdx] - x2;
        const dy1 = yCoords[endYIdx] - y2;
        const dx2 = xCoords[endXIdx] - xCoords[startXIdx];
        const dy2 = yCoords[endYIdx] - yCoords[startYIdx];
        const crossProduct = Math.abs(dx1 * dy2 - dx2 * dy1);
        const h = Math.abs(dx1) + Math.abs(dy1) + crossProduct * 0.001;
        const f = g + h;

        openList.push({ xIdx: nxIdx, yIdx: nyIdx, g, f, parent: curr as RouteNode, dirX: dx, dirY: dy, dir: i });
      }
    }
  }

  return Object.freeze([
    sourcePt,
    Object.freeze({ x: sourcePt.x, y: allowedY1 }),
    Object.freeze({ x: targetPt.x, y: allowedY2 }),
    targetPt
  ]);
}
/**
 * Output of Stage 1 (Eades-Lin-Smyth cycle removal and self-loop separation).
 */
interface CycleRemovalResult {
  readonly edges: readonly WorkingEdge[];
  readonly selfLoops: readonly GraphEdge[];
  readonly acyclicOutgoing: ReadonlyMap<string, readonly string[]>;
  readonly acyclicIncoming: ReadonlyMap<string, readonly string[]>;
  readonly reversedEdgeIds: ReadonlySet<string>;
}

/**
 * Removes cycles from the visible layout graph using the linear-time Eades–Lin–Smyth (1993)
 * greedy feedback arc set heuristic, separating self-loops before cycle removal.
 *
 * Backward edges are reversed in the returned working graph (never dropped) so they still
 * participate in downstream ranking, dummy-node insertion, and crossing minimization, while
 * their original direction is preserved in `originalSource` / `originalTarget` for drawing.
 *
 * Runs in O(|V| + |E|) time using bucketed doubly-linked index arrays with deterministic
 * tie-breaking based on sorted `nodeIds` and sorted edges.
 */
function removeCyclesEadesLinSmyth(
  nodeIds: readonly string[],
  visibleEdges: readonly GraphEdge[],
): CycleRemovalResult {
  const n = nodeIds.length;
  const idToIdx = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    idToIdx.set(nodeIds[i], i);
  }

  const selfLoops: GraphEdge[] = [];
  const nonLoopEdges: GraphEdge[] = [];

  for (let i = 0; i < visibleEdges.length; i++) {
    const edge = visibleEdges[i];
    if (edge.source === edge.target) {
      selfLoops.push(edge);
    } else {
      nonLoopEdges.push(edge);
    }
  }

  // Deterministic edge ordering independent of input insertion order
  nonLoopEdges.sort((a, b) => {
    const s = a.source.localeCompare(b.source);
    if (s !== 0) return s;
    const t = a.target.localeCompare(b.target);
    if (t !== 0) return t;
    return a.id.localeCompare(b.id);
  });

  // Build integer-indexed adjacency lists (preserving parallel edge multiplicity for FAS weighting)
  const outDeg = new Int32Array(n);
  const inDeg = new Int32Array(n);
  for (let i = 0; i < nonLoopEdges.length; i++) {
    const u = idToIdx.get(nonLoopEdges[i].source)!;
    const v = idToIdx.get(nonLoopEdges[i].target)!;
    outDeg[u]++;
    inDeg[v]++;
  }

  // CSR arrays for O(1)-overhead iteration over incident edges
  const outStart = new Int32Array(n + 1);
  const inStart = new Int32Array(n + 1);
  let maxOutDeg = 0;
  let maxInDeg = 0;
  for (let i = 0; i < n; i++) {
    outStart[i + 1] = outStart[i] + outDeg[i];
    inStart[i + 1] = inStart[i] + inDeg[i];
    if (outDeg[i] > maxOutDeg) maxOutDeg = outDeg[i];
    if (inDeg[i] > maxInDeg) maxInDeg = inDeg[i];
  }
  const outCursor = outStart.slice(0, n);
  const inCursor = inStart.slice(0, n);
  const outNeighbors = new Int32Array(nonLoopEdges.length);
  const inNeighbors = new Int32Array(nonLoopEdges.length);
  for (let i = 0; i < nonLoopEdges.length; i++) {
    const u = idToIdx.get(nonLoopEdges[i].source)!;
    const v = idToIdx.get(nonLoopEdges[i].target)!;
    outNeighbors[outCursor[u]++] = v;
    inNeighbors[inCursor[v]++] = u;
  }

  // Doubly-linked buckets indexed by (outDeg - inDeg + bucketOffset) for non-source, non-sink vertices
  const bucketOffset = maxInDeg;
  const numBuckets = maxInDeg + maxOutDeg + 1;
  const bucketHead = new Int32Array(numBuckets).fill(-1);
  const prevInBucket = new Int32Array(n).fill(-1);
  const nextInBucket = new Int32Array(n).fill(-1);
  const vertexBucket = new Int32Array(n).fill(-1);
  const removed = new Uint8Array(n);

  const sinks: number[] = [];
  const sources: number[] = [];
  let maxBucket = -1;

  const insertIntoBucket = (u: number, b: number) => {
    const head = bucketHead[b];
    prevInBucket[u] = -1;
    nextInBucket[u] = head;
    if (head !== -1) prevInBucket[head] = u;
    bucketHead[b] = u;
    vertexBucket[u] = b;
    if (b > maxBucket) maxBucket = b;
  };

  const unlinkFromBucket = (u: number) => {
    const b = vertexBucket[u];
    if (b === -1) return;
    const p = prevInBucket[u];
    const nx = nextInBucket[u];
    if (p !== -1) nextInBucket[p] = nx;
    else bucketHead[b] = nx;
    if (nx !== -1) prevInBucket[nx] = p;
    prevInBucket[u] = -1;
    nextInBucket[u] = -1;
    vertexBucket[u] = -1;
  };

  // Insert in reverse index order into buckets so lowest vertex index sits at each bucket's head
  for (let u = n - 1; u >= 0; u--) {
    if (outDeg[u] > 0 && inDeg[u] > 0) {
      insertIntoBucket(u, outDeg[u] - inDeg[u] + bucketOffset);
    }
  }
  for (let u = 0; u < n; u++) {
    if (outDeg[u] === 0) {
      sinks.push(u);
    } else if (inDeg[u] === 0) {
      sources.push(u);
    }
  }

  const removeVertex = (u: number) => {
    unlinkFromBucket(u);
    removed[u] = 1;

    // Decrement inDeg of outgoing neighbors
    for (let k = outStart[u]; k < outStart[u + 1]; k++) {
      const w = outNeighbors[k];
      if (removed[w]) continue;
      inDeg[w]--;
      if (outDeg[w] === 0) continue; // already a sink
      unlinkFromBucket(w);
      if (inDeg[w] === 0) {
        sources.push(w);
      } else {
        insertIntoBucket(w, outDeg[w] - inDeg[w] + bucketOffset);
      }
    }

    // Decrement outDeg of incoming neighbors
    for (let k = inStart[u]; k < inStart[u + 1]; k++) {
      const p = inNeighbors[k];
      if (removed[p]) continue;
      outDeg[p]--;
      unlinkFromBucket(p);
      if (outDeg[p] === 0) {
        sinks.push(p);
      } else if (inDeg[p] > 0) {
        insertIntoBucket(p, outDeg[p] - inDeg[p] + bucketOffset);
      }
    }
  };

  const s1: number[] = [];
  const s2: number[] = [];
  let sinkHead = 0;
  let sourceHead = 0;
  let remaining = n;

  while (remaining > 0) {
    while (sinkHead < sinks.length) {
      const u = sinks[sinkHead++];
      if (removed[u]) continue;
      removeVertex(u);
      s2.push(u);
      remaining--;
    }

    while (sourceHead < sources.length) {
      const u = sources[sourceHead++];
      if (removed[u]) continue;
      if (outDeg[u] === 0) {
        removeVertex(u);
        s2.push(u);
        remaining--;
        continue;
      }
      removeVertex(u);
      s1.push(u);
      remaining--;
    }

    if (remaining === 0) break;

    while (maxBucket >= 0 && bucketHead[maxBucket] === -1) {
      maxBucket--;
    }
    if (maxBucket >= 0) {
      const u = bucketHead[maxBucket];
      removeVertex(u);
      s1.push(u);
      remaining--;
    }
  }

  // Linear vertex ordering: s1 followed by reversed(s2)
  const orderPos = new Int32Array(n);
  let pos = 0;
  for (let i = 0; i < s1.length; i++) {
    orderPos[s1[i]] = pos++;
  }
  for (let i = s2.length - 1; i >= 0; i--) {
    orderPos[s2[i]] = pos++;
  }

  const workingEdges: WorkingEdge[] = [];
  const reversedEdgeIds = new Set<string>();
  const acyclicOutgoing = new Map<string, string[]>();
  const acyclicIncoming = new Map<string, string[]>();
  const seenPairs = new Set<string>();

  for (let i = 0; i < n; i++) {
    acyclicOutgoing.set(nodeIds[i], []);
    acyclicIncoming.set(nodeIds[i], []);
  }

  for (let i = 0; i < nonLoopEdges.length; i++) {
    const edge = nonLoopEdges[i];
    const uIdx = idToIdx.get(edge.source)!;
    const vIdx = idToIdx.get(edge.target)!;
    const reversed = orderPos[uIdx] > orderPos[vIdx];
    const src = reversed ? edge.target : edge.source;
    const tgt = reversed ? edge.source : edge.target;

    if (reversed) {
      reversedEdgeIds.add(edge.id);
    }

    workingEdges.push({
      id: edge.id,
      originalSource: edge.source,
      originalTarget: edge.target,
      source: src,
      target: tgt,
      reversed,
    });

    const pairKey = `${src}\0${tgt}`;
    if (!seenPairs.has(pairKey)) {
      seenPairs.add(pairKey);
      acyclicOutgoing.get(src)!.push(tgt);
      acyclicIncoming.get(tgt)!.push(src);
    }
  }

  return {
    edges: workingEdges,
    selfLoops,
    acyclicOutgoing,
    acyclicIncoming,
    reversedEdgeIds,
  };
}

/**
 * Alignment preference for isolated nodes (nodes with no visible incoming or outgoing edges)
 * under sink-anchored ranking.
 */
type IsolatedNodeAlignment = "top" | "bottom";

/**
 * Assigns vertical depth levels (ranks) to nodes using longest path from sinks
 * on the acyclic working graph produced by Stage 1 (`removeCyclesEadesLinSmyth`).
 *
 * An iterative reverse Kahn's pass starts from sinks (`outDegree === 0`) and computes
 * each node's longest distance to a sink. Ranks are then flipped top-down
 * (`rank = maxDist - distToSink`) so callers sit strictly above their callees, sinks
 * sit at the bottom rank, and every caller is placed just above its highest callee.
 * Isolated nodes (no visible non-loop incident edges) follow `isolatedAlignment`
 * (default `"top"`, rank `0`).
 *
 * @param nodeIds A sorted list of all visible node IDs in the layout.
 * @param acyclicOutgoing Acyclic outgoing adjacency map from Stage 1.
 * @param acyclicIncoming Acyclic incoming adjacency map from Stage 1.
 * @param isolatedAlignment Where to place isolated nodes with no visible incident edges.
 * @returns A map associating each node ID with its calculated top-down rank (`0` = top).
 */
function assignVerticalDepths(
  nodeIds: readonly string[],
  acyclicOutgoing: ReadonlyMap<string, readonly string[]>,
  acyclicIncoming: ReadonlyMap<string, readonly string[]>,
  isolatedAlignment: IsolatedNodeAlignment = "top",
): ReadonlyMap<string, number> {
  // Iterative reverse Kahn's pass from sinks to compute longest path to any sink
  const remainingOut = new Map<string, number>();
  const distToSink = new Map<string, number>();
  const queue: string[] = [];

  for (let i = 0; i < nodeIds.length; i++) {
    const id = nodeIds[i];
    const outDeg = acyclicOutgoing.get(id)!.length;
    remainingOut.set(id, outDeg);
    if (outDeg === 0) {
      distToSink.set(id, 0);
      queue.push(id);
    }
  }

  let maxDist = 0;
  let qIdx = 0;
  while (qIdx < queue.length) {
    const v = queue[qIdx++];
    const dv = distToSink.get(v)!;
    if (dv > maxDist) maxDist = dv;

    const preds = acyclicIncoming.get(v)!;
    for (let i = 0; i < preds.length; i++) {
      const u = preds[i];
      const candidate = dv + 1;
      const current = distToSink.get(u);
      if (current === undefined || candidate > current) {
        distToSink.set(u, candidate);
      }

      const nextOut = remainingOut.get(u)! - 1;
      remainingOut.set(u, nextOut);
      if (nextOut === 0) {
        queue.push(u);
      }
    }
  }

  const depths = new Map<string, number>();
  for (let i = 0; i < nodeIds.length; i++) {
    const id = nodeIds[i];
    const isIsolated =
      acyclicOutgoing.get(id)!.length === 0 && acyclicIncoming.get(id)!.length === 0;
    if (isIsolated && isolatedAlignment === "top") {
      depths.set(id, 0);
    } else {
      depths.set(id, maxDist - (distToSink.get(id) ?? 0));
    }
  }

  return depths;
}

/**
 * Recursively collects all hidden descendant nodes of the given collapsed nodes.
 *
 * @internal
 * @param collapsedNodes An iterable of node IDs that are currently collapsed.
 * @param getChildren A function that returns the children of a given node ID, or undefined if none.
 * @returns A Set containing all descendant node IDs that should be hidden.
 */
export function getHiddenNodes(
  collapsedNodes: Iterable<string>,
  getChildren: (id: string) => readonly string[] | undefined
): Set<string> {
  const roots: string[] = [];
  for (const collapsedId of collapsedNodes) {
    const children = getChildren(collapsedId);
    if (children && children.length > 0) {
      roots.push(...children);
    }
  }

  return traverseDfs(roots, getChildren);
}

function identifyCompoundNodes(graph: GraphSnapshot, config: Required<VerticalLayoutOptions>) {
  const parentNodes = new Set<string>();
  const hierarchyParent = new Map<string, string | null>();
  const fullHierarchy = config.containmentTags.size > 0
    ? new Map<string, { parent: string | null; children: string[] }>()
    : undefined;

  for (const id of graph.nodes.keys()) {
    hierarchyParent.set(id, null);
    if (fullHierarchy) {
      fullHierarchy.set(id, { parent: null, children: [] });
    }
  }

  // First, find all parent nodes and parent/children pointers based on containment edges
  if (config.containmentTags.size > 0) {
    for (const edge of graph.edges.values()) {
      if (isContainmentEdge(edge, config.containmentTags)) {
        parentNodes.add(edge.source);
        if (hierarchyParent.has(edge.source) && hierarchyParent.has(edge.target)) {
          hierarchyParent.set(edge.target, edge.source);
          if (fullHierarchy) {
            fullHierarchy.get(edge.source)!.children.push(edge.target);
            fullHierarchy.get(edge.target)!.parent = edge.source;
          }
        }
      }
    }
  }

  // Next, we identify nodes that are hidden because they are descendants of a collapsed node
  const hiddenDescendants = new Set<string>();
  if (config.collapsedNodes && config.collapsedNodes.size > 0) {
    // Build a quick adjacency list for containment
    const containmentMap = new Map<string, string[]>();
    for (const edge of graph.edges.values()) {
      if (isContainmentEdge(edge, config.containmentTags)) {
        if (!containmentMap.has(edge.source)) containmentMap.set(edge.source, []);
        containmentMap.get(edge.source)!.push(edge.target);
      }
    }

    // Filter to only include collapsed nodes that are actually parents
    // PERF(Bolt): Avoid intermediate Array.from() allocation and filter chain on Sets
    const collapsedParents: string[] = [];
    for (const id of config.collapsedNodes) {
      if (parentNodes.has(id)) {
        collapsedParents.push(id);
      }
    }

    const descendants = getHiddenNodes(collapsedParents, id => containmentMap.get(id));
    for (const descendant of descendants) {
      hiddenDescendants.add(descendant);
    }
  }

  const nodeIds = [];
  for (const id of graph.nodes.keys()) {
    // A node is included in the layout (nodeIds) if it is NOT a parent node,
    // OR if it IS a parent node but it is currently collapsed (so it acts like a leaf).
    // However, if a node is a descendant of a collapsed node, it is completely hidden and shouldn't be laid out.
    if (hiddenDescendants.has(id)) continue;

    if (!parentNodes.has(id) || config.collapsedNodes?.has(id)) {
      nodeIds.push(id);
    }
  }
  nodeIds.sort();

  return { nodeIds, parentNodes, hierarchyParent, fullHierarchy };
}

function buildAdjacencyLists(graph: GraphSnapshot, nodeIds: readonly string[], _parentNodes: ReadonlySet<string>, config: Required<VerticalLayoutOptions>) {
  const nodeIdsSet = new Set(nodeIds);
  const visibleEdges: GraphEdge[] = [];
  const edgeOutgoing = new Map<string, string[]>();
  const edgeIncoming = new Map<string, string[]>();

  for (const id of nodeIds) {
    edgeOutgoing.set(id, []);
    edgeIncoming.set(id, []);
  }

  for (const edge of graph.edges.values()) {
    if (isContainmentEdge(edge, config.containmentTags)) {
      continue;
    }

    // Note: We always need to add to edgeOutgoing and edgeIncoming even if nodes are missing
    // or if it's a self loop, to maintain behavior of staggering calculation later.
    if (!edgeOutgoing.has(edge.source)) edgeOutgoing.set(edge.source, []);
    if (!edgeIncoming.has(edge.target)) edgeIncoming.set(edge.target, []);
    edgeOutgoing.get(edge.source)!.push(edge.id);
    edgeIncoming.get(edge.target)!.push(edge.id);

    if (!graph.nodes.has(edge.source) || !graph.nodes.has(edge.target)) {
      continue;
    }

    // Only include edges between nodes that are actually part of the visible layout
    if (nodeIdsSet.has(edge.source) && nodeIdsSet.has(edge.target)) {
      visibleEdges.push(edge);
    }
  }

  for (const list of edgeOutgoing.values()) {
    list.sort();
  }
  for (const list of edgeIncoming.values()) {
    list.sort();
  }

  return { visibleEdges, edgeOutgoing, edgeIncoming };
}




function estimateNodeHeight(graph: GraphSnapshot, id: string, config: Required<VerticalLayoutOptions>) {
  const isCollapsed = config.collapsedNodes?.has(id) ?? false;
  if (isCollapsed) return 36;

  const node = graph.nodes.get(id);
  if (!node) return config.nodeHeight;

  // PERF(Bolt): Avoid Object.keys() array allocation in hot path
  let attrCount = 0;
  for (const key in node.attributes) {
    if (Object.prototype.hasOwnProperty.call(node.attributes, key)) {
      attrCount++;
    }
  }

  if (attrCount === 0) {
    return config.nodeHeight;
  }

  // Base height (title + id + padding) + margin-top (4) + attributes rows (14px per row + 2px gap)
  return config.nodeHeight + 4 + (attrCount * 14) + ((attrCount - 1) * 2);
}

/** Horizontal inset (px) kept between node side edges and outermost edge ports. */
const PORT_EDGE_MARGIN = 8;

/** Default center-to-center spacing (px) between adjacent ports on the same node face. */
const DEFAULT_PORT_SPACING = 16;

/** Minimum spacing (px) below which symmetric header-constrained ports switch to full-window distribution. */
const MIN_SYMMETRIC_PORT_SPACING = 8;

/** Maximum horizontal misalignment (px) snapped straight to eliminate tiny orthogonal jogs. */
const PORT_SNAP_THRESHOLD = 24;

/** Minimum fallback gap (px) preserved between adjacent ports when snapping tight port groups. */
const MIN_SNAP_PORT_GAP = 10;

interface HeaderObstacleRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Computes reserved obstacle rectangles for every expanded compound node's header title
 * (left) and collapse toggle (right) so A* fallback routing and self-loops keep them clear.
 */
function computeCompoundHeaderObstacles(
  graph: GraphSnapshot,
  schema: GraphSchema | undefined,
  positions: ReadonlyMap<string, Point>,
  nodeSizes: ReadonlyMap<string, Size>,
  hierarchy: ReadonlyMap<string, { parent: string | null; children: string[] }> | undefined,
  collapsedNodes: ReadonlySet<string>,
): readonly HeaderObstacleRect[] {
  if (!hierarchy) return [];
  const obstacles: HeaderObstacleRect[] = [];

  for (const [id, pos] of positions.entries()) {
    const entry = hierarchy.get(id);
    if (!entry || entry.children.length === 0 || collapsedNodes.has(id)) continue;
    const size = nodeSizes.get(id);
    if (!size || size.width <= 0 || size.height <= 0) continue;

    const node = graph.nodes.get(id);
    const title = node ? resolveNodeTitle(node, schema) : id;
    const headerH = Math.min(COMPOUND_HEADER, size.height);
    const titleW = Math.min(size.width, estimateCompoundHeaderTitleWidth(title));
    if (titleW > 0) {
      obstacles.push({ x: pos.x, y: pos.y, w: titleW, h: headerH });
    }

    const toggleLeft = Math.max(pos.x + titleW, pos.x + size.width - COMPOUND_HEADER_TOGGLE_CLEAR);
    const toggleW = pos.x + size.width - toggleLeft;
    if (toggleW > 0) {
      obstacles.push({ x: toggleLeft, y: pos.y, w: toggleW, h: headerH });
    }
  }

  return obstacles;
}

interface NodePortBand {
  readonly edgeIds: string[];
  readonly xs: number[];
  readonly locked: Uint8Array;
  readonly minX: number;
  readonly maxX: number;
  readonly preferredGap: number;
  readonly minGap: number;
}

/**
 * Checks whether port `idx` in `band` can move to `targetX` while staying strictly within
 * `[band.minX, band.maxX]`, preserving strict left-to-right monotonicity with at least `gap`
 * clearance, and never moving any already-locked port.
 */
function canSnapPortInBand(
  band: NodePortBand,
  idx: number,
  targetX: number,
  gap: number,
): boolean {
  if (band.locked[idx] && Math.abs(band.xs[idx] - targetX) > 0.5) return false;
  if (targetX < band.minX - 1e-6 || targetX > band.maxX + 1e-6) return false;

  const xs = band.xs;
  const locked = band.locked;
  const n = xs.length;

  // Sweep leftward only across neighbors that would be pushed
  let cur = targetX;
  for (let k = idx - 1; k >= 0; k--) {
    const limit = cur - gap;
    if (xs[k] <= limit + 1e-6) break;
    if (locked[k]) return false;
    cur = limit;
    if (cur < band.minX - 1e-6) return false;
  }

  // Sweep rightward only across neighbors that would be pushed
  cur = targetX;
  for (let k = idx + 1; k < n; k++) {
    const limit = cur + gap;
    if (xs[k] >= limit - 1e-6) break;
    if (locked[k]) return false;
    cur = limit;
    if (cur > band.maxX + 1e-6) return false;
  }

  return true;
}

/**
 * Applies a previously validated port snap at `idx -> targetX` in-place and locks `idx`.
 */
function commitSnapPortInBand(
  band: NodePortBand,
  idx: number,
  targetX: number,
  gap: number,
): void {
  const xs = band.xs;
  const n = xs.length;
  xs[idx] = targetX;
  band.locked[idx] = 1;

  for (let k = idx - 1; k >= 0; k--) {
    const limit = xs[k + 1] - gap;
    if (xs[k] <= limit + 1e-6) break;
    xs[k] = limit;
  }
  for (let k = idx + 1; k < n; k++) {
    const limit = xs[k - 1] + gap;
    if (xs[k] >= limit - 1e-6) break;
    xs[k] = limit;
  }
}

/**
 * Attempts to snap `idx` in `band` to `targetX`, preferring `band.preferredGap` before
 * falling back to `band.minGap`. Returns the gap that succeeded, or `-1` if infeasible.
 */
function findFeasibleSnapGap(band: NodePortBand, idx: number, targetX: number): number {
  if (canSnapPortInBand(band, idx, targetX, band.preferredGap)) {
    return band.preferredGap;
  }
  if (
    band.minGap < band.preferredGap - 1e-6 &&
    canSnapPortInBand(band, idx, targetX, band.minGap)
  ) {
    return band.minGap;
  }
  return -1;
}

function distributePortXs(
  centerX: number,
  total: number,
  minX: number,
  maxX: number,
): { xs: number[]; spacing: number } {
  if (total <= 0) return { xs: [], spacing: DEFAULT_PORT_SPACING };
  if (total === 1) {
    const x = Math.max(minX, Math.min(maxX, centerX));
    return { xs: [x], spacing: DEFAULT_PORT_SPACING };
  }

  const availW = Math.max(0, maxX - minX);
  const idealHalf = ((total - 1) / 2) * DEFAULT_PORT_SPACING;

  // Case 1: Ideal symmetric spread fits completely inside [minX, maxX]
  if (centerX - idealHalf >= minX - 1e-6 && centerX + idealHalf <= maxX + 1e-6) {
    const xs = new Array<number>(total);
    for (let i = 0; i < total; i++) {
      xs[i] = centerX + (i - (total - 1) / 2) * DEFAULT_PORT_SPACING;
    }
    return { xs, spacing: DEFAULT_PORT_SPACING };
  }

  // Case 2: Center lies inside [minX, maxX] and symmetric compression keeps clean spacing
  if (centerX > minX && centerX < maxX) {
    const symHalf = Math.min(centerX - minX, maxX - centerX);
    const symSpacing = (2 * symHalf) / (total - 1);
    if (symSpacing >= MIN_SYMMETRIC_PORT_SPACING) {
      const xs = new Array<number>(total);
      for (let i = 0; i < total; i++) {
        xs[i] = centerX + (i - (total - 1) / 2) * symSpacing;
      }
      return { xs, spacing: symSpacing };
    }
  }

  // Case 3: Use the full clear window [minX, maxX] shifted minimally toward centerX
  const spacing = Math.min(DEFAULT_PORT_SPACING, availW / (total - 1));
  const span = spacing * (total - 1);
  const startX = Math.max(minX, Math.min(maxX - span, centerX - span / 2));
  const xs = new Array<number>(total);
  for (let i = 0; i < total; i++) {
    xs[i] = startX + i * spacing;
  }
  return { xs, spacing };
}

function computeEdgeRoutingHints(
  graph: GraphSnapshot,
  schema: GraphSchema | undefined,
  edgeOutgoing: ReadonlyMap<string, readonly string[]>,
  edgeIncoming: ReadonlyMap<string, readonly string[]>,
  positions: ReadonlyMap<string, Point>,
  nodeSizes: ReadonlyMap<string, Size>,
  dummyPositions: ReadonlyMap<string, Point>,
  hierarchy: ReadonlyMap<string, { parent: string | null; children: string[] }> | undefined,
  ranks: ReadonlyMap<string, number>,
  dummyNodes: ReadonlySet<string>,
  edgeChains: ReadonlyMap<string, readonly string[]>,
  reversedEdgeIds: ReadonlySet<string>,
  config: Required<VerticalLayoutOptions>,
) {
  const edgeRouting = new Map<string, EdgeRoutingHint>();
  const defaultSpacing = DEFAULT_PORT_SPACING;

  const getCenterX = (id: string): number => {
    const dummy = dummyPositions.get(id);
    if (dummy) return dummy.x;
    const pos = positions.get(id);
    if (!pos) return 0;
    const size = nodeSizes.get(id) ?? { width: config.nodeWidth, height: config.nodeHeight };
    return pos.x + size.width / 2;
  };

  // Precompute each expanded compound container's minimum rank and reserved header clear window
  const containerMinRank = new Map<string, number>();
  const containerHeaderClearWindow = new Map<string, { minX: number; maxX: number }>();

  if (hierarchy) {
    for (const [id, r] of ranks.entries()) {
      if (dummyNodes.has(id)) continue;
      let curr = hierarchy.get(id)?.parent ?? null;
      const seen = new Set<string>();
      while (curr !== null && !seen.has(curr)) {
        seen.add(curr);
        const prev = containerMinRank.get(curr);
        if (prev === undefined || r < prev) {
          containerMinRank.set(curr, r);
        }
        curr = hierarchy.get(curr)?.parent ?? null;
      }
    }

    for (const [id, entry] of hierarchy.entries()) {
      if (entry.children.length === 0 || config.collapsedNodes.has(id)) continue;
      const pos = positions.get(id);
      const size = nodeSizes.get(id);
      if (!pos || !size) continue;
      const node = graph.nodes.get(id);
      const title = node ? resolveNodeTitle(node, schema) : id;
      const titleClear = estimateCompoundHeaderTitleWidth(title);
      containerHeaderClearWindow.set(id, {
        minX: pos.x + titleClear,
        maxX: pos.x + size.width - COMPOUND_HEADER_TOGGLE_CLEAR,
      });
    }
  }

  const isDescendantOf = (nodeId: string, ancestorId: string): boolean => {
    if (!hierarchy) return false;
    let curr = hierarchy.get(nodeId)?.parent ?? null;
    const seen = new Set<string>();
    while (curr !== null && !seen.has(curr)) {
      if (curr === ancestorId) return true;
      seen.add(curr);
      curr = hierarchy.get(curr)?.parent ?? null;
    }
    return false;
  };

  // Sort outgoing edges per source node by X coordinate of their adjacent chain waypoint
  // (or target center X) so ports never cross immediately at the node boundary.
  const sortedOutIndex = new Map<string, { index: number; total: number }>();
  const outBands = new Map<string, NodePortBand>();
  const edgeOutBandRef = new Map<string, { nodeId: string; idx: number }>();

  for (const [sourceId, rawList] of edgeOutgoing.entries()) {
    const visibleList: { id: string; primaryX: number; fallbackX: number }[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const edgeId = rawList[i];
      const edge = graph.edges.get(edgeId);
      if (!edge) continue;
      // Only consider edges whose both endpoints are positioned (hidden collapsed-child edges don't reserve ports)
      if (!positions.has(edge.source) || !positions.has(edge.target)) continue;

      const chain = edgeChains.get(edgeId);
      const isReversed = reversedEdgeIds.has(edgeId);
      let nextWaypointId = edge.target;
      if (chain && chain.length >= 2) {
        nextWaypointId = isReversed ? chain[chain.length - 2] : chain[1];
      }
      visibleList.push({
        id: edgeId,
        primaryX: getCenterX(nextWaypointId),
        fallbackX: getCenterX(edge.target),
      });
    }
    visibleList.sort((a, b) => {
      if (Math.abs(a.primaryX - b.primaryX) > 1e-6) return a.primaryX - b.primaryX;
      if (Math.abs(a.fallbackX - b.fallbackX) > 1e-6) return a.fallbackX - b.fallbackX;
      return a.id.localeCompare(b.id);
    });
    const total = visibleList.length;
    for (let i = 0; i < total; i++) {
      sortedOutIndex.set(visibleList[i].id, { index: i, total });
    }
    if (total > 0 && positions.has(sourceId)) {
      const pos = positions.get(sourceId)!;
      const width = nodeSizes.get(sourceId)?.width ?? config.nodeWidth;
      const minX = pos.x + Math.min(PORT_EDGE_MARGIN, width / 2);
      const maxX = pos.x + width - Math.min(PORT_EDGE_MARGIN, width / 2);
      const { xs, spacing } = distributePortXs(pos.x + width / 2, total, minX, maxX);
      const edgeIds = visibleList.map((e) => e.id);
      const band: NodePortBand = {
        edgeIds,
        xs,
        locked: new Uint8Array(total),
        minX,
        maxX,
        preferredGap: Math.min(defaultSpacing, spacing),
        minGap: Math.min(MIN_SNAP_PORT_GAP, spacing),
      };
      outBands.set(sourceId, band);
      for (let i = 0; i < total; i++) {
        edgeOutBandRef.set(edgeIds[i], { nodeId: sourceId, idx: i });
      }
    } else if (total === 0 && rawList.length > 0) {
      // Preserve deterministic fallback indices for any edges with unpositioned endpoints
      for (let i = 0; i < rawList.length; i++) {
        sortedOutIndex.set(rawList[i], { index: i, total: rawList.length });
      }
    }
  }

  // Sort incoming edges per target node by X coordinate of their adjacent chain waypoint
  // (or source center X) so fan-in edges arrive monotonically left-to-right, and reserve
  // clear horizontal windows for any ancestor compound headers crossed by incoming edges.
  const sortedInIndex = new Map<string, { index: number; total: number }>();
  const inBands = new Map<string, NodePortBand>();
  const edgeInBandRef = new Map<string, { nodeId: string; idx: number }>();

  for (const [targetId, rawList] of edgeIncoming.entries()) {
    const visibleList: { id: string; source: string; primaryX: number; fallbackX: number }[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const edgeId = rawList[i];
      const edge = graph.edges.get(edgeId);
      if (!edge) continue;
      if (!positions.has(edge.source) || !positions.has(edge.target)) continue;

      const chain = edgeChains.get(edgeId);
      const isReversed = reversedEdgeIds.has(edgeId);
      let prevWaypointId = edge.source;
      if (chain && chain.length >= 2) {
        prevWaypointId = isReversed ? chain[1] : chain[chain.length - 2];
      }
      visibleList.push({
        id: edgeId,
        source: edge.source,
        primaryX: getCenterX(prevWaypointId),
        fallbackX: getCenterX(edge.source),
      });
    }
    visibleList.sort((a, b) => {
      if (Math.abs(a.primaryX - b.primaryX) > 1e-6) return a.primaryX - b.primaryX;
      if (Math.abs(a.fallbackX - b.fallbackX) > 1e-6) return a.fallbackX - b.fallbackX;
      return a.id.localeCompare(b.id);
    });
    const total = visibleList.length;
    for (let i = 0; i < total; i++) {
      sortedInIndex.set(visibleList[i].id, { index: i, total });
    }
    if (total > 0 && positions.has(targetId)) {
      const pos = positions.get(targetId)!;
      const width = nodeSizes.get(targetId)?.width ?? config.nodeWidth;
      const nodeMinX = pos.x + Math.min(PORT_EDGE_MARGIN, width / 2);
      const nodeMaxX = pos.x + width - Math.min(PORT_EDGE_MARGIN, width / 2);

      let effMinX = nodeMinX;
      let effMaxX = nodeMaxX;

      if (hierarchy) {
        const targetRank = ranks.get(targetId);
        let anc = hierarchy.get(targetId)?.parent ?? null;
        const seen = new Set<string>();
        while (anc !== null && !seen.has(anc)) {
          seen.add(anc);
          const clearWin = containerHeaderClearWindow.get(anc);
          if (clearWin && targetRank !== undefined && containerMinRank.get(anc) === targetRank) {
            // Only constrain ports when at least one incoming edge enters from outside `anc`
            // (crossing `anc`'s top header bar).
            let crossesHeader = false;
            for (let k = 0; k < visibleList.length; k++) {
              const src = visibleList[k].source;
              if (src !== targetId && src !== anc && !isDescendantOf(src, anc)) {
                crossesHeader = true;
                break;
              }
            }
            if (crossesHeader) {
              if (clearWin.minX > effMinX) effMinX = clearWin.minX;
              if (clearWin.maxX < effMaxX) effMaxX = clearWin.maxX;
            }
          }
          anc = hierarchy.get(anc)?.parent ?? null;
        }
      }

      // Guard against extremely long compound titles on narrow nodes: never push ports outside node bounds
      if (effMinX > effMaxX) {
        effMaxX = Math.min(nodeMaxX, Math.max(nodeMinX, effMaxX));
        const minNeededSpan = Math.min(nodeMaxX - nodeMinX, Math.max(0, (total - 1) * 4));
        effMinX = Math.min(effMaxX, Math.max(nodeMinX, effMaxX - minNeededSpan));
      }

      const { xs, spacing } = distributePortXs(pos.x + width / 2, total, effMinX, effMaxX);
      const edgeIds = visibleList.map((e) => e.id);
      const band: NodePortBand = {
        edgeIds,
        xs,
        locked: new Uint8Array(total),
        minX: effMinX,
        maxX: effMaxX,
        preferredGap: Math.min(defaultSpacing, spacing),
        minGap: Math.min(MIN_SNAP_PORT_GAP, spacing),
      };
      inBands.set(targetId, band);
      for (let i = 0; i < total; i++) {
        edgeInBandRef.set(edgeIds[i], { nodeId: targetId, idx: i });
      }
    } else if (total === 0 && rawList.length > 0) {
      for (let i = 0; i < rawList.length; i++) {
        sortedInIndex.set(rawList[i], { index: i, total: rawList.length });
      }
    }
  }

  // Snap nearly aligned ports straight so direct edges and dummy-lane entries run vertically
  // without tiny orthogonal steps, while strictly preserving monotonic order and header clearance.
  const dummySnapCandidates: {
    edgeId: string;
    isStart: boolean;
    band: NodePortBand;
    idx: number;
    targetX: number;
    dx: number;
  }[] = [];
  const directSnapCandidates: {
    edgeId: string;
    outBand: NodePortBand;
    outIdx: number;
    inBand: NodePortBand;
    inIdx: number;
    dx: number;
  }[] = [];

  for (const [edgeId, chain] of edgeChains.entries()) {
    if (reversedEdgeIds.has(edgeId) || chain.length < 2) continue;
    const outRef = edgeOutBandRef.get(edgeId);
    const inRef = edgeInBandRef.get(edgeId);
    if (!outRef || !inRef) continue;
    const outBand = outBands.get(outRef.nodeId);
    const inBand = inBands.get(inRef.nodeId);
    if (!outBand || !inBand) continue;

    if (chain.length === 2) {
      const sx = outBand.xs[outRef.idx];
      const tx = inBand.xs[inRef.idx];
      const dx = Math.abs(sx - tx);
      if (dx <= 0.5) {
        // Already straight: lock both ports so neighboring snaps never bend a straight spine
        outBand.locked[outRef.idx] = 1;
        inBand.locked[inRef.idx] = 1;
      } else if (dx <= PORT_SNAP_THRESHOLD) {
        directSnapCandidates.push({
          edgeId,
          outBand,
          outIdx: outRef.idx,
          inBand,
          inIdx: inRef.idx,
          dx,
        });
      }
    } else {
      const firstDummy = dummyPositions.get(chain[1]);
      if (firstDummy) {
        const dxStart = Math.abs(outBand.xs[outRef.idx] - firstDummy.x);
        if (dxStart <= 0.5) {
          outBand.locked[outRef.idx] = 1;
        } else if (dxStart <= PORT_SNAP_THRESHOLD) {
          dummySnapCandidates.push({
            edgeId,
            isStart: true,
            band: outBand,
            idx: outRef.idx,
            targetX: firstDummy.x,
            dx: dxStart,
          });
        }
      }
      const lastDummy = dummyPositions.get(chain[chain.length - 2]);
      if (lastDummy) {
        const dxEnd = Math.abs(inBand.xs[inRef.idx] - lastDummy.x);
        if (dxEnd <= 0.5) {
          inBand.locked[inRef.idx] = 1;
        } else if (dxEnd <= PORT_SNAP_THRESHOLD) {
          dummySnapCandidates.push({
            edgeId,
            isStart: false,
            band: inBand,
            idx: inRef.idx,
            targetX: lastDummy.x,
            dx: dxEnd,
          });
        }
      }
    }
  }

  // Pass 1: Snap dummy-adjacent ports to their fixed dummy lanes (smallest jog first, deterministic tie-break)
  dummySnapCandidates.sort((a, b) => {
    if (Math.abs(a.dx - b.dx) > 1e-6) return a.dx - b.dx;
    if (a.isStart !== b.isStart) return a.isStart ? -1 : 1;
    return a.edgeId.localeCompare(b.edgeId);
  });
  for (let i = 0; i < dummySnapCandidates.length; i++) {
    const c = dummySnapCandidates[i];
    const gap = findFeasibleSnapGap(c.band, c.idx, c.targetX);
    if (gap >= 0) {
      commitSnapPortInBand(c.band, c.idx, c.targetX, gap);
    }
  }

  // Pass 2: Snap direct span-1 edges (prefer keeping 1-port endpoints centered)
  directSnapCandidates.sort((a, b) => {
    if (Math.abs(a.dx - b.dx) > 1e-6) return a.dx - b.dx;
    return a.edgeId.localeCompare(b.edgeId);
  });
  for (let i = 0; i < directSnapCandidates.length; i++) {
    const c = directSnapCandidates[i];
    const sx = c.outBand.xs[c.outIdx];
    const tx = c.inBand.xs[c.inIdx];
    if (Math.abs(sx - tx) <= 0.5) {
      c.outBand.locked[c.outIdx] = 1;
      c.inBand.locked[c.inIdx] = 1;
      continue;
    }

    const outTotal = c.outBand.xs.length;
    const inTotal = c.inBand.xs.length;
    const mid = (sx + tx) / 2;
    const targets = outTotal <= inTotal ? [sx, tx, mid] : [tx, sx, mid];

    for (let t = 0; t < targets.length; t++) {
      const candX = targets[t];
      const outGap =
        Math.abs(sx - candX) <= 0.5 ? 0 : findFeasibleSnapGap(c.outBand, c.outIdx, candX);
      if (outGap < 0) continue;
      const inGap =
        Math.abs(tx - candX) <= 0.5 ? 0 : findFeasibleSnapGap(c.inBand, c.inIdx, candX);
      if (inGap < 0) continue;

      if (outGap > 0) {
        commitSnapPortInBand(c.outBand, c.outIdx, candX, outGap);
      } else {
        c.outBand.locked[c.outIdx] = 1;
      }
      if (inGap > 0) {
        commitSnapPortInBand(c.inBand, c.inIdx, candX, inGap);
      } else {
        c.inBand.locked[c.inIdx] = 1;
      }
      break;
    }
  }

  const computeFallbackOffset = (index: number, total: number, nodeWidth: number): number => {
    if (total <= 1) return 0;
    const maxOffset = Math.max(0, nodeWidth / 2 - PORT_EDGE_MARGIN);
    if (maxOffset === 0) return 0;
    const effectiveSpacing = Math.min(defaultSpacing, (2 * maxOffset) / (total - 1));
    return (index - (total - 1) / 2) * effectiveSpacing;
  };

  for (const edge of graph.edges.values()) {
    if (isContainmentEdge(edge, config.containmentTags)) {
      continue;
    }

    const outMeta = sortedOutIndex.get(edge.id) ?? {
      index: binarySearch(edgeOutgoing.get(edge.source)!, edge.id),
      total: edgeOutgoing.get(edge.source)!.length,
    };
    const inMeta = sortedInIndex.get(edge.id) ?? {
      index: binarySearch(edgeIncoming.get(edge.target)!, edge.id),
      total: edgeIncoming.get(edge.target)!.length,
    };

    const sourceWidth = nodeSizes.get(edge.source)?.width ?? config.nodeWidth;
    const targetWidth = nodeSizes.get(edge.target)?.width ?? config.nodeWidth;

    const outRef = edgeOutBandRef.get(edge.id);
    const srcPos = positions.get(edge.source);
    const sOffset =
      outRef && srcPos
        ? outBands.get(outRef.nodeId)!.xs[outRef.idx] - (srcPos.x + sourceWidth / 2)
        : computeFallbackOffset(outMeta.index, outMeta.total, sourceWidth);

    const inRef = edgeInBandRef.get(edge.id);
    const tgtPos = positions.get(edge.target);
    const tOffset =
      inRef && tgtPos
        ? inBands.get(inRef.nodeId)!.xs[inRef.idx] - (tgtPos.x + targetWidth / 2)
        : computeFallbackOffset(inMeta.index, inMeta.total, targetWidth);

    edgeRouting.set(edge.id, Object.freeze({
      sourceOffsetPx: sOffset,
      targetOffsetPx: tOffset,
      outIndex: outMeta.index,
      inIndex: inMeta.index,
      outTotal: outMeta.total,
      inTotal: inMeta.total,
    }));
  }

  return edgeRouting;
}
