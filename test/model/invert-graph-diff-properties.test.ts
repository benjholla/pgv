import { describe, it, expect } from "vitest";
import { createGraphSnapshot, createGraphDiff, invertGraphDiff, GraphModelError } from "../../src/model";

describe("invertGraphDiff Boundary Tests", () => {
    it("Involutory Property of inverse differences with removals and replacements", () => {
        const base = createGraphSnapshot({
            nodes: [{ id: "n1", attributes: { title: "old" } }],
            edges: []
        });

        // A diff that replaces n1 and adds n2
        const diff = createGraphDiff({
            removedNodes: ["n1"],
            addedNodes: [
                { id: "n1", attributes: { title: "new" } },
                { id: "n2" }
            ],
            addedEdges: []
        });

        // This is conceptually allowed
        const invDiff = invertGraphDiff(base, diff);

        expect(invDiff.removedNodes).toContain("n2");
        expect(invDiff.removedNodes).toContain("n1");
        expect(invDiff.addedNodes.length).toBe(1);
        expect(invDiff.addedNodes[0].id).toBe("n1");
        expect(invDiff.addedNodes[0].attributes?.title).toBe("old");
    });
});
