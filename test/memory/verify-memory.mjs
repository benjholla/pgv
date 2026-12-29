import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");

if (typeof globalThis.gc !== "function") {
  throw new Error("test/memory/verify-memory.mjs must be run with `node --expose-gc`.");
}

const modelMod = await import(pathToFileURL(resolve(repoRoot, "dist/model.js")).href);
const layoutMod = await import(pathToFileURL(resolve(repoRoot, "dist/layout.js")).href);

const {
  createGraphSnapshot,
  createGraphDiff,
  applyGraphDiff,
  XCSG_SCHEMA,
} = modelMod;
const { verticalLayout } = layoutMod;

const KB = 1024;
const MB = 1024 * 1024;

function forceGcHeapUsed() {
  for (let i = 0; i < 4; i++) {
    globalThis.gc();
  }
  return process.memoryUsage().heapUsed;
}

function makeCompoundCallGraph(moduleCount, leavesPerModule) {
  const nodes = [{ id: "root", tags: ["XCSG.Project"], attributes: { "XCSG.name": "App" } }];
  const edges = [];
  const leafIds = [];

  for (let m = 0; m < moduleCount; m++) {
    const modId = `mod-${m}`;
    nodes.push({
      id: modId,
      tags: ["XCSG.C.TranslationUnit"],
      attributes: { "XCSG.name": `module_${m}.c` },
    });
    edges.push({ id: `c-root-${m}`, source: "root", target: modId, tags: ["XCSG.Contains"] });

    for (let f = 0; f < leavesPerModule; f++) {
      const fnId = `fn-${m}-${f}`;
      leafIds.push(fnId);
      nodes.push({
        id: fnId,
        tags: ["XCSG.Function"],
        attributes: { "XCSG.name": `func_${m}_${f}`, line: { integer: f * 10 + 1 } },
      });
      edges.push({ id: `c-${m}-${f}`, source: modId, target: fnId, tags: ["XCSG.Contains"] });
    }
  }

  let edgeSeq = 0;
  for (let i = 0; i < leafIds.length - 1; i++) {
    edges.push({ id: `call-${edgeSeq++}`, source: leafIds[i], target: leafIds[i + 1], tags: ["XCSG.Call"] });
    if (i + 5 < leafIds.length && i % 3 === 0) {
      edges.push({ id: `call-${edgeSeq++}`, source: leafIds[i], target: leafIds[i + 5], tags: ["XCSG.Call"] });
    }
  }

  return { schema: XCSG_SCHEMA, nodes, edges };
}

function makeLayeredCfg(nodeCount) {
  const nodes = [];
  const edges = [];
  const width = 8;

  for (let i = 0; i < nodeCount; i++) {
    nodes.push({
      id: `bb-${i}`,
      tags: ["XCSG.ControlFlow_Node"],
      attributes: { label: `block_${i}`, offset: { integer: i * 4 } },
    });
    if (i >= width) {
      edges.push({ id: `cf-a-${i}`, source: `bb-${i - width}`, target: `bb-${i}`, tags: ["XCSG.ControlFlow_Edge"] });
      if (i % 3 === 0 && i - width + 1 < i) {
        edges.push({ id: `cf-b-${i}`, source: `bb-${i - width + 1}`, target: `bb-${i}`, tags: ["XCSG.ControlFlow_Edge"] });
      }
    }
  }

  return { nodes, edges };
}

// Warm up V8 JIT/ICs across both flat and compound paths before measuring.
function warmup() {
  const flatSnap = createGraphSnapshot(makeLayeredCfg(40));
  verticalLayout(flatSnap);

  const compJson = makeCompoundCallGraph(4, 3);
  const compSnap = createGraphSnapshot(compJson);
  verticalLayout(compSnap, { containmentTags: new Set(XCSG_SCHEMA.containment) }, XCSG_SCHEMA);

  const diff = createGraphDiff({ addedNodes: [{ id: "warmup-extra" }] });
  applyGraphDiff(compSnap, diff);
}

warmup();

const sampleCallGraphJson = JSON.parse(
  readFileSync(resolve(repoRoot, "examples/vite-blog/public/sample-call-graph.json"), "utf8"),
);
const sampleSchemaJson = JSON.parse(
  readFileSync(resolve(repoRoot, "examples/vite-blog/public/sample-schema.json"), "utf8"),
);
const blogLayoutOpts = {
  nodeWidth: 240,
  nodeHeight: 94,
  layerSpacing: 152,
  nodeSpacing: 290,
  margin: 36,
};

/**
 * Memory budgets for headless model + layout footprints.
 * Chosen with ~3x headroom over steady-state measurements to avoid Node/V8
 * version noise while reliably failing CI on dramatic regressions (e.g. O(N^2)
 * layout structures, leaked caches, or heavy per-node object bloat).
 */
const cases = [
  {
    name: "sample-call-graph (blog fixture)",
    json: sampleCallGraphJson,
    schema: sampleCallGraphJson.schema ?? sampleSchemaJson,
    layoutOptions: blogLayoutOpts,
    maxTotalBytes: 1 * MB,
  },
  {
    name: "compound-call-graph (241 nodes, 49 containers)",
    json: makeCompoundCallGraph(48, 4),
    schema: XCSG_SCHEMA,
    layoutOptions: blogLayoutOpts,
    maxTotalBytes: 2 * MB,
  },
  {
    name: "layered-cfg (1,000 nodes)",
    json: makeLayeredCfg(1000),
    schema: {},
    layoutOptions: {},
    maxTotalBytes: 5 * MB,
  },
  {
    name: "layered-cfg (3,000 nodes)",
    json: makeLayeredCfg(3000),
    schema: {},
    layoutOptions: {},
    maxTotalBytes: 14 * MB,
  },
];

const results = [];

for (const testCase of cases) {
  // Run inside an isolated block so references can be collected afterwards.
  let retainedModelBytes = 0;
  let retainedLayoutBytes = 0;
  let retainedTotalBytes = 0;
  let nodeCount = 0;
  let edgeCount = 0;
  let layoutDurationMs = 0;

  {
    const baseHeap = forceGcHeapUsed();
    const snap = createGraphSnapshot(testCase.json);
    const afterModel = forceGcHeapUsed();

    const t0 = performance.now();
    const layout = verticalLayout(
      snap,
      {
        ...testCase.layoutOptions,
        containmentTags: new Set(testCase.schema.containment || []),
      },
      testCase.schema,
    );
    layoutDurationMs = Math.round(performance.now() - t0);
    const afterLayout = forceGcHeapUsed();

    // Read snap & layout after heap measurement so V8 cannot optimize them away early.
    nodeCount = snap.nodes.size;
    edgeCount = snap.edges.size;
    assert.ok(layout.positions.size > 0, `${testCase.name}: expected non-empty layout positions`);

    retainedModelBytes = Math.max(0, afterModel - baseHeap);
    retainedLayoutBytes = Math.max(0, afterLayout - afterModel);
    retainedTotalBytes = Math.max(0, afterLayout - baseHeap);
  }

  const bytesPerNode = Math.round(retainedTotalBytes / nodeCount);
  results.push({
    name: testCase.name,
    nodes: nodeCount,
    edges: edgeCount,
    modelKB: Math.round(retainedModelBytes / KB),
    layoutKB: Math.round(retainedLayoutBytes / KB),
    totalKB: Math.round(retainedTotalBytes / KB),
    budgetKB: Math.round(testCase.maxTotalBytes / KB),
    bytesPerNode,
    layoutMs: layoutDurationMs,
  });

  assert.ok(
    retainedTotalBytes <= testCase.maxTotalBytes,
    `${testCase.name} retained ${(retainedTotalBytes / MB).toFixed(2)} MB ` +
      `(${bytesPerNode} B/node), exceeding budget of ${(testCase.maxTotalBytes / MB).toFixed(2)} MB`,
  );
}

// Verify sequential diff churn does not retain stale snapshots or leak module-level memory.
{
  const maxChurnRetainedBytes = 1 * MB;
  const baseHeap = forceGcHeapUsed();
  let finalNodes = 0;
  {
    let current = createGraphSnapshot(sampleCallGraphJson);
    for (let i = 0; i < 100; i++) {
      const diff = createGraphDiff({
        addedNodes: [{ id: `churn-${i}`, attributes: { label: `node-${i}` } }],
        removedNodes: i > 0 ? [`churn-${i - 1}`] : [],
      });
      current = applyGraphDiff(current, diff);
    }
    finalNodes = current.nodes.size;
    assert.equal(finalNodes, sampleCallGraphJson.nodes.length + 1);
  }
  const afterDrop = forceGcHeapUsed();
  const leakedBytes = Math.max(0, afterDrop - baseHeap);

  results.push({
    name: "diff-churn (100 sequential diffs, post-GC)",
    nodes: finalNodes,
    edges: sampleCallGraphJson.edges.length,
    modelKB: Math.round(leakedBytes / KB),
    layoutKB: 0,
    totalKB: Math.round(leakedBytes / KB),
    budgetKB: Math.round(maxChurnRetainedBytes / KB),
    bytesPerNode: Math.round(leakedBytes / finalNodes),
    layoutMs: 0,
  });

  assert.ok(
    leakedBytes <= maxChurnRetainedBytes,
    `diff-churn retained ${(leakedBytes / MB).toFixed(2)} MB after releasing snapshots, ` +
      `exceeding budget of ${(maxChurnRetainedBytes / MB).toFixed(2)} MB`,
  );
}

// Verify scaling stays roughly linear between 1k and 3k nodes (guard against O(N^2) blowups).
const cfg1k = results.find((r) => r.name.includes("1,000"));
const cfg3k = results.find((r) => r.name.includes("3,000"));
assert.ok(cfg1k && cfg3k);
assert.ok(
  cfg3k.bytesPerNode <= Math.max(cfg1k.bytesPerNode * 1.75, 4096),
  `Suspected superlinear memory scaling: 1k nodes = ${cfg1k.bytesPerNode} B/node, ` +
    `3k nodes = ${cfg3k.bytesPerNode} B/node`,
);

console.log("\nNode.js Model & Layout Memory Footprint Report:");
console.table(results);
console.log("All Node.js memory footprint budgets passed.");
