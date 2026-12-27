import { describe, it, expect } from "vitest";
import { createGraphSnapshot, type GraphEdgeJson, type GraphNodeJson } from "../../src/model";
import { edgeEndpoints, ObstacleIndex, verticalLayout } from "../../src/layout";

describe("ObstacleIndex spatial query exactness", () => {
  it("matches naive linear intersection checks across random, negative, touching, and degenerate boxes", () => {
    let seed = 1337;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

    const rects: number[] = [
      // Negative coordinates, zero-area, and touching boxes
      -500, -300, 120, 80,
      -380, -300, 120, 80,
      0, 0, 220, 88,
      220, 0, 220, 88,
      // Degenerate non-finite entry (must be handled without crashing)
      Number.NaN, 10, 50, 50,
    ];
    for (let i = 0; i < 80; i++) {
      rects.push((rnd() - 0.5) * 4000, (rnd() - 0.5) * 4000, 40 + rnd() * 260, 30 + rnd() * 140);
    }

    const flat = Float64Array.from(rects);
    const index = new ObstacleIndex(flat, 220, 88);

    const naiveIntersects = (minX: number, maxX: number, minY: number, maxY: number): boolean => {
      for (let i = 0; i < flat.length; i += 4) {
        const x = flat[i];
        const y = flat[i + 1];
        const w = flat[i + 2];
        const h = flat[i + 3];
        if (minX < x + w && maxX > x && minY < y + h && maxY > y) return true;
      }
      return false;
    };

    // Exact boundary touches (must NOT intersect strictly)
    expect(index.intersects(220, 220, 0, 88)).toBe(false);
    expect(index.intersects(-380, -380, -300, -220)).toBe(false);

    // Randomized query rectangles
    for (let q = 0; q < 500; q++) {
      const x1 = (rnd() - 0.5) * 4500;
      const y1 = (rnd() - 0.5) * 4500;
      const x2 = x1 + rnd() * 500;
      const y2 = y1 + rnd() * 500;
      expect(index.intersects(x1, x2, y1, y2)).toBe(naiveIntersects(x1, x2, y1, y2));
    }
  });
});

describe("edgeEndpoints memoization and complex program-analysis topologies", () => {
  it("memoizes frozen routing results per LayoutSnapshot and invalidates on layout mutation", () => {
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }, { id: "C" }],
      edges: [
        { id: "e1", source: "A", target: "B" },
        { id: "e2", source: "B", target: "C" },
      ],
    });
    const layout = verticalLayout(graph);
    const e1 = graph.edges.get("e1")!;

    const first = edgeEndpoints(e1, layout);
    const second = edgeEndpoints(e1, layout);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first!.source)).toBe(true);
    expect(Object.isFrozen(first!.path)).toBe(true);

    // If a caller deletes a node position, endpoints become null
    (layout.positions as Map<string, { x: number; y: number }>).delete("B");
    expect(edgeEndpoints(e1, layout)).toBeNull();
  });

  it("handles complex CFGs with loops, self-loops, branches, joins, and parallel CFG+DFG edges", () => {
    const nodes: GraphNodeJson[] = [
      { id: "entry", tags: ["cfg"], attributes: { line: { integer: 1 } } },
      { id: "cond", tags: ["cfg"], attributes: { line: { integer: 2 } } },
      { id: "then", tags: ["cfg"], attributes: { line: { integer: 3 } } },
      { id: "else", tags: ["cfg"], attributes: { line: { integer: 5 } } },
      { id: "join", tags: ["cfg"], attributes: { line: { integer: 7 } } },
      { id: "spin", tags: ["cfg"], attributes: { line: { integer: 8 } } },
      { id: "exit", tags: ["cfg"], attributes: { line: { integer: 10 } } },
    ];
    const edges: GraphEdgeJson[] = [
      { id: "cfg1", source: "entry", target: "cond", tags: ["cfg"] },
      // Parallel DFG edge between same endpoints as cfg1
      { id: "dfg1", source: "entry", target: "cond", tags: ["dfg"] },
      { id: "cfg2", source: "cond", target: "then", tags: ["cfg"] },
      { id: "cfg3", source: "cond", target: "else", tags: ["cfg"] },
      { id: "cfg4", source: "then", target: "join", tags: ["cfg"] },
      { id: "cfg5", source: "else", target: "join", tags: ["cfg"] },
      // Loop back-edge
      { id: "back", source: "join", target: "cond", tags: ["cfg"] },
      { id: "cfg6", source: "join", target: "spin", tags: ["cfg"] },
      // Self-loop
      { id: "self", source: "spin", target: "spin", tags: ["cfg"] },
      { id: "cfg7", source: "spin", target: "exit", tags: ["cfg"] },
      // Long-range data-flow edge
      { id: "dfg2", source: "entry", target: "exit", tags: ["dfg"] },
    ];

    const graph = createGraphSnapshot({ nodes, edges });
    const layout = verticalLayout(graph);

    // Topological ordering of entry -> cond -> {then, else} -> join -> spin -> exit
    expect(layout.positions.get("entry")!.y).toBeLessThan(layout.positions.get("cond")!.y);
    expect(layout.positions.get("cond")!.y).toBeLessThan(layout.positions.get("then")!.y);
    expect(layout.positions.get("then")!.y).toBeLessThan(layout.positions.get("join")!.y);
    expect(layout.positions.get("join")!.y).toBeLessThan(layout.positions.get("spin")!.y);
    expect(layout.positions.get("spin")!.y).toBeLessThan(layout.positions.get("exit")!.y);

    // Parallel edges get distinct staggered horizontal offsets
    const epCfg1 = edgeEndpoints(graph.edges.get("cfg1")!, layout)!;
    const epDfg1 = edgeEndpoints(graph.edges.get("dfg1")!, layout)!;
    expect(epCfg1.source.x).not.toBe(epDfg1.source.x);

    // Every edge produces a valid finite orthogonal path connecting source to target
    for (const edge of graph.edges.values()) {
      const ep = edgeEndpoints(edge, layout);
      expect(ep).not.toBeNull();
      const pts = ep!.path;
      expect(pts.length).toBeGreaterThanOrEqual(2);
      expect(pts[0]).toEqual(ep!.source);
      expect(pts[pts.length - 1]).toEqual(ep!.target);
      for (let i = 1; i < pts.length; i++) {
        const dx = Math.abs(pts[i].x - pts[i - 1].x);
        const dy = Math.abs(pts[i].y - pts[i - 1].y);
        expect(Number.isFinite(pts[i].x) && Number.isFinite(pts[i].y)).toBe(true);
        expect(dx < 1e-6 || dy < 1e-6).toBe(true);
      }
    }
  });
});

describe("verticalLayout containment consistency", () => {
  const compoundGraph = createGraphSnapshot({
    schema: { containment: ["contains"] },
    nodes: [{ id: "cls" }, { id: "m1" }, { id: "m2" }],
    edges: [
      { id: "c1", source: "cls", target: "m1", tags: ["contains"] },
      { id: "c2", source: "cls", target: "m2", tags: ["contains"] },
      { id: "call", source: "m1", target: "m2", tags: ["call"] },
    ],
  });

  it("honors schema.containment without requiring options.containmentTags", () => {
    const layout = verticalLayout(compoundGraph, { collapsedNodes: new Set(["cls"]) }, { containment: ["contains"] });
    // Collapsed parent hides children and ignores containment edges for routing
    expect(layout.positions.has("cls")).toBe(true);
    expect(layout.positions.has("m1")).toBe(false);
    expect(layout.positions.has("m2")).toBe(false);
    expect(layout.edgeRouting?.has("c1")).toBe(false);
    expect(layout.edgeRouting?.has("c2")).toBe(false);
    expect(layout.nodeSizes?.get("cls")?.height).toBe(36);
  });

  it("honors options.containmentTags without requiring schema parameter", () => {
    const schemaless = createGraphSnapshot({
      nodes: [{ id: "cls" }, { id: "m1" }, { id: "m2" }],
      edges: [
        { id: "c1", source: "cls", target: "m1", tags: ["contains"] },
        { id: "c2", source: "cls", target: "m2", tags: ["contains"] },
        { id: "call", source: "m1", target: "m2", tags: ["call"] },
      ],
    });
    const layout = verticalLayout(schemaless, { containmentTags: new Set(["contains"]) });
    expect(layout.hierarchy).toBeDefined();
    expect(layout.positions.has("cls")).toBe(true);
    expect(layout.nodeSizes?.has("cls")).toBe(true);
    expect(layout.edgeRouting?.has("c1")).toBe(false);
  });

  it("inherits graph.schema.containment when schema arg is omitted, and lets explicit schema={} override", () => {
    const inherited = verticalLayout(compoundGraph);
    expect(inherited.hierarchy).toBeDefined();
    expect(inherited.edgeRouting?.has("c1")).toBe(false);

    const overridden = verticalLayout(compoundGraph, {}, {});
    expect(overridden.hierarchy).toBeUndefined();
    expect(overridden.edgeRouting?.has("c1")).toBe(true);
  });
});
