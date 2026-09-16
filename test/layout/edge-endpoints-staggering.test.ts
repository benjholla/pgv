import { describe, it, expect } from "vitest";
import { edgeEndpoints } from "../../src/layout";
import { GraphEdge } from "../../src/model";

describe("edgeEndpoints Exact Geometrical Centers Property", () => {
    it("Must not apply any horizontal stagger offset to the endpoints of single, isolated edges", () => {
        const fakeEdge: GraphEdge = { id: "e1", source: "A", target: "B", tags: [], attributes: {} };
        const fakeLayout = {
            width: 100, height: 100,
            nodeSizes: new Map([
                ["A", { width: 50, height: 50 }],
                ["B", { width: 50, height: 50 }]
            ]),
            positions: new Map([
                ["A", { x: 0, y: 0 }],
                ["B", { x: 0, y: 100 }]
            ]),
            edgeRouting: new Map([
                // For a single isolated edge, outTotal and inTotal should be 1, offset 0.
                ["e1", { sourceOffsetPx: 0, targetOffsetPx: 0, outIndex: 0, inIndex: 0, outTotal: 1, inTotal: 1 }]
            ]),
            routingHints: new Map(),
            renderOrder: [],
            nodeSize: { width: 50, height: 50 },
            hierarchy: new Map()
        } as any;

        const result = edgeEndpoints(fakeEdge, fakeLayout);

        expect(result).not.toBeNull();

        // Exact geometric center calculation:
        // Source node 'A': x=0, width=50 -> center X = 25
        // Target node 'B': x=0, width=50 -> center X = 25

        const path = result!.path;

        // Ensure the source and target endpoints are exactly at X = 25
        expect(path[0].x).toBe(25);
        expect(path[path.length - 1].x).toBe(25);
    });
});
