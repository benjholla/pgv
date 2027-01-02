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

  it("eliminates small horizontal jogs (<= 24px) on sample-call-graph.json, keeping aligned edges straight", () => {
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
    const smallJogs = segs.filter((s) => {
      const isHoriz = Math.abs(s.y1 - s.y2) < 1e-6;
      const len = Math.abs(s.x2 - s.x1);
      return isHoriz && len > 1e-6 && len <= 24;
    });
    expect(smallJogs).toEqual([]);

    const nameOf = (id: string) => String(graph.nodes.get(id)?.attributes?.["XCSG.name"] ?? id);
    const findEdge = (srcName: string, tgtName: string) =>
      [...graph.edges.values()].find(
        (e) =>
          !isContainmentEdge(e, containment) &&
          nameOf(e.source) === srcName &&
          nameOf(e.target) === tgtName,
      )!;

    // Directly aligned pairs must route as straight 2-point vertical lines
    for (const [src, tgt] of [
      ["rwhod", "udpsend"],
      ["dfdsrch", "ibnew"],
      ["dsread", "freebuf"],
    ] as const) {
      const ep = edgeEndpoints(findEdge(src, tgt), layout)!;
      expect(ep.path.length).toBe(2);
      expect(Math.abs(ep.source.x - ep.target.x)).toBeLessThan(1e-6);
    }

    // Multi-rank edges leaving 2-out-degree callers must exit straight into their dummy lane
    for (const [src, tgt] of [
      ["lfsetup", "ibget"],
      ["dgwrite", "freebuf"],
    ] as const) {
      const ep = edgeEndpoints(findEdge(src, tgt), layout)!;
      expect(ep.path.length).toBe(4);
      expect(Math.abs(ep.path[0].x - ep.path[1].x)).toBeLessThan(1e-6);
    }
  });

  it("routes sample-call-graph-getbuf.json with 0 segment overlaps, 0 compound cuts, tight dumkfs.c bounds, and straightened long edges", () => {
    const getbufPath = path.resolve(
      __dirname,
      "../../examples/vite-blog/public/sample-call-graph-getbuf.json",
    );
    const json = JSON.parse(fs.readFileSync(getbufPath, "utf8")) as GraphSnapshotJson;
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
    let overlaps = 0;
    let crossings = 0;
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        if (segs[i].edgeId === segs[j].edgeId) continue;
        if (collinearOverlap(segs[i], segs[j]) > 1) overlaps++;
        if (segmentsCross(segs[i], segs[j])) crossings++;
      }
    }
    expect(overlaps).toBe(0);
    expect(crossings).toBeLessThanOrEqual(60);

    // Every edge must stay clear of leaf nodes and unrelated non-root compound boxes (like dumkfs.c)
    const roots = new Set<string>();
    for (const [id, h] of layout.hierarchy!.entries()) {
      if (h.parent === null) roots.add(id);
    }
    const isDescendantOrSelf = (nodeId: string, ancestorId: string): boolean => {
      let cur: string | null | undefined = nodeId;
      while (cur) {
        if (cur === ancestorId) return true;
        cur = layout.hierarchy?.get(cur)?.parent;
      }
      return false;
    };

    const leafRects: { x: number; y: number; w: number; h: number }[] = [];
    const compRects: { id: string; x: number; y: number; w: number; h: number }[] = [];
    for (const [id, pos] of layout.positions.entries()) {
      const size = layout.nodeSizes?.get(id) ?? layout.nodeSize;
      const children = layout.hierarchy?.get(id)?.children ?? [];
      if (children.length > 0) {
        if (!roots.has(id)) {
          compRects.push({ id, x: pos.x, y: pos.y, w: size.width, h: size.height });
        }
      } else {
        leafRects.push({ x: pos.x, y: pos.y, w: size.width, h: size.height });
      }
    }

    let obstacleHits = 0;
    let compoundCuts = 0;
    for (const seg of segs) {
      const minX = Math.min(seg.x1, seg.x2) + 0.5;
      const maxX = Math.max(seg.x1, seg.x2) - 0.5;
      const minY = Math.min(seg.y1, seg.y2) + 0.5;
      const maxY = Math.max(seg.y1, seg.y2) - 0.5;
      for (const r of leafRects) {
        if (minX < r.x + r.w && maxX > r.x && minY < r.y + r.h && maxY > r.y) {
          obstacleHits++;
        }
      }
      const edge = graph.edges.get(seg.edgeId)!;
      for (const r of compRects) {
        if (isDescendantOrSelf(edge.source, r.id) || isDescendantOrSelf(edge.target, r.id)) {
          continue;
        }
        if (minX < r.x + r.w && maxX > r.x && minY < r.y + r.h && maxY > r.y) {
          compoundCuts++;
        }
      }
    }
    expect(obstacleHits).toBe(0);
    expect(compoundCuts).toBe(0);

    // dumkfs.c must be compacted tightly around dumkfs, dumkil, and dumkdl
    const nameOf = (id: string) => String(graph.nodes.get(id)?.attributes?.["XCSG.name"] ?? id);
    const dumkfsFile = [...graph.nodes.values()].find((n) => nameOf(n.id) === "dumkfs.c")!;
    expect(layout.nodeSizes!.get(dumkfsFile.id)!.width).toBeLessThanOrEqual(650);

    // Long edges must avoid 6-bend detours (max 4 bends / 6 path points)
    for (const edge of graph.edges.values()) {
      if (isContainmentEdge(edge, containment)) continue;
      const ep = edgeEndpoints(edge, layout)!;
      expect(ep.path.length).toBeLessThanOrEqual(6);
    }

    // Rootless callers stay sink-anchored above their callees rather than pulled up to rank 0
    const posByName = (name: string) => {
      const node = [...graph.nodes.values()].find((n) => nameOf(n.id) === name)!;
      return layout.positions.get(node.id)!;
    };
    expect(posByName("rwhod").y).toBeLessThan(posByName("main").y);
    expect(posByName("main").y).toBeLessThan(posByName("dsseek").y);
    expect(posByName("dsseek").y).toBe(posByName("netin").y);
    expect(posByName("netin").y).toBeLessThan(posByName("getbuf").y);
  });

  it("snaps nearly aligned ports straight for fan-in and fan-out without losing port separation", () => {
    // Fan-in = 2 where directCaller sits directly above target and sideCaller arrives from the left
    const fanInGraph = createGraphSnapshot({
      nodes: [{ id: "side" }, { id: "direct" }, { id: "target" }],
      edges: [
        { id: "e-side", source: "side", target: "target" },
        { id: "e-direct", source: "direct", target: "target" },
      ],
    });
    const fanInLayout = verticalLayout(fanInGraph);
    const segsIn = extractSegments(fanInGraph, fanInLayout, new Set());
    const smallJogsIn = segsIn.filter(
      (s) => Math.abs(s.y1 - s.y2) < 1e-6 && Math.abs(s.x2 - s.x1) > 1e-6 && Math.abs(s.x2 - s.x1) <= 24,
    );
    expect(smallJogsIn).toEqual([]);

    const epSide = edgeEndpoints(fanInGraph.edges.get("e-side")!, fanInLayout)!;
    const epDirect = edgeEndpoints(fanInGraph.edges.get("e-direct")!, fanInLayout)!;
    expect(Math.abs(epSide.target.x - epDirect.target.x)).toBeGreaterThanOrEqual(10);

    // Fan-out = 2 where one edge drops into a multi-rank dummy lane directly beneath root
    const longEdgeGraph = createGraphSnapshot({
      nodes: [{ id: "root" }, { id: "mid" }, { id: "sink" }],
      edges: [
        { id: "e-short", source: "root", target: "mid" },
        { id: "e-long", source: "root", target: "sink" },
        { id: "e-mid-sink", source: "mid", target: "sink" },
      ],
    });
    const longLayout = verticalLayout(longEdgeGraph);
    const segsLong = extractSegments(longEdgeGraph, longLayout, new Set());
    const smallJogsLong = segsLong.filter(
      (s) => Math.abs(s.y1 - s.y2) < 1e-6 && Math.abs(s.x2 - s.x1) > 1e-6 && Math.abs(s.x2 - s.x1) <= 24,
    );
    expect(smallJogsLong).toEqual([]);

    const epShort = edgeEndpoints(longEdgeGraph.edges.get("e-short")!, longLayout)!;
    const epLong = edgeEndpoints(longEdgeGraph.edges.get("e-long")!, longLayout)!;
    expect(Math.abs(epShort.source.x - epLong.source.x)).toBeGreaterThanOrEqual(10);
  });
});
