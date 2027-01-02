/**
 * Internal Stage 3 (dummy-node splitting) and Stage 4 (hierarchical crossing minimization
 * with Barth-Jünger-Mutzel crossing counts) for vertical layered layout.
 */

/**
 * A directed edge in the acyclic working graph used by layout stages 2–5.
 * @internal
 */
export interface WorkingEdge {
  readonly id: string;
  readonly originalSource: string;
  readonly originalTarget: string;
  readonly source: string;
  readonly target: string;
  readonly reversed: boolean;
}

/**
 * Output of Stage 3: proper layered graph where every working edge has span 1.
 * @internal
 */
export interface ProperLayeredGraph {
  /** Number of ranks (0 .. rankCount - 1). */
  readonly rankCount: number;
  /** Rank of every node (real and dummy). */
  readonly ranks: ReadonlyMap<string, number>;
  /** Initial per-rank node lists (real + dummy). */
  readonly layers: readonly (readonly string[])[];
  /** Containment parent for every real node, expanded compound, and dummy node (`LCA(u, v)`). */
  readonly nodeParent: ReadonlyMap<string, string | null>;
  /** Set of virtual dummy node IDs created by Stage 3. */
  readonly dummyNodes: ReadonlySet<string>;
  /** Maps each dummy node ID to the original working edge ID it belongs to. */
  readonly dummyEdgeId: ReadonlyMap<string, string>;
  /** Maps each working edge ID to its ordered vertex chain `[source, d1, ..., dk, target]`. */
  readonly edgeChains: ReadonlyMap<string, readonly string[]>;
  /** Span-1 downward adjacency (`u` on rank `r` -> targets on rank `r + 1`), preserving multiplicity. */
  readonly downAdj: ReadonlyMap<string, readonly string[]>;
  /** Span-1 upward adjacency (`v` on rank `r` -> sources on rank `r - 1`), preserving multiplicity. */
  readonly upAdj: ReadonlyMap<string, readonly string[]>;
}

/**
 * Result of Stage 4 crossing minimization.
 * @internal
 */
export interface CrossingMinimizationResult {
  /** Ordered layers containing both real nodes and dummy nodes. */
  readonly orderedLayers: readonly (readonly string[])[];
  /** Ordered layers filtered to real visible nodes only (preserving relative order). */
  readonly realLayers: ReadonlyMap<number, readonly string[]>;
  /** Final exact total bilayer crossings (Barth-Jünger-Mutzel). */
  readonly totalCrossings: number;
  /** Consistent left-to-right order of multi-rank sibling compounds per parent container. */
  readonly multiRankSiblingOrder: ReadonlyMap<string | null, readonly string[]>;
}

/**
 * Computes the lowest common ancestor of `u` and `v` in the containment tree,
 * or `null` if they share no common ancestor.
 */
function lowestCommonAncestor(
  u: string,
  v: string,
  parentMap: ReadonlyMap<string, string | null>,
): string | null {
  const ancestorsOfU = new Set<string>();
  let curr: string | null = parentMap.get(u) ?? null;
  while (curr !== null) {
    if (ancestorsOfU.has(curr)) break; // guard against malformed containment cycles
    ancestorsOfU.add(curr);
    curr = parentMap.get(curr) ?? null;
  }

  let vCurr: string | null = parentMap.get(v) ?? null;
  const visited = new Set<string>();
  while (vCurr !== null) {
    if (visited.has(vCurr)) break;
    visited.add(vCurr);
    if (ancestorsOfU.has(vCurr)) {
      return vCurr;
    }
    vCurr = parentMap.get(vCurr) ?? null;
  }
  return null;
}

/**
 * Stage 3: Splits working edges spanning more than one rank by inserting virtual dummy nodes.
 *
 * Each dummy node along edge `(u, v)` is assigned containment parent `LCA(u, v)` so that:
 * - intra-compound long edges keep their dummy lanes strictly inside the compound, and
 * - cross-compound long edges route their dummy lanes in the corridor outside sibling compounds.
 *
 * @internal
 */
export function insertDummyNodes(
  nodeIds: readonly string[],
  depths: ReadonlyMap<string, number>,
  workingEdges: readonly WorkingEdge[],
  hierarchyParent: ReadonlyMap<string, string | null>,
): ProperLayeredGraph {
  const ranks = new Map<string, number>();
  const nodeParent = new Map<string, string | null>();
  for (const [id, p] of hierarchyParent.entries()) {
    nodeParent.set(id, p);
  }

  let maxRank = -1;
  for (let i = 0; i < nodeIds.length; i++) {
    const id = nodeIds[i];
    const r = depths.get(id) ?? 0;
    ranks.set(id, r);
    if (!nodeParent.has(id)) {
      nodeParent.set(id, null);
    }
    if (r > maxRank) maxRank = r;
  }

  const rankCount = maxRank + 1;
  const layerBuckets: string[][] = Array.from({ length: rankCount }, () => []);
  const downAdj = new Map<string, string[]>();
  const upAdj = new Map<string, string[]>();

  for (let i = 0; i < nodeIds.length; i++) {
    const id = nodeIds[i];
    const r = ranks.get(id)!;
    layerBuckets[r].push(id);
    downAdj.set(id, []);
    upAdj.set(id, []);
  }

  const dummyNodes = new Set<string>();
  const dummyEdgeId = new Map<string, string>();
  const edgeChains = new Map<string, readonly string[]>();

  for (let i = 0; i < workingEdges.length; i++) {
    const edge = workingEdges[i];
    const rU = ranks.get(edge.source);
    const rV = ranks.get(edge.target);
    if (rU === undefined || rV === undefined) continue;

    if (rV - rU <= 1) {
      downAdj.get(edge.source)!.push(edge.target);
      upAdj.get(edge.target)!.push(edge.source);
      edgeChains.set(edge.id, [edge.source, edge.target]);
      continue;
    }

    const lca = lowestCommonAncestor(edge.source, edge.target, hierarchyParent);
    const chain: string[] = [edge.source];
    let prev = edge.source;

    for (let r = rU + 1; r < rV; r++) {
      const dummyId = `\0dummy:${edge.id}:${r}`;
      dummyNodes.add(dummyId);
      dummyEdgeId.set(dummyId, edge.id);
      ranks.set(dummyId, r);
      nodeParent.set(dummyId, lca);
      layerBuckets[r].push(dummyId);
      downAdj.set(dummyId, []);
      upAdj.set(dummyId, []);

      downAdj.get(prev)!.push(dummyId);
      upAdj.get(dummyId)!.push(prev);
      chain.push(dummyId);
      prev = dummyId;
    }

    downAdj.get(prev)!.push(edge.target);
    upAdj.get(edge.target)!.push(prev);
    chain.push(edge.target);
    edgeChains.set(edge.id, chain);
  }

  // Deterministic initial per-layer and adjacency sort
  for (let r = 0; r < rankCount; r++) {
    layerBuckets[r].sort((a, b) => a.localeCompare(b));
  }
  for (const list of downAdj.values()) {
    list.sort((a, b) => a.localeCompare(b));
  }
  for (const list of upAdj.values()) {
    list.sort((a, b) => a.localeCompare(b));
  }

  return {
    rankCount,
    ranks,
    layers: layerBuckets,
    nodeParent,
    dummyNodes,
    dummyEdgeId,
    edgeChains,
    downAdj,
    upAdj,
  };
}

/**
 * Counts exact edge crossings between two consecutive ordered layers using the
 * Barth–Jünger–Mutzel (2004) O(|E| log |V_lower|) binary accumulator tree algorithm.
 *
 * Edges sharing a common upper or lower endpoint are not counted as crossings.
 *
 * @internal
 */
export function countBilayerCrossings(
  upperLayer: readonly string[],
  lowerLayer: readonly string[],
  downAdj: ReadonlyMap<string, readonly string[]>,
): number {
  const p = upperLayer.length;
  const q = lowerLayer.length;
  if (p <= 1 || q <= 1) return 0;

  const lowerPos = new Map<string, number>();
  for (let i = 0; i < q; i++) {
    lowerPos.set(lowerLayer[i], i);
  }

  // Smallest power of 2 >= q
  let firstIndex = 1;
  while (firstIndex < q) firstIndex <<= 1;
  const treeSize = 2 * firstIndex - 1;
  const tree = new Int32Array(treeSize);
  const leafOffset = firstIndex - 1;

  let crossings = 0;
  const targetsBuf: number[] = [];

  for (let uIdx = 0; uIdx < p; uIdx++) {
    const targets = downAdj.get(upperLayer[uIdx]);
    if (!targets || targets.length === 0) continue;

    targetsBuf.length = 0;
    for (let k = 0; k < targets.length; k++) {
      const pos = lowerPos.get(targets[k]);
      if (pos !== undefined) targetsBuf.push(pos);
    }
    if (targetsBuf.length === 0) continue;

    // Sort targets of the same upper vertex in ascending lower-index order so
    // edges leaving the same upper node never count as crossing each other.
    if (targetsBuf.length > 1) {
      targetsBuf.sort((a, b) => a - b);
    }

    for (let k = 0; k < targetsBuf.length; k++) {
      let index = targetsBuf[k] + leafOffset;
      tree[index]++;
      while (index > 0) {
        if ((index & 1) === 1) {
          // Moving up from left child: all edges in right sibling have strictly larger lower index
          crossings += tree[index + 1];
        }
        index = (index - 1) >> 1;
        tree[index]++;
      }
    }
  }

  return crossings;
}

function countTotalCrossings(
  layers: readonly (readonly string[])[],
  downAdj: ReadonlyMap<string, readonly string[]>,
): number {
  let total = 0;
  for (let r = 0; r < layers.length - 1; r++) {
    total += countBilayerCrossings(layers[r], layers[r + 1], downAdj);
  }
  return total;
}

/**
 * Secondary aesthetic tie-breaker when two orderings have identical crossing counts:
 * sum of squared normalized horizontal displacements across all span-1 edges.
 */
function computeDisplacementCost(
  layers: readonly (readonly string[])[],
  downAdj: ReadonlyMap<string, readonly string[]>,
): number {
  let cost = 0;
  for (let r = 0; r < layers.length - 1; r++) {
    const upper = layers[r];
    const lower = layers[r + 1];
    if (upper.length === 0 || lower.length === 0) continue;
    const lowerNorm = new Map<string, number>();
    for (let j = 0; j < lower.length; j++) {
      lowerNorm.set(lower[j], (j + 0.5) / lower.length);
    }
    for (let i = 0; i < upper.length; i++) {
      const uNorm = (i + 0.5) / upper.length;
      const targets = downAdj.get(upper[i]);
      if (!targets) continue;
      for (let k = 0; k < targets.length; k++) {
        const vNorm = lowerNorm.get(targets[k]);
        if (vNorm !== undefined) {
          const d = uNorm - vNorm;
          cost += d * d;
        }
      }
    }
  }
  return cost;
}

interface HierarchyMeta {
  /** Ancestor chain from outermost root container down to `id` itself (inclusive). */
  readonly ancestorChain: ReadonlyMap<string, readonly string[]>;
  /** Rank span `[minRank, maxRank]` for every node and active compound container. */
  readonly minRank: ReadonlyMap<string, number>;
  readonly maxRank: ReadonlyMap<string, number>;
  /** Set of expanded compound containers spanning strictly more than 1 rank. */
  readonly multiRankCompounds: ReadonlySet<string>;
}

function buildHierarchyMeta(layered: ProperLayeredGraph): HierarchyMeta {
  const ancestorChain = new Map<string, string[]>();
  const minRank = new Map<string, number>();
  const maxRank = new Map<string, number>();

  for (let r = 0; r < layered.rankCount; r++) {
    const layer = layered.layers[r];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      const chain: string[] = [];
      const visited = new Set<string>();
      let curr: string | null = id;
      while (curr !== null && !visited.has(curr)) {
        visited.add(curr);
        chain.push(curr);
        curr = layered.nodeParent.get(curr) ?? null;
      }
      chain.reverse(); // [topRoot, ..., parent, id]
      ancestorChain.set(id, chain);

      for (let c = 0; c < chain.length; c++) {
        const anc = chain[c];
        const prevMin = minRank.get(anc);
        const prevMax = maxRank.get(anc);
        if (prevMin === undefined || r < prevMin) minRank.set(anc, r);
        if (prevMax === undefined || r > prevMax) maxRank.set(anc, r);
      }
    }
  }

  const multiRankCompounds = new Set<string>();
  for (const [id, mn] of minRank.entries()) {
    const mx = maxRank.get(id)!;
    if (mx > mn) {
      multiRankCompounds.add(id);
    }
  }

  return { ancestorChain, minRank, maxRank, multiRankCompounds };
}

interface LayerTreeNode {
  readonly id: string;
  readonly isLeaf: boolean;
  readonly children: LayerTreeNode[];
  readonly orderIndex: number;
  weight: number;
}

/**
 * Builds the active containment hierarchy tree for a single rank `r` from the current layer order.
 * Because `layers[r]` is already compound-contiguous, children appear in their current left-to-right order.
 */
function buildLayerTree(
  layer: readonly string[],
  meta: HierarchyMeta,
): LayerTreeNode {
  const root: LayerTreeNode = { id: "\0ROOT", isLeaf: false, children: [], orderIndex: 0, weight: 0 };
  const nodeMap = new Map<string, LayerTreeNode>();

  for (let i = 0; i < layer.length; i++) {
    const leafId = layer[i];
    const chain = meta.ancestorChain.get(leafId)!;
    let parent = root;
    for (let c = 0; c < chain.length; c++) {
      const id = chain[c];
      const isLeaf = c === chain.length - 1;
      let existing = nodeMap.get(id);
      if (!existing) {
        existing = { id, isLeaf, children: [], orderIndex: parent.children.length, weight: 0 };
        nodeMap.set(id, existing);
        parent.children.push(existing);
      }
      parent = existing;
    }
  }

  return root;
}

function flattenLayerTree(root: LayerTreeNode): string[] {
  const out: string[] = [];
  const stack: LayerTreeNode[] = [];
  for (let i = root.children.length - 1; i >= 0; i--) {
    stack.push(root.children[i]);
  }
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr.isLeaf) {
      out.push(curr.id);
    } else {
      for (let i = curr.children.length - 1; i >= 0; i--) {
        stack.push(curr.children[i]);
      }
    }
  }
  return out;
}

/**
 * Sorts `children` of a single container node in `buildLayerTree`:
 * - Single-rank children (leaves, dummies, and 1-rank compounds) sort freely by `weight`
 *   with stable tie-breaking (`orderIndex`) so equal-weight fan-in/fan-out siblings keep
 *   their opposite-sweep ordering instead of reverting to arbitrary ID order.
 * - Multi-rank compound children strictly preserve their global relative order from `multiRankOrder`,
 *   preventing sibling compound bounding boxes from twisting/overlapping across ranks.
 */
function sortContainerChildren(
  children: LayerTreeNode[],
  multiRankCompounds: ReadonlySet<string>,
  multiRankOrder: ReadonlyMap<string, number>,
): void {
  if (children.length <= 1) return;

  const fixed: LayerTreeNode[] = [];
  const free: LayerTreeNode[] = [];

  for (let i = 0; i < children.length; i++) {
    const ch = children[i];
    if (multiRankCompounds.has(ch.id)) {
      fixed.push(ch);
    } else {
      free.push(ch);
    }
  }

  const cmpWeight = (a: LayerTreeNode, b: LayerTreeNode) => {
    if (Math.abs(a.weight - b.weight) > 1e-9) return a.weight - b.weight;
    if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
    return a.id.localeCompare(b.id);
  };

  if (fixed.length <= 1) {
    children.sort(cmpWeight);
    return;
  }

  // Keep multi-rank children in their locked global relative order
  fixed.sort((a, b) => {
    const oa = multiRankOrder.get(a.id) ?? 0;
    const ob = multiRankOrder.get(b.id) ?? 0;
    if (oa !== ob) return oa - ob;
    return a.id.localeCompare(b.id);
  });

  // Compute monotone non-decreasing target weights for fixed multi-rank children (pool-adjacent-violators)
  // so free single-rank items interleave naturally around them without inverting fixed order.
  const blocks: { sum: number; count: number; items: LayerTreeNode[] }[] = [];
  for (let i = 0; i < fixed.length; i++) {
    blocks.push({ sum: fixed[i].weight, count: 1, items: [fixed[i]] });
    while (blocks.length >= 2) {
      const last = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      if (prev.sum / prev.count > last.sum / last.count) {
        prev.sum += last.sum;
        prev.count += last.count;
        prev.items.push(...last.items);
        blocks.pop();
      } else {
        break;
      }
    }
  }
  const fixedEffectiveWeight = new Map<string, number>();
  for (let b = 0; b < blocks.length; b++) {
    const avg = blocks[b].sum / blocks[b].count;
    for (let k = 0; k < blocks[b].items.length; k++) {
      fixedEffectiveWeight.set(blocks[b].items[k].id, avg);
    }
  }

  free.sort(cmpWeight);

  // Merge sorted `free` and order-locked `fixed`
  let fi = 0;
  let ri = 0;
  let outIdx = 0;
  while (fi < fixed.length && ri < free.length) {
    const fw = fixedEffectiveWeight.get(fixed[fi].id)!;
    const rw = free[ri].weight;
    if (
      rw < fw - 1e-9 ||
      (Math.abs(rw - fw) <= 1e-9 && free[ri].orderIndex < fixed[fi].orderIndex)
    ) {
      children[outIdx++] = free[ri++];
    } else {
      children[outIdx++] = fixed[fi++];
    }
  }
  while (fi < fixed.length) children[outIdx++] = fixed[fi++];
  while (ri < free.length) children[outIdx++] = free[ri++];
}

/**
 * Reorders `layer` using barycenter weights computed from `fixedLayer` (adjacent rank),
 * preserving strict compound contiguity and multi-rank sibling order consistency.
 */
function orderLayerByBarycenter(
  layer: readonly string[],
  fixedLayer: readonly string[],
  adjToFixed: ReadonlyMap<string, readonly string[]>,
  meta: HierarchyMeta,
  multiRankOrder: ReadonlyMap<string, number>,
  useMedian: boolean,
): string[] {
  if (layer.length <= 1) return [...layer];

  const fixedPos = new Map<string, number>();
  for (let i = 0; i < fixedLayer.length; i++) {
    fixedPos.set(fixedLayer[i], i);
  }
  const fixedLen = Math.max(1, fixedLayer.length);
  const currLen = layer.length;

  const leafWeights = new Map<string, number>();
  const neighborBuf: number[] = [];

  for (let i = 0; i < currLen; i++) {
    const id = layer[i];
    const neighbors = adjToFixed.get(id);
    neighborBuf.length = 0;

    if (neighbors) {
      for (let k = 0; k < neighbors.length; k++) {
        const pos = fixedPos.get(neighbors[k]);
        if (pos !== undefined) neighborBuf.push(pos);
      }
    }

    if (neighborBuf.length === 0) {
      // Preserve current normalized relative position when unattached to `fixedLayer`
      // so alternating bottom-up / top-down sweeps do not clobber opposite-direction placement.
      leafWeights.set(id, ((i + 0.5) / currLen) * fixedLen - 0.5);
    } else if (!useMedian || neighborBuf.length <= 2) {
      let sum = 0;
      for (let k = 0; k < neighborBuf.length; k++) sum += neighborBuf[k];
      leafWeights.set(id, sum / neighborBuf.length);
    } else {
      neighborBuf.sort((a, b) => a - b);
      const mid = neighborBuf.length >> 1;
      if ((neighborBuf.length & 1) === 1) {
        leafWeights.set(id, neighborBuf[mid]);
      } else {
        const leftSpan = neighborBuf[mid - 1] - neighborBuf[0];
        const rightSpan = neighborBuf[neighborBuf.length - 1] - neighborBuf[mid];
        if (leftSpan + rightSpan === 0) {
          leafWeights.set(id, (neighborBuf[mid - 1] + neighborBuf[mid]) / 2);
        } else {
          leafWeights.set(
            id,
            (neighborBuf[mid - 1] * rightSpan + neighborBuf[mid] * leftSpan) / (leftSpan + rightSpan),
          );
        }
      }
    }
  }

  const tree = buildLayerTree(layer, meta);

  // Bottom-up iterative post-order to compute container weights and sort sibling children
  const postOrder: LayerTreeNode[] = [];
  const stack: LayerTreeNode[] = [tree];
  while (stack.length > 0) {
    const node = stack.pop()!;
    postOrder.push(node);
    for (let i = 0; i < node.children.length; i++) {
      stack.push(node.children[i]);
    }
  }

  for (let i = postOrder.length - 1; i >= 0; i--) {
    const node = postOrder[i];
    if (node.isLeaf) {
      node.weight = leafWeights.get(node.id) ?? 0;
    } else if (node.children.length > 0) {
      sortContainerChildren(node.children, meta.multiRankCompounds, multiRankOrder);
      let sum = 0;
      for (let c = 0; c < node.children.length; c++) {
        sum += node.children[c].weight;
      }
      node.weight = sum / node.children.length;
    }
  }

  return flattenLayerTree(tree);
}

/**
 * Computes local normalized horizontal displacement cost for edges incident to `rank`.
 */
function incidentDisplacementCost(
  layers: readonly (readonly string[])[],
  rank: number,
  downAdj: ReadonlyMap<string, readonly string[]>,
): number {
  let cost = 0;
  const addBilayer = (upper: readonly string[], lower: readonly string[]) => {
    if (upper.length === 0 || lower.length === 0) return;
    const lowerNorm = new Map<string, number>();
    for (let j = 0; j < lower.length; j++) {
      lowerNorm.set(lower[j], (j + 0.5) / lower.length);
    }
    for (let i = 0; i < upper.length; i++) {
      const uNorm = (i + 0.5) / upper.length;
      const targets = downAdj.get(upper[i]);
      if (!targets) continue;
      for (let k = 0; k < targets.length; k++) {
        const vNorm = lowerNorm.get(targets[k]);
        if (vNorm !== undefined) {
          const d = uNorm - vNorm;
          cost += d * d;
        }
      }
    }
  };
  if (rank > 0) addBilayer(layers[rank - 1], layers[rank]);
  if (rank < layers.length - 1) addBilayer(layers[rank], layers[rank + 1]);
  return cost;
}

/**
 * Computes exact crossing delta for swapping two adjacent contiguous blocks on `layer`
 * against upper and lower adjacent layers, using Barth-Jünger-Mutzel on the two incident bilayers.
 * When crossings are tied, prefers swaps that strictly reduce local edge displacement
 * (keeping multi-child fan-outs tightly grouped rather than interleaved with unattached nodes).
 */
function transposeLayer(
  layers: string[][],
  rank: number,
  downAdj: ReadonlyMap<string, readonly string[]>,
  meta: HierarchyMeta,
  maxPasses: number,
  allowEqual: boolean,
): boolean {
  if (layers[rank].length <= 1) return false;

  const incidentCrossings = (): number => {
    let c = 0;
    if (rank > 0) c += countBilayerCrossings(layers[rank - 1], layers[rank], downAdj);
    if (rank < layers.length - 1) c += countBilayerCrossings(layers[rank], layers[rank + 1], downAdj);
    return c;
  };

  let improvedAny = false;
  let currentCrossings = incidentCrossings();
  let currentDisp = incidentDisplacementCost(layers, rank, downAdj);

  const tree = buildLayerTree(layers[rank], meta);

  // Collect all container nodes that have >= 2 children on this rank
  const containers: LayerTreeNode[] = [];
  const stack: LayerTreeNode[] = [tree];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (!n.isLeaf) {
      if (n.children.length >= 2) containers.push(n);
      for (let i = 0; i < n.children.length; i++) stack.push(n.children[i]);
    }
  }

  for (let pass = 0; pass < maxPasses; pass++) {
    let improvedPass = false;
    for (let cIdx = 0; cIdx < containers.length; cIdx++) {
      const container = containers[cIdx];
      const children = container.children;
      for (let i = 0; i < children.length - 1; i++) {
        const left = children[i];
        const right = children[i + 1];
        // Never swap two multi-rank compounds on a single rank alone
        if (meta.multiRankCompounds.has(left.id) && meta.multiRankCompounds.has(right.id)) {
          continue;
        }

        // Try swap
        children[i] = right;
        children[i + 1] = left;
        const candidateLayer = flattenLayerTree(tree);
        const prevLayer = layers[rank];
        layers[rank] = candidateLayer;

        const nextCrossings = incidentCrossings();
        let accept = false;
        let nextDisp = currentDisp;
        if (nextCrossings < currentCrossings) {
          accept = true;
          nextDisp = incidentDisplacementCost(layers, rank, downAdj);
          improvedPass = true;
        } else if (nextCrossings === currentCrossings) {
          nextDisp = incidentDisplacementCost(layers, rank, downAdj);
          if (nextDisp + 1e-9 < currentDisp) {
            accept = true;
            improvedPass = true;
          } else if (allowEqual && pass === 0 && nextCrossings > 0) {
            accept = true;
          }
        }

        if (accept) {
          currentCrossings = nextCrossings;
          currentDisp = nextDisp;
          improvedAny = true;
        } else {
          // Revert
          children[i] = left;
          children[i + 1] = right;
          layers[rank] = prevLayer;
        }
      }
    }
    if (!improvedPass) break;
  }

  return improvedAny;
}

/**
 * Computes initial and updated global order indices for multi-rank sibling compounds
 * based on their average normalized horizontal positions across all ranks they occupy.
 */
function buildInitialMultiRankOrder(
  layered: ProperLayeredGraph,
  meta: HierarchyMeta,
): Map<string, number> {
  const order = new Map<string, number>();
  const byParent = new Map<string | null, string[]>();
  for (const id of meta.multiRankCompounds) {
    const p = layered.nodeParent.get(id) ?? null;
    const list = byParent.get(p) ?? [];
    list.push(id);
    byParent.set(p, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.localeCompare(b));
    for (let i = 0; i < list.length; i++) {
      order.set(list[i], i);
    }
  }
  return order;
}

/**
 * Ensures initial layer ordering already respects compound contiguity.
 */
function enforceInitialContiguity(
  layers: readonly (readonly string[])[],
  meta: HierarchyMeta,
  multiRankOrder: ReadonlyMap<string, number>,
): string[][] {
  return layers.map((layer) => {
    const tree = buildLayerTree(layer, meta);
    const stack: LayerTreeNode[] = [tree];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (!n.isLeaf && n.children.length > 1) {
        for (let i = 0; i < n.children.length; i++) {
          n.children[i].weight = i;
        }
        sortContainerChildren(n.children, meta.multiRankCompounds, multiRankOrder);
      }
      for (let i = 0; i < n.children.length; i++) stack.push(n.children[i]);
    }
    return flattenLayerTree(tree);
  });
}

/**
 * Tries adjacent swaps of multi-rank sibling compounds consistently across ALL ranks they occupy.
 */
function transposeMultiRankCompounds(
  layers: string[][],
  layered: ProperLayeredGraph,
  meta: HierarchyMeta,
  multiRankOrder: Map<string, number>,
): void {
  const byParent = new Map<string | null, string[]>();
  for (const id of meta.multiRankCompounds) {
    const p = layered.nodeParent.get(id) ?? null;
    const list = byParent.get(p) ?? [];
    list.push(id);
    byParent.set(p, list);
  }

  let bestCrossings = countTotalCrossings(layers, layered.downAdj);
  if (bestCrossings === 0) return;

  for (const siblings of byParent.values()) {
    if (siblings.length < 2) continue;
    siblings.sort((a, b) => (multiRankOrder.get(a) ?? 0) - (multiRankOrder.get(b) ?? 0));

    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < siblings.length - 1; i++) {
        const a = siblings[i];
        const b = siblings[i + 1];
        // Swap order indices
        const oa = multiRankOrder.get(a)!;
        const ob = multiRankOrder.get(b)!;
        multiRankOrder.set(a, ob);
        multiRankOrder.set(b, oa);

        const candidate = enforceInitialContiguity(layers, meta, multiRankOrder);
        const nextCrossings = countTotalCrossings(candidate, layered.downAdj);
        if (nextCrossings < bestCrossings) {
          bestCrossings = nextCrossings;
          siblings[i] = b;
          siblings[i + 1] = a;
          for (let r = 0; r < layers.length; r++) layers[r] = candidate[r];
          improved = true;
          if (bestCrossings === 0) return;
        } else {
          multiRankOrder.set(a, oa);
          multiRankOrder.set(b, ob);
        }
      }
    }
  }
}

/**
 * Produces a deterministic topological DFS-seeded initial layer ordering (either top-down
 * from rank 0 or bottom-up from the bottom rank) so connected subtrees start grouped together
 * rather than interleaved by arbitrary node IDs.
 */
function buildDfsSeedLayers(
  layered: ProperLayeredGraph,
  fromBottom: boolean,
  reverseNeighbors: boolean = false,
): string[][] {
  const rankCount = layered.rankCount;
  const visited = new Set<string>();
  const seeded: string[][] = Array.from({ length: rankCount }, () => []);

  const adj = fromBottom ? layered.upAdj : layered.downAdj;
  const altAdj = fromBottom ? layered.downAdj : layered.upAdj;

  const visitFrom = (startId: string) => {
    const stack: string[] = [startId];
    while (stack.length > 0) {
      const u = stack.pop()!;
      if (visited.has(u)) continue;
      visited.add(u);
      seeded[layered.ranks.get(u)!].push(u);

      const primary = adj.get(u);
      if (primary) {
        if (reverseNeighbors) {
          for (let i = 0; i < primary.length; i++) {
            if (!visited.has(primary[i])) stack.push(primary[i]);
          }
        } else {
          for (let i = primary.length - 1; i >= 0; i--) {
            if (!visited.has(primary[i])) stack.push(primary[i]);
          }
        }
      }
      const secondary = altAdj.get(u);
      if (secondary) {
        if (reverseNeighbors) {
          for (let i = 0; i < secondary.length; i++) {
            if (!visited.has(secondary[i])) stack.push(secondary[i]);
          }
        } else {
          for (let i = secondary.length - 1; i >= 0; i--) {
            if (!visited.has(secondary[i])) stack.push(secondary[i]);
          }
        }
      }
    }
  };

  if (fromBottom) {
    for (let r = rankCount - 1; r >= 0; r--) {
      const layer = layered.layers[r];
      if (reverseNeighbors) {
        for (let i = layer.length - 1; i >= 0; i--) {
          if (!visited.has(layer[i])) visitFrom(layer[i]);
        }
      } else {
        for (let i = 0; i < layer.length; i++) {
          if (!visited.has(layer[i])) visitFrom(layer[i]);
        }
      }
    }
  } else {
    for (let r = 0; r < rankCount; r++) {
      const layer = layered.layers[r];
      if (reverseNeighbors) {
        for (let i = layer.length - 1; i >= 0; i--) {
          if (!visited.has(layer[i])) visitFrom(layer[i]);
        }
      } else {
        for (let i = 0; i < layer.length; i++) {
          if (!visited.has(layer[i])) visitFrom(layer[i]);
        }
      }
    }
  }

  return seeded;
}

/**
 * Counts how many span-1 edges cut horizontally across an unrelated multi-rank compound container
 * that spans both `r` and `r + 1`.
 */
function countCompoundCuts(
  layers: readonly (readonly string[])[],
  layered: ProperLayeredGraph,
  meta: HierarchyMeta,
): number {
  if (meta.multiRankCompounds.size === 0) return 0;

  let cuts = 0;
  const rankCount = layers.length;
  for (let r = 0; r < rankCount - 1; r++) {
    const upper = layers[r];
    const lower = layers[r + 1];
    if (upper.length <= 1 || lower.length <= 1) continue;

    // Collect multi-rank compounds active on both r and r + 1 with their contiguous index spans
    const spanU = new Map<string, { lo: number; hi: number }>();
    const spanL = new Map<string, { lo: number; hi: number }>();

    for (let i = 0; i < upper.length; i++) {
      const chain = meta.ancestorChain.get(upper[i]);
      if (!chain) continue;
      for (let c = 0; c < chain.length - 1; c++) {
        const anc = chain[c];
        if (!meta.multiRankCompounds.has(anc)) continue;
        if ((meta.minRank.get(anc) ?? 0) <= r && (meta.maxRank.get(anc) ?? 0) >= r + 1) {
          const s = spanU.get(anc);
          if (!s) spanU.set(anc, { lo: i, hi: i });
          else {
            if (i < s.lo) s.lo = i;
            if (i > s.hi) s.hi = i;
          }
        }
      }
    }
    if (spanU.size === 0) continue;

    for (let i = 0; i < lower.length; i++) {
      const chain = meta.ancestorChain.get(lower[i]);
      if (!chain) continue;
      for (let c = 0; c < chain.length - 1; c++) {
        const anc = chain[c];
        if (!spanU.has(anc)) continue;
        const s = spanL.get(anc);
        if (!s) spanL.set(anc, { lo: i, hi: i });
        else {
          if (i < s.lo) s.lo = i;
          if (i > s.hi) s.hi = i;
        }
      }
    }

    const activeCompounds: { id: string; uLo: number; uHi: number; lLo: number; lHi: number }[] = [];
    for (const [id, su] of spanU.entries()) {
      const sl = spanL.get(id);
      if (sl) activeCompounds.push({ id, uLo: su.lo, uHi: su.hi, lLo: sl.lo, lHi: sl.hi });
    }
    if (activeCompounds.length === 0) continue;

    const lowerPos = new Map<string, number>();
    for (let i = 0; i < lower.length; i++) lowerPos.set(lower[i], i);

    for (let i = 0; i < upper.length; i++) {
      const u = upper[i];
      const targets = layered.downAdj.get(u);
      if (!targets || targets.length === 0) continue;
      const uChain = meta.ancestorChain.get(u);

      for (let k = 0; k < targets.length; k++) {
        const v = targets[k];
        const j = lowerPos.get(v);
        if (j === undefined) continue;
        const vChain = meta.ancestorChain.get(v);

        for (let c = 0; c < activeCompounds.length; c++) {
          const comp = activeCompounds[c];
          if (uChain?.includes(comp.id) || vChain?.includes(comp.id)) continue;
          if ((i < comp.uLo && j > comp.lHi) || (i > comp.uHi && j < comp.lLo)) {
            cuts++;
          }
        }
      }
    }
  }
  return cuts;
}

/**
 * Produces a hub-aware component-clustered seed ordering.
 *
 * When a graph has high-degree anchor hubs (e.g. a sink function called by multiple
 * independent subsystems), removing edges incident to those hubs separates the graph
 * into cohesive subgraphs so crossing minimization starts with related chains grouped
 * together and singletons placed cleanly at the flanks instead of interleaving clusters.
 */
function buildComponentSeedLayers(
  layered: ProperLayeredGraph,
  fromBottom: boolean,
  reverseComponents: boolean,
): string[][] {
  const rankCount = layered.rankCount;
  const realNodes: string[] = [];
  const realDeg = new Map<string, number>();

  for (let r = 0; r < rankCount; r++) {
    const layer = layered.layers[r];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      if (layered.dummyNodes.has(id)) continue;
      realNodes.push(id);
      const deg = (layered.upAdj.get(id)?.length ?? 0) + (layered.downAdj.get(id)?.length ?? 0);
      realDeg.set(id, deg);
    }
  }

  if (realNodes.length === 0) {
    return Array.from({ length: rankCount }, () => []);
  }

  let totalDeg = 0;
  let maxDeg = 0;
  for (const d of realDeg.values()) {
    totalDeg += d;
    if (d > maxDeg) maxDeg = d;
  }
  const avgDeg = totalDeg / realNodes.length;
  const hubThreshold = Math.max(5, Math.ceil(avgDeg * 2.5));

  const hubs = new Set<string>();
  for (const [id, deg] of realDeg.entries()) {
    const inD = layered.upAdj.get(id)?.length ?? 0;
    const outD = layered.downAdj.get(id)?.length ?? 0;
    // Focus on high-degree pure sinks/sources or extreme star hubs
    if (deg >= hubThreshold && (inD === 0 || outD === 0 || deg >= maxDeg)) {
      hubs.add(id);
    }
  }

  // Build undirected adjacency among non-hub real nodes (collapsing multi-rank chains)
  const undir = new Map<string, string[]>();
  const addUndir = (a: string, b: string) => {
    let la = undir.get(a);
    if (!la) {
      la = [];
      undir.set(a, la);
    }
    la.push(b);
    let lb = undir.get(b);
    if (!lb) {
      lb = [];
      undir.set(b, lb);
    }
    lb.push(a);
  };

  // Track which non-hub node owns each dummy chain
  const dummyOwner = new Map<string, string>();

  for (const chain of layered.edgeChains.values()) {
    if (chain.length < 2) continue;
    const src = chain[0];
    const tgt = chain[chain.length - 1];
    const srcHub = hubs.has(src);
    const tgtHub = hubs.has(tgt);

    if (!srcHub && !tgtHub) {
      addUndir(src, tgt);
    }
    const owner = !srcHub ? src : !tgtHub ? tgt : null;
    if (owner !== null && chain.length > 2) {
      for (let k = 1; k < chain.length - 1; k++) {
        dummyOwner.set(chain[k], owner);
      }
    }
  }

  // Also link siblings inside the same non-root compound so they stay in the same component
  const byParent = new Map<string, string[]>();
  for (let i = 0; i < realNodes.length; i++) {
    const id = realNodes[i];
    if (hubs.has(id)) continue;
    const p = layered.nodeParent.get(id) ?? null;
    if (p !== null && (layered.nodeParent.get(p) ?? null) !== null) {
      let list = byParent.get(p);
      if (!list) {
        list = [];
        byParent.set(p, list);
      }
      list.push(id);
    }
  }
  for (const siblings of byParent.values()) {
    for (let i = 1; i < siblings.length; i++) {
      addUndir(siblings[0], siblings[i]);
    }
  }

  // Extract weakly connected non-hub components
  const visitedReal = new Set<string>();
  const components: { nodes: string[]; minRank: number; minId: string }[] = [];
  const sortedReals = [...realNodes].sort((a, b) => a.localeCompare(b));

  for (let i = 0; i < sortedReals.length; i++) {
    const start = sortedReals[i];
    if (hubs.has(start) || visitedReal.has(start)) continue;
    const comp: string[] = [];
    const stack: string[] = [start];
    visitedReal.add(start);
    let minRank = Infinity;
    let minId = start;

    while (stack.length > 0) {
      const u = stack.pop()!;
      comp.push(u);
      const r = layered.ranks.get(u) ?? 0;
      if (r < minRank) minRank = r;
      if (u.localeCompare(minId) < 0) minId = u;
      const neigh = undir.get(u);
      if (neigh) {
        for (let k = 0; k < neigh.length; k++) {
          const v = neigh[k];
          if (!visitedReal.has(v)) {
            visitedReal.add(v);
            stack.push(v);
          }
        }
      }
    }
    components.push({ nodes: comp, minRank, minId });
  }

  // Sort components: multi-node clusters grouped together (sorted by size desc, then minRank),
  // singletons / tiny chains placed at the flanks so they do not bisect dense clusters.
  components.sort((a, b) => {
    const aSingle = a.nodes.length <= 2 ? 1 : 0;
    const bSingle = b.nodes.length <= 2 ? 1 : 0;
    if (aSingle !== bSingle) return aSingle - bSingle;
    if (b.nodes.length !== a.nodes.length) return b.nodes.length - a.nodes.length;
    if (a.minRank !== b.minRank) return a.minRank - b.minRank;
    return a.minId.localeCompare(b.minId);
  });
  if (reverseComponents) {
    components.reverse();
  }

  const seeded: string[][] = Array.from({ length: rankCount }, () => []);
  const placed = new Set<string>();
  const primaryAdj = fromBottom ? layered.upAdj : layered.downAdj;
  const secondaryAdj = fromBottom ? layered.downAdj : layered.upAdj;

  // Map each real node to the dummy nodes owned by its outgoing/incoming chains
  const ownedDummiesByReal = new Map<string, string[]>();
  for (const [dummyId, owner] of dummyOwner.entries()) {
    let list = ownedDummiesByReal.get(owner);
    if (!list) {
      list = [];
      ownedDummiesByReal.set(owner, list);
    }
    list.push(dummyId);
  }
  for (const list of ownedDummiesByReal.values()) {
    list.sort((a, b) => a.localeCompare(b));
  }

  for (let ci = 0; ci < components.length; ci++) {
    const compSet = new Set<string>(components[ci].nodes);
    // Include all dummies owned by nodes in this component
    for (let k = 0; k < components[ci].nodes.length; k++) {
      const ds = ownedDummiesByReal.get(components[ci].nodes[k]);
      if (ds) {
        for (let d = 0; d < ds.length; d++) compSet.add(ds[d]);
      }
    }

    const compNodesSorted = Array.from(compSet).sort((a, b) => {
      const ra = layered.ranks.get(a) ?? 0;
      const rb = layered.ranks.get(b) ?? 0;
      if (ra !== rb) return fromBottom ? rb - ra : ra - rb;
      return a.localeCompare(b);
    });

    const dfsComp = (startId: string) => {
      const stack: string[] = [startId];
      while (stack.length > 0) {
        const u = stack.pop()!;
        if (placed.has(u) || !compSet.has(u)) continue;
        placed.add(u);
        seeded[layered.ranks.get(u)!].push(u);

        const pAdj = primaryAdj.get(u);
        if (pAdj) {
          for (let k = pAdj.length - 1; k >= 0; k--) {
            const v = pAdj[k];
            if (compSet.has(v) && !placed.has(v)) stack.push(v);
          }
        }
        const sAdj = secondaryAdj.get(u);
        if (sAdj) {
          for (let k = sAdj.length - 1; k >= 0; k--) {
            const v = sAdj[k];
            if (compSet.has(v) && !placed.has(v)) stack.push(v);
          }
        }
      }
    };

    for (let k = 0; k < compNodesSorted.length; k++) {
      if (!placed.has(compNodesSorted[k])) {
        dfsComp(compNodesSorted[k]);
      }
    }
  }

  // Append any remaining nodes (hubs and hub-to-hub dummies) deterministically
  for (let r = 0; r < rankCount; r++) {
    const layer = layered.layers[r];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      if (!placed.has(id)) {
        placed.add(id);
        seeded[r].push(id);
      }
    }
  }

  return seeded;
}

/**
 * Uncrosses multi-rank dummy chains that are twisted across 2+ consecutive ranks
 * (invisible to single-rank adjacent swaps) and repositions long-edge dummy lanes
 * toward their endpoint alignment when doing so strictly reduces crossings or
 * compound-box cuts (or reduces edge displacement without adding crossings).
 */
function optimizeDummyChains(
  layers: string[][],
  layered: ProperLayeredGraph,
  meta: HierarchyMeta,
): boolean {
  const chains: { edgeId: string; src: string; tgt: string; dummies: string[] }[] = [];
  for (const [edgeId, chain] of layered.edgeChains.entries()) {
    if (chain.length < 3) continue;
    const dummies: string[] = [];
    for (let i = 1; i < chain.length - 1; i++) {
      if (layered.dummyNodes.has(chain[i])) dummies.push(chain[i]);
    }
    if (dummies.length > 0) {
      chains.push({ edgeId, src: chain[0], tgt: chain[chain.length - 1], dummies });
    }
  }
  if (chains.length === 0 || chains.length > 80) return false;

  // Deterministic order: longest chains first
  chains.sort((a, b) => {
    if (b.dummies.length !== a.dummies.length) return b.dummies.length - a.dummies.length;
    return a.edgeId.localeCompare(b.edgeId);
  });

  const score = (ls: readonly (readonly string[])[]) => ({
    crossings: countTotalCrossings(ls, layered.downAdj),
    cuts: countCompoundCuts(ls, layered, meta),
    disp: computeDisplacementCost(ls, layered.downAdj),
  });

  const isStrictlyBetter = (
    next: { crossings: number; cuts: number; disp: number },
    curr: { crossings: number; cuts: number; disp: number },
  ) => {
    const nextPrimary = next.crossings + next.cuts * 4;
    const currPrimary = curr.crossings + curr.cuts * 4;
    if (nextPrimary !== currPrimary) return nextPrimary < currPrimary;
    if (next.cuts !== curr.cuts) return next.cuts < curr.cuts;
    if (next.crossings !== curr.crossings) return next.crossings < curr.crossings;
    return next.disp + 1e-9 < curr.disp;
  };

  let curScore = score(layers);
  let improvedAny = false;

  // Pass 1: Swap pairs of dummy chains that are adjacent on >= 2 consecutive shared ranks
  for (let pass = 0; pass < 2; pass++) {
    let improvedPass = false;
    for (let a = 0; a < chains.length; a++) {
      for (let b = a + 1; b < chains.length; b++) {
        const ca = chains[a];
        const cb = chains[b];
        const rankToDummyB = new Map<number, string>();
        for (let k = 0; k < cb.dummies.length; k++) {
          rankToDummyB.set(layered.ranks.get(cb.dummies[k])!, cb.dummies[k]);
        }

        const sharedAdj: { r: number; idxA: number; idxB: number }[] = [];
        for (let k = 0; k < ca.dummies.length; k++) {
          const da = ca.dummies[k];
          const r = layered.ranks.get(da)!;
          const db = rankToDummyB.get(r);
          if (!db) continue;
          if ((layered.nodeParent.get(da) ?? null) !== (layered.nodeParent.get(db) ?? null)) continue;
          const idxA = layers[r].indexOf(da);
          const idxB = layers[r].indexOf(db);
          if (idxA !== -1 && idxB !== -1 && Math.abs(idxA - idxB) === 1) {
            sharedAdj.push({ r, idxA, idxB });
          }
        }
        if (sharedAdj.length < 2) continue;

        // Apply simultaneous swap across all adjacent shared ranks
        for (let k = 0; k < sharedAdj.length; k++) {
          const { r, idxA, idxB } = sharedAdj[k];
          const tmp = layers[r][idxA];
          layers[r][idxA] = layers[r][idxB];
          layers[r][idxB] = tmp;
        }
        const nextScore = score(layers);
        if (isStrictlyBetter(nextScore, curScore)) {
          curScore = nextScore;
          improvedAny = true;
          improvedPass = true;
        } else {
          // Revert
          for (let k = 0; k < sharedAdj.length; k++) {
            const { r, idxA, idxB } = sharedAdj[k];
            const tmp = layers[r][idxA];
            layers[r][idxA] = layers[r][idxB];
            layers[r][idxB] = tmp;
          }
        }
      }
    }
    if (!improvedPass) break;
  }

  // Pass 2: Try aligning each dummy chain simultaneously to its source, target, or midpoint normalized position
  // within each rank's valid compound-parent slice, accepting ONLY moves that strictly reduce crossings or
  // compound-box cuts (avoiding distorted normalized-index jumps from sparse 1- or 2-node ranks).
  const isStrictlyFewerCrossingsOrCuts = (
    next: { crossings: number; cuts: number; disp: number },
    curr: { crossings: number; cuts: number; disp: number },
  ) => {
    const nextPrimary = next.crossings + next.cuts * 4;
    const currPrimary = curr.crossings + curr.cuts * 4;
    if (nextPrimary !== currPrimary) return nextPrimary < currPrimary;
    if (next.cuts !== curr.cuts) return next.cuts < curr.cuts;
    return next.crossings < curr.crossings;
  };

  for (let c = 0; c < chains.length; c++) {
    const { src, tgt, dummies } = chains[c];
    const rSrc = layered.ranks.get(src);
    const rTgt = layered.ranks.get(tgt);
    if (rSrc === undefined || rTgt === undefined) continue;
    const srcIdx = layers[rSrc].indexOf(src);
    const tgtIdx = layers[rTgt].indexOf(tgt);
    if (srcIdx === -1 || tgtIdx === -1) continue;

    const srcNorm = (srcIdx + 0.5) / Math.max(1, layers[rSrc].length);
    const tgtNorm = (tgtIdx + 0.5) / Math.max(1, layers[rTgt].length);
    const candidateNorms = [srcNorm, tgtNorm, (srcNorm + tgtNorm) / 2];

    for (let nIdx = 0; nIdx < candidateNorms.length; nIdx++) {
      const targetNorm = candidateNorms[nIdx];
      const saved: { r: number; prev: string[] }[] = [];
      let changed = false;

      for (let k = 0; k < dummies.length; k++) {
        const d = dummies[k];
        const r = layered.ranks.get(d)!;
        const parent = layered.nodeParent.get(d) ?? null;
        const layer = layers[r];
        const curIdx = layer.indexOf(d);
        if (curIdx === -1) continue;

        // Find valid insertion indices inside `parent`'s contiguous span (never splitting a child compound)
        const tree = buildLayerTree(layer, meta);
        let targetContainer: LayerTreeNode | null = null;
        const stack: LayerTreeNode[] = [tree];
        while (stack.length > 0) {
          const node = stack.pop()!;
          if (parent === null && node === tree) {
            targetContainer = node;
            break;
          }
          if (node.id === parent) {
            targetContainer = node;
            break;
          }
          for (let i = 0; i < node.children.length; i++) stack.push(node.children[i]);
        }
        if (!targetContainer || targetContainer.children.length <= 1) continue;
        const ch = targetContainer.children;
        const curPosInParent = ch.findIndex((x) => x.id === d);
        if (curPosInParent === -1) continue;

        const desiredSlot = Math.max(
          0,
          Math.min(ch.length - 1, Math.round(targetNorm * (ch.length - 1))),
        );
        if (desiredSlot === curPosInParent) continue;

        const [removed] = ch.splice(curPosInParent, 1);
        ch.splice(desiredSlot, 0, removed);
        const nextLayer = flattenLayerTree(tree);
        saved.push({ r, prev: layer });
        layers[r] = nextLayer;
        changed = true;
      }

      if (!changed) continue;
      const nextScore = score(layers);
      if (isStrictlyFewerCrossingsOrCuts(nextScore, curScore)) {
        curScore = nextScore;
        improvedAny = true;
        break;
      } else {
        for (let s = 0; s < saved.length; s++) {
          layers[saved[s].r] = saved[s].prev;
        }
      }
    }
  }

  return improvedAny;
}

/**
 * Stage 4: Hierarchical crossing minimization using alternating barycenter / median sweeps
 * and adjacent-sibling transposition, keeping the best result by Barth–Jünger–Mutzel crossing count.
 *
 * Guarantees:
 * - Every expanded compound's children (and `LCA`-owned dummy nodes) stay strictly contiguous on every rank.
 * - Multi-rank sibling compounds maintain a consistent left-to-right order across all shared ranks.
 * - Completely deterministic and bounded in complexity for very large graphs (20k–100k nodes).
 *
 * @internal
 */
export function minimizeCrossings(
  layered: ProperLayeredGraph,
): CrossingMinimizationResult {
  const rankCount = layered.rankCount;
  if (rankCount === 0) {
    return {
      orderedLayers: [],
      realLayers: new Map(),
      totalCrossings: 0,
      multiRankSiblingOrder: new Map(),
    };
  }

  const meta = buildHierarchyMeta(layered);
  const initialMultiRankOrder = buildInitialMultiRankOrder(layered, meta);

  let totalVertices = 0;
  let maxLayerWidth = 0;
  for (let r = 0; r < rankCount; r++) {
    const len = layered.layers[r].length;
    totalVertices += len;
    if (len > maxLayerWidth) maxLayerWidth = len;
  }

  const isLargeGraph = totalVertices > 2000 || maxLayerWidth > 400;
  const maxSweeps = isLargeGraph ? 4 : 12;
  const transposePasses = isLargeGraph ? 0 : 6;

  // Try deterministic component-clustered, DFS-grouped, and ID-ordered seeds with both sweep
  // directions and barycenter/median weighting, keeping the strictly best ordering.
  type SeedMode =
    | "sorted"
    | "reversed"
    | "dfs-bottom"
    | "dfs-bottom-rev"
    | "dfs-top"
    | "dfs-top-rev"
    | "comp-bottom"
    | "comp-bottom-rev"
    | "comp-top"
    | "comp-top-rev";
  const schedules: readonly { startBottomUp: boolean; useMedian: boolean; seed: SeedMode }[] = isLargeGraph
    ? [{ startBottomUp: true, useMedian: false, seed: "sorted" }]
    : [
        { startBottomUp: true, useMedian: false, seed: "dfs-bottom" },
        { startBottomUp: true, useMedian: false, seed: "dfs-bottom-rev" },
        { startBottomUp: false, useMedian: false, seed: "dfs-top" },
        { startBottomUp: false, useMedian: false, seed: "dfs-top-rev" },
        { startBottomUp: true, useMedian: false, seed: "sorted" },
        { startBottomUp: false, useMedian: false, seed: "sorted" },
        { startBottomUp: true, useMedian: true, seed: "dfs-bottom" },
        { startBottomUp: true, useMedian: false, seed: "reversed" },
        { startBottomUp: true, useMedian: false, seed: "comp-bottom" },
        { startBottomUp: true, useMedian: false, seed: "comp-bottom-rev" },
        { startBottomUp: false, useMedian: false, seed: "comp-top" },
        { startBottomUp: false, useMedian: false, seed: "comp-top-rev" },
      ];

  let bestLayers = enforceInitialContiguity(layered.layers, meta, initialMultiRankOrder);
  let bestCrossings = countTotalCrossings(bestLayers, layered.downAdj);
  let bestCompoundCuts = isLargeGraph ? 0 : countCompoundCuts(bestLayers, layered, meta);
  let bestDisplacement = isLargeGraph ? 0 : computeDisplacementCost(bestLayers, layered.downAdj);
  let bestMultiRankOrder = new Map(initialMultiRankOrder);

  const isBetter = (crossings: number, compoundCuts: number, displacement: number): boolean => {
    const nextPrimary = crossings + compoundCuts * 4;
    const bestPrimary = bestCrossings + bestCompoundCuts * 4;
    if (nextPrimary !== bestPrimary) return nextPrimary < bestPrimary;
    if (compoundCuts !== bestCompoundCuts) return compoundCuts < bestCompoundCuts;
    if (crossings !== bestCrossings) return crossings < bestCrossings;
    if (!isLargeGraph && displacement + 1e-9 < bestDisplacement) {
      return true;
    }
    return false;
  };

  for (let sIdx = 0; sIdx < schedules.length; sIdx++) {
    const { startBottomUp, useMedian, seed } = schedules[sIdx];
    const multiRankOrder = new Map(initialMultiRankOrder);
    let seedLayers: readonly (readonly string[])[];
    if (seed === "comp-bottom") {
      seedLayers = buildComponentSeedLayers(layered, true, false);
    } else if (seed === "comp-bottom-rev") {
      seedLayers = buildComponentSeedLayers(layered, true, true);
    } else if (seed === "comp-top") {
      seedLayers = buildComponentSeedLayers(layered, false, false);
    } else if (seed === "comp-top-rev") {
      seedLayers = buildComponentSeedLayers(layered, false, true);
    } else if (seed === "dfs-bottom") {
      seedLayers = buildDfsSeedLayers(layered, true, false);
    } else if (seed === "dfs-bottom-rev") {
      seedLayers = buildDfsSeedLayers(layered, true, true);
    } else if (seed === "dfs-top") {
      seedLayers = buildDfsSeedLayers(layered, false, false);
    } else if (seed === "dfs-top-rev") {
      seedLayers = buildDfsSeedLayers(layered, false, true);
    } else if (seed === "reversed") {
      seedLayers = layered.layers.map((l) => [...l].reverse());
    } else {
      seedLayers = layered.layers;
    }
    const current = enforceInitialContiguity(seedLayers, meta, multiRankOrder);

    let stagnantSweeps = 0;
    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      const bottomUp = startBottomUp ? sweep % 2 === 0 : sweep % 2 === 1;

      if (bottomUp) {
        for (let r = rankCount - 2; r >= 0; r--) {
          current[r] = orderLayerByBarycenter(
            current[r],
            current[r + 1],
            layered.downAdj,
            meta,
            multiRankOrder,
            useMedian,
          );
        }
      } else {
        for (let r = 1; r < rankCount; r++) {
          current[r] = orderLayerByBarycenter(
            current[r],
            current[r - 1],
            layered.upAdj,
            meta,
            multiRankOrder,
            useMedian,
          );
        }
      }

      if (transposePasses > 0) {
        const allowEqual = sweep % 2 === 0;
        if (bottomUp) {
          for (let r = rankCount - 1; r >= 0; r--) {
            transposeLayer(current, r, layered.downAdj, meta, transposePasses, allowEqual);
          }
        } else {
          for (let r = 0; r < rankCount; r++) {
            transposeLayer(current, r, layered.downAdj, meta, transposePasses, allowEqual);
          }
        }
        if (meta.multiRankCompounds.size >= 2) {
          transposeMultiRankCompounds(current, layered, meta, multiRankOrder);
        }
      }

      const crossings = countTotalCrossings(current, layered.downAdj);
      const compoundCuts = isLargeGraph ? 0 : countCompoundCuts(current, layered, meta);
      const displacement = isLargeGraph ? 0 : computeDisplacementCost(current, layered.downAdj);

      if (isBetter(crossings, compoundCuts, displacement)) {
        bestLayers = current.map((layer) => [...layer]);
        bestCrossings = crossings;
        bestCompoundCuts = compoundCuts;
        bestDisplacement = displacement;
        bestMultiRankOrder = new Map(multiRankOrder);
        stagnantSweeps = 0;
      } else {
        stagnantSweeps++;
      }

      if (bestCrossings === 0 && bestCompoundCuts === 0 && stagnantSweeps >= 2) break;
      if (stagnantSweeps >= 4) break;
    }

    // Post-sweep multi-rank dummy-chain optimization (once per schedule, bounded for large graphs)
    if (
      transposePasses > 0 &&
      totalVertices <= 500 &&
      (countTotalCrossings(current, layered.downAdj) > 0 ||
        countCompoundCuts(current, layered, meta) > 0)
    ) {
      if (optimizeDummyChains(current, layered, meta)) {
        const crossings = countTotalCrossings(current, layered.downAdj);
        const compoundCuts = countCompoundCuts(current, layered, meta);
        const displacement = computeDisplacementCost(current, layered.downAdj);
        if (isBetter(crossings, compoundCuts, displacement)) {
          bestLayers = current.map((layer) => [...layer]);
          bestCrossings = crossings;
          bestCompoundCuts = compoundCuts;
          bestDisplacement = displacement;
          bestMultiRankOrder = new Map(multiRankOrder);
        }
      }
    }
  }

  // Extract ordered real-only layers map (preserving relative order of real nodes)
  const realLayers = new Map<number, readonly string[]>();
  for (let r = 0; r < rankCount; r++) {
    const reals: string[] = [];
    const layer = bestLayers[r];
    for (let i = 0; i < layer.length; i++) {
      if (!layered.dummyNodes.has(layer[i])) {
        reals.push(layer[i]);
      }
    }
    if (reals.length > 0) {
      realLayers.set(r, reals);
    }
  }

  // Group multi-rank sibling order per parent container for downstream Stage 5 envelope separation
  const multiRankSiblingOrder = new Map<string | null, readonly string[]>();
  const grouped = new Map<string | null, string[]>();
  for (const id of meta.multiRankCompounds) {
    const p = layered.nodeParent.get(id) ?? null;
    const list = grouped.get(p) ?? [];
    list.push(id);
    grouped.set(p, list);
  }
  for (const [p, list] of grouped.entries()) {
    list.sort((a, b) => (bestMultiRankOrder.get(a) ?? 0) - (bestMultiRankOrder.get(b) ?? 0));
    multiRankSiblingOrder.set(p, list);
  }

  return {
    orderedLayers: bestLayers,
    realLayers,
    totalCrossings: bestCrossings,
    multiRankSiblingOrder,
  };
}
