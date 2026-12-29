import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { createGraphSnapshot, type GraphSnapshotJson } from "../../src/model";
import { verticalLayout } from "../../src/layout";

describe("Sink-anchored longest-path ranking", () => {
  it("places direct callers immediately above the sink rather than pinning all roots to layer 0", () => {
    // Long chain: A -> B -> C -> sink
    // Direct caller: D -> sink
    // Mid caller: E -> C
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }, { id: "E" }, { id: "sink" }],
      edges: [
        { id: "e1", source: "A", target: "B" },
        { id: "e2", source: "B", target: "C" },
        { id: "e3", source: "C", target: "sink" },
        { id: "e4", source: "D", target: "sink" },
        { id: "e5", source: "E", target: "C" },
      ],
    });

    const layout = verticalLayout(graph);
    const y = (id: string) => layout.positions.get(id)!.y;

    // A at rank 0, B & E at rank 1, C & D at rank 2, sink at rank 3
    expect(y("A")).toBeLessThan(y("B"));
    expect(y("E")).toBe(y("B"));
    expect(y("B")).toBeLessThan(y("C"));
    expect(y("D")).toBe(y("C"));
    expect(y("C")).toBeLessThan(y("sink"));
  });

  it("places a multi-callee caller immediately above its highest callee", () => {
    // Chain: high -> mid -> low -> sink
    // Caller calls both `mid` and `sink` -> must sit just above `mid` (same rank as `high`)
    const graph = createGraphSnapshot({
      nodes: [{ id: "high" }, { id: "mid" }, { id: "low" }, { id: "sink" }, { id: "caller" }],
      edges: [
        { id: "e1", source: "high", target: "mid" },
        { id: "e2", source: "mid", target: "low" },
        { id: "e3", source: "low", target: "sink" },
        { id: "e4", source: "caller", target: "mid" },
        { id: "e5", source: "caller", target: "sink" },
      ],
    });

    const layout = verticalLayout(graph);
    expect(layout.positions.get("caller")!.y).toBe(layout.positions.get("high")!.y);
    expect(layout.positions.get("caller")!.y).toBeLessThan(layout.positions.get("mid")!.y);
  });

  it("keeps isolated disconnected nodes top-aligned at rank 0", () => {
    const graph = createGraphSnapshot({
      nodes: [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "isolated" }],
      edges: [
        { id: "e1", source: "A", target: "B" },
        { id: "e2", source: "B", target: "C" },
      ],
    });

    const layout = verticalLayout(graph);
    expect(layout.positions.get("isolated")!.y).toBe(layout.positions.get("A")!.y);
    expect(layout.positions.get("isolated")!.y).toBeLessThan(layout.positions.get("C")!.y);
  });

  it("ranks the Xinu reverse call graph into 6 balanced sink-anchored layers", () => {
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

    const leafByY = new Map<number, string[]>();
    for (const [id, pos] of layout.positions) {
      const ch = layout.hierarchy?.get(id)?.children ?? [];
      if (ch.length > 0) continue;
      const arr = leafByY.get(pos.y) ?? [];
      arr.push(id);
      leafByY.set(pos.y, arr);
    }
    const sortedYs = [...leafByY.keys()].sort((a, b) => a - b);
    const layerSizes = sortedYs.map((y) => leafByY.get(y)!.length);

    // 2 top callers (lfread, lfwrite) down to 1 sink (freebuf), max layer size 10 (down from 16)
    expect(layerSizes).toEqual([2, 6, 8, 6, 10, 1]);
  });

  it("is deterministic across reversed input node/edge insertion orders", () => {
    const nodes = [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }, { id: "E" }];
    const edges = [
      { id: "e1", source: "A", target: "B" },
      { id: "e2", source: "B", target: "C" },
      { id: "e3", source: "D", target: "C" },
      { id: "e4", source: "E", target: "B" },
    ];
    const g1 = createGraphSnapshot({ nodes, edges });
    const g2 = createGraphSnapshot({
      nodes: [...nodes].reverse(),
      edges: [...edges].reverse(),
    });

    const l1 = verticalLayout(g1);
    const l2 = verticalLayout(g2);
    expect(l1.positions).toEqual(l2.positions);
    expect(l1.width).toBe(l2.width);
    expect(l1.height).toBe(l2.height);
  });
});
