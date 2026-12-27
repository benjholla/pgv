import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));

// 1. Verify every declared entrypoint and export target exists on disk
const declaredPaths = new Set([pkg.main, pkg.types]);
for (const target of Object.values(pkg.exports)) {
  if (typeof target === "string") {
    declaredPaths.add(target);
  } else if (target && typeof target === "object") {
    for (const subpath of Object.values(target)) {
      if (typeof subpath === "string") {
        declaredPaths.add(subpath);
      }
    }
  }
}

for (const relPath of declaredPaths) {
  const fullPath = resolve(repoRoot, relPath);
  assert.ok(existsSync(fullPath), `Declared package export file missing: ${relPath}`);
}

// 2. Verify pure Node.js ESM import of dist/model.js (zero DOM, zero CSS)
assert.equal(typeof globalThis.document, "undefined", "Expected pure Node.js environment without document");
const modelMod = await import(pathToFileURL(resolve(repoRoot, "dist/model.js")).href);
const snapshot = modelMod.createGraphSnapshot({
  nodes: [{ id: "A", attributes: { code: "for (int one = 0; one < 10; one++)" } }, { id: "B" }],
  edges: [{ id: "e1", source: "A", target: "B" }],
});
assert.equal(snapshot.nodes.size, 2);
assert.equal(snapshot.edges.size, 1);
const htmlJson = modelMod.serializeJsonForHtml(modelMod.graphSnapshotToJson(snapshot));
assert.ok(!htmlJson.includes("<"), "serializeJsonForHtml must escape '<'");

// 3. Verify pure Node.js ESM import of dist/layout.js (zero DOM, zero CSS)
const layoutMod = await import(pathToFileURL(resolve(repoRoot, "dist/layout.js")).href);
const layout = layoutMod.verticalLayout(snapshot);
assert.equal(layout.positions.size, 2);
assert.ok(layout.width > 0 && layout.height > 0);
const endpoints = layoutMod.edgeEndpoints(snapshot.edges.get("e1"), layout);
assert.ok(endpoints && endpoints.path.length >= 2);

// 4. Verify pure Node.js ESM import of dist/index.js does not crash on CSS imports
const indexMod = await import(pathToFileURL(resolve(repoRoot, "dist/index.js")).href);
assert.equal(typeof indexMod.createGraphSnapshot, "function");
assert.equal(typeof indexMod.verticalLayout, "function");
assert.equal(typeof indexMod.GraphView, "function");
assert.equal(typeof indexMod.serializeJsonForHtml, "function");
assert.equal(indexMod.CURRENT_SCHEMA_VERSION, 1);
assert.deepEqual(indexMod.XCSG_SCHEMA.containment, ["XCSG.Contains"]);
assert.equal(typeof indexMod.mergeSchemas, "function");

// 4b. Verify published JSON Schemas & XCSG JSON preset parse cleanly and match exports
for (const schemaFile of [
  "schemas/graph-snapshot.schema.json",
  "schemas/graph-diff.schema.json",
  "schemas/graph-schema.schema.json",
]) {
  const parsed = JSON.parse(readFileSync(resolve(repoRoot, schemaFile), "utf8"));
  assert.equal(parsed.$schema, "https://json-schema.org/draft/2020-12/schema", `${schemaFile} must use Draft 2020-12`);
}
const xcsgPresetJson = JSON.parse(readFileSync(resolve(repoRoot, "schemas/presets/xcsg.json"), "utf8"));
assert.deepEqual(xcsgPresetJson, indexMod.XCSG_SCHEMA);

// 5. Verify standalone IIFE bundle is self-contained (inlines CSS + html-to-image) and works in a browser DOM & ShadowRoot
const bundlePath = resolve(repoRoot, "dist/standalone/pgv-bundle.js");
const bundleCode = readFileSync(bundlePath, "utf8");
assert.ok(bundleCode.includes(".pgv-graph-view"), "Standalone bundle must inline base PGV CSS");
assert.ok(!existsSync(resolve(repoRoot, "dist/standalone/style.css")), "Standalone bundle should not require a separate CSS file");

const dom = new JSDOM("<!doctype html><html><head></head><body><div id='app'></div><div id='host'></div></body></html>", {
  runScripts: "outside-only",
});
const context = dom.getInternalVMContext();
vm.runInContext(bundleCode, context);

const pgv = dom.window.pgv;
assert.ok(pgv, "Standalone bundle must expose global window.pgv");
assert.equal(typeof pgv.createGraphSnapshot, "function");
assert.equal(typeof pgv.verticalLayout, "function");
assert.equal(typeof pgv.GraphView, "function");
assert.equal(typeof pgv.injectStyles, "function");
assert.equal(pgv.CURRENT_SCHEMA_VERSION, 1);
assert.deepEqual(Array.from(pgv.XCSG_SCHEMA.containment), ["XCSG.Contains"]);
assert.ok(typeof pgv.PGV_STYLE_CSS === "string" && pgv.PGV_STYLE_CSS.includes(".pgv-graph-view"));

// Auto-injected once into document.head
const injectedInDoc = dom.window.document.head.querySelectorAll("style[data-pgv-styles]");
assert.equal(injectedInDoc.length, 1, "Standalone bundle should auto-inject styles once into document.head");
pgv.injectStyles(dom.window.document);
assert.equal(
  dom.window.document.head.querySelectorAll("style[data-pgv-styles]").length,
  1,
  "injectStyles(document) must be idempotent",
);

// Can also inject into a ShadowRoot idempotently
const host = dom.window.document.getElementById("host");
const shadow = host.attachShadow({ mode: "open" });
pgv.injectStyles(shadow);
pgv.injectStyles(shadow);
assert.equal(shadow.querySelectorAll("style[data-pgv-styles]").length, 1, "injectStyles(shadowRoot) must be idempotent");

// Render a graph using the standalone bundle with XCSG_SCHEMA preset
const container = dom.window.document.getElementById("app");
const snap = pgv.createGraphSnapshot({
  schemaVersion: 1,
  nodes: [{ id: "n1", attributes: { "XCSG.name": "Entry" } }, { id: "n2" }],
  edges: [{ id: "e1", source: "n1", target: "n2" }],
});
const view = new pgv.GraphView(container, pgv.XCSG_SCHEMA);
view.setGraph(snap);
assert.equal(container.querySelectorAll(".pgv-graph-node").length, 2);
assert.equal(container.querySelector('.pgv-graph-node[data-node-id="n1"] .pgv-node-title')?.textContent, "Entry");
view.destroy();

console.log("All package export, Node.js ESM, JSON Schema, and standalone IIFE bundle checks passed.");
