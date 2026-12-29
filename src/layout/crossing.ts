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
  const root: LayerTreeNode = { id: "\0ROOT", isLeaf: false, children: [], weight: 0 };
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
        existing = { id, isLeaf, children: [], weight: 0 };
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
 * - Single-rank children (leaves, dummies, and 1-rank compounds) sort freely by `weight`.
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
    if (a.weight !== b.weight) return a.weight - b.weight;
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
    if (rw < fw || (rw === fw && free[ri].id.localeCompare(fixed[fi].id) < 0)) {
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

  // Try deterministic DFS-grouped and ID-ordered seeds with both sweep directions and
  // barycenter/median weighting, keeping the strictly best ordering.
  type SeedMode = "sorted" | "reversed" | "dfs-bottom" | "dfs-bottom-rev" | "dfs-top" | "dfs-top-rev";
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
      ];

  let bestLayers = enforceInitialContiguity(layered.layers, meta, initialMultiRankOrder);
  let bestCrossings = countTotalCrossings(bestLayers, layered.downAdj);
  let bestDisplacement = isLargeGraph ? 0 : computeDisplacementCost(bestLayers, layered.downAdj);
  let bestMultiRankOrder = new Map(initialMultiRankOrder);

  const isBetter = (crossings: number, displacement: number): boolean => {
    if (crossings < bestCrossings) return true;
    if (crossings === bestCrossings && !isLargeGraph && displacement + 1e-9 < bestDisplacement) {
      return true;
    }
    return false;
  };

  for (let sIdx = 0; sIdx < schedules.length; sIdx++) {
    const { startBottomUp, useMedian, seed } = schedules[sIdx];
    const multiRankOrder = new Map(initialMultiRankOrder);
    let seedLayers: readonly (readonly string[])[];
    if (seed === "dfs-bottom") {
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
      const displacement = isLargeGraph ? 0 : computeDisplacementCost(current, layered.downAdj);

      if (isBetter(crossings, displacement)) {
        bestLayers = current.map((layer) => [...layer]);
        bestCrossings = crossings;
        bestDisplacement = displacement;
        bestMultiRankOrder = new Map(multiRankOrder);
        stagnantSweeps = 0;
      } else {
        stagnantSweeps++;
      }

      if (bestCrossings === 0 && stagnantSweeps >= 2) break;
      if (stagnantSweeps >= 4) break;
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
