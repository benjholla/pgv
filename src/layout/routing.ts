/**
 * Internal Stage 7: Orthogonal channel edge router with vertical constraint graph (VCG)
 * track assignment, minimum channel spacing, dynamic corridor height expansion,
 * dummy-lane vertical routing, and dedicated self-loop routing.
 */

import type { EdgeEndpointsResult, EdgeRoutingHint, Point, Size } from "../layout";
import type { GraphEdge } from "../model";
import { COMPOUND_HEADER, COMPOUND_PAD, type CoordinateAssignmentResult } from "./coordinates";
import type { ProperLayeredGraph, WorkingEdge } from "./crossing";

/** Minimum vertical spacing (px) between adjacent horizontal tracks in an inter-rank channel. */
export const CHANNEL_TRACK_SPACING = 12;

/** Top/bottom padding (px) inside an open inter-rank routing corridor. */
export const CHANNEL_PADDING = 8;

/** Minimum horizontal clearance (px) required between two segments sharing the same Y track. */
const SAME_TRACK_HORIZONTAL_CLEARANCE = 14;

/** Horizontal margin (px) around a node for dedicated self-loop side routing. */
const SELF_LOOP_OFFSET = 20;

/** Extra horizontal step (px) for multiple self-loops on the same node. */
const SELF_LOOP_STEP = 12;

interface ChannelSegment {
  readonly edgeId: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly channel: number; // r -> r + 1
  readonly xTop: number;
  readonly xBot: number;
  readonly minX: number;
  readonly maxX: number;
  readonly isVertical: boolean;
}

interface ChannelAssignment {
  readonly trackBySegment: Map<ChannelSegment, number>;
  readonly trackCount: number;
}

/** Threshold above which channel track assignment uses O(m log m) sweep-line interval coloring. */
const FAST_CHANNEL_THRESHOLD = 250;

/**
 * O(m log m) sweep-line interval coloring for very high-degree channels (e.g., 5k-edge star hubs).
 * Guarantees zero overlapping horizontal segments in O(m log m) time and O(m) memory.
 */
function assignChannelTracksFast(horiz: readonly ChannelSegment[]): ChannelAssignment {
  const m = horiz.length;
  const trackBySegment = new Map<ChannelSegment, number>();
  const sorted = [...horiz].sort((a, b) => {
    if (a.minX !== b.minX) return a.minX - b.minX;
    if (a.maxX !== b.maxX) return a.maxX - b.maxX;
    return a.edgeId.localeCompare(b.edgeId);
  });

  // Min-heap of { endX, track } ordered by smallest endX
  const heapEndX: number[] = [];
  const heapTrack: number[] = [];
  let heapLen = 0;

  const heapPush = (endX: number, track: number) => {
    let i = heapLen++;
    heapEndX[i] = endX;
    heapTrack[i] = track;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapEndX[p] <= heapEndX[i]) break;
      const tx = heapEndX[p];
      const tt = heapTrack[p];
      heapEndX[p] = heapEndX[i];
      heapTrack[p] = heapTrack[i];
      heapEndX[i] = tx;
      heapTrack[i] = tt;
      i = p;
    }
  };

  const heapReplaceRoot = (endX: number, track: number) => {
    heapEndX[0] = endX;
    heapTrack[0] = track;
    let i = 0;
    while (true) {
      const l = (i << 1) + 1;
      const r = l + 1;
      let smallest = i;
      if (l < heapLen && heapEndX[l] < heapEndX[smallest]) smallest = l;
      if (r < heapLen && heapEndX[r] < heapEndX[smallest]) smallest = r;
      if (smallest === i) break;
      const tx = heapEndX[i];
      const tt = heapTrack[i];
      heapEndX[i] = heapEndX[smallest];
      heapTrack[i] = heapTrack[smallest];
      heapEndX[smallest] = tx;
      heapTrack[smallest] = tt;
      i = smallest;
    }
  };

  let trackCount = 0;
  for (let i = 0; i < m; i++) {
    const seg = sorted[i];
    if (heapLen > 0 && heapEndX[0] + SAME_TRACK_HORIZONTAL_CLEARANCE <= seg.minX) {
      const reused = heapTrack[0];
      trackBySegment.set(seg, reused);
      heapReplaceRoot(seg.maxX, reused);
    } else {
      const fresh = trackCount++;
      trackBySegment.set(seg, fresh);
      heapPush(seg.maxX, fresh);
    }
  }

  return { trackBySegment, trackCount };
}

/**
 * Assigns non-negative integer tracks (`0` = top track, `trackCount - 1` = bottom track)
 * to all non-vertical segments in a single inter-rank channel using an ELK-style
 * Vertical Constraint Graph (VCG) + interval coloring (falling back to O(m log m)
 * sweep-line interval coloring for channels exceeding `FAST_CHANNEL_THRESHOLD` segments).
 *
 * Guarantees:
 * - No two edges with overlapping X intervals share a horizontal track (0 overlapping segments).
 * - Fan-out segments leaving the same source node receive distinct tracks.
 * - Whenever segment A's top drop or segment B's bottom rise lies inside the other's
 *   horizontal span, A is ordered above B (`track(A) < track(B)`) to eliminate orthogonal crossings.
 */
function assignChannelTracks(segments: readonly ChannelSegment[]): ChannelAssignment {
  const horiz: ChannelSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (!segments[i].isVertical) {
      horiz.push(segments[i]);
    }
  }

  const m = horiz.length;
  if (m === 0) {
    return { trackBySegment: new Map(), trackCount: 0 };
  }
  if (m > FAST_CHANNEL_THRESHOLD) {
    return assignChannelTracksFast(horiz);
  }
  const trackBySegment = new Map<ChannelSegment, number>();

  // Build Vertical Constraint Graph: edge a -> b means track(a) < track(b) (a above b).
  // Track hard constraints (collinear vertical overlap where xTop(a) == xBot(b)) separately so
  // greedy cycle breaking prefers breaking a crossing edge over merging two vertical lines.
  const out: number[][] = Array.from({ length: m }, () => []);
  const outHard: number[][] = Array.from({ length: m }, () => []);
  const inDeg = new Int32Array(m);
  const inDegHard = new Int32Array(m);
  const hasEdge = new Set<number>();
  const hasHardEdge = new Set<number>();
  const eps = 0.5;

  const addConstraint = (a: number, b: number, isHard: boolean = false) => {
    if (a === b) return;
    const key = a * m + b;
    if (!hasEdge.has(key)) {
      hasEdge.add(key);
      out[a].push(b);
      inDeg[b]++;
    }
    if (isHard && !hasHardEdge.has(key)) {
      hasHardEdge.add(key);
      outHard[a].push(b);
      inDegHard[b]++;
    }
  };

  for (let i = 0; i < m; i++) {
    const a = horiz[i];
    for (let j = 0; j < m; j++) {
      if (i === j) continue;
      const b = horiz[j];

      // Rule 1: a's top vertical drop at xTop(a) falls inside b's horizontal span -> a must sit ABOVE b
      if (a.xTop > b.minX + eps && a.xTop < b.maxX - eps) {
        addConstraint(i, j, false);
      } else if (Math.abs(a.xTop - b.xBot) <= eps && a.edgeId !== b.edgeId) {
        // Vertical drop of a aligns horizontally with vertical rise of b -> a above b prevents vertical overlap
        addConstraint(i, j, true);
      }

      // Rule 2: b's bottom vertical rise at xBot(b) falls inside a's horizontal span -> a must sit ABOVE b
      if (b.xBot > a.minX + eps && b.xBot < a.maxX - eps) {
        addConstraint(i, j, false);
      }
    }
  }

  // Deterministic topological ordering with greedy cycle breaking (preferring never to break hard vertical-overlap constraints)
  const placed = new Uint8Array(m);
  const order: number[] = [];
  const spanLen = (idx: number) => horiz[idx].maxX - horiz[idx].minX;

  while (order.length < m) {
    // Pick best ready node (inDeg === 0), or minimum (inDegHard, inDeg) if VCG has a crossing cycle
    let best = -1;
    let bestHardDeg = Infinity;
    let bestInDeg = Infinity;
    for (let i = 0; i < m; i++) {
      if (placed[i]) continue;
      const hd = inDegHard[i];
      const d = inDeg[i];
      if (
        best === -1 ||
        (d === 0 && bestInDeg > 0) ||
        (d > 0 && bestInDeg > 0 && hd < bestHardDeg) ||
        (d > 0 && bestInDeg > 0 && hd === bestHardDeg && d < bestInDeg) ||
        (d === bestInDeg &&
          hd === bestHardDeg &&
          (spanLen(i) < spanLen(best) - 1e-6 ||
            (Math.abs(spanLen(i) - spanLen(best)) <= 1e-6 &&
              horiz[i].edgeId.localeCompare(horiz[best].edgeId) < 0)))
      ) {
        bestHardDeg = hd;
        bestInDeg = d;
        best = i;
      }
    }

    placed[best] = 1;
    order.push(best);
    const succs = out[best];
    for (let k = 0; k < succs.length; k++) {
      const s = succs[k];
      if (!placed[s]) inDeg[s]--;
    }
    const hardSuccs = outHard[best];
    for (let k = 0; k < hardSuccs.length; k++) {
      const s = hardSuccs[k];
      if (!placed[s]) inDegHard[s]--;
    }
  }

  // Track occupancy per track level (interval coloring)
  const trackOccupancy: ChannelSegment[][] = [];
  const assignedTrack = new Int32Array(m).fill(-1);
  // Precompute incoming predecessors for O(1) lower-bound lookup
  const preds: number[][] = Array.from({ length: m }, () => []);
  for (let i = 0; i < m; i++) {
    const succs = out[i];
    for (let k = 0; k < succs.length; k++) {
      preds[succs[k]].push(i);
    }
  }

  for (let oi = 0; oi < m; oi++) {
    const idx = order[oi];
    const seg = horiz[idx];

    // Must sit strictly below all already-placed VCG predecessors
    let minTrack = 0;
    const pList = preds[idx];
    for (let k = 0; k < pList.length; k++) {
      const pt = assignedTrack[pList[k]];
      if (pt !== -1 && pt + 1 > minTrack) {
        minTrack = pt + 1;
      }
    }

    // Find lowest track >= minTrack with no horizontal overlap and no shared-source collision
    let chosen = minTrack;
    while (true) {
      const occupants = trackOccupancy[chosen];
      if (!occupants || occupants.length === 0) {
        break;
      }
      let conflict = false;
      for (let k = 0; k < occupants.length; k++) {
        const occ = occupants[k];
        // Never allow two horizontal segments from the same source node on the same track
        if (occ.sourceId === seg.sourceId) {
          conflict = true;
          break;
        }
        // Never allow overlapping horizontal intervals (with clearance) on the same track
        if (
          seg.minX < occ.maxX + SAME_TRACK_HORIZONTAL_CLEARANCE &&
          occ.minX < seg.maxX + SAME_TRACK_HORIZONTAL_CLEARANCE
        ) {
          conflict = true;
          break;
        }
      }
      if (!conflict) break;
      chosen++;
    }

    assignedTrack[idx] = chosen;
    trackBySegment.set(seg, chosen);
    while (trackOccupancy.length <= chosen) trackOccupancy.push([]);
    trackOccupancy[chosen].push(seg);
  }

  return { trackBySegment, trackCount: trackOccupancy.length };
}

/**
 * Simplifies an orthogonal polyline by removing consecutive duplicate points and redundant
 * collinear intermediate points while strictly preserving the first and last endpoints.
 */
function simplifyOrthogonalPath(raw: readonly Point[]): readonly Point[] {
  if (raw.length <= 2) {
    return Object.freeze(raw.map((p) => Object.freeze({ x: p.x, y: p.y })));
  }
  const dedup: Point[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = dedup[dedup.length - 1];
    const curr = raw[i];
    if (Math.abs(curr.x - prev.x) > 1e-6 || Math.abs(curr.y - prev.y) > 1e-6) {
      dedup.push(curr);
    }
  }
  if (dedup.length <= 2) {
    if (dedup.length === 1) dedup.push(raw[raw.length - 1]);
    return Object.freeze(dedup.map((p) => Object.freeze({ x: p.x, y: p.y })));
  }

  const out: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const prev = out[out.length - 1];
    const curr = dedup[i];
    const next = dedup[i + 1];
    const sameX = Math.abs(prev.x - curr.x) <= 1e-6 && Math.abs(curr.x - next.x) <= 1e-6;
    const sameY = Math.abs(prev.y - curr.y) <= 1e-6 && Math.abs(curr.y - next.y) <= 1e-6;
    if (!sameX && !sameY) {
      out.push(curr);
    }
  }
  out.push(dedup[dedup.length - 1]);
  return Object.freeze(out.map((p) => Object.freeze({ x: p.x, y: p.y })));
}

/**
 * Result of pre-computing required channel heights and orthogonal routes for Stage 7.
 * @internal
 */
export interface ChannelRoutingPlan {
  /** Minimum open corridor height required between rank `r` and `r + 1`. */
  readonly requiredCorridorHeights: readonly number[];
  /** Number of horizontal tracks assigned in each channel `r -> r + 1`. */
  readonly channelTrackCounts: readonly number[];
  /** Precomputed channel segments per forward working edge. */
  readonly edgeSegments: ReadonlyMap<string, readonly ChannelSegment[]>;
  /** Track index per channel segment. */
  readonly trackAssignments: readonly ChannelAssignment[];
}

/**
 * Step 7A: Plans inter-rank channel track assignments from X coordinates (Stage 5) and
 * port offsets (Stage 6), returning the exact corridor heights needed before finalizing Y.
 *
 * @internal
 */
export function planChannelRouting(
  layered: ProperLayeredGraph,
  workingEdges: readonly WorkingEdge[],
  positions: ReadonlyMap<string, Point>,
  nodeSizes: ReadonlyMap<string, Size>,
  dummyPositions: ReadonlyMap<string, Point>,
  edgeRouting: ReadonlyMap<string, EdgeRoutingHint>,
  defaultNodeWidth: number,
): ChannelRoutingPlan {
  const numChannels = Math.max(0, layered.rankCount - 1);
  const segmentsByChannel: ChannelSegment[][] = Array.from({ length: numChannels }, () => []);
  const edgeSegments = new Map<string, ChannelSegment[]>();

  const getPortX = (nodeId: string, offsetPx: number): number => {
    const pos = positions.get(nodeId)!;
    const width = nodeSizes.get(nodeId)?.width ?? defaultNodeWidth;
    return pos.x + width / 2 + offsetPx;
  };

  for (let i = 0; i < workingEdges.length; i++) {
    const we = workingEdges[i];
    // Reversed (cycle back-) edges route upward via obstacle-aware A* fallback to preserve
    // original direction cleanly without colliding with intermediate ranks.
    if (we.reversed) continue;

    const chain = layered.edgeChains.get(we.id);
    if (!chain || chain.length < 2) continue;
    if (!positions.has(we.originalSource) || !positions.has(we.originalTarget)) continue;

    const hint = edgeRouting.get(we.id);
    const startX = getPortX(we.originalSource, hint?.sourceOffsetPx ?? 0);
    const endX = getPortX(we.originalTarget, hint?.targetOffsetPx ?? 0);

    const segs: ChannelSegment[] = [];
    for (let k = 0; k < chain.length - 1; k++) {
      const u = chain[k];
      const v = chain[k + 1];
      const r = layered.ranks.get(u)!;
      if (r < 0 || r >= numChannels) continue;

      const xTop = k === 0 ? startX : dummyPositions.get(u)!.x;
      const xBot = k === chain.length - 2 ? endX : dummyPositions.get(v)!.x;
      const isVertical = Math.abs(xTop - xBot) <= 0.5;

      const seg: ChannelSegment = {
        edgeId: we.id,
        sourceId: we.originalSource,
        targetId: we.originalTarget,
        channel: r,
        xTop,
        xBot,
        minX: Math.min(xTop, xBot),
        maxX: Math.max(xTop, xBot),
        isVertical,
      };
      segs.push(seg);
      segmentsByChannel[r].push(seg);
    }

    edgeSegments.set(we.id, segs);
  }

  const trackAssignments: ChannelAssignment[] = new Array(numChannels);
  const channelTrackCounts: number[] = new Array(numChannels);
  const requiredCorridorHeights: number[] = new Array(numChannels);

  for (let c = 0; c < numChannels; c++) {
    const assignment = assignChannelTracks(segmentsByChannel[c]);
    trackAssignments[c] = assignment;
    channelTrackCounts[c] = assignment.trackCount;
    requiredCorridorHeights[c] =
      assignment.trackCount === 0
        ? 0
        : (assignment.trackCount - 1) * CHANNEL_TRACK_SPACING + CHANNEL_PADDING * 2;
  }

  return {
    requiredCorridorHeights,
    channelTrackCounts,
    edgeSegments,
    trackAssignments,
  };
}

/**
 * Computes the open vertical corridor `[corridorTop, corridorBottom]` between ranks `r` and `r + 1`
 * that lies strictly outside closing compound bottom pads on rank `r` and opening compound
 * headers + top pads on rank `r + 1`.
 */
function computeChannelCorridors(
  layered: ProperLayeredGraph,
  orderedLayers: readonly (readonly string[])[],
  coords: CoordinateAssignmentResult,
): { top: number; bottom: number }[] {
  const rankCount = orderedLayers.length;
  const numChannels = Math.max(0, rankCount - 1);
  const corridors: { top: number; bottom: number }[] = new Array(numChannels);
  if (numChannels === 0) return corridors;

  const containerMinRank = new Map<string, number>();
  const containerMaxRank = new Map<string, number>();
  for (let r = 0; r < rankCount; r++) {
    const layer = orderedLayers[r];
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

  for (let r = 0; r < numChannels; r++) {
    let maxClosing = 0;
    const upper = orderedLayers[r];
    for (let i = 0; i < upper.length; i++) {
      const id = upper[i];
      if (layered.dummyNodes.has(id)) continue;
      let closing = 0;
      let curr = layered.nodeParent.get(id) ?? null;
      const seen = new Set<string>();
      while (curr !== null && !seen.has(curr)) {
        seen.add(curr);
        if (containerMaxRank.get(curr) === r) closing++;
        curr = layered.nodeParent.get(curr) ?? null;
      }
      if (closing > maxClosing) maxClosing = closing;
    }

    let maxOpening = 0;
    const lower = orderedLayers[r + 1];
    for (let i = 0; i < lower.length; i++) {
      const id = lower[i];
      if (layered.dummyNodes.has(id)) continue;
      let opening = 0;
      let curr = layered.nodeParent.get(id) ?? null;
      const seen = new Set<string>();
      while (curr !== null && !seen.has(curr)) {
        seen.add(curr);
        if (containerMinRank.get(curr) === r + 1) opening++;
        curr = layered.nodeParent.get(curr) ?? null;
      }
      if (opening > maxOpening) maxOpening = opening;
    }

    const top = coords.rankBottomY[r] + maxClosing * COMPOUND_PAD;
    const bottom = coords.rankTopY[r + 1] - maxOpening * (COMPOUND_HEADER + COMPOUND_PAD);
    corridors[r] = { top, bottom };
  }

  return corridors;
}

/**
 * Step 7B: Materializes final orthogonal `EdgeEndpointsResult` paths for all forward edges
 * (using the channel track plan) and dedicated right-flank paths for self-loops (when unobstructed).
 *
 * @internal
 */
export function buildPrecomputedEdgeRoutes(
  layered: ProperLayeredGraph,
  orderedLayers: readonly (readonly string[])[],
  workingEdges: readonly WorkingEdge[],
  selfLoops: readonly GraphEdge[],
  coords: CoordinateAssignmentResult,
  edgeRouting: ReadonlyMap<string, EdgeRoutingHint>,
  plan: ChannelRoutingPlan,
  defaultNodeSize: Size,
  headerObstacles: readonly { x: number; y: number; w: number; h: number }[] = [],
): Map<string, { source: string; target: string; result: EdgeEndpointsResult }> {
  const routes = new Map<string, { source: string; target: string; result: EdgeEndpointsResult }>();
  const corridors = computeChannelCorridors(layered, orderedLayers, coords);

  // 1. Materialize forward working edges via assigned orthogonal channels + dummy vertical lanes
  for (let i = 0; i < workingEdges.length; i++) {
    const we = workingEdges[i];
    if (we.reversed) continue;

    const segs = plan.edgeSegments.get(we.id);
    if (!segs || segs.length === 0) continue;

    const srcPos = coords.positions.get(we.originalSource);
    const tgtPos = coords.positions.get(we.originalTarget);
    if (!srcPos || !tgtPos) continue;

    const srcSize = coords.nodeSizes.get(we.originalSource) ?? defaultNodeSize;
    const tgtSize = coords.nodeSizes.get(we.originalTarget) ?? defaultNodeSize;
    const hint = edgeRouting.get(we.id);

    const sourcePt: Point = Object.freeze({
      x: srcPos.x + srcSize.width / 2 + (hint?.sourceOffsetPx ?? 0),
      y: srcPos.y + srcSize.height,
    });
    const targetPt: Point = Object.freeze({
      x: tgtPos.x + tgtSize.width / 2 + (hint?.targetOffsetPx ?? 0),
      y: tgtPos.y,
    });

    const pts: Point[] = [sourcePt];

    for (let k = 0; k < segs.length; k++) {
      const seg = segs[k];
      if (!seg.isVertical) {
        const assignment = plan.trackAssignments[seg.channel];
        const track = assignment.trackBySegment.get(seg) ?? 0;
        const trackCount = assignment.trackCount;
        const corridor = corridors[seg.channel];
        const span = Math.max(0, corridor.bottom - corridor.top);
        const totalTracksSpan = Math.max(0, (trackCount - 1) * CHANNEL_TRACK_SPACING);

        let yTrack: number;
        if (totalTracksSpan + CHANNEL_PADDING * 2 <= span) {
          // Center the stack of tracks cleanly inside the open corridor
          const startY = corridor.top + (span - totalTracksSpan) / 2;
          yTrack = startY + track * CHANNEL_TRACK_SPACING;
        } else if (trackCount <= 1) {
          yTrack = corridor.top + span / 2;
        } else {
          // Compress evenly if custom tiny layerSpacing constrained the corridor
          const usable = Math.max(0, span - 4);
          yTrack = corridor.top + 2 + (track / (trackCount - 1)) * usable;
        }

        pts.push({ x: seg.xTop, y: yTrack });
        pts.push({ x: seg.xBot, y: yTrack });
      }
    }

    pts.push(targetPt);

    const result: EdgeEndpointsResult = Object.freeze({
      source: sourcePt,
      target: targetPt,
      path: simplifyOrthogonalPath(pts),
    });

    routes.set(we.id, {
      source: we.originalSource,
      target: we.originalTarget,
      result,
    });
  }

  // 2. Materialize dedicated side-flank loops for self-loops (checking no solid node or compound header is intersected)
  const solidRects: { x: number; y: number; w: number; h: number }[] = [];
  for (const [id, p] of coords.positions.entries()) {
    const ch = coords.hierarchy?.get(id)?.children;
    const isExpanded = ch !== undefined && ch.length > 0 && ch.some((c) => coords.positions.has(c));
    if (!isExpanded) {
      const s = coords.nodeSizes.get(id) ?? defaultNodeSize;
      solidRects.push({ x: p.x, y: p.y, w: s.width, h: s.height });
    }
  }
  for (let i = 0; i < headerObstacles.length; i++) {
    solidRects.push(headerObstacles[i]);
  }

  const segClearOfSolid = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const minX = Math.min(x1, x2) + 0.1;
    const maxX = Math.max(x1, x2) - 0.1;
    const minY = Math.min(y1, y2) + 0.1;
    const maxY = Math.max(y1, y2) - 0.1;
    for (let i = 0; i < solidRects.length; i++) {
      const r = solidRects[i];
      if (minX < r.x + r.w && maxX > r.x && minY < r.y + r.h && maxY > r.y) {
        return false;
      }
    }
    return true;
  };

  const loopCountByNode = new Map<string, number>();
  for (let i = 0; i < selfLoops.length; i++) {
    const edge = selfLoops[i];
    const pos = coords.positions.get(edge.source);
    if (!pos) continue;
    const size = coords.nodeSizes.get(edge.source) ?? defaultNodeSize;
    const hint = edgeRouting.get(edge.id);

    const loopIdx = loopCountByNode.get(edge.source) ?? 0;
    loopCountByNode.set(edge.source, loopIdx + 1);

    const sourcePt: Point = Object.freeze({
      x: pos.x + size.width / 2 + (hint?.sourceOffsetPx ?? 0),
      y: pos.y + size.height,
    });
    const targetPt: Point = Object.freeze({
      x: pos.x + size.width / 2 + (hint?.targetOffsetPx ?? 0),
      y: pos.y,
    });

    const stub = SELF_LOOP_OFFSET + loopIdx * SELF_LOOP_STEP;
    const sideX = pos.x + size.width + stub;
    const botY = sourcePt.y + stub;
    const topY = targetPt.y - stub;

    const candidate: Point[] = [
      sourcePt,
      { x: sourcePt.x, y: botY },
      { x: sideX, y: botY },
      { x: sideX, y: topY },
      { x: targetPt.x, y: topY },
      targetPt,
    ];

    let clear = true;
    for (let k = 1; k < candidate.length; k++) {
      if (!segClearOfSolid(candidate[k - 1].x, candidate[k - 1].y, candidate[k].x, candidate[k].y)) {
        clear = false;
        break;
      }
    }

    if (clear) {
      routes.set(edge.id, {
        source: edge.source,
        target: edge.target,
        result: Object.freeze({
          source: sourcePt,
          target: targetPt,
          path: simplifyOrthogonalPath(candidate),
        }),
      });
    }
    // If another node sits right at `sideX`, omit from precomputed routes so A* fallback handles it
  }

  return routes;
}
