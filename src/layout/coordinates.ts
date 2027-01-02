/**
 * Internal Stage 5: Brandes–Köpf (2002) horizontal coordinate assignment with variable node
 * widths, narrow dummy lanes, compound padding/headers, and strict non-nested box disjointness.
 */

import type { Point, Size } from "../layout";
import type { CrossingMinimizationResult, ProperLayeredGraph } from "./crossing";

/** Padding (px) added around children on all four sides of an expanded compound node. */
export const COMPOUND_PAD = 40;

/** Header height (px) reserved at the top of an expanded compound node. */
export const COMPOUND_HEADER = 40;

/** Left padding (px) inside `.pgv-compound-node-header` before the title text. */
export const COMPOUND_HEADER_TITLE_LEFT_PAD = 16;

/** Conservative average character width (px) for 13px semibold compound header titles. */
export const COMPOUND_HEADER_CHAR_WIDTH = 8.5;

/** Breathing margin (px) reserved to the right of a compound header title. */
export const COMPOUND_HEADER_TITLE_MARGIN = 12;

/** Right-side width (px) reserved for the compound header collapse toggle button and padding. */
export const COMPOUND_HEADER_TOGGLE_CLEAR = 56;

/**
 * Estimates the horizontal width (px) reserved on the left side of a compound node header
 * so routed edges never cross over the header title text.
 *
 * @internal
 */
export function estimateCompoundHeaderTitleWidth(title: string): number {
  return (
    COMPOUND_HEADER_TITLE_LEFT_PAD +
    Math.ceil(title.length * COMPOUND_HEADER_CHAR_WIDTH) +
    COMPOUND_HEADER_TITLE_MARGIN
  );
}

/** Horizontal width (px) allocated to a virtual dummy-node lane. */
export const DUMMY_NODE_WIDTH = 16;

/** Minimum horizontal clearance (px) between adjacent dummy lanes or between a dummy lane and a node/border. */
export const DUMMY_LANE_GAP = 20;

/**
 * Input configuration for Stage 5 coordinate assignment.
 * @internal
 */
export interface CoordinateOptions {
  readonly nodeWidth: number;
  readonly nodeHeight: number;
  readonly layerSpacing: number;
  readonly nodeSpacing: number;
  readonly margin: number;
}

/**
 * Output of Stage 5 coordinate assignment.
 * @internal
 */
export interface CoordinateAssignmentResult {
  /** Final absolute top-left positions for all visible real nodes and expanded compound containers. */
  readonly positions: Map<string, Point>;
  /** Final sizes for all visible real nodes and expanded compound containers. */
  readonly nodeSizes: Map<string, Size>;
  /** Final absolute center positions for all virtual dummy nodes (used by Stages 6–7). */
  readonly dummyPositions: ReadonlyMap<string, Point>;
  /** Y coordinates of each rank's top edge (after global margin shift). */
  readonly rankTopY: readonly number[];
  /** Bottom Y coordinate of each rank's tallest real node (after global margin shift). */
  readonly rankBottomY: readonly number[];
  /** Full hierarchy metadata for all graph nodes (including hidden descendants). */
  readonly hierarchy?: ReadonlyMap<string, { parent: string | null; children: string[] }>;
  /** Total layout width including margins. */
  readonly width: number;
  /** Total layout height including margins. */
  readonly height: number;
}

/**
 * Counts how many ancestors strictly between `id` and `stopAncestor` exist in `nodeParent`.
 */
function countAncestorsTo(
  id: string,
  stopAncestor: string | null,
  nodeParent: ReadonlyMap<string, string | null>,
): number {
  let count = 0;
  let curr = nodeParent.get(id) ?? null;
  const visited = new Set<string>();
  while (curr !== null && curr !== stopAncestor && !visited.has(curr)) {
    visited.add(curr);
    count++;
    curr = nodeParent.get(curr) ?? null;
  }
  return count;
}

function lowestCommonAncestor(
  u: string,
  v: string,
  nodeParent: ReadonlyMap<string, string | null>,
): string | null {
  const ancU = new Set<string>();
  let curr: string | null = nodeParent.get(u) ?? null;
  while (curr !== null && !ancU.has(curr)) {
    ancU.add(curr);
    curr = nodeParent.get(curr) ?? null;
  }
  let vc: string | null = nodeParent.get(v) ?? null;
  const seen = new Set<string>();
  while (vc !== null && !seen.has(vc)) {
    seen.add(vc);
    if (ancU.has(vc)) return vc;
    vc = nodeParent.get(vc) ?? null;
  }
  return null;
}

/**
 * Computes minimum center-to-center horizontal distance between adjacent items `u` (left)
 * and `v` (right) on the same rank, accounting for actual widths and every compound border
 * closed on `u`'s right and opened on `v`'s left.
 */
function minCenterSeparation(
  u: string,
  v: string,
  widths: ReadonlyMap<string, number>,
  dummyNodes: ReadonlySet<string>,
  nodeParent: ReadonlyMap<string, string | null>,
  nodeSpacing: number,
  compoundSiblingGap: number,
): number {
  const wu = widths.get(u) ?? 0;
  const wv = widths.get(v) ?? 0;
  const lca = lowestCommonAncestor(u, v, nodeParent);
  const closing = countAncestorsTo(u, lca, nodeParent);
  const opening = countAncestorsTo(v, lca, nodeParent);
  const borderPad = (closing + opening) * COMPOUND_PAD;

  const eitherDummy = dummyNodes.has(u) || dummyNodes.has(v);
  if (!eitherDummy && closing + opening === 0) {
    return nodeSpacing;
  }

  const gap = eitherDummy ? DUMMY_LANE_GAP : compoundSiblingGap;
  return wu / 2 + wv / 2 + borderPad + gap;
}

/**
 * Marks type-1 conflicts (non-inner edges crossing inner dummy-to-dummy segments)
 * per Brandes & Köpf (2002) Algorithm 1 so long-edge vertical lanes stay straight.
 */
function markType1Conflicts(
  layers: readonly (readonly string[])[],
  posInLayer: ReadonlyMap<string, number>,
  upAdj: ReadonlyMap<string, readonly string[]>,
  dummyNodes: ReadonlySet<string>,
): Set<string> {
  const conflicts = new Set<string>();
  const h = layers.length;
  for (let r = 1; r <= h - 2; r++) {
    const upper = layers[r];
    const lower = layers[r + 1];
    let k0 = 0;
    let l = 0;

    for (let l1 = 0; l1 < lower.length; l1++) {
      const v = lower[l1];
      let innerUpperIdx = -1;

      if (dummyNodes.has(v)) {
        const preds = upAdj.get(v);
        if (preds) {
          for (let p = 0; p < preds.length; p++) {
            if (dummyNodes.has(preds[p])) {
              innerUpperIdx = posInLayer.get(preds[p]) ?? -1;
              break;
            }
          }
        }
      }

      if (l1 === lower.length - 1 || innerUpperIdx !== -1) {
        const k1 = innerUpperIdx !== -1 ? innerUpperIdx : upper.length - 1;
        while (l <= l1) {
          const vl = lower[l];
          const preds = upAdj.get(vl);
          if (preds) {
            for (let p = 0; p < preds.length; p++) {
              const u = preds[p];
              const k = posInLayer.get(u);
              if (k !== undefined && (k < k0 || k > k1)) {
                // Only mark non-inner segments as type-1 conflicts
                if (!(dummyNodes.has(u) && dummyNodes.has(vl))) {
                  conflicts.add(`${u}\0${vl}`);
                }
              }
            }
          }
          l++;
        }
        k0 = k1;
      }
    }
  }
  return conflicts;
}

/**
 * Iterative Brandes–Köpf vertical alignment + horizontal compaction for one of the 4 quadrants.
 * Returns a map of vertex ID -> horizontal center X coordinate.
 */
function runBrandesKopfPass(
  layers: readonly (readonly string[])[],
  posInLayer: ReadonlyMap<string, number>,
  upAdj: ReadonlyMap<string, readonly string[]>,
  downAdj: ReadonlyMap<string, readonly string[]>,
  type1Conflicts: ReadonlySet<string>,
  widths: ReadonlyMap<string, number>,
  dummyNodes: ReadonlySet<string>,
  nodeParent: ReadonlyMap<string, string | null>,
  baseNodeGap: number,
  compoundSiblingGap: number,
  alignUp: boolean,
  leftToRight: boolean,
): Map<string, number> {
  const rankCount = layers.length;
  const root = new Map<string, string>();
  const align = new Map<string, string>();
  const allNodes: string[] = [];

  for (let r = 0; r < rankCount; r++) {
    const layer = layers[r];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      root.set(id, id);
      align.set(id, id);
      allNodes.push(id);
    }
  }

  // 1. Vertical alignment (Brandes-Köpf Algorithm 2)
  const rStart = alignUp ? 1 : rankCount - 2;
  const rEnd = alignUp ? rankCount : -1;
  const rStep = alignUp ? 1 : -1;

  const neighborBuf: { id: string; pos: number }[] = [];

  for (let r = rStart; r !== rEnd; r += rStep) {
    const layer = layers[r];
    let limit = leftToRight ? -1 : Infinity;

    const iStart = leftToRight ? 0 : layer.length - 1;
    const iEnd = leftToRight ? layer.length : -1;
    const iStep = leftToRight ? 1 : -1;

    for (let i = iStart; i !== iEnd; i += iStep) {
      const v = layer[i];
      const neighbors = alignUp ? upAdj.get(v) : downAdj.get(v);
      if (!neighbors || neighbors.length === 0) continue;

      neighborBuf.length = 0;
      for (let k = 0; k < neighbors.length; k++) {
        const u = neighbors[k];
        const p = posInLayer.get(u);
        if (p !== undefined) neighborBuf.push({ id: u, pos: p });
      }
      if (neighborBuf.length === 0) continue;

      neighborBuf.sort((a, b) => a.pos - b.pos);
      const d = neighborBuf.length;
      const m1 = Math.floor((d - 1) / 2);
      const m2 = Math.ceil((d - 1) / 2);
      const candidates = leftToRight
        ? (m1 === m2 ? [m1] : [m1, m2])
        : (m1 === m2 ? [m2] : [m2, m1]);

      for (let c = 0; c < candidates.length; c++) {
        const u = neighborBuf[candidates[c]].id;
        const uPos = neighborBuf[candidates[c]].pos;
        const conflictKey = alignUp ? `${u}\0${v}` : `${v}\0${u}`;
        if (align.get(v) !== v) break;
        if (type1Conflicts.has(conflictKey)) continue;

        const validOrder = leftToRight ? limit < uPos : limit > uPos;
        if (validOrder) {
          align.set(u, v);
          const rootU = root.get(u)!;
          root.set(v, rootU);
          align.set(v, rootU);
          limit = uPos;
          break;
        }
      }
    }
  }

  // 2. Iterative horizontal compaction over block DAG (zero recursion, stack-safe)
  // Collect unique block roots and build directed constraints predBlock -> currBlock with weight delta.
  const blockRoots: string[] = [];
  const blockMembers = new Map<string, string[]>();
  for (let i = 0; i < allNodes.length; i++) {
    const id = allNodes[i];
    const b = root.get(id)!;
    let members = blockMembers.get(b);
    if (!members) {
      members = [];
      blockMembers.set(b, members);
      blockRoots.push(b);
    }
    members.push(id);
  }

  // Build adjacency for block compaction DAG:
  // If leftToRight: pred = layer[i - 1], constraint x[root(v)] >= x[root(pred)] + delta(pred, v)
  // If !leftToRight: succ = layer[i + 1], mirrored mx[root(v)] >= mx[root(succ)] + delta(v, succ), then x = -mx
  const blockOut = new Map<string, { to: string; dist: number }[]>();
  const blockInDeg = new Map<string, number>();
  for (let i = 0; i < blockRoots.length; i++) {
    blockOut.set(blockRoots[i], []);
    blockInDeg.set(blockRoots[i], 0);
  }

  for (let r = 0; r < rankCount; r++) {
    const layer = layers[r];
    for (let i = 0; i < layer.length - 1; i++) {
      const leftId = layer[i];
      const rightId = layer[i + 1];
      const dist = minCenterSeparation(
        leftId,
        rightId,
        widths,
        dummyNodes,
        nodeParent,
        baseNodeGap,
        compoundSiblingGap,
      );
      const fromBlock = leftToRight ? root.get(leftId)! : root.get(rightId)!;
      const toBlock = leftToRight ? root.get(rightId)! : root.get(leftId)!;
      if (fromBlock !== toBlock) {
        blockOut.get(fromBlock)!.push({ to: toBlock, dist });
        blockInDeg.set(toBlock, blockInDeg.get(toBlock)! + 1);
      }
    }
  }

  // Iterative Kahn longest-path compaction
  const blockCoord = new Map<string, number>();
  const queue: string[] = [];
  for (let i = 0; i < blockRoots.length; i++) {
    const b = blockRoots[i];
    if (blockInDeg.get(b) === 0) {
      blockCoord.set(b, 0);
      queue.push(b);
    }
  }

  for (let q = 0; q < queue.length; q++) {
    const u = queue[q];
    const ux = blockCoord.get(u)!;
    const edges = blockOut.get(u)!;
    for (let k = 0; k < edges.length; k++) {
      const { to, dist } = edges[k];
      const cand = ux + dist;
      const prev = blockCoord.get(to);
      if (prev === undefined || cand > prev) {
        blockCoord.set(to, cand);
      }
      const nextIn = blockInDeg.get(to)! - 1;
      blockInDeg.set(to, nextIn);
      if (nextIn === 0) {
        queue.push(to);
      }
    }
  }

  // Pull unconstrained root blocks (indegree 0) rightwards toward their immediate right successor
  // to avoid stranding isolated/root chains far on the margin (classic BK sink-class compaction).
  for (let q = queue.length - 1; q >= 0; q--) {
    const u = queue[q];
    if (blockInDeg.get(u) !== 0) continue; // only refine once visited
    const edges = blockOut.get(u)!;
    if (edges.length > 0) {
      let minUpper = Infinity;
      for (let k = 0; k < edges.length; k++) {
        const { to, dist } = edges[k];
        const bound = (blockCoord.get(to) ?? 0) - dist;
        if (bound < minUpper) minUpper = bound;
      }
      if (Number.isFinite(minUpper) && minUpper > (blockCoord.get(u) ?? 0)) {
        blockCoord.set(u, minUpper);
      }
    }
  }

  const result = new Map<string, number>();
  for (let i = 0; i < allNodes.length; i++) {
    const id = allNodes[i];
    const val = blockCoord.get(root.get(id)!) ?? 0;
    result.set(id, leftToRight ? val : -val);
  }
  return result;
}

/**
 * Enforces monotonic left-to-right minimum separation on every rank after combining BK passes.
 */
function enforceRankSeparations(
  layers: readonly (readonly string[])[],
  centerX: Map<string, number>,
  widths: ReadonlyMap<string, number>,
  dummyNodes: ReadonlySet<string>,
  nodeParent: ReadonlyMap<string, string | null>,
  baseNodeGap: number,
  compoundSiblingGap: number,
): void {
  for (let r = 0; r < layers.length; r++) {
    const layer = layers[r];
    for (let i = 1; i < layer.length; i++) {
      const u = layer[i - 1];
      const v = layer[i];
      const minDist = minCenterSeparation(
        u,
        v,
        widths,
        dummyNodes,
        nodeParent,
        baseNodeGap,
        compoundSiblingGap,
      );
      const required = centerX.get(u)! + minDist;
      if (centerX.get(v)! < required) {
        centerX.set(v, required);
      }
    }
  }
}

/**
 * Enforces strict horizontal separation between every pair of rank-overlapping sibling
 * subtrees (compounds, leaves, dummies) under every container `L`, bottom-up, so no two
 * non-nested boxes can ever overlap horizontally across ranks.
 */
function enforceCompoundEnvelopeSeparation(
  layers: readonly (readonly string[])[],
  centerX: Map<string, number>,
  widths: ReadonlyMap<string, number>,
  dummyNodes: ReadonlySet<string>,
  nodeParent: ReadonlyMap<string, string | null>,
  multiRankSiblingOrder: ReadonlyMap<string | null, readonly string[]>,
  baseNodeGap: number,
  compoundSiblingGap: number,
): void {
  // Build active containment children map & rank spans over all visible items in `layers`
  const childrenOf = new Map<string | null, Set<string>>();
  const minRank = new Map<string, number>();
  const maxRank = new Map<string, number>();
  const leafDescendants = new Map<string, string[]>();
  const firstPosOnRank = new Map<string, Map<number, number>>();

  const addChild = (parent: string | null, child: string) => {
    let set = childrenOf.get(parent);
    if (!set) {
      set = new Set();
      childrenOf.set(parent, set);
    }
    set.add(child);
  };

  for (let r = 0; r < layers.length; r++) {
    const layer = layers[r];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      const chain: string[] = [];
      const seen = new Set<string>();
      let curr: string | null = id;
      while (curr !== null && !seen.has(curr)) {
        seen.add(curr);
        chain.push(curr);
        const p: string | null = nodeParent.get(curr) ?? null;
        addChild(p, curr);
        curr = p;
      }

      for (let c = 0; c < chain.length; c++) {
        const anc = chain[c];
        const mn = minRank.get(anc);
        const mx = maxRank.get(anc);
        if (mn === undefined || r < mn) minRank.set(anc, r);
        if (mx === undefined || r > mx) maxRank.set(anc, r);

        let desc = leafDescendants.get(anc);
        if (!desc) {
          desc = [];
          leafDescendants.set(anc, desc);
        }
        desc.push(id);

        let posMap = firstPosOnRank.get(anc);
        if (!posMap) {
          posMap = new Map();
          firstPosOnRank.set(anc, posMap);
        }
        if (!posMap.has(r)) posMap.set(r, i);
      }
    }
  }

  // Post-order traversal of active containers (deepest first, ending at `null`)
  const containers: (string | null)[] = [];
  const stack: (string | null)[] = [null];
  const visited = new Set<string | null>();
  while (stack.length > 0) {
    const p = stack.pop()!;
    if (visited.has(p)) continue;
    visited.add(p);
    containers.push(p);
    const ch = childrenOf.get(p);
    if (ch) {
      for (const c of ch) {
        if (childrenOf.has(c)) stack.push(c);
      }
    }
  }
  containers.reverse();

  const isExpanded = (id: string) => childrenOf.has(id);

  const getHorizontalBounds = (id: string): { left: number; right: number } => {
    const leaves = leafDescendants.get(id)!;
    let minL = Infinity;
    let maxR = -Infinity;
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i];
      const cx = centerX.get(leaf)!;
      const hw = (widths.get(leaf) ?? 0) / 2;
      const nestingToId = countAncestorsTo(leaf, id, nodeParent);
      const extraPad = (isExpanded(id) ? nestingToId + 1 : 0) * COMPOUND_PAD;
      const l = cx - hw - extraPad;
      const r = cx + hw + extraPad;
      if (l < minL) minL = l;
      if (r > maxR) maxR = r;
    }
    return { left: minL, right: maxR };
  };

  for (let cIdx = 0; cIdx < containers.length; cIdx++) {
    const parent = containers[cIdx];
    const siblingSet = childrenOf.get(parent);
    if (!siblingSet || siblingSet.size < 2) continue;

    const siblings = Array.from(siblingSet);
    // Only need multi-rank envelope pass if at least one sibling spans > 1 rank
    let hasMultiRank = false;
    for (let i = 0; i < siblings.length; i++) {
      if ((maxRank.get(siblings[i]) ?? 0) > (minRank.get(siblings[i]) ?? 0)) {
        hasMultiRank = true;
        break;
      }
    }
    if (!hasMultiRank) continue;

    const lockedOrder = multiRankSiblingOrder.get(parent) ?? [];
    const lockedIdx = new Map<string, number>();
    for (let i = 0; i < lockedOrder.length; i++) lockedIdx.set(lockedOrder[i], i);

    // Determine consistent left-to-right order between every pair of rank-overlapping siblings
    const out = new Map<string, { to: string; gap: number }[]>();
    const inDeg = new Map<string, number>();
    for (let i = 0; i < siblings.length; i++) {
      out.set(siblings[i], []);
      inDeg.set(siblings[i], 0);
    }

    for (let i = 0; i < siblings.length; i++) {
      for (let j = i + 1; j < siblings.length; j++) {
        const a = siblings[i];
        const b = siblings[j];
        const aMin = minRank.get(a)!;
        const aMax = maxRank.get(a)!;
        const bMin = minRank.get(b)!;
        const bMax = maxRank.get(b)!;
        if (aMax < bMin || bMax < aMin) continue; // disjoint rank spans -> separated vertically

        // Decide left/right order on shared rank(s)
        let aBeforeB: boolean | null = null;
        const posA = firstPosOnRank.get(a)!;
        const posB = firstPosOnRank.get(b)!;
        const rLo = Math.max(aMin, bMin);
        const rHi = Math.min(aMax, bMax);
        for (let r = rLo; r <= rHi; r++) {
          const pa = posA.get(r);
          const pb = posB.get(r);
          if (pa !== undefined && pb !== undefined) {
            aBeforeB = pa < pb;
            break;
          }
        }
        if (aBeforeB === null) {
          const la = lockedIdx.get(a);
          const lb = lockedIdx.get(b);
          if (la !== undefined && lb !== undefined) {
            aBeforeB = la < lb;
          } else {
            const ba = getHorizontalBounds(a);
            const bb = getHorizontalBounds(b);
            aBeforeB = (ba.left + ba.right) <= (bb.left + bb.right);
          }
        }

        const eitherDummy = dummyNodes.has(a) || dummyNodes.has(b);
        const eitherCompound = isExpanded(a) || isExpanded(b);
        const gap = eitherDummy ? DUMMY_LANE_GAP : eitherCompound ? compoundSiblingGap : baseNodeGap;

        const leftId = aBeforeB ? a : b;
        const rightId = aBeforeB ? b : a;
        out.get(leftId)!.push({ to: rightId, gap });
        inDeg.set(rightId, inDeg.get(rightId)! + 1);
      }
    }

    // Topological relaxation of sibling subtrees left-to-right
    const q: string[] = [];
    for (let i = 0; i < siblings.length; i++) {
      if (inDeg.get(siblings[i]) === 0) q.push(siblings[i]);
    }
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      const uBounds = getHorizontalBounds(u);
      const edges = out.get(u)!;
      for (let k = 0; k < edges.length; k++) {
        const { to: v, gap } = edges[k];
        const vBounds = getHorizontalBounds(v);
        const overlap = uBounds.right + gap - vBounds.left;
        if (overlap > 0) {
          const vLeaves = leafDescendants.get(v)!;
          for (let li = 0; li < vLeaves.length; li++) {
            const leaf = vLeaves[li];
            centerX.set(leaf, centerX.get(leaf)! + overlap);
          }
        }
        const rem = inDeg.get(v)! - 1;
        inDeg.set(v, rem);
        if (rem === 0) q.push(v);
      }
    }
  }

  enforceRankSeparations(
    layers,
    centerX,
    widths,
    dummyNodes,
    nodeParent,
    baseNodeGap,
    compoundSiblingGap,
  );
}

/**
 * Straightens multi-rank dummy chains into vertical lanes without changing layer order
 * or violating minimum node/dummy/compound-border separations.
 */
function straightenDummyChains(
  layers: readonly (readonly string[])[],
  posInLayer: ReadonlyMap<string, number>,
  edgeChains: ReadonlyMap<string, readonly string[]>,
  ranks: ReadonlyMap<string, number>,
  dummyNodes: ReadonlySet<string>,
  centerX: Map<string, number>,
  widths: ReadonlyMap<string, number>,
  nodeParent: ReadonlyMap<string, string | null>,
  baseNodeGap: number,
  compoundSiblingGap: number,
): void {
  const chains: { dummies: string[]; src: string; tgt: string }[] = [];
  for (const chain of edgeChains.values()) {
    if (chain.length < 3) continue;
    const dummies: string[] = [];
    for (let i = 1; i < chain.length - 1; i++) {
      if (dummyNodes.has(chain[i]) && centerX.has(chain[i]) && ranks.has(chain[i])) {
        dummies.push(chain[i]);
      }
    }
    if (dummies.length > 0) {
      chains.push({ dummies, src: chain[0], tgt: chain[chain.length - 1] });
    }
  }
  if (chains.length === 0) return;

  // Deterministic order: longer chains first, then by first dummy ID
  chains.sort((a, b) => {
    if (b.dummies.length !== a.dummies.length) return b.dummies.length - a.dummies.length;
    return a.dummies[0].localeCompare(b.dummies[0]);
  });

  const getSlotBounds = (id: string): { lo: number; hi: number } => {
    const r = ranks.get(id)!;
    const idx = posInLayer.get(id)!;
    const layer = layers[r];
    let lo = -Infinity;
    let hi = Infinity;
    if (idx > 0) {
      const left = layer[idx - 1];
      lo =
        centerX.get(left)! +
        minCenterSeparation(left, id, widths, dummyNodes, nodeParent, baseNodeGap, compoundSiblingGap);
    }
    if (idx < layer.length - 1) {
      const right = layer[idx + 1];
      hi =
        centerX.get(right)! -
        minCenterSeparation(id, right, widths, dummyNodes, nodeParent, baseNodeGap, compoundSiblingGap);
    }
    return { lo, hi };
  };

  for (let pass = 0; pass < 3; pass++) {
    for (let c = 0; c < chains.length; c++) {
      const { dummies, src, tgt } = chains[c];
      const srcX = centerX.get(src);
      const tgtX = centerX.get(tgt);
      const idealX =
        srcX !== undefined && tgtX !== undefined
          ? (srcX + tgtX) / 2
          : srcX ?? tgtX ?? centerX.get(dummies[0])!;

      // Compute the intersection of all dummy slots along this chain.
      let corridorLo = -Infinity;
      let corridorHi = Infinity;
      for (let i = 0; i < dummies.length; i++) {
        const { lo, hi } = getSlotBounds(dummies[i]);
        if (lo > corridorLo) corridorLo = lo;
        if (hi < corridorHi) corridorHi = hi;
      }

      if (corridorLo <= corridorHi) {
        let target: number;
        const srcFits = srcX !== undefined && srcX >= corridorLo - 1e-6 && srcX <= corridorHi + 1e-6;
        const tgtFits = tgtX !== undefined && tgtX >= corridorLo - 1e-6 && tgtX <= corridorHi + 1e-6;
        if (srcFits && tgtFits) {
          let meanDummyX = 0;
          for (let i = 0; i < dummies.length; i++) meanDummyX += centerX.get(dummies[i])!;
          meanDummyX /= dummies.length;
          target = Math.abs(srcX! - meanDummyX) <= Math.abs(tgtX! - meanDummyX) ? srcX! : tgtX!;
        } else if (srcFits) {
          target = srcX!;
        } else if (tgtFits) {
          target = tgtX!;
        } else {
          target = Math.max(corridorLo, Math.min(corridorHi, idealX));
        }
        if (Number.isFinite(target)) {
          for (let i = 0; i < dummies.length; i++) {
            centerX.set(dummies[i], target);
          }
        }
      }
    }
  }
}

/**
 * Compacts excess horizontal whitespace between sibling real nodes inside the same
 * non-root compound container without changing layer order or minimum separations.
 */
function compactCompoundChildren(
  layers: readonly (readonly string[])[],
  _posInLayer: ReadonlyMap<string, number>,
  dummyNodes: ReadonlySet<string>,
  nodeParent: ReadonlyMap<string, string | null>,
  centerX: Map<string, number>,
  widths: ReadonlyMap<string, number>,
  baseNodeGap: number,
  compoundSiblingGap: number,
): void {
  // Count how many distinct parents exist; skip compaction on the outermost root container.
  const childCount = new Map<string, number>();
  for (const [, p] of nodeParent.entries()) {
    if (p !== null) childCount.set(p, (childCount.get(p) ?? 0) + 1);
  }

  for (let r = 0; r < layers.length; r++) {
    const layer = layers[r];
    for (let i = 1; i < layer.length; i++) {
      const left = layer[i - 1];
      const right = layer[i];
      if (dummyNodes.has(left) || dummyNodes.has(right)) continue;
      const pLeft = nodeParent.get(left) ?? null;
      const pRight = nodeParent.get(right) ?? null;
      if (pLeft === null || pLeft !== pRight) continue;
      // Only tighten inside nested (non-root) compound containers
      const grandParent = nodeParent.get(pLeft) ?? null;
      if (grandParent === null && (childCount.get(pLeft) ?? 0) > 6) continue;

      const minDist = minCenterSeparation(
        left,
        right,
        widths,
        dummyNodes,
        nodeParent,
        baseNodeGap,
        compoundSiblingGap,
      );
      const currentDist = centerX.get(right)! - centerX.get(left)!;
      if (currentDist > minDist + 1) {
        centerX.set(right, centerX.get(left)! + minDist);
      }
    }
  }
}

/**
 * Stage 5: Assigns 2D coordinates for all visible real nodes, dummy nodes, and expanded
 * compound containers using Brandes–Köpf horizontal alignment + compound padding/header
 * reservation + strict disjoint-ancestry non-overlap enforcement.
 *
 * @internal
 */
export function assignCoordinates(
  layered: ProperLayeredGraph,
  crossing: CrossingMinimizationResult,
  realNodeHeights: ReadonlyMap<string, number>,
  fullHierarchy: ReadonlyMap<string, { parent: string | null; children: string[] }> | undefined,
  collapsedNodes: ReadonlySet<string>,
  options: CoordinateOptions,
  extraChannelHeights?: readonly number[],
): CoordinateAssignmentResult {
  const layers = crossing.orderedLayers;
  const rankCount = layers.length;

  // Handle empty graph cleanly
  if (rankCount === 0) {
    return {
      positions: new Map(),
      nodeSizes: new Map(),
      dummyPositions: new Map(),
      rankTopY: [],
      rankBottomY: [],
      hierarchy: fullHierarchy,
      width: options.nodeWidth + options.margin * 2,
      height: options.nodeHeight + options.margin * 2,
    };
  }

  // 1. Node widths and per-layer index lookup
  const widths = new Map<string, number>();
  const posInLayer = new Map<string, number>();
  let totalVertices = 0;
  let maxLayerWidth = 0;

  for (let r = 0; r < rankCount; r++) {
    const layer = layers[r];
    totalVertices += layer.length;
    if (layer.length > maxLayerWidth) maxLayerWidth = layer.length;
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      posInLayer.set(id, i);
      widths.set(id, layered.dummyNodes.has(id) ? DUMMY_NODE_WIDTH : options.nodeWidth);
    }
  }

  const baseNodeGap = Math.max(0, options.nodeSpacing - options.nodeWidth);
  const compoundSiblingGap = Math.max(24, Math.round(baseNodeGap * 0.5));

  // 2. Horizontal X coordinate assignment (Brandes-Köpf 4-pass or fast O(N) compaction for huge graphs)
  const centerX = new Map<string, number>();
  const isLargeGraph = totalVertices > 2000 || maxLayerWidth > 500;

  if (isLargeGraph) {
    for (let r = 0; r < rankCount; r++) {
      const layer = layers[r];
      let x = 0;
      for (let i = 0; i < layer.length; i++) {
        const id = layer[i];
        if (i === 0) {
          x = (widths.get(id) ?? 0) / 2;
        } else {
          x += minCenterSeparation(
            layer[i - 1],
            id,
            widths,
            layered.dummyNodes,
            layered.nodeParent,
            options.nodeSpacing,
            compoundSiblingGap,
          );
        }
        centerX.set(id, x);
      }
    }
  } else {
    const type1 = markType1Conflicts(layers, posInLayer, layered.upAdj, layered.dummyNodes);
    const passes = [
      runBrandesKopfPass(layers, posInLayer, layered.upAdj, layered.downAdj, type1, widths, layered.dummyNodes, layered.nodeParent, options.nodeSpacing, compoundSiblingGap, true, true),
      runBrandesKopfPass(layers, posInLayer, layered.upAdj, layered.downAdj, type1, widths, layered.dummyNodes, layered.nodeParent, options.nodeSpacing, compoundSiblingGap, true, false),
      runBrandesKopfPass(layers, posInLayer, layered.upAdj, layered.downAdj, type1, widths, layered.dummyNodes, layered.nodeParent, options.nodeSpacing, compoundSiblingGap, false, true),
      runBrandesKopfPass(layers, posInLayer, layered.upAdj, layered.downAdj, type1, widths, layered.dummyNodes, layered.nodeParent, options.nodeSpacing, compoundSiblingGap, false, false),
    ];

    // Align all 4 passes to the minimum-width pass (Brandes-Köpf Section 4)
    const bounds = passes.map((p) => {
      let mn = Infinity;
      let mx = -Infinity;
      for (const [id, cx] of p.entries()) {
        const hw = (widths.get(id) ?? 0) / 2;
        if (cx - hw < mn) mn = cx - hw;
        if (cx + hw > mx) mx = cx + hw;
      }
      return { min: mn, max: mx, span: mx - mn };
    });

    let minSpanIdx = 0;
    for (let k = 1; k < 4; k++) {
      if (bounds[k].span < bounds[minSpanIdx].span) minSpanIdx = k;
    }
    const refMin = bounds[minSpanIdx].min;
    const refMax = bounds[minSpanIdx].max;

    const offsets = [
      refMin - bounds[0].min, // UL: left-aligned
      refMax - bounds[1].max, // UR: right-aligned
      refMin - bounds[2].min, // LL: left-aligned
      refMax - bounds[3].max, // LR: right-aligned
    ];

    const vals = [0, 0, 0, 0];
    for (let r = 0; r < rankCount; r++) {
      const layer = layers[r];
      for (let i = 0; i < layer.length; i++) {
        const id = layer[i];
        vals[0] = passes[0].get(id)! + offsets[0];
        vals[1] = passes[1].get(id)! + offsets[1];
        vals[2] = passes[2].get(id)! + offsets[2];
        vals[3] = passes[3].get(id)! + offsets[3];
        vals.sort((a, b) => a - b);
        centerX.set(id, (vals[1] + vals[2]) / 2);
      }
    }

    enforceRankSeparations(
      layers,
      centerX,
      widths,
      layered.dummyNodes,
      layered.nodeParent,
      options.nodeSpacing,
      compoundSiblingGap,
    );

    enforceCompoundEnvelopeSeparation(
      layers,
      centerX,
      widths,
      layered.dummyNodes,
      layered.nodeParent,
      crossing.multiRankSiblingOrder,
      options.nodeSpacing,
      compoundSiblingGap,
    );

    straightenDummyChains(
      layers,
      posInLayer,
      layered.edgeChains,
      layered.ranks,
      layered.dummyNodes,
      centerX,
      widths,
      layered.nodeParent,
      options.nodeSpacing,
      compoundSiblingGap,
    );

    compactCompoundChildren(
      layers,
      posInLayer,
      layered.dummyNodes,
      layered.nodeParent,
      centerX,
      widths,
      options.nodeSpacing,
      compoundSiblingGap,
    );
  }

  // 3. Compound-aware vertical rank Y spacing
  // Compute [minRank, maxRank] for every expanded compound container (based on visible real nodes)
  const containerMinRank = new Map<string, number>();
  const containerMaxRank = new Map<string, number>();
  for (let r = 0; r < rankCount; r++) {
    const layer = layers[r];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      if (layered.dummyNodes.has(id)) continue;
      let curr = layered.nodeParent.get(id) ?? null;
      const seen = new Set<string>();
      while (curr !== null && !seen.has(curr)) {
        seen.add(curr);
        const mn = containerMinRank.get(curr);
        const mx = containerMaxRank.get(curr);
        if (mn === undefined || r < mn) containerMinRank.set(curr, r);
        if (mx === undefined || r > mx) containerMaxRank.set(curr, r);
        curr = layered.nodeParent.get(curr) ?? null;
      }
    }
  }

  const baseLayerGap = options.layerSpacing - options.nodeHeight;
  const rankTopY: number[] = new Array(rankCount);
  const rankBottomY: number[] = new Array(rankCount);
  let currentY = options.margin;

  for (let r = 0; r < rankCount; r++) {
    if (r > 0) {
      // Count max nested compound borders closing at r - 1 and opening at r
      let maxClosing = 0;
      const prevLayer = layers[r - 1];
      for (let i = 0; i < prevLayer.length; i++) {
        const id = prevLayer[i];
        if (layered.dummyNodes.has(id)) continue;
        let closing = 0;
        let curr = layered.nodeParent.get(id) ?? null;
        const seen = new Set<string>();
        while (curr !== null && !seen.has(curr)) {
          seen.add(curr);
          if (containerMaxRank.get(curr) === r - 1) closing++;
          curr = layered.nodeParent.get(curr) ?? null;
        }
        if (closing > maxClosing) maxClosing = closing;
      }

      let maxOpening = 0;
      const currLayer = layers[r];
      for (let i = 0; i < currLayer.length; i++) {
        const id = currLayer[i];
        if (layered.dummyNodes.has(id)) continue;
        let opening = 0;
        let curr = layered.nodeParent.get(id) ?? null;
        const seen = new Set<string>();
        while (curr !== null && !seen.has(curr)) {
          seen.add(curr);
          if (containerMinRank.get(curr) === r) opening++;
          curr = layered.nodeParent.get(curr) ?? null;
        }
        if (opening > maxOpening) maxOpening = opening;
      }

      const borderClearance =
        maxClosing * COMPOUND_PAD + maxOpening * (COMPOUND_HEADER + COMPOUND_PAD);
      const minGap = extraChannelHeights?.[r - 1] ?? 0;
      const effectiveGap =
        borderClearance > 0
          ? Math.max(baseLayerGap, 24, minGap) + borderClearance
          : Math.max(baseLayerGap, minGap);
      currentY += effectiveGap;
    }

    rankTopY[r] = currentY;
    let maxH = 0;
    const layer = layers[r];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      if (layered.dummyNodes.has(id)) continue;
      const h = realNodeHeights.get(id) ?? options.nodeHeight;
      if (h > maxH) maxH = h;
    }
    rankBottomY[r] = currentY + maxH;
    currentY = rankBottomY[r];
  }

  // 4. Populate real node positions/sizes and dummy positions
  const positions = new Map<string, Point>();
  const nodeSizes = new Map<string, Size>();
  const dummyPositions = new Map<string, Point>();

  for (let r = 0; r < rankCount; r++) {
    const layer = layers[r];
    const y = rankTopY[r];
    const midY = (rankTopY[r] + rankBottomY[r]) / 2;
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      const cx = centerX.get(id)!;
      if (layered.dummyNodes.has(id)) {
        dummyPositions.set(id, { x: cx, y: midY });
      } else {
        const w = options.nodeWidth;
        const h = realNodeHeights.get(id) ?? options.nodeHeight;
        positions.set(id, { x: cx - w / 2, y });
        nodeSizes.set(id, { width: w, height: h });
      }
    }
  }

  // 5. Compute expanded compound bounding boxes bottom-up (iterative post-order)
  if (fullHierarchy) {
    // Gather roots (parent === null) and build iterative post-order over hierarchy tree
    const postOrder: string[] = [];
    const visitStack: string[] = [];
    const seen = new Set<string>();
    for (const [id, entry] of fullHierarchy.entries()) {
      if (entry.parent === null) visitStack.push(id);
    }
    while (visitStack.length > 0) {
      const id = visitStack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      postOrder.push(id);
      const children = fullHierarchy.get(id)?.children;
      if (children) {
        for (let i = 0; i < children.length; i++) {
          visitStack.push(children[i]);
        }
      }
    }

    for (let i = postOrder.length - 1; i >= 0; i--) {
      const id = postOrder[i];
      const children = fullHierarchy.get(id)?.children ?? [];
      const isCol = collapsedNodes.has(id);
      if (isCol || children.length === 0) {
        if (!nodeSizes.has(id)) {
          nodeSizes.set(id, { width: options.nodeWidth, height: isCol ? 36 : options.nodeHeight });
        }
        continue;
      }

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let hasVisibleChildren = false;

      for (let c = 0; c < children.length; c++) {
        const childId = children[c];
        const p = positions.get(childId);
        const s = nodeSizes.get(childId);
        if (p && s) {
          hasVisibleChildren = true;
          if (p.x < minX) minX = p.x;
          if (p.x + s.width > maxX) maxX = p.x + s.width;
          if (p.y < minY) minY = p.y;
          if (p.y + s.height > maxY) maxY = p.y + s.height;
        }
      }

      if (hasVisibleChildren) {
        const w = maxX - minX + COMPOUND_PAD * 2;
        const h = maxY - minY + COMPOUND_HEADER + COMPOUND_PAD * 2;
        nodeSizes.set(id, { width: w, height: h });
        positions.set(id, { x: minX - COMPOUND_PAD, y: minY - COMPOUND_HEADER - COMPOUND_PAD });
      } else {
        nodeSizes.set(id, { width: options.nodeWidth, height: options.nodeHeight });
      }
    }
  }

  // 6. Normalize global origin so the outermost left/top edge sits cleanly at `options.margin`
  let globalMinX = Infinity;
  let globalMinY = Infinity;
  for (const p of positions.values()) {
    if (p.x < globalMinX) globalMinX = p.x;
    if (p.y < globalMinY) globalMinY = p.y;
  }

  const shiftX = Number.isFinite(globalMinX) ? options.margin - globalMinX : 0;
  const shiftY = Number.isFinite(globalMinY) ? options.margin - globalMinY : 0;

  if (shiftX !== 0 || shiftY !== 0) {
    for (const [id, p] of positions.entries()) {
      positions.set(id, { x: p.x + shiftX, y: p.y + shiftY });
    }
    for (const [id, p] of dummyPositions.entries()) {
      dummyPositions.set(id, { x: p.x + shiftX, y: p.y + shiftY });
    }
    for (let r = 0; r < rankCount; r++) {
      rankTopY[r] += shiftY;
      rankBottomY[r] += shiftY;
    }
  }

  let globalMaxX = options.margin;
  let globalMaxY = options.margin;
  for (const [id, p] of positions.entries()) {
    const s = nodeSizes.get(id) ?? { width: options.nodeWidth, height: options.nodeHeight };
    if (p.x + s.width > globalMaxX) globalMaxX = p.x + s.width;
    if (p.y + s.height > globalMaxY) globalMaxY = p.y + s.height;
  }
  for (const p of dummyPositions.values()) {
    if (p.x + DUMMY_NODE_WIDTH / 2 > globalMaxX) globalMaxX = p.x + DUMMY_NODE_WIDTH / 2;
  }

  const width = Math.max(options.nodeWidth + options.margin * 2, globalMaxX + options.margin);
  const height = Math.max(options.nodeHeight + options.margin * 2, globalMaxY + options.margin);

  return {
    positions,
    nodeSizes,
    dummyPositions,
    rankTopY,
    rankBottomY,
    hierarchy: fullHierarchy,
    width,
    height,
  };
}
