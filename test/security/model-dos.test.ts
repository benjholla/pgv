import { describe, it, expect } from "vitest";
import { createGraphSnapshot, GraphModelError } from "../../src/model";

describe("DoS prevention and strict value validation", () => {
  it("rejects excessively long strings in node IDs", () => {
    const longString = "a".repeat(100_001);

    expect(() => createGraphSnapshot({
      nodes: [{ id: longString }],
      edges: []
    })).toThrow(/exceeds maximum allowed length/);
  });

  it("rejects excessively long strings in edge IDs and tags", () => {
    const longString = "a".repeat(100_001);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", tags: [longString] }],
      edges: []
    })).toThrow(/exceeds maximum allowed length/);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1" }, { id: "n2" }],
      edges: [{ id: longString, source: "n1", target: "n2" }]
    })).toThrow(/exceeds maximum allowed length/);
  });

  it("rejects excessively long strings in attribute keys", () => {
    const longString = "a".repeat(100_001);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { [longString]: "value" } }],
      edges: []
    })).toThrow(/exceeds maximum allowed length/);
  });

  it("rejects excessively long strings in attribute values and bytes payloads", () => {
    const longString = "a".repeat(100_001);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { key: longString } }],
      edges: []
    })).toThrow(/exceeds maximum allowed length/);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { raw: { bytes: longString } } }],
      edges: []
    })).toThrow(/exceeds maximum allowed length/);
  });

  it("allows strings up to the 100,000 character boundary", () => {
    const maxString = "a".repeat(100_000);
    const snapshot = createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { key: maxString, raw: { bytes: maxString } } }],
      edges: []
    });

    expect(snapshot.nodes.get("n1")?.attributes.key).toBe(maxString);
    expect(snapshot.nodes.get("n1")?.attributes.raw).toEqual({ bytes: maxString });
  });

  it("rejects non-finite and non-safe-integer numeric attribute values", () => {
    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { n: { integer: 1.5 } } }],
      edges: []
    })).toThrow(GraphModelError);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { n: { integer: Number.NaN } } }],
      edges: []
    })).toThrow(GraphModelError);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { n: { integer: Number.POSITIVE_INFINITY } } }],
      edges: []
    })).toThrow(GraphModelError);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { n: { integer: Number.MAX_SAFE_INTEGER + 1 } } }],
      edges: []
    })).toThrow(GraphModelError);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { f: { float: Number.NaN } } }],
      edges: []
    })).toThrow(GraphModelError);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { f: { float: Number.POSITIVE_INFINITY } } }],
      edges: []
    })).toThrow(GraphModelError);

    expect(() => createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { f: { float: Number.NEGATIVE_INFINITY } } }],
      edges: []
    })).toThrow(GraphModelError);
  });
});
