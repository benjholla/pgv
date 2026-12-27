import { describe, it, expect } from "vitest";
import { edgeEndpoints, verticalLayout, type Point } from "../../src/layout";
import { createGraphSnapshot } from "../../src/model";

function isStrictlyOrthogonal(path: readonly Point[]): boolean {
  if (path.length < 2) return false;
  for (let i = 1; i < path.length; i++) {
    const dx = path[i].x - path[i - 1].x;
    const dy = path[i].y - path[i - 1].y;
    if (dx !== 0 && dy !== 0) {
      return false;
    }
  }
  return true;
}

function segmentsOverlap(pathA: readonly Point[], pathB: readonly Point[]): boolean {
  for (let i = 1; i < pathA.length; i++) {
    const a1 = pathA[i - 1];
    const a2 = pathA[i];

    for (let j = 1; j < pathB.length; j++) {
      const b1 = pathB[j - 1];
      const b2 = pathB[j];

      if (a1.x === a2.x && b1.x === b2.x && a1.x === b1.x) {
        const aMin = Math.min(a1.y, a2.y);
        const aMax = Math.max(a1.y, a2.y);
        const bMin = Math.min(b1.y, b2.y);
        const bMax = Math.max(b1.y, b2.y);
        if (Math.max(aMin, bMin) < Math.min(aMax, bMax)) {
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
  it("routes fan-out edges to horizontally aligned children inside a compound container orthogonally without overlapping segments", () => {
    const schema = { containment: ["contains"] };
    const graph = createGraphSnapshot({
      schema,
      nodes: [
        { id: "src" },
        { id: "group" },
        { id: "child1" },
        { id: "child2" },
        { id: "child3" },
      ],
      edges: [
        { id: "e1", source: "src", target: "child1" },
        { id: "e2", source: "src", target: "child2" },
        { id: "e3", source: "src", target: "child3" },
        { id: "c1", source: "group", target: "child1", tags: ["contains"] },
        { id: "c2", source: "group", target: "child2", tags: ["contains"] },
        { id: "c3", source: "group", target: "child3", tags: ["contains"] },
      ],
    });

    const layout = verticalLayout(graph, { containmentTags: new Set(["contains"]) }, schema);

    const paths = ["e1", "e2", "e3"].map((edgeId) => {
      const result = edgeEndpoints(graph.edges.get(edgeId)!, layout);
      expect(result).not.toBeNull();
      expect(isStrictlyOrthogonal(result!.path)).toBe(true);
      return result!.path;
    });

    for (let i = 0; i < paths.length; i++) {
      for (let j = i + 1; j < paths.length; j++) {
        expect(segmentsOverlap(paths[i], paths[j])).toBe(false);
      }
    }
  });

  it("routes 5-way fan-out and 4-way fan-in across horizontally aligned nodes orthogonally without overlapping segments", () => {
    const fanOutGraph = createGraphSnapshot({
      nodes: [{ id: "s" }, { id: "c1" }, { id: "c2" }, { id: "c3" }, { id: "c4" }, { id: "c5" }],
      edges: [
        { id: "e1", source: "s", target: "c1" },
        { id: "e2", source: "s", target: "c2" },
        { id: "e3", source: "s", target: "c3" },
        { id: "e4", source: "s", target: "c4" },
        { id: "e5", source: "s", target: "c5" },
      ],
    });
    const fanOutLayout = verticalLayout(fanOutGraph);
    const fanOutPaths = ["e1", "e2", "e3", "e4", "e5"].map((edgeId) => {
      const res = edgeEndpoints(fanOutGraph.edges.get(edgeId)!, fanOutLayout)!;
      expect(isStrictlyOrthogonal(res.path)).toBe(true);
      return res.path;
    });
    for (let i = 0; i < fanOutPaths.length; i++) {
      for (let j = i + 1; j < fanOutPaths.length; j++) {
        expect(segmentsOverlap(fanOutPaths[i], fanOutPaths[j])).toBe(false);
      }
    }

    const fanInGraph = createGraphSnapshot({
      nodes: [{ id: "p1" }, { id: "p2" }, { id: "p3" }, { id: "p4" }, { id: "t" }],
      edges: [
        { id: "e1", source: "p1", target: "t" },
        { id: "e2", source: "p2", target: "t" },
        { id: "e3", source: "p3", target: "t" },
        { id: "e4", source: "p4", target: "t" },
      ],
    });
    const fanInLayout = verticalLayout(fanInGraph);
    const fanInPaths = ["e1", "e2", "e3", "e4"].map((edgeId) => {
      const res = edgeEndpoints(fanInGraph.edges.get(edgeId)!, fanInLayout)!;
      expect(isStrictlyOrthogonal(res.path)).toBe(true);
      return res.path;
    });
    for (let i = 0; i < fanInPaths.length; i++) {
      for (let j = i + 1; j < fanInPaths.length; j++) {
        expect(segmentsOverlap(fanInPaths[i], fanInPaths[j])).toBe(false);
      }
    }
  });
});
