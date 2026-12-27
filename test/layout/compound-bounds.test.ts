import { describe, it, expect } from "vitest";
import { createGraphSnapshot } from "../../src/model";
import { verticalLayout, type LayoutSnapshot } from "../../src/layout";

const schema = { containment: ["contains"] };

function assertBoundsInvariant(layout: LayoutSnapshot, margin: number): void {
  for (const [id, pos] of layout.positions) {
    const size = layout.nodeSizes?.get(id) ?? layout.nodeSize;
    expect(pos.x).toBeGreaterThanOrEqual(margin);
    expect(pos.y).toBeGreaterThanOrEqual(margin);
    expect(pos.x + size.width + margin).toBeLessThanOrEqual(layout.width);
    expect(pos.y + size.height + margin).toBeLessThanOrEqual(layout.height);
  }
}

describe("Compound Node Layout Bounds", () => {
  it("contains deeply nested compound nodes within layout bounds after shifting", () => {
    const graph = createGraphSnapshot({
      schema,
      nodes: [{ id: "P1" }, { id: "P2" }, { id: "P3" }, { id: "L1" }, { id: "L2" }],
      edges: [
        { id: "c1", source: "P1", target: "P2", tags: ["contains"] },
        { id: "c2", source: "P2", target: "P3", tags: ["contains"] },
        { id: "c3", source: "P3", target: "L1", tags: ["contains"] },
        { id: "c4", source: "P3", target: "L2", tags: ["contains"] },
        { id: "f1", source: "L1", target: "L2" },
      ],
    });

    const margin = 32;
    const layout = verticalLayout(graph, { margin, containmentTags: new Set(["contains"]) }, schema);
    assertBoundsInvariant(layout, margin);

    const outerPos = layout.positions.get("P1")!;
    const outerSize = layout.nodeSizes!.get("P1")!;
    expect(outerPos.x).toBe(margin);
    expect(outerPos.y).toBe(margin);
    expect(layout.width).toBe(outerPos.x + outerSize.width + margin);
    expect(layout.height).toBe(outerPos.y + outerSize.height + margin);
  });

  it("contains both wide sibling leaves and compound nodes within layout bounds", () => {
    const graph = createGraphSnapshot({
      schema,
      nodes: [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "P" }, { id: "X" }],
      edges: [
        { id: "c1", source: "P", target: "A", tags: ["contains"] },
        { id: "c2", source: "P", target: "X", tags: ["contains"] },
        { id: "f1", source: "A", target: "X" },
      ],
    });

    const margin = 32;
    const layout = verticalLayout(graph, { margin, containmentTags: new Set(["contains"]) }, schema);
    assertBoundsInvariant(layout, margin);
  });

  it("preserves valid bounds for collapsed compound nodes and empty graphs with containment schema", () => {
    const collapsedGraph = createGraphSnapshot({
      schema,
      nodes: [{ id: "P" }, { id: "C1" }],
      edges: [{ id: "c1", source: "P", target: "C1", tags: ["contains"] }],
    });
    const collapsedLayout = verticalLayout(
      collapsedGraph,
      { margin: 32, containmentTags: new Set(["contains"]), collapsedNodes: new Set(["P"]) },
      schema,
    );
    assertBoundsInvariant(collapsedLayout, 32);

    const emptyGraph = createGraphSnapshot({ schema, nodes: [], edges: [] });
    const emptyLayout = verticalLayout(emptyGraph, { margin: 32, containmentTags: new Set(["contains"]) }, schema);
    expect(emptyLayout.width).toBeGreaterThan(0);
    expect(emptyLayout.height).toBeGreaterThan(0);
  });
});
