import { describe, it, expect } from "vitest";
import { routeEdgeOrthogonal } from "../../src/layout";

describe("edgeRouting Overlap Property", () => {
    it("Horizontal Alignment Non-Overlap Property: Algorithm prevents overlapping paths for horizontally aligned edges", () => {
        // Need to test that two edges connecting to horizontally aligned children from same source
        // do not overlap using A* pathfinding.
        // We simulate this by requesting two routes with identical source and target coordinates,
        // but different staggering indices (outIndex).
        const sourcePt = { x: 50, y: 50 };
        const targetPt = { x: 50, y: 150 };

        const emptyLayout = {
            positions: new Map(),
            nodeSizes: new Map(),
            hierarchy: new Map(),
            nodeSize: { width: 50, height: 50 },
            width: 500,
            height: 500
        } as any;

        // Route two edges with different outIndex, keeping inIndex the same to simulate
        // horizontally aligned children being connected to from the same parent point.
        const path1 = routeEdgeOrthogonal(sourcePt, targetPt, emptyLayout, 0, 0, 2, 1);
        const path2 = routeEdgeOrthogonal(sourcePt, targetPt, emptyLayout, 1, 0, 2, 1);

        // A straight line is 2 points. When algorithm avoids overlap, it introduces turning points.
        // We strip the endpoints to compare the internal path segments.
        const midPath1 = path1.slice(1, -1);
        const midPath2 = path2.slice(1, -1);

        // The inner routing paths should not be identical because the algorithm should have
        // penalized overlapping turning points differently based on outIndex vs inIndex checks.
        expect(midPath1).not.toEqual(midPath2);
    });
});
