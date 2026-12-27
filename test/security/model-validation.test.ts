import { describe, it, expect } from "vitest";
import {
  createGraphDiff,
  createGraphSnapshot,
  GraphModelError,
  type GraphDiffJson,
  type GraphSnapshotJson,
} from "../../src/model";

describe("Model input shape validation and containment edge cases", () => {
  it("throws GraphModelError (not TypeError) on malformed snapshot payloads", () => {
    const badSnapshots: unknown[] = [
      null,
      undefined,
      "not-an-object",
      42,
      [],
      {},
      { nodes: "not-an-array", edges: [] },
      { nodes: [], edges: "not-an-array" },
      { nodes: [null], edges: [] },
      { nodes: ["n1"], edges: [] },
      { nodes: [[]], edges: [] },
      { nodes: [{ id: "n1" }], edges: [null] },
      { nodes: [{ id: "n1" }], edges: ["e1"] },
      { nodes: [{ id: "n1", tags: "not-an-array" }], edges: [] },
      { nodes: [{ id: "n1", tags: null }], edges: [] },
      { nodes: [{ id: "n1", attributes: null }], edges: [] },
      { nodes: [{ id: "n1", attributes: "not-an-object" }], edges: [] },
      { nodes: [{ id: "n1", attributes: ["a", "b"] }], edges: [] },
      { nodes: [{ id: "n1" }], edges: [], schema: null },
      { nodes: [{ id: "n1" }], edges: [], schema: "bad-schema" },
      { nodes: [{ id: "n1" }], edges: [], schema: [] },
    ];

    for (const payload of badSnapshots) {
      expect(() => createGraphSnapshot(payload as GraphSnapshotJson)).toThrow(GraphModelError);
    }
  });

  it("throws GraphModelError (not TypeError) on malformed diff payloads", () => {
    const badDiffs: unknown[] = [
      null,
      undefined,
      "not-an-object",
      [],
      { addedNodes: "not-an-array" },
      { addedNodes: null },
      { addedNodes: [null] },
      { addedEdges: "not-an-array" },
      { addedEdges: [123] },
      { removedNodes: "not-an-array" },
      { removedNodes: null },
      { removedEdges: "not-an-array" },
      { removedEdges: {} },
    ];

    for (const payload of badDiffs) {
      expect(() => createGraphDiff(payload as GraphDiffJson)).toThrow(GraphModelError);
    }
  });

  it("rejects containment self-loops and duplicate containment edges between the same pair", () => {
    expect(() =>
      createGraphSnapshot({
        schema: { containment: ["contains"] },
        nodes: [{ id: "A" }],
        edges: [{ id: "e1", source: "A", target: "A", tags: ["contains"] }],
      })
    ).toThrow(GraphModelError);

    expect(() =>
      createGraphSnapshot({
        schema: { containment: ["contains"] },
        nodes: [{ id: "P" }, { id: "C" }],
        edges: [
          { id: "e1", source: "P", target: "C", tags: ["contains"] },
          { id: "e2", source: "P", target: "C", tags: ["contains"] },
        ],
      })
    ).toThrow(GraphModelError);
  });
});
