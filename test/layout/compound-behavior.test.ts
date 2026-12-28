import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { createGraphSnapshot, type GraphSchema, type GraphSnapshotJson } from "../../src/model";
import { edgeEndpoints, verticalLayout, type LayoutSnapshot } from "../../src/layout";

const schema: GraphSchema = { containment: ["contains"] };

function isAncestor(layout: LayoutSnapshot, ancestorId: string, nodeId: string): boolean {
  let curr = layout.hierarchy?.get(nodeId)?.parent ?? null;
  while (curr !== null) {
    if (curr === ancestorId) return true;
    curr = layout.hierarchy?.get(curr)?.parent ?? null;
  }
  return false;
}

function assertNoNonNestedOverlaps(layout: LayoutSnapshot): void {
  const ids = Array.from(layout.positions.keys());
  const overlaps: string[] = [];

  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const aId = ids[i];
      const bId = ids[j];
      if (isAncestor(layout, aId, bId) || isAncestor(layout, bId, aId)) {
        continue;
      }

      const aPos = layout.positions.get(aId)!;
      const aSize = layout.nodeSizes?.get(aId) ?? layout.nodeSize;
      const bPos = layout.positions.get(bId)!;
      const bSize = layout.nodeSizes?.get(bId) ?? layout.nodeSize;

      const disjoint =
        aPos.x + aSize.width <= bPos.x ||
        bPos.x + bSize.width <= aPos.x ||
        aPos.y + aSize.height <= bPos.y ||
        bPos.y + bSize.height <= aPos.y;

      if (!disjoint) {
        overlaps.push(`${aId} overlaps ${bId}`);
      }
    }
  }

  expect(overlaps).toEqual([]);
}

function assertChildInsideParent(layout: LayoutSnapshot, parentId: string, childId: string): void {
  const pPos = layout.positions.get(parentId);
  const cPos = layout.positions.get(childId);
  expect(pPos).toBeDefined();
  expect(cPos).toBeDefined();

  const pSize = layout.nodeSizes?.get(parentId) ?? layout.nodeSize;
  const cSize = layout.nodeSizes?.get(childId) ?? layout.nodeSize;

  expect(cPos!.x).toBeGreaterThanOrEqual(pPos!.x);
  expect(cPos!.y).toBeGreaterThanOrEqual(pPos!.y);
  expect(cPos!.x + cSize.width).toBeLessThanOrEqual(pPos!.x + pSize.width);
  expect(cPos!.y + cSize.height).toBeLessThanOrEqual(pPos!.y + pSize.height);
}

function assertOrthogonalPath(
  endpoints: NonNullable<ReturnType<typeof edgeEndpoints>>,
): void {
  const { path, source, target } = endpoints;
  expect(path.length).toBeGreaterThanOrEqual(2);
  expect(path[0]).toEqual(source);
  expect(path[path.length - 1]).toEqual(target);
  for (let i = 1; i < path.length; i++) {
    const dx = Math.abs(path[i].x - path[i - 1].x);
    const dy = Math.abs(path[i].y - path[i - 1].y);
    expect(Number.isFinite(path[i].x) && Number.isFinite(path[i].y)).toBe(true);
    expect(dx < 1e-6 || dy < 1e-6).toBe(true);
  }
}

describe("Compound Node Layout and Routing Behavior", () => {
  const nestedGraph = createGraphSnapshot({
    schema,
    nodes: [
      { id: "root" },
      { id: "modA" },
      { id: "modB" },
      { id: "a1" },
      { id: "a2" },
      { id: "b1" },
      { id: "ext" },
    ],
    edges: [
      { id: "c-root-a", source: "root", target: "modA", tags: ["contains"] },
      { id: "c-root-b", source: "root", target: "modB", tags: ["contains"] },
      { id: "c-a-1", source: "modA", target: "a1", tags: ["contains"] },
      { id: "c-a-2", source: "modA", target: "a2", tags: ["contains"] },
      { id: "c-b-1", source: "modB", target: "b1", tags: ["contains"] },
      // Intra-compound edge
      { id: "e-a1-a2", source: "a1", target: "a2", tags: ["call"] },
      // Cross-compound edge between sibling containers
      { id: "e-a2-b1", source: "a2", target: "b1", tags: ["call"] },
      // Edge crossing into top-level compound from external node
      { id: "e-ext-a1", source: "ext", target: "a1", tags: ["call"] },
    ],
  });

  it("nests multi-level expanded compounds with padding and header, and records full hierarchy", () => {
    const layout = verticalLayout(nestedGraph, {}, schema);

    expect(layout.hierarchy).toBeDefined();
    expect(layout.hierarchy!.get("root")?.parent).toBeNull();
    expect(layout.hierarchy!.get("root")?.children).toEqual(["modA", "modB"]);
    expect(layout.hierarchy!.get("modA")?.parent).toBe("root");
    expect(layout.hierarchy!.get("modA")?.children).toEqual(["a1", "a2"]);
    expect(layout.hierarchy!.get("modB")?.parent).toBe("root");
    expect(layout.hierarchy!.get("modB")?.children).toEqual(["b1"]);
    expect(layout.hierarchy!.get("ext")?.parent).toBeNull();

    // Every visible node and compound parent has a position and size
    for (const id of ["root", "modA", "modB", "a1", "a2", "b1", "ext"]) {
      expect(layout.positions.has(id)).toBe(true);
      expect(layout.nodeSizes?.has(id)).toBe(true);
    }

    // Children stay strictly inside their parents at every nesting level
    assertChildInsideParent(layout, "modA", "a1");
    assertChildInsideParent(layout, "modA", "a2");
    assertChildInsideParent(layout, "modB", "b1");
    assertChildInsideParent(layout, "root", "modA");
    assertChildInsideParent(layout, "root", "modB");

    // Parent header leaves vertical clearance above highest child
    const modAPos = layout.positions.get("modA")!;
    const minAChildY = Math.min(layout.positions.get("a1")!.y, layout.positions.get("a2")!.y);
    expect(minAChildY - modAPos.y).toBeGreaterThanOrEqual(40);
  });

  it("routes edges across compound boundaries while excluding containment edges", () => {
    const layout = verticalLayout(nestedGraph, {}, schema);

    for (const containmentId of ["c-root-a", "c-root-b", "c-a-1", "c-a-2", "c-b-1"]) {
      expect(layout.edgeRouting?.has(containmentId)).toBe(false);
    }

    for (const callId of ["e-a1-a2", "e-a2-b1", "e-ext-a1"]) {
      expect(layout.edgeRouting?.has(callId)).toBe(true);
      const ep = edgeEndpoints(nestedGraph.edges.get(callId)!, layout);
      expect(ep).not.toBeNull();
      assertOrthogonalPath(ep!);
    }
  });

  it("collapses an inner compound node, hides its children, preserves hierarchy metadata, and keeps it inside outer parent", () => {
    const expanded = verticalLayout(nestedGraph, {}, schema);
    const collapsed = verticalLayout(nestedGraph, { collapsedNodes: new Set(["modA"]) }, schema);

    // modA becomes a compact 36px box; its children are omitted from positions
    expect(collapsed.positions.has("modA")).toBe(true);
    expect(collapsed.nodeSizes?.get("modA")?.height).toBe(36);
    expect(collapsed.positions.has("a1")).toBe(false);
    expect(collapsed.positions.has("a2")).toBe(false);

    // Sibling compound and external node remain visible
    expect(collapsed.positions.has("root")).toBe(true);
    expect(collapsed.positions.has("modB")).toBe(true);
    expect(collapsed.positions.has("b1")).toBe(true);
    expect(collapsed.positions.has("ext")).toBe(true);

    // Hierarchy retains children list so renderer can display hidden-element counts
    expect(collapsed.hierarchy?.get("modA")?.children).toEqual(["a1", "a2"]);

    // Collapsed inner compound remains strictly contained in its expanded parent
    assertChildInsideParent(collapsed, "root", "modA");
    assertChildInsideParent(collapsed, "root", "modB");
    assertChildInsideParent(collapsed, "modB", "b1");

    // Edges whose endpoints are hidden descendants return null from edgeEndpoints
    expect(edgeEndpoints(nestedGraph.edges.get("e-a1-a2")!, collapsed)).toBeNull();
    expect(edgeEndpoints(nestedGraph.edges.get("e-a2-b1")!, collapsed)).toBeNull();
    expect(edgeEndpoints(nestedGraph.edges.get("e-ext-a1")!, collapsed)).toBeNull();

    // Expanding again restores exact initial geometry (collapse-then-expand round-trip)
    const reExpanded = verticalLayout(nestedGraph, { collapsedNodes: new Set() }, schema);
    expect(reExpanded.width).toBe(expanded.width);
    expect(reExpanded.height).toBe(expanded.height);
    expect(reExpanded.positions).toEqual(expanded.positions);
    expect(reExpanded.nodeSizes).toEqual(expanded.nodeSizes);
    expect(reExpanded.edgeRouting).toEqual(expanded.edgeRouting);
  });

  it("collapses an outer compound node and hides all nested compound and leaf descendants", () => {
    const collapsed = verticalLayout(nestedGraph, { collapsedNodes: new Set(["root"]) }, schema);

    expect(collapsed.positions.has("root")).toBe(true);
    expect(collapsed.positions.has("ext")).toBe(true);
    expect(collapsed.nodeSizes?.get("root")?.height).toBe(36);

    for (const hiddenId of ["modA", "modB", "a1", "a2", "b1"]) {
      expect(collapsed.positions.has(hiddenId)).toBe(false);
    }

    // Full hierarchy is preserved for renderer hidden-count computation
    expect(collapsed.hierarchy?.get("root")?.children).toEqual(["modA", "modB"]);
    expect(collapsed.hierarchy?.get("modA")?.children).toEqual(["a1", "a2"]);
  });

  it("handles direct edges between compound nodes when collapsed, including newly visible cycles", () => {
    const cyclicParentGraph = createGraphSnapshot({
      schema,
      nodes: [
        { id: "P1" },
        { id: "P2" },
        { id: "c1" },
        { id: "c2" },
      ],
      edges: [
        { id: "cont1", source: "P1", target: "c1", tags: ["contains"] },
        { id: "cont2", source: "P2", target: "c2", tags: ["contains"] },
        { id: "e-c1-c2", source: "c1", target: "c2", tags: ["call"] },
        // Direct edges between parents form a cycle when both parents are collapsed into nodeIds
        { id: "e-p1-p2", source: "P1", target: "P2", tags: ["dep"] },
        { id: "e-p2-p1", source: "P2", target: "P1", tags: ["dep"] },
      ],
    });

    const collapsed = verticalLayout(
      cyclicParentGraph,
      { collapsedNodes: new Set(["P1", "P2"]) },
      schema,
    );

    expect(collapsed.positions.has("P1")).toBe(true);
    expect(collapsed.positions.has("P2")).toBe(true);
    expect(collapsed.positions.has("c1")).toBe(false);
    expect(collapsed.positions.has("c2")).toBe(false);

    const ep1 = edgeEndpoints(cyclicParentGraph.edges.get("e-p1-p2")!, collapsed);
    const ep2 = edgeEndpoints(cyclicParentGraph.edges.get("e-p2-p1")!, collapsed);
    expect(ep1).not.toBeNull();
    expect(ep2).not.toBeNull();
    assertOrthogonalPath(ep1!);
    assertOrthogonalPath(ep2!);
  });

  // Target invariant: no two visible nodes or compound containers may overlap unless
  // one is an ancestor of the other in `layout.hierarchy`.
  // Currently fails because post-hoc compound wrapping (`pad=40`, `header=40`) does not
  // reserve horizontal/vertical compound spacing or enforce consistent sibling ordering.
  // Path to re-enablement: promote `it.fails` to `it` once Stage 4–5 (hierarchical
  // crossing minimization + compound-aware Brandes-Köpf coordinate assignment) land.
  it.fails("keeps all non-nested nodes and containers strictly disjoint on nestedGraph (expanded and collapsed)", () => {
    const expanded = verticalLayout(nestedGraph, {}, schema);
    assertNoNonNestedOverlaps(expanded);

    const collapsedInner = verticalLayout(nestedGraph, { collapsedNodes: new Set(["modA"]) }, schema);
    assertNoNonNestedOverlaps(collapsedInner);
  });

  // Same target invariant on the real 67-node Xinu call graph (`Xinu -> *.c -> functions`).
  // Currently produces 93 overlaps (62 sibling `.c` overlaps + 31 unrelated collisions).
  // Promote `it.fails` to `it` once Stage 4–5 compound bounds/padding reservation lands.
  it.fails("keeps all non-nested nodes and containers strictly disjoint on sample-call-graph.json", () => {
    const callGraphPath = path.resolve(
      __dirname,
      "../../examples/vite-blog/public/sample-call-graph.json",
    );
    const json = JSON.parse(fs.readFileSync(callGraphPath, "utf8")) as GraphSnapshotJson;
    const callGraph = createGraphSnapshot(json);

    const expanded = verticalLayout(callGraph, {
      nodeWidth: 240,
      nodeHeight: 94,
      layerSpacing: 152,
      nodeSpacing: 290,
      margin: 36,
    });
    assertNoNonNestedOverlaps(expanded);

    // Collapsing a single translation unit (`freebuf.c`, id "19367") should also remain overlap-free
    const collapsedUnit = verticalLayout(callGraph, {
      nodeWidth: 240,
      nodeHeight: 94,
      layerSpacing: 152,
      nodeSpacing: 290,
      margin: 36,
      collapsedNodes: new Set(["19367"]),
    });
    assertNoNonNestedOverlaps(collapsedUnit);
  });
});
