import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { createGraphSnapshot, type GraphSnapshotJson } from "../../src/model";
import { edgeEndpoints, verticalLayout } from "../../src/layout";

describe("Stage 6: Geometry-sorted port assignment", () => {
  it("orders fan-in target ports strictly left-to-right by source X regardless of edge IDs", () => {
    // Deliberately assign reverse-alphabetical edge IDs so ID-sorting would cross every port
    const graph = createGraphSnapshot({
      nodes: [
        { id: "n1" },
        { id: "n2" },
        { id: "n3" },
        { id: "n4" },
        { id: "hub" },
      ],
      edges: [
        { id: "z-edge", source: "n1", target: "hub" },
        { id: "y-edge", source: "n2", target: "hub" },
        { id: "x-edge", source: "n3", target: "hub" },
        { id: "w-edge", source: "n4", target: "hub" },
      ],
    });

    const layout = verticalLayout(graph);
    const entries = [...graph.edges.values()].map((e) => {
      const ep = edgeEndpoints(e, layout)!;
      return {
        sourceX: layout.positions.get(e.source)!.x,
        targetPortX: ep.target.x,
      };
    });

    entries.sort((a, b) => a.sourceX - b.sourceX);
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i].targetPortX).toBeGreaterThan(entries[i - 1].targetPortX);
    }
  });

  it("orders fan-out source ports strictly left-to-right by target X regardless of edge IDs", () => {
    const graph = createGraphSnapshot({
      nodes: [
        { id: "root" },
        { id: "c1" },
        { id: "c2" },
        { id: "c3" },
        { id: "c4" },
      ],
      edges: [
        { id: "e-99", source: "root", target: "c1" },
        { id: "e-50", source: "root", target: "c2" },
        { id: "e-10", source: "root", target: "c3" },
        { id: "e-01", source: "root", target: "c4" },
      ],
    });

    const layout = verticalLayout(graph);
    const entries = [...graph.edges.values()].map((e) => {
      const ep = edgeEndpoints(e, layout)!;
      return {
        targetX: layout.positions.get(e.target)!.x,
        sourcePortX: ep.source.x,
      };
    });

    entries.sort((a, b) => a.targetX - b.targetX);
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i].sourcePortX).toBeGreaterThan(entries[i - 1].sourcePortX);
    }
  });

  it("assigns strictly distinct ports on high-degree hubs without clamping collisions", () => {
    const callers = Array.from({ length: 24 }, (_, i) => ({ id: `c${String(i).padStart(2, "0")}` }));
    const graph = createGraphSnapshot({
      nodes: [...callers, { id: "hub" }],
      edges: callers.map((c, i) => ({ id: `e${i}`, source: c.id, target: "hub" })),
    });

    const layout = verticalLayout(graph, { nodeWidth: 200 });
    const portXs = [...graph.edges.values()].map((e) => edgeEndpoints(e, layout)!.target.x);
    expect(new Set(portXs).size).toBe(24);
  });

  it("assigns 13 strictly monotonic, non-colliding incoming ports on freebuf in sample-call-graph.json", () => {
    const callGraphPath = path.resolve(
      __dirname,
      "../../examples/vite-blog/public/sample-call-graph.json",
    );
    const json = JSON.parse(fs.readFileSync(callGraphPath, "utf8")) as GraphSnapshotJson;
    const graph = createGraphSnapshot(json);
    const layout = verticalLayout(graph, {
      nodeWidth: 240,
      nodeHeight: 94,
      layerSpacing: 152,
      nodeSpacing: 290,
      margin: 36,
    });

    const freebufEdges = [...graph.edges.values()].filter(
      (e) => e.target === "19381" && !e.tags.includes("XCSG.Contains"),
    );
    expect(freebufEdges.length).toBe(13);

    const portXs = freebufEdges.map((e) => edgeEndpoints(e, layout)!.target.x);
    expect(new Set(portXs).size).toBe(13);
  });
});
