import { describe, it, expect } from "vitest";
import { createGraphSnapshot, createGraphDiff, applyGraphDiff, GraphModelError } from "../../src/model";

describe("applyGraphDiff Concurrent Structural Invariants", () => {
    it("throws a GraphModelError if a diff attempts to add an edge where the source or target nodes are removed by the diff itself", () => {
        const base = createGraphSnapshot({
            nodes: [{ id: "n1" }, { id: "n2" }],
            edges: []
        });

        const diff = createGraphDiff({
            removedNodes: ["n1"],
            removedEdges: [],
            addedNodes: [],
            addedEdges: [{ id: "e1", source: "n1", target: "n2" }]
        });

        expect(() => applyGraphDiff(base, diff)).toThrow(GraphModelError);
        expect(() => applyGraphDiff(base, diff)).toThrow(/references missing source/);
    });
});
