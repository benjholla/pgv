import { describe, it, expect } from "vitest";
import { createGraphSnapshot, createGraphDiff, applyGraphDiff, GraphModelError } from "../../src/model";

describe("applyGraphDiff edge structural integrity", () => {
    it("throws when diff adds an edge referencing a node that is removed by the diff itself", () => {
        const base = createGraphSnapshot({
            nodes: [{ id: "n1" }, { id: "n2" }],
            edges: []
        });

        // The diff removes n1 but tries to add an edge from n1
        const diff = createGraphDiff({
            removedNodes: ["n1"],
            addedEdges: [{ id: "e1", source: "n1", target: "n2" }]
        });

        expect(() => applyGraphDiff(base, diff)).toThrow(GraphModelError);
        expect(() => applyGraphDiff(base, diff)).toThrow(/references missing source/i);
    });

    it("throws when diff adds an edge referencing a node that is removed by the diff itself (target missing)", () => {
        const base = createGraphSnapshot({
            nodes: [{ id: "n1" }, { id: "n2" }],
            edges: []
        });

        // The diff removes n2 but tries to add an edge to n2
        const diff = createGraphDiff({
            removedNodes: ["n2"],
            addedEdges: [{ id: "e1", source: "n1", target: "n2" }]
        });

        expect(() => applyGraphDiff(base, diff)).toThrow(GraphModelError);
        expect(() => applyGraphDiff(base, diff)).toThrow(/references missing target/i);
    });
});
