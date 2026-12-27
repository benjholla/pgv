import { describe, it, expect } from "vitest";
import { edgeEndpoints, verticalLayout } from "../../src/layout";
import { createGraphSnapshot } from "../../src/model";

describe("edgeEndpoints Staggering & Centering Properties", () => {
  it("centers endpoints with zero stagger for a single isolated edge", () => {
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }],
      edges: [{ id: "e1", source: "A", target: "B" }],
    });

    const layout = verticalLayout(graph, { nodeWidth: 160, nodeHeight: 60 });
    const edge = graph.edges.get("e1")!;
    const hint = layout.edgeRouting?.get("e1");
    const result = edgeEndpoints(edge, layout);

    expect(hint).toBeDefined();
    expect(hint!.outTotal).toBe(1);
    expect(hint!.inTotal).toBe(1);
    expect(hint!.sourceOffsetPx).toBe(0);
    expect(hint!.targetOffsetPx).toBe(0);

    expect(result).not.toBeNull();
    const posA = layout.positions.get("A")!;
    const sizeA = layout.nodeSizes?.get("A") ?? layout.nodeSize;
    const posB = layout.positions.get("B")!;
    const sizeB = layout.nodeSizes?.get("B") ?? layout.nodeSize;

    const path = result!.path;
    expect(path[0]).toEqual({
      x: posA.x + sizeA.width / 2,
      y: posA.y + sizeA.height,
    });
    expect(path[path.length - 1]).toEqual({
      x: posB.x + sizeB.width / 2,
      y: posB.y,
    });
  });

  it("staggers shared fan-out source ports symmetrically while centering single-in-degree targets", () => {
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }],
      edges: [
        { id: "e1", source: "A", target: "B" },
        { id: "e2", source: "A", target: "C" },
        { id: "e3", source: "A", target: "D" },
      ],
    });

    const layout = verticalLayout(graph);
    const posA = layout.positions.get("A")!;
    const sizeA = layout.nodeSizes?.get("A") ?? layout.nodeSize;
    const centerA = posA.x + sizeA.width / 2;

    const startsX = ["e1", "e2", "e3"].map((id) => {
      const edge = graph.edges.get(id)!;
      const hint = layout.edgeRouting!.get(id)!;
      const res = edgeEndpoints(edge, layout)!;

      // Each target has in-degree 1, so target port must be centered with zero offset
      expect(hint.targetOffsetPx).toBe(0);
      const targetPos = layout.positions.get(edge.target)!;
      const targetSize = layout.nodeSizes?.get(edge.target) ?? layout.nodeSize;
      expect(res.path[res.path.length - 1].x).toBe(targetPos.x + targetSize.width / 2);

      return res.path[0].x;
    });

    // Source ports for e1, e2, e3 must be distinct and symmetric around centerA
    expect(new Set(startsX).size).toBe(3);
    expect(startsX[1]).toBe(centerA);
    expect(startsX[0] - centerA).toBe(-(startsX[2] - centerA));
  });
});
