import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { createGraphSnapshot, isContainmentEdge, type GraphSnapshotJson } from "../../src/model";
import { edgeEndpoints, verticalLayout, type Point } from "../../src/layout";

interface Seg {
  edgeId: string;
  source: string;
  target: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function extractSegments(
  graph: ReturnType<typeof createGraphSnapshot>,
  layout: ReturnType<typeof verticalLayout>,
  containmentTags: ReadonlySet<string>,
): Seg[] {
  const segs: Seg[] = [];
  for (const edge of graph.edges.values()) {
    if (isContainmentEdge(edge, containmentTags)) continue;
    const ep = edgeEndpoints(edge, layout);
    if (!ep) continue;
    const pts: readonly Point[] = ep.path;
    for (let i = 1; i < pts.length; i++) {
      const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (len > 1e-6) {
        segs.push({
          edgeId: edge.id,
          source: edge.source,
          target: edge.target,
          x1: pts[i - 1].x,
          y1: pts[i - 1].y,
          x2: pts[i].x,
          y2: pts[i].y,
        });
      }
    }
  }
  return segs;
}

function segmentsCross(a: Seg, b: Seg): boolean {
  const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
  const rx = a.x2 - a.x1;
  const ry = a.y2 - a.y1;
  const sx = b.x2 - b.x1;
  const sy = b.y2 - b.y1;
  const denom = cross(rx, ry, sx, sy);
  if (Math.abs(denom) < 1e-9) return false;
  const qpx = b.x1 - a.x1;
  const qpy = b.y1 - a.y1;
  const t = cross(qpx, qpy, sx, sy) / denom;
  const u = cross(qpx, qpy, rx, ry) / denom;
  return t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4;
}

function collinearOverlap(a: Seg, b: Seg): number {
  const aH = Math.abs(a.y1 - a.y2) < 1e-6;
  const bH = Math.abs(b.y1 - b.y2) < 1e-6;
  const aV = Math.abs(a.x1 - a.x2) < 1e-6;
  const bV = Math.abs(b.x1 - b.x2) < 1e-6;
  if (aH && bH && Math.abs(a.y1 - b.y1) < 1.0) {
    return Math.max(0, Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2)) - Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2)));
  }
  if (aV && bV && Math.abs(a.x1 - b.x1) < 1.0) {
    return Math.max(0, Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2)) - Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2)));
  }
  return 0;
}

describe("Stage 7: Orthogonal channel edge routing", () => {
  it("routes sample-call-graph.json with 0 rendered crossings, 0 overlapping unrelated segments, and 0 obstacle hits", () => {
    const callGraphPath = path.resolve(
      __dirname,
      "../../examples/vite-blog/public/sample-call-graph.json",
    );
    const json = JSON.parse(fs.readFileSync(callGraphPath, "utf8")) as GraphSnapshotJson;
    const graph = createGraphSnapshot(json);
    const containment = new Set(graph.schema?.containment ?? []);
    const layout = verticalLayout(graph, {
      nodeWidth: 240,
      nodeHeight: 94,
      layerSpacing: 152,
      nodeSpacing: 290,
      margin: 36,
    });

    const segs = extractSegments(graph, layout, containment);
    expect(segs.length).toBeGreaterThan(0);

    // 1. All segments are orthogonal
    for (const s of segs) {
      expect(Math.abs(s.x1 - s.x2) < 1e-6 || Math.abs(s.y1 - s.y2) < 1e-6).toBe(true);
    }

    // 2. Zero crossings and zero overlapping segments between distinct edges
    let crossings = 0;
    let unrelatedOverlaps = 0;
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        if (segs[i].edgeId === segs[j].edgeId) continue;
        if (segmentsCross(segs[i], segs[j])) crossings++;
        if (segs[i].target !== segs[j].target && collinearOverlap(segs[i], segs[j]) > 0.5) {
          unrelatedOverlaps++;
        }
      }
    }
    expect(crossings).toBe(0);
    expect(unrelatedOverlaps).toBe(0);

    // 3. No segment enters the interior of any leaf (non-compound) node box
    const leafBoxes: { x: number; y: number; w: number; h: number }[] = [];
    for (const [id, pos] of layout.positions) {
      const ch = layout.hierarchy?.get(id)?.children ?? [];
      if (ch.length === 0) {
        const size = layout.nodeSizes?.get(id) ?? layout.nodeSize;
        leafBoxes.push({ x: pos.x, y: pos.y, w: size.width, h: size.height });
      }
    }
    for (const s of segs) {
      const minX = Math.min(s.x1, s.x2) + 0.1;
      const maxX = Math.max(s.x1, s.x2) - 0.1;
      const minY = Math.min(s.y1, s.y2) + 0.1;
      const maxY = Math.max(s.y1, s.y2) - 0.1;
      for (const b of leafBoxes) {
        const hits = minX < b.x + b.w && maxX > b.x && minY < b.y + b.h && maxY > b.y;
        expect(hits).toBe(false);
      }
    }
  });

  it("separates unrelated overlapping horizontal tracks with explicit vertical spacing", () => {
    // Two parallel cross-channel connections on overlapping X spans targeting different nodes
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }],
      edges: [
        { id: "e1", source: "A", target: "D" },
        { id: "e2", source: "B", target: "C" },
      ],
    });
    const layout = verticalLayout(graph);
    const segs = extractSegments(graph, layout, new Set());
    const horiz = segs.filter((s) => Math.abs(s.y1 - s.y2) < 1e-6);

    for (let i = 0; i < horiz.length; i++) {
      for (let j = i + 1; j < horiz.length; j++) {
        if (horiz[i].edgeId === horiz[j].edgeId) continue;
        expect(collinearOverlap(horiz[i], horiz[j])).toBe(0);
      }
    }
  });

  it("routes multiple self-loops on the same node on distinct non-overlapping orthogonal loops", () => {
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }],
      edges: [
        { id: "loop1", source: "A", target: "A" },
        { id: "loop2", source: "A", target: "A" },
      ],
    });
    const layout = verticalLayout(graph);
    const ep1 = edgeEndpoints(graph.edges.get("loop1")!, layout)!;
    const ep2 = edgeEndpoints(graph.edges.get("loop2")!, layout)!;

    expect(ep1.path.length).toBeGreaterThanOrEqual(4);
    expect(ep2.path.length).toBeGreaterThanOrEqual(4);

    const maxX1 = Math.max(...ep1.path.map((p) => p.x));
    const maxX2 = Math.max(...ep2.path.map((p) => p.x));
    expect(Math.abs(maxX1 - maxX2)).toBeGreaterThanOrEqual(10);
  });

  it("dynamically expands channel height for high-degree fan-in hubs so tracks remain separated", () => {
    const callers = Array.from({ length: 14 }, (_, i) => ({ id: `c${String(i).padStart(2, "0")}` }));
    const graph = createGraphSnapshot({
      nodes: [...callers, { id: "hub" }],
      edges: callers.map((c, i) => ({ id: `e${i}`, source: c.id, target: "hub" })),
    });

    const layout = verticalLayout(graph, { nodeWidth: 200, nodeHeight: 60, layerSpacing: 100 });
    const segs = extractSegments(graph, layout, new Set());

    let crossings = 0;
    let overlaps = 0;
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        if (segs[i].edgeId === segs[j].edgeId) continue;
        if (segmentsCross(segs[i], segs[j])) crossings++;
        if (collinearOverlap(segs[i], segs[j]) > 0.5) overlaps++;
      }
    }

    expect(crossings).toBe(0);
    expect(overlaps).toBe(0);
  });
});
