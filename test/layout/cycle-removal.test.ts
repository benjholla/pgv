import { describe, it, expect } from "vitest";
import { createGraphSnapshot } from "../../src/model";
import { edgeEndpoints, verticalLayout } from "../../src/layout";

describe("Stage 1: Eades-Lin-Smyth cycle removal and self-loop handling", () => {
  it("reverses only the natural loop back-edge in a CFG with a loop header", () => {
    // entry -> header -> {then, else} -> latch -> header, latch -> exit
    // header has outDeg=2, inDeg=1 inside the cycle (diff=+1), so Eades-Lin-Smyth places
    // header above then/else/latch and reverses only latch -> header.
    const graph = createGraphSnapshot({
      nodes: [
        { id: "entry" },
        { id: "header" },
        { id: "then" },
        { id: "else" },
        { id: "latch" },
        { id: "exit" },
      ],
      edges: [
        { id: "e1", source: "entry", target: "header" },
        { id: "e2", source: "header", target: "then" },
        { id: "e3", source: "header", target: "else" },
        { id: "e4", source: "then", target: "latch" },
        { id: "e5", source: "else", target: "latch" },
        { id: "back", source: "latch", target: "header" },
        { id: "e6", source: "latch", target: "exit" },
      ],
    });

    const layout = verticalLayout(graph);
    const y = (id: string) => layout.positions.get(id)!.y;

    expect(y("entry")).toBeLessThan(y("header"));
    expect(y("header")).toBeLessThan(y("then"));
    expect(y("header")).toBeLessThan(y("else"));
    expect(y("then")).toBeLessThan(y("latch"));
    expect(y("else")).toBeLessThan(y("latch"));
    expect(y("latch")).toBeLessThan(y("exit"));

    // Restores original direction when routing back-edge (source = latch, target = header)
    const backEp = edgeEndpoints(graph.edges.get("back")!, layout)!;
    expect(backEp).not.toBeNull();
    expect(backEp.source.y).toBeGreaterThan(backEp.target.y);
  });

  it("handles a pure cycle deterministically regardless of insertion order", () => {
    const nodes = [{ id: "A" }, { id: "B" }, { id: "C" }];
    const edges = [
      { id: "e1", source: "A", target: "B" },
      { id: "e2", source: "B", target: "C" },
      { id: "e3", source: "C", target: "A" },
    ];
    const g1 = createGraphSnapshot({ nodes, edges });
    const g2 = createGraphSnapshot({
      nodes: [...nodes].reverse(),
      edges: [...edges].reverse(),
    });

    const l1 = verticalLayout(g1);
    const l2 = verticalLayout(g2);

    expect(l1.positions).toEqual(l2.positions);
    // Forms a strict 3-rank chain A -> B -> C with only C -> A reversed for layout
    expect(l1.positions.get("A")!.y).toBeLessThan(l1.positions.get("B")!.y);
    expect(l1.positions.get("B")!.y).toBeLessThan(l1.positions.get("C")!.y);
  });

  it("separates self-loops so they do not distort node ranking", () => {
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }, { id: "solo" }],
      edges: [
        { id: "e1", source: "A", target: "B" },
        { id: "loop-a", source: "A", target: "A" },
        { id: "loop-b", source: "B", target: "B" },
        { id: "loop-solo", source: "solo", target: "solo" },
      ],
    });

    const layout = verticalLayout(graph);
    expect(layout.positions.get("A")!.y).toBeLessThan(layout.positions.get("B")!.y);
    // solo has only a self-loop, so it remains top-aligned as an isolated node
    expect(layout.positions.get("solo")!.y).toBe(layout.positions.get("A")!.y);

    // Self-loops still produce valid routed paths
    for (const loopId of ["loop-a", "loop-b", "loop-solo"]) {
      const ep = edgeEndpoints(graph.edges.get(loopId)!, layout);
      expect(ep).not.toBeNull();
      expect(ep!.path.length).toBeGreaterThan(2);
    }
  });

  it("handles cycles created among visible nodes when collapsing compound parents", () => {
    const schema = { containment: ["contains"] };
    const graph = createGraphSnapshot({
      schema,
      nodes: [
        { id: "P1" },
        { id: "P2" },
        { id: "P3" },
        { id: "c1" },
        { id: "c2" },
        { id: "c3" },
      ],
      edges: [
        { id: "cont1", source: "P1", target: "c1", tags: ["contains"] },
        { id: "cont2", source: "P2", target: "c2", tags: ["contains"] },
        { id: "cont3", source: "P3", target: "c3", tags: ["contains"] },
        { id: "p1-p2", source: "P1", target: "P2" },
        { id: "p2-p3", source: "P2", target: "P3" },
        { id: "p3-p1", source: "P3", target: "P1" },
      ],
    });

    const collapsed = verticalLayout(
      graph,
      { collapsedNodes: new Set(["P1", "P2", "P3"]) },
      schema,
    );

    expect(collapsed.positions.size).toBe(3);
    expect(collapsed.positions.get("P1")!.y).toBeLessThan(collapsed.positions.get("P2")!.y);
    expect(collapsed.positions.get("P2")!.y).toBeLessThan(collapsed.positions.get("P3")!.y);

    // Back-edge P3 -> P1 retains original direction (from P3 bottom to P1 top)
    const backEp = edgeEndpoints(graph.edges.get("p3-p1")!, collapsed)!;
    expect(backEp).not.toBeNull();
    expect(backEp.source.y).toBeGreaterThan(backEp.target.y);
  });

  it("scales linearly without stack overflow on a 20,000-node cycle", () => {
    const n = 20_000;
    const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${String(i).padStart(5, "0")}` }));
    const edges = Array.from({ length: n }, (_, i) => ({
      id: `e${i}`,
      source: nodes[i].id,
      target: nodes[(i + 1) % n].id,
    }));
    const graph = createGraphSnapshot({ nodes, edges });
    const layout = verticalLayout(graph);
    expect(layout.positions.size).toBe(n);
  });
});
