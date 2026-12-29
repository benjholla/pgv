import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect, type CDPSession, type Page } from "@playwright/test";
import type {
  GraphDiffJson,
  GraphEdgeJson,
  GraphNodeJson,
  GraphSnapshotJson,
  GraphView,
  GraphViewOptions,
} from "../../src";

interface CdpLayer {
  layerId: string;
  width: number;
  height: number;
  drawsContent: boolean;
}

interface CdpMetric {
  name: string;
  value: number;
}

interface TestWindowGlobals {
  __setTestGraphWithOptions: (json: GraphSnapshotJson, options?: GraphViewOptions) => void;
  __applyTestDiffJson: (diffJson: GraphDiffJson) => void;
  __destroyTestGraph: () => void;
  __getTestGraphView: () => GraphView | null;
}

interface FootprintSnapshot {
  totalLayers: number;
  drawingLayers: number;
  willChangeLayers: number;
  estimatedGpuBytes: number;
  domNodes: number;
  jsHeapBytes: number;
}

const MB = 1024 * 1024;
const SAMPLE_CALL_GRAPH_PATH = resolve(process.cwd(), "examples/vite-blog/public/sample-call-graph.json");

function loadSampleCallGraph(): GraphSnapshotJson {
  return JSON.parse(readFileSync(SAMPLE_CALL_GRAPH_PATH, "utf8")) as GraphSnapshotJson;
}

function makeCompoundCallGraph(moduleCount: number, leavesPerModule: number): GraphSnapshotJson {
  const nodes: GraphNodeJson[] = [
    { id: "root", tags: ["XCSG.Project"], attributes: { "XCSG.name": "App" } },
  ];
  const edges: GraphEdgeJson[] = [];
  const leafIds: string[] = [];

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

  return {
    schema: { containment: ["XCSG.Contains"], nodeTitleAttributes: ["XCSG.name", "label", "name"] },
    nodes,
    edges,
  };
}

function makeLayeredCfg(nodeCount: number): GraphSnapshotJson {
  const nodes: GraphNodeJson[] = [];
  const edges: GraphEdgeJson[] = [];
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

async function collectFootprint(
  cdp: CDPSession,
  getLatestLayers: () => CdpLayer[],
  dpr: number,
): Promise<FootprintSnapshot> {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");

  const { metrics } = (await cdp.send("Performance.getMetrics")) as { metrics: CdpMetric[] };
  const metricMap = new Map(metrics.map((m) => [m.name, m.value]));

  const layers = getLatestLayers();
  const drawing = layers.filter((l) => l.drawsContent);
  let willChangeLayers = 0;
  let totalCssPixels = 0;

  for (const layer of drawing) {
    totalCssPixels += layer.width * layer.height;
    const result = (await cdp
      .send("LayerTree.compositingReasons", { layerId: layer.layerId })
      .catch(() => ({ compositingReasonIds: [] as string[] }))) as { compositingReasonIds: string[] };
    if (result.compositingReasonIds.includes("WillChangeTransform")) {
      willChangeLayers++;
    }
  }

  return {
    totalLayers: layers.length,
    drawingLayers: drawing.length,
    willChangeLayers,
    estimatedGpuBytes: Math.round(totalCssPixels * dpr * dpr * 4),
    domNodes: metricMap.get("Nodes") ?? 0,
    jsHeapBytes: metricMap.get("JSHeapUsedSize") ?? 0,
  };
}

async function mountGraph(
  page: Page,
  graphJson: GraphSnapshotJson,
  options: GraphViewOptions,
): Promise<void> {
  await page.evaluate(
    ({ json, opts }) => {
      (window as unknown as TestWindowGlobals).__setTestGraphWithOptions(json, opts);
    },
    { json: graphJson, opts: options },
  );
  await page.evaluate(
    () => new Promise<void>((resolveRaf) => requestAnimationFrame(() => requestAnimationFrame(() => resolveRaf()))),
  );
}

test.describe("Browser Memory, DOM, and Compositor Footprint Budgets", () => {
  test("sample call graph stays within mobile 3x DPR GPU, DOM, and JS heap budgets while panning over controls", async ({
    browser,
  }) => {
    const dpr = 3;
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: dpr,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);

    let latestLayers: CdpLayer[] = [];
    cdp.on("LayerTree.layerTreeDidChange", (event: { layers?: CdpLayer[] }) => {
      latestLayers = event.layers ?? [];
    });
    await cdp.send("LayerTree.enable");
    await cdp.send("Performance.enable");
    await cdp.send("HeapProfiler.enable");

    await page.goto("/");
    await page.waitForSelector("#graph", { timeout: 10000 });
    await page.evaluate(() => {
      (window as unknown as TestWindowGlobals).__destroyTestGraph();
    });
    const baseline = await collectFootprint(cdp, () => latestLayers, dpr);

    const callGraph = loadSampleCallGraph();
    await mountGraph(page, callGraph, {
      usePanZoom: true,
      useThemeToggle: true,
      controlsCollapsed: true,
    });

    // Zoom out and pan across the viewport so container nodes move directly behind the expand button
    for (let step = 0; step < 12; step++) {
      await page.evaluate((i: number) => {
        const view = (window as unknown as TestWindowGlobals).__getTestGraphView();
        view?.setViewport({ x: -40 + i * 8, y: 580 + i * 8, scale: 0.08 });
      }, step);
      await page.evaluate(() => new Promise<void>((resolveRaf) => requestAnimationFrame(() => resolveRaf())));
    }

    const afterPan = await collectFootprint(cdp, () => latestLayers, dpr);
    const heapDelta = Math.max(0, afterPan.jsHeapBytes - baseline.jsHeapBytes);

    // Controls must remain visible and hit-testable on top of the panned compound nodes
    const hitCheck = await page.evaluate(() => {
      const btn = document.querySelector<HTMLButtonElement>("#graph .pgv-controls button");
      if (!btn) return { present: false, hitInsideButton: false };
      const rect = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        present: rect.width > 0 && rect.height > 0,
        hitInsideButton: hit !== null && btn.contains(hit),
      };
    });

    expect(hitCheck).toEqual({ present: true, hitInsideButton: true });
    expect(afterPan.willChangeLayers).toBe(0);
    expect(afterPan.drawingLayers).toBeLessThanOrEqual(6);
    // Regression guard: permanent will-change on compound nodes blew this past 550 MB at 3x DPR (baseline ~13 MB)
    expect(afterPan.estimatedGpuBytes).toBeLessThanOrEqual(25 * MB);
    expect(afterPan.domNodes).toBeLessThanOrEqual(2500);
    expect(heapDelta).toBeLessThanOrEqual(6 * MB);

    await context.close();
  });

  test("241-node compound call graph stays within mobile 3x DPR compositor, DOM, and heap budgets", async ({
    browser,
  }) => {
    const dpr = 3;
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: dpr,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);

    let latestLayers: CdpLayer[] = [];
    cdp.on("LayerTree.layerTreeDidChange", (event: { layers?: CdpLayer[] }) => {
      latestLayers = event.layers ?? [];
    });
    await cdp.send("LayerTree.enable");
    await cdp.send("Performance.enable");
    await cdp.send("HeapProfiler.enable");

    await page.goto("/");
    await page.waitForSelector("#graph", { timeout: 10000 });
    await page.evaluate(() => {
      (window as unknown as TestWindowGlobals).__destroyTestGraph();
    });
    const baseline = await collectFootprint(cdp, () => latestLayers, dpr);

    const compoundGraph = makeCompoundCallGraph(48, 4);
    await mountGraph(page, compoundGraph, {
      usePanZoom: true,
      useThemeToggle: true,
      controlsCollapsed: true,
    });

    const renderedCompounds = await page.locator("#graph .pgv-compound-node").count();
    expect(renderedCompounds).toBe(49);

    const afterRender = await collectFootprint(cdp, () => latestLayers, dpr);
    const heapDelta = Math.max(0, afterRender.jsHeapBytes - baseline.jsHeapBytes);

    expect(afterRender.willChangeLayers).toBe(0);
    expect(afterRender.drawingLayers).toBeLessThanOrEqual(6);
    expect(afterRender.estimatedGpuBytes).toBeLessThanOrEqual(25 * MB);
    expect(afterRender.domNodes).toBeLessThanOrEqual(8000);
    expect(heapDelta).toBeLessThanOrEqual(10 * MB);

    await context.close();
  });

  test("600-node layered CFG stays within DOM, compositor, and JS heap budgets", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);

    let latestLayers: CdpLayer[] = [];
    cdp.on("LayerTree.layerTreeDidChange", (event: { layers?: CdpLayer[] }) => {
      latestLayers = event.layers ?? [];
    });
    await cdp.send("LayerTree.enable");
    await cdp.send("Performance.enable");
    await cdp.send("HeapProfiler.enable");

    await page.goto("/");
    await page.waitForSelector("#graph", { timeout: 10000 });
    await page.evaluate(() => {
      (window as unknown as TestWindowGlobals).__destroyTestGraph();
    });
    const baseline = await collectFootprint(cdp, () => latestLayers, 1);

    const cfg600 = makeLayeredCfg(600);
    await mountGraph(page, cfg600, {
      usePanZoom: true,
      useThemeToggle: true,
      controlsCollapsed: true,
    });

    expect(await page.locator("#graph .pgv-graph-node").count()).toBe(600);

    const afterRender = await collectFootprint(cdp, () => latestLayers, 1);
    const heapDelta = Math.max(0, afterRender.jsHeapBytes - baseline.jsHeapBytes);

    expect(afterRender.willChangeLayers).toBe(0);
    expect(afterRender.drawingLayers).toBeLessThanOrEqual(6);
    expect(afterRender.estimatedGpuBytes).toBeLessThanOrEqual(12 * MB);
    expect(afterRender.domNodes).toBeLessThanOrEqual(22000);
    expect(heapDelta).toBeLessThanOrEqual(12 * MB);
  });

  test("repeated mount, diff churn, collapse/expand, and destroy cycles do not leak DOM nodes or JS heap", async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page);
    let latestLayers: CdpLayer[] = [];
    cdp.on("LayerTree.layerTreeDidChange", (event: { layers?: CdpLayer[] }) => {
      latestLayers = event.layers ?? [];
    });
    await cdp.send("LayerTree.enable");
    await cdp.send("Performance.enable");
    await cdp.send("HeapProfiler.enable");

    await page.goto("/");
    await page.waitForSelector("#graph", { timeout: 10000 });

    const callGraph = loadSampleCallGraph();

    // Warm up one full mount/destroy cycle so V8 caches & stylesheets are settled before measuring baseline.
    await mountGraph(page, callGraph, { usePanZoom: true, maxHistory: 10 });
    await page.evaluate(() => {
      (window as unknown as TestWindowGlobals).__destroyTestGraph();
    });
    const baseline = await collectFootprint(cdp, () => latestLayers, 1);

    for (let cycle = 0; cycle < 5; cycle++) {
      await mountGraph(page, callGraph, { usePanZoom: true, maxHistory: 10 });

      for (let step = 0; step < 4; step++) {
        await page.evaluate(
          ({ c, s }) => {
            (window as unknown as TestWindowGlobals).__applyTestDiffJson({
              addedNodes: [{ id: `leak-check-${c}-${s}`, attributes: { label: `tmp-${c}-${s}` } }],
              removedNodes: s > 0 ? [`leak-check-${c}-${s - 1}`] : [],
            });
          },
          { c: cycle, s: step },
        );
      }

      // Collapse & expand root container, pan viewport, then destroy
      await page.evaluate(() => {
        const view = (window as unknown as TestWindowGlobals).__getTestGraphView();
        view?.setCollapsedNodes(["23085"]);
        view?.setCollapsedNodes([]);
        view?.setViewport({ x: 25, y: 40, scale: 0.25 });
        (window as unknown as TestWindowGlobals).__destroyTestGraph();
      });
    }

    const afterCycles = await collectFootprint(cdp, () => latestLayers, 1);
    const leakedNodes = afterCycles.domNodes - baseline.domNodes;
    const leakedHeapBytes = Math.max(0, afterCycles.jsHeapBytes - baseline.jsHeapBytes);

    expect(leakedNodes).toBeLessThanOrEqual(50);
    expect(leakedHeapBytes).toBeLessThanOrEqual(5 * MB);
  });
});
