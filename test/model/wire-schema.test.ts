import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CURRENT_SCHEMA_VERSION,
  XCSG_SCHEMA,
  mergeSchemas,
  createGraphSnapshot,
  graphSnapshotToJson,
  createGraphDiff,
  graphDiffToJson,
  applyGraphDiff,
  invertGraphDiff,
  GraphModelError,
  type GraphSnapshotJson,
  type GraphDiffJson,
} from "../../src/model";

describe("Wire Format Versioning, Schemas & XCSG Preset", () => {
  describe("schemaVersion validation and preservation", () => {
    it("accepts and round-trips schemaVersion: 1 on snapshots and diffs", () => {
      const snapJson: GraphSnapshotJson = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        schema: {
          containment: ["contains"],
          nodeTitleAttributes: ["title", "label"],
        },
        nodes: [{ id: "A", tags: [], attributes: { title: "Root" } }],
        edges: [],
      };

      const snap = createGraphSnapshot(snapJson);
      expect(snap.schemaVersion).toBe(1);
      expect(graphSnapshotToJson(snap)).toEqual(snapJson);

      const diffJson: GraphDiffJson = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        addedNodes: [{ id: "B", tags: [], attributes: {} }],
        addedEdges: [{ id: "e1", source: "A", target: "B", tags: ["contains"], attributes: {} }],
        removedNodes: [],
        removedEdges: [],
      };
      const diff = createGraphDiff(diffJson);
      expect(diff.schemaVersion).toBe(1);
      expect(graphDiffToJson(diff)).toEqual(diffJson);

      const next = applyGraphDiff(snap, diff);
      expect(next.schemaVersion).toBe(1);
      expect(next.schema?.nodeTitleAttributes).toEqual(["title", "label"]);

      const inv = invertGraphDiff(snap, diff);
      expect(inv.schemaVersion).toBe(1);
    });

    it("remains backwards-compatible when schemaVersion is omitted", () => {
      const snap = createGraphSnapshot({ nodes: [{ id: "A" }], edges: [] });
      expect(snap.schemaVersion).toBeUndefined();
      expect("schemaVersion" in graphSnapshotToJson(snap)).toBe(false);
    });

    it.each([0, 2, -1, "1", null, Number.NaN])("rejects unsupported schemaVersion %s", (badVersion) => {
      expect(() =>
        createGraphSnapshot({
          schemaVersion: badVersion as unknown as 1,
          nodes: [],
          edges: [],
        })
      ).toThrow(GraphModelError);

      expect(() =>
        createGraphDiff({
          schemaVersion: badVersion as unknown as 1,
        })
      ).toThrow(GraphModelError);
    });
  });

  describe("XCSG_SCHEMA preset and mergeSchemas", () => {
    it("provides a frozen Atlas/XCSG preset matching schemas/presets/xcsg.json", () => {
      expect(Object.isFrozen(XCSG_SCHEMA)).toBe(true);
      expect(XCSG_SCHEMA.containment).toEqual(["XCSG.Contains"]);
      expect(XCSG_SCHEMA.nodeTitleAttributes).toEqual(["XCSG.name", "label", "name"]);

      const presetFile = JSON.parse(
        readFileSync(resolve(process.cwd(), "schemas/presets/xcsg.json"), "utf8")
      );
      expect(presetFile).toEqual(XCSG_SCHEMA);
    });

    it("merges containment unions and preserves/overrides nodeTitleAttributes cleanly", () => {
      const merged = mergeSchemas(XCSG_SCHEMA, { containment: ["contains", "XCSG.Contains"] });
      expect(merged.containment).toEqual(["XCSG.Contains", "contains"]);
      expect(merged.nodeTitleAttributes).toEqual(["XCSG.name", "label", "name"]);

      const overridden = mergeSchemas(XCSG_SCHEMA, { nodeTitleAttributes: ["displayName"] });
      expect(overridden.containment).toEqual(["XCSG.Contains"]);
      expect(overridden.nodeTitleAttributes).toEqual(["displayName"]);
    });

    it("validates schema.containment and schema.nodeTitleAttributes", () => {
      expect(() =>
        createGraphSnapshot({
          schema: { nodeTitleAttributes: [""] },
          nodes: [],
          edges: [],
        })
      ).toThrow(GraphModelError);

      expect(() =>
        createGraphSnapshot({
          schema: { containment: "XCSG.Contains" as unknown as string[] },
          nodes: [],
          edges: [],
        })
      ).toThrow(GraphModelError);
    });
  });

  describe("Actionable AttributeValue error messages", () => {
    it("guides producers to wrap bare numbers as { integer } or { float }", () => {
      expect(() =>
        createGraphSnapshot({
          nodes: [{ id: "n1", attributes: { line: 42 as unknown as string } }],
          edges: [],
        })
      ).toThrow(/bare number.*integer.*float/i);
    });

    it("explains supported AttributeValue shapes on unknown wrapper keys", () => {
      expect(() =>
        createGraphSnapshot({
          nodes: [{ id: "n1", attributes: { count: { num: 5 } as unknown as string } }],
          edges: [],
        })
      ).toThrow(/unknown wrapper key "num".*integer.*float.*bytes/i);
    });
  });

  describe("Published Draft 2020-12 JSON Schemas", () => {
    const schemaFiles = [
      "schemas/graph-schema.schema.json",
      "schemas/graph-snapshot.schema.json",
      "schemas/graph-diff.schema.json",
    ];

    it.each(schemaFiles)("%s is valid self-contained JSON Schema Draft 2020-12", (relPath) => {
      const raw = readFileSync(resolve(process.cwd(), relPath), "utf8");
      const doc = JSON.parse(raw) as Record<string, unknown>;

      expect(doc.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(typeof doc.$id).toBe("string");
      expect(doc.type).toBe("object");

      // Every $ref must be local (#/$defs/...) so MCP and LLM tool validators need zero external fetching
      const refs: string[] = [];
      const collectRefs = (obj: unknown) => {
        if (!obj || typeof obj !== "object") return;
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (k === "$ref" && typeof v === "string") {
            refs.push(v);
          } else {
            collectRefs(v);
          }
        }
      };
      collectRefs(doc);

      const defs = (doc.$defs ?? {}) as Record<string, unknown>;
      for (const ref of refs) {
        expect(ref.startsWith("#/$defs/")).toBe(true);
        const defName = ref.slice("#/$defs/".length);
        expect(defName in defs, `Missing $defs entry for ${ref} in ${relPath}`).toBe(true);
      }
    });
  });
});
