import { describe, it, expect } from "vitest";
import { edgeEndpoints } from "../../src/layout";
import { GraphEdge, LayoutSnapshot } from "../../src/model";

describe("edgeEndpoints Properties", () => {
    it("No-Stagger Property: endpoints of a single isolated edge are exactly centered horizontally", () => {
        const layout: Partial<LayoutSnapshot> = {
            positions: new Map([
                ["source", { x: 0, y: 0 }],
                ["target", { x: 0, y: 200 }]
            ]),
            nodeSizes: new Map([
                ["source", { width: 100, height: 50 }],
                ["target", { width: 100, height: 50 }]
            ]),
            routingHints: new Map([
                ["source", { outEdges: ["e1"], inEdges: [] }],
                ["target", { outEdges: [], inEdges: ["e1"] }]
            ]),
        };

        const edge: GraphEdge = { id: "e1", source: "source", target: "target" };
        const result = edgeEndpoints(edge, layout as LayoutSnapshot);

        expect(result).not.toBeNull();
        expect(result!.path).toBeDefined();

        const path = result!.path;
        expect(path.length).toBeGreaterThan(0);

        const sourcePt = path[0];
        const targetPt = path[path.length - 1];

        // Center of source node horizontally is 50. Vertical is at bottom (50).
        expect(sourcePt.x).toBe(50);
        expect(sourcePt.y).toBe(50);

        // Center of target node horizontally is 50. Vertical is at top (200).
        expect(targetPt.x).toBe(50);
        expect(targetPt.y).toBe(200);
    });
});
