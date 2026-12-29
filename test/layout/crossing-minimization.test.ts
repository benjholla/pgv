import { describe, it, expect } from "vitest";
import { createGraphSnapshot } from "../../src/model";
import { countBilayerCrossings, insertDummyNodes, verticalLayout } from "../../src/layout";
import { minimizeCrossings } from "../../src/layout/crossing";

function naiveBilayerCrossings(
  upper: readonly string[],
  lower: readonly string[],
  downAdj: ReadonlyMap<string, readonly string[]>,
): number {
  const lowerPos = new Map(lower.map((id, i) => [id, i]));
  const edges: [number, number][] = [];
  for (let u = 0; u < upper.length; u++) {
    for (const vId of downAdj.get(upper[u]) ?? []) {
      const v = lowerPos.get(vId);
      if (v !== undefined) edges.push([u, v]);
    }
  }
  let count = 0;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const [u1, v1] = edges[i];
      const [u2, v2] = edges[j];
      if ((u1 < u2 && v1 > v2) || (u1 > u2 && v1 < v2)) {
        count++;
      }
    }
  }
  return count;
}

describe("Stage 3 & 4: Dummy nodes, Barth-Jünger-Mutzel counting, and hierarchical crossing minimization", () => {
  it("Barth-Jünger-Mutzel matches naive pairwise crossing count across random bipartite graphs", () => {
    let seed = 424242;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

    for (let trial = 0; trial < 30; trial++) {
      const p = 2 + Math.floor(rnd() * 14);
      const q = 2 + Math.floor(rnd() * 14);
      const upper = Array.from({ length: p }, (_, i) => `u${i}`);
      const lower = Array.from({ length: q }, (_, i) => `v${i}`);
      const downAdj = new Map<string, string[]>();
      for (const u of upper) {
        const list: string[] = [];
        for (const v of lower) {
          if (rnd() < 0.35) list.push(v);
          // Occasional parallel edge
          if (rnd() < 0.08) list.push(v);
        }
        downAdj.set(u, list);
      }

      const fast = countBilayerCrossings(upper, lower, downAdj);
      const exact = naiveBilayerCrossings(upper, lower, downAdj);
      expect(fast).toBe(exact);
    }
  });

  it("splits long edges into dummy nodes with LCA compound parent assignment", () => {
    // root -> { P1 -> { a1, a2 }, P2 -> { b1 } }, plus external ext
    // Intra-compound long edge: a1 (rank 0) -> a2 (rank 2) => dummy parent = P1
    // Sibling-compound long edge: a1 (rank 0) -> b1 (rank 2) => dummy parent = root
    // External-to-compound long edge: ext (rank 0) -> b1 (rank 2) => dummy parent = null
    const depths = new Map<string, number>([
      ["a1", 0],
      ["ext", 0],
      ["mid", 1],
      ["a2", 2],
      ["b1", 2],
    ]);
    const hierarchyParent = new Map<string, string | null>([
      ["root", null],
      ["P1", "root"],
      ["P2", "root"],
      ["a1", "P1"],
      ["a2", "P1"],
      ["b1", "P2"],
      ["mid", "P1"],
      ["ext", null],
    ]);
    const edges = [
      { id: "intra", originalSource: "a1", originalTarget: "a2", source: "a1", target: "a2", reversed: false },
      { id: "cross", originalSource: "a1", originalTarget: "b1", source: "a1", target: "b1", reversed: false },
      { id: "fromExt", originalSource: "ext", originalTarget: "b1", source: "ext", target: "b1", reversed: false },
      { id: "short1", originalSource: "a1", originalTarget: "mid", source: "a1", target: "mid", reversed: false },
      { id: "short2", originalSource: "mid", originalTarget: "a2", source: "mid", target: "a2", reversed: false },
    ];

    const layered = insertDummyNodes(["a1", "a2", "b1", "ext", "mid"], depths, edges, hierarchyParent);

    expect(layered.dummyNodes.size).toBe(3);

    const intraChain = layered.edgeChains.get("intra")!;
    expect(intraChain.length).toBe(3);
    expect(layered.nodeParent.get(intraChain[1])).toBe("P1");

    const crossChain = layered.edgeChains.get("cross")!;
    expect(crossChain.length).toBe(3);
    expect(layered.nodeParent.get(crossChain[1])).toBe("root");

    const extChain = layered.edgeChains.get("fromExt")!;
    expect(extChain.length).toBe(3);
    expect(layered.nodeParent.get(extChain[1])).toBeNull();
  });

  it("untangles a crossed bipartite graph (X-crossing) to zero crossings", () => {
    // Alphabetical IDs cause a crossing if unordered: A -> Z, B -> Y (A < B, Y < Z)
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }, { id: "Y" }, { id: "Z" }],
      edges: [
        { id: "e1", source: "A", target: "Z" },
        { id: "e2", source: "B", target: "Y" },
      ],
    });

    const layout = verticalLayout(graph);
    const xA = layout.positions.get("A")!.x;
    const xB = layout.positions.get("B")!.x;
    const xY = layout.positions.get("Y")!.x;
    const xZ = layout.positions.get("Z")!.x;

    // A and Z must be on the same side relative to B and Y (0 crossings)
    expect(Math.sign(xA - xB)).toBe(Math.sign(xZ - xY));
  });

  it("keeps each compound's children strictly contiguous on every rank and orders multi-rank siblings consistently", () => {
    // Compound P1 has children {a1, a2} on rank 0 and {a3} on rank 1
    // Compound P2 has children {b1, b2} on rank 0 and {b3} on rank 1
    // Cross-edges try to pull a2 toward b3 and b1 toward a3, yet P1 and P2 must remain contiguous
    // and appear in the same left-to-right order on both rank 0 and rank 1!
    const schema = { containment: ["contains"] };
    const graph = createGraphSnapshot({
      schema,
      nodes: [
        { id: "P1" },
        { id: "P2" },
        { id: "a1" },
        { id: "a2" },
        { id: "a3" },
        { id: "b1" },
        { id: "b2" },
        { id: "b3" },
      ],
      edges: [
        { id: "c1", source: "P1", target: "a1", tags: ["contains"] },
        { id: "c2", source: "P1", target: "a2", tags: ["contains"] },
        { id: "c3", source: "P1", target: "a3", tags: ["contains"] },
        { id: "c4", source: "P2", target: "b1", tags: ["contains"] },
        { id: "c5", source: "P2", target: "b2", tags: ["contains"] },
        { id: "c6", source: "P2", target: "b3", tags: ["contains"] },
        { id: "e1", source: "a1", target: "a3" },
        { id: "e2", source: "a2", target: "b3" },
        { id: "e3", source: "b1", target: "a3" },
        { id: "e4", source: "b2", target: "b3" },
      ],
    });

    const layout = verticalLayout(graph, {}, schema);

    const x = (id: string) => layout.positions.get(id)!.x;
    const p1Rank0Min = Math.min(x("a1"), x("a2"));
    const p1Rank0Max = Math.max(x("a1"), x("a2"));
    const p2Rank0Min = Math.min(x("b1"), x("b2"));
    const p2Rank0Max = Math.max(x("b1"), x("b2"));

    // Contiguity on rank 0: P1's children and P2's children occupy disjoint X intervals
    const p1LeftOnRank0 = p1Rank0Max < p2Rank0Min;
    const p2LeftOnRank0 = p2Rank0Max < p1Rank0Min;
    expect(p1LeftOnRank0 || p2LeftOnRank0).toBe(true);

    // Consistency across ranks: same relative order on rank 1
    const p1LeftOnRank1 = x("a3") < x("b3");
    expect(p1LeftOnRank1).toBe(p1LeftOnRank0);
  });

  it("achieves near-zero topological crossings on multi-layer reverse call topology", () => {
    // Two subtrees feeding a shared sink plus a long edge skipping a rank
    const depths = new Map<string, number>([
      ["r1", 0],
      ["r2", 0],
      ["m1", 1],
      ["m2", 1],
      ["sink", 2],
    ]);
    const parents = new Map<string, string | null>([
      ["r1", null],
      ["r2", null],
      ["m1", null],
      ["m2", null],
      ["sink", null],
    ]);
    const edges = [
      { id: "e1", originalSource: "r1", originalTarget: "m2", source: "r1", target: "m2", reversed: false },
      { id: "e2", originalSource: "r2", originalTarget: "m1", source: "r2", target: "m1", reversed: false },
      { id: "e3", originalSource: "r1", originalTarget: "sink", source: "r1", target: "sink", reversed: false },
      { id: "e4", originalSource: "m1", originalTarget: "sink", source: "m1", target: "sink", reversed: false },
      { id: "e5", originalSource: "m2", originalTarget: "sink", source: "m2", target: "sink", reversed: false },
    ];
    const layered = insertDummyNodes(["r1", "r2", "m1", "m2", "sink"], depths, edges, parents);
    const res = minimizeCrossings(layered);
    expect(res.totalCrossings).toBe(0);
  });
});
