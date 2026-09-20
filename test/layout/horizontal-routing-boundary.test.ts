import { describe, it, expect } from "vitest";
import { routeEdgeOrthogonal } from "../../src/layout";
import { Point } from "../../src/model";

function segmentsOverlap(pathA: readonly Point[], pathB: readonly Point[]): boolean {
  for (let i = 1; i < pathA.length; i++) {
    const a1 = pathA[i - 1];
    const a2 = pathA[i];

    for (let j = 1; j < pathB.length; j++) {
      const b1 = pathB[j - 1];
      const b2 = pathB[j];

      // Exclude shared vertical source trunk before allowed stagger starts
      // All edges start at the same center X/Y, then drop vertically to their staggered allowedY.
      // So they perfectly overlap down to the first staggered allowedY.
      // If we find an overlap, we must verify if it's strictly within the allowed common trunk.
      // A common trunk goes from sourcePt to Math.min(allowedY) of both paths.
      // But we can simplify: if the overlapping segment is vertical, and both are connected to the exact same source point (index 0), it's the trunk.

      if (a1.x === a2.x && b1.x === b2.x && a1.x === b1.x) {
        const aMin = Math.min(a1.y, a2.y);
        const aMax = Math.max(a1.y, a2.y);
        const bMin = Math.min(b1.y, b2.y);
        const bMax = Math.max(b1.y, b2.y);

        const overlapStart = Math.max(aMin, bMin);
        const overlapEnd = Math.min(aMax, bMax);

        if (overlapStart < overlapEnd) {
          // Verify if this is the common source trunk
          // Trunk starts at path[0] (source) and goes down.
          const isSourceTrunkA = aMin === pathA[0].y || aMax === pathA[0].y;
          const isSourceTrunkB = bMin === pathB[0].y || bMax === pathB[0].y;

          if (isSourceTrunkA && isSourceTrunkB && pathA[0].x === pathB[0].x && pathA[0].y === pathB[0].y) {
             // It's the expected source trunk. The overlap is fine, but they shouldn't perfectly overlap
             // past the highest allowed stagger offset.

             // The highest allowed stagger offset is the min of the lowest points in their respective first segments
             const endOfTrunkA = Math.max(pathA[0].y, pathA[1].y);
             const endOfTrunkB = Math.max(pathB[0].y, pathB[1].y);
             const commonTrunkEnd = Math.min(endOfTrunkA, endOfTrunkB);

             if (overlapEnd > commonTrunkEnd) {
                 return true; // overlapping past the common trunk limit
             }

             continue; // valid shared trunk
          }

          return true;
        }
      }

      if (a1.y === a2.y && b1.y === b2.y && a1.y === b1.y) {
        const aMin = Math.min(a1.x, a2.x);
        const aMax = Math.max(a1.x, a2.x);
        const bMin = Math.min(b1.x, b2.x);
        const bMax = Math.max(b1.x, b2.x);
        if (Math.max(aMin, bMin) < Math.min(aMax, bMax)) {
          return true;
        }
      }
    }
  }
  return false;
}

describe("Horizontal Routing Boundary", () => {
  it("Horizontal Alignment Non-Overlap Property: Paths to horizontally aligned children do not perfectly overlap", () => {
    const parentId = "parent";

    const layout = {
      positions: new Map([
        [parentId, { x: 0, y: 0 }],
        ["child1", { x: 50, y: 50 }],
        ["child2", { x: 150, y: 50 }],
        ["child3", { x: 250, y: 50 }]
      ]),
      nodeSizes: new Map([
        [parentId, { width: 350, height: 150 }],
        ["child1", { width: 50, height: 50 }],
        ["child2", { width: 50, height: 50 }],
        ["child3", { width: 50, height: 50 }]
      ]),
      hierarchy: new Map([
        [parentId, { children: ["child1", "child2", "child3"], parent: null }],
        ["child1", { children: [], parent: parentId }],
        ["child2", { children: [], parent: parentId }],
        ["child3", { children: [], parent: parentId }]
      ]),
      nodeSize: { width: 100, height: 50 },
      width: 500,
      height: 500
    } as any;

    const sourcePt = { x: 150, y: -100 };

    const targetPt1 = { x: 75, y: 75 }; // Center of child1
    const targetPt2 = { x: 175, y: 75 }; // Center of child2
    const targetPt3 = { x: 275, y: 75 }; // Center of child3

    const path1 = routeEdgeOrthogonal(sourcePt, targetPt1, layout, 0, 0, 3, 1);
    const path2 = routeEdgeOrthogonal(sourcePt, targetPt2, layout, 1, 0, 3, 1);
    const path3 = routeEdgeOrthogonal(sourcePt, targetPt3, layout, 2, 0, 3, 1);

    expect(path1.length).toBeGreaterThan(0);
    expect(path2.length).toBeGreaterThan(0);
    expect(path3.length).toBeGreaterThan(0);

    const overlap12 = segmentsOverlap(path1, path2);
    const overlap23 = segmentsOverlap(path2, path3);
    const overlap13 = segmentsOverlap(path1, path3);

    expect(overlap12).toBe(false);
    expect(overlap23).toBe(false);
    expect(overlap13).toBe(false);
  });
});
