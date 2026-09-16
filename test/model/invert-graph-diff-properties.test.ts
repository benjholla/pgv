import { describe, it, expect } from "vitest";
import { createGraphSnapshot, createGraphDiff, invertGraphDiff, applyGraphDiff, graphSnapshotToJson, graphDiffToJson } from "../../src/model";

describe("invertGraphDiff Properties", () => {
    it("should satisfy the involutory property: invert(apply(base, diff), invert(base, diff)) === diff", () => {
        const base = createGraphSnapshot({
            nodes: [
                { id: "n1", tags: ["old"], attributes: { key: "val1" } },
                { id: "n2" }
            ],
            edges: [
                { id: "e1", source: "n1", target: "n2", tags: ["link"] }
            ]
        });

        const diff = createGraphDiff({
            removedNodes: ["n1"],
            removedEdges: ["e1"],
            addedNodes: [
                { id: "n1", tags: ["new"], attributes: { key: "val2" } },
                { id: "n3" }
            ],
            addedEdges: [
                { id: "e2", source: "n1", target: "n3" }
            ]
        });

        const inverseDiff = invertGraphDiff(base, diff);
        const intermediate = applyGraphDiff(base, diff);
        const originalDiff = invertGraphDiff(intermediate, inverseDiff);

        expect(graphDiffToJson(originalDiff)).toEqual(graphDiffToJson(diff));
    });

    it("should satisfy the inverse property: apply(apply(base, diff), invert(base, diff)) === base", () => {
        const base = createGraphSnapshot({
            nodes: [
                { id: "n1", tags: ["old"], attributes: { key: "val1" } },
                { id: "n2" }
            ],
            edges: [
                { id: "e1", source: "n1", target: "n2", tags: ["link"] }
            ]
        });

        const diff = createGraphDiff({
            removedNodes: ["n1"],
            removedEdges: ["e1"],
            addedNodes: [
                { id: "n1", tags: ["new"], attributes: { key: "val2" } },
                { id: "n3" }
            ],
            addedEdges: [
                { id: "e2", source: "n1", target: "n3" }
            ]
        });

        const inverseDiff = invertGraphDiff(base, diff);
        const intermediate = applyGraphDiff(base, diff);
        const final = applyGraphDiff(intermediate, inverseDiff);

        expect(graphSnapshotToJson(final)).toEqual(graphSnapshotToJson(base));
    });
});
