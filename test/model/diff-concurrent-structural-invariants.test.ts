import { describe, it, expect } from "vitest";
import { createGraphSnapshot, createGraphDiff, applyGraphDiff, GraphModelError } from "../../src/model";

describe("applyGraphDiff Concurrent Structural Invariants", () => {
  it("throws GraphModelError when a diff removes a node and simultaneously adds an edge from it", () => {
    const base = createGraphSnapshot({
      nodes: [{ id: "n1" }, { id: "n2" }],
      edges: [],
    });

    const diff = createGraphDiff({
      removedNodes: ["n1"],
      addedEdges: [{ id: "e1", source: "n1", target: "n2" }],
    });

    expect(() => applyGraphDiff(base, diff)).toThrow(GraphModelError);
    expect(() => applyGraphDiff(base, diff)).toThrow(/references missing source/);
    expect(base.nodes.has("n1")).toBe(true);
    expect(base.edges.size).toBe(0);
  });

  it("throws GraphModelError when a diff removes a node and simultaneously adds an edge to it", () => {
    const base = createGraphSnapshot({
      nodes: [{ id: "n1" }, { id: "n2" }],
      edges: [],
    });

    const diff = createGraphDiff({
      removedNodes: ["n2"],
      addedEdges: [{ id: "e1", source: "n1", target: "n2" }],
    });

    expect(() => applyGraphDiff(base, diff)).toThrow(GraphModelError);
    expect(() => applyGraphDiff(base, diff)).toThrow(/references missing target/);
  });

  it("allows replacing a node and adding an incident edge in the same diff", () => {
    const base = createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { version: { integer: 1 } } }, { id: "n2" }],
      edges: [],
    });

    const diff = createGraphDiff({
      removedNodes: ["n1"],
      addedNodes: [{ id: "n1", attributes: { version: { integer: 2 } } }],
      addedEdges: [{ id: "e1", source: "n1", target: "n2" }],
    });

    const next = applyGraphDiff(base, diff);
    expect(next.nodes.get("n1")?.attributes.version).toEqual({ integer: 2 });
    expect(next.edges.get("e1")?.source).toBe("n1");
    expect(next.edges.get("e1")?.target).toBe("n2");
  });

  it("allows removing a node together with its incident edges in the same diff", () => {
    const base = createGraphSnapshot({
      nodes: [{ id: "n1" }, { id: "n2" }],
      edges: [{ id: "e1", source: "n1", target: "n2" }],
    });

    const diff = createGraphDiff({
      removedNodes: ["n1"],
      removedEdges: ["e1"],
    });

    const next = applyGraphDiff(base, diff);
    expect(next.nodes.has("n1")).toBe(false);
    expect(next.edges.has("e1")).toBe(false);
    expect(next.nodes.has("n2")).toBe(true);
  });
});
