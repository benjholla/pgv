import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  createGraphSnapshot,
  isContainmentEdge,
  resolveNodeTitle,
  type GraphSchema,
  type GraphSnapshot,
  type GraphSnapshotJson,
} from "../../src/model";
import { edgeEndpoints, verticalLayout, type LayoutSnapshot } from "../../src/layout";
import {
  COMPOUND_HEADER,
  COMPOUND_HEADER_TOGGLE_CLEAR,
  estimateCompoundHeaderTitleWidth,
} from "../../src/layout/coordinates";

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

  // Strict disjoint-ancestry non-overlap invariant: no two visible nodes or compound
  // containers may overlap unless one is an ancestor of the other in `layout.hierarchy`.
  it("keeps all non-nested nodes and containers strictly disjoint on nestedGraph (expanded and collapsed)", () => {
    const expanded = verticalLayout(nestedGraph, {}, schema);
    assertNoNonNestedOverlaps(expanded);

    const collapsedInner = verticalLayout(nestedGraph, { collapsedNodes: new Set(["modA"]) }, schema);
    assertNoNonNestedOverlaps(collapsedInner);
  });

  // Same non-overlap invariant on the real 67-node Xinu call graph (`Xinu -> *.c -> functions`).
  it("keeps all non-nested nodes and containers strictly disjoint on sample-call-graph.json", () => {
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

  /**
   * Asserts that no routed non-containment edge segment intersects the reserved title area
   * (left) or collapse-toggle area (right) of any expanded compound node header.
   */
  function assertNoCompoundHeaderCollisions(
    graph: GraphSnapshot,
    layout: LayoutSnapshot,
    effectiveSchema?: GraphSchema,
  ): void {
    const schemaToUse = effectiveSchema ?? graph.schema;
    const containment = new Set(schemaToUse?.containment ?? []);
    const headerZones: {
      id: string;
      title: string;
      kind: "title" | "toggle";
      x1: number;
      x2: number;
      y1: number;
      y2: number;
    }[] = [];

    for (const [id, entry] of layout.hierarchy ?? []) {
      if (entry.children.length === 0) continue;
      // Only expanded compound containers (those with at least one positioned child) render a header bar
      if (!entry.children.some((c) => layout.positions.has(c))) continue;
      const pos = layout.positions.get(id);
      const size = layout.nodeSizes?.get(id) ?? layout.nodeSize;
      if (!pos) continue;

      const node = graph.nodes.get(id);
      const title = node ? resolveNodeTitle(node, schemaToUse) : id;
      const titleW = Math.min(size.width, estimateCompoundHeaderTitleWidth(title));
      const headerBottom = pos.y + Math.min(COMPOUND_HEADER, size.height);

      headerZones.push({
        id,
        title,
        kind: "title",
        x1: pos.x,
        x2: pos.x + titleW,
        y1: pos.y,
        y2: headerBottom,
      });

      const toggleLeft = Math.max(pos.x + titleW, pos.x + size.width - COMPOUND_HEADER_TOGGLE_CLEAR);
      if (toggleLeft < pos.x + size.width) {
        headerZones.push({
          id,
          title,
          kind: "toggle",
          x1: toggleLeft,
          x2: pos.x + size.width,
          y1: pos.y,
          y2: headerBottom,
        });
      }
    }

    const collisions: string[] = [];
    for (const edge of graph.edges.values()) {
      if (isContainmentEdge(edge, containment)) continue;
      const ep = edgeEndpoints(edge, layout);
      if (!ep) continue;
      for (let i = 1; i < ep.path.length; i++) {
        const p1 = ep.path[i - 1];
        const p2 = ep.path[i];
        const sMinX = Math.min(p1.x, p2.x);
        const sMaxX = Math.max(p1.x, p2.x);
        const sMinY = Math.min(p1.y, p2.y);
        const sMaxY = Math.max(p1.y, p2.y);

        for (const z of headerZones) {
          // Strict interior overlap with tiny epsilon so boundary-aligned ports touching z.x2 are allowed
          const hits =
            sMaxX > z.x1 + 0.1 &&
            sMinX < z.x2 - 0.1 &&
            sMaxY > z.y1 + 0.1 &&
            sMinY < z.y2 - 0.1;
          if (hits) {
            collisions.push(
              `edge ${edge.id} (${p1.x.toFixed(1)},${p1.y.toFixed(1)})->(${p2.x.toFixed(1)},${p2.y.toFixed(1)}) hits ${z.title} ${z.kind} [${z.x1.toFixed(1)},${z.x2.toFixed(1)}]x[${z.y1.toFixed(1)},${z.y2.toFixed(1)}]`,
            );
          }
        }
      }
    }

    expect(collisions).toEqual([]);
  }

  it("keeps all routed edges clear of compound header title and toggle zones on nestedGraph and sample-call-graph.json", () => {
    const nestedLayout = verticalLayout(nestedGraph, {}, schema);
    assertNoCompoundHeaderCollisions(nestedGraph, nestedLayout, schema);

    const callGraphPath = path.resolve(
      __dirname,
      "../../examples/vite-blog/public/sample-call-graph.json",
    );
    const json = JSON.parse(fs.readFileSync(callGraphPath, "utf8")) as GraphSnapshotJson;
    const callGraph = createGraphSnapshot(json);
    const callLayout = verticalLayout(callGraph, {
      nodeWidth: 240,
      nodeHeight: 94,
      layerSpacing: 152,
      nodeSpacing: 290,
      margin: 36,
    });
    assertNoCompoundHeaderCollisions(callGraph, callLayout);
  });

  it("reserves compound header clearance for high-fan-in long titles and cyclic back-edges", () => {
    const callers = Array.from({ length: 10 }, (_, i) => ({
      id: `caller_${i}`,
      attributes: { label: `caller_${i}` },
    }));
    const longTitleGraph = createGraphSnapshot({
      schema,
      nodes: [
        ...callers,
        { id: "file_mod", attributes: { label: "long_module_name.c" } },
        { id: "sink_fn", attributes: { label: "sink_fn" } },
      ],
      edges: [
        { id: "cont", source: "file_mod", target: "sink_fn", tags: ["contains"] },
        ...callers.map((c, i) => ({ id: `e${i}`, source: c.id, target: "sink_fn", tags: ["call"] })),
        // Back-edge from inside the compound to an external caller (routed via A* fallback)
        { id: "back", source: "sink_fn", target: "caller_0", tags: ["call"] },
      ],
    });

    const layout = verticalLayout(longTitleGraph, { nodeWidth: 240, nodeHeight: 94 }, schema);
    assertNoNonNestedOverlaps(layout);
    assertNoCompoundHeaderCollisions(longTitleGraph, layout, schema);

    // Incoming ports on sink_fn remain strictly distinct and inside sink_fn's top edge
    const sinkPos = layout.positions.get("sink_fn")!;
    const sinkSize = layout.nodeSizes!.get("sink_fn")!;
    const portXs = callers.map((_, i) => edgeEndpoints(longTitleGraph.edges.get(`e${i}`)!, layout)!.target.x);
    expect(new Set(portXs).size).toBe(callers.length);
    for (const px of portXs) {
      expect(px).toBeGreaterThanOrEqual(sinkPos.x);
      expect(px).toBeLessThanOrEqual(sinkPos.x + sinkSize.width);
    }
  });

  it("preserves compound header clearance even when an external caller is aligned above a long-titled compound", () => {
    const graph = createGraphSnapshot({
      schema,
      nodes: [
        { id: "caller", attributes: { label: "caller" } },
        { id: "mod", attributes: { label: "long_translation_unit.c" } },
        { id: "callee", attributes: { label: "callee" } },
      ],
      edges: [
        { id: "cont", source: "mod", target: "callee", tags: ["contains"] },
        { id: "call", source: "caller", target: "callee", tags: ["call"] },
      ],
    });

    const layout = verticalLayout(graph, { nodeWidth: 240, nodeHeight: 94 }, schema);
    assertNoCompoundHeaderCollisions(graph, layout, schema);
  });
});
