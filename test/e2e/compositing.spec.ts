import { test, expect, type Page } from "@playwright/test";
import type { GraphEdgeJson, GraphNodeJson, GraphSnapshotJson } from "../../src";

interface CdpLayer {
  layerId: string;
  drawsContent: boolean;
}

async function injectGraph(page: Page, graphJson: GraphSnapshotJson): Promise<void> {
  await page.evaluate((json: GraphSnapshotJson) => {
    (window as unknown as { __setTestGraph: (json: GraphSnapshotJson) => void }).__setTestGraph(json);
  }, graphJson);
  await page.waitForTimeout(300);
}

test.describe("Compositor Layer Budget & Stacking Isolation", () => {
  test("does not promote compound nodes to separate WillChangeTransform compositor layers", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    let layers: CdpLayer[] = [];
    cdp.on("LayerTree.layerTreeDidChange", (event: { layers?: CdpLayer[] }) => {
      layers = event.layers ?? [];
    });
    await cdp.send("LayerTree.enable");

    await page.goto("/");
    await page.waitForSelector("#graph", { timeout: 10000 });

    // Build a 2-level compound graph with 1 root container + 24 child containers + 24 leaf nodes
    const nodes: GraphNodeJson[] = [
      { id: "root", attributes: { "XCSG.name": "Project" } },
    ];
    const edges: GraphEdgeJson[] = [];
    for (let i = 0; i < 24; i++) {
      const containerId = `pkg-${i}`;
      const leafId = `fn-${i}`;
      nodes.push(
        { id: containerId, attributes: { "XCSG.name": `Module ${i}` } },
        { id: leafId, attributes: { "XCSG.name": `func_${i}()` } },
      );
      edges.push(
        { id: `c-root-${i}`, source: "root", target: containerId, tags: ["contains"] },
        { id: `c-leaf-${i}`, source: containerId, target: leafId, tags: ["contains"] },
      );
      if (i > 0) {
        edges.push({ id: `call-${i}`, source: `fn-${i - 1}`, target: leafId });
      }
    }

    await injectGraph(page, {
      schema: { containment: ["contains"] },
      nodes,
      edges,
    });

    const compoundCount = await page.locator("#graph .pgv-compound-node").count();
    expect(compoundCount).toBe(25);

    const willChangeLayers: string[] = [];
    for (const layer of layers) {
      if (!layer.drawsContent) continue;
      const result = (await cdp
        .send("LayerTree.compositingReasons", { layerId: layer.layerId })
        .catch(() => ({ compositingReasonIds: [] as string[] }))) as { compositingReasonIds: string[] };
      if (result.compositingReasonIds.includes("WillChangeTransform")) {
        willChangeLayers.push(layer.layerId);
      }
    }

    expect(willChangeLayers).toEqual([]);
  });
});
