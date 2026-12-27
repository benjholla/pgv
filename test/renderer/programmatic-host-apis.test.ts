import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("html-to-image", () => ({
  toSvg: vi.fn(async () => "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E"),
  toPng: vi.fn(async () => "data:image/png;base64,iVBORw0KGgo="),
  toJpeg: vi.fn(async () => "data:image/jpeg;base64,/9j/4AAQSkZJRg=="),
}));

import {
  GraphView,
  createGraphSnapshot,
  createGraphDiff,
  type ExportResult,
  type GraphContextMenuTarget,
  type GraphSnapshotJson,
  type ViewportState,
} from "../../src/index";

const SAMPLE_SCHEMA = { containment: ["contains"] } as const;

function createSampleGraph() {
  const json: GraphSnapshotJson = {
    schema: SAMPLE_SCHEMA,
    nodes: [
      { id: "pkg", tags: ["package"], attributes: { name: "core" } },
      { id: "n1", tags: ["function"], attributes: { name: "alpha" } },
      { id: "n2", tags: ["function"], attributes: { name: "beta" } },
    ],
    edges: [
      { id: "c1", source: "pkg", target: "n1", tags: ["contains"], attributes: {} },
      { id: "c2", source: "pkg", target: "n2", tags: ["contains"], attributes: {} },
      { id: "e1", source: "n1", target: "n2", tags: ["call"], attributes: {} },
    ],
  };
  return createGraphSnapshot(json);
}

function createSizedContainer(width = 800, height = 600): HTMLDivElement {
  const el = document.createElement("div");
  el.getBoundingClientRect = vi.fn(() => ({
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => {},
  }));
  return el;
}

describe("Programmatic Host APIs & Restricted-Host Compatibility", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  describe("Camera and focus APIs", () => {
    it("gets and sets viewport state, clamps scale, and notifies onViewportChange", () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer(800, 600);
      document.body.appendChild(container);

      const viewportChanges: ViewportState[] = [];
      const view = new GraphView(container, SAMPLE_SCHEMA, {
        usePanZoom: true,
        onViewportChange: (vp) => viewportChanges.push(vp),
      });
      view.setGraph(snapshot);

      view.setViewport({ x: 120, y: -45, scale: 1.5 });
      expect(view.getViewport()).toEqual({ x: 120, y: -45, scale: 1.5 });

      const layer = container.querySelector<HTMLElement>(".pgv-pan-zoom-layer");
      expect(layer?.style.transform).toBe("translate(120px, -45px) scale(1.5)");

      // Scale clamps to >= 0.1 and non-finite inputs are ignored
      view.setViewport({ x: Number.NaN, scale: 0.01 });
      expect(view.getViewport()).toEqual({ x: 120, y: -45, scale: 0.1 });

      // Last notification matches final viewport state
      expect(viewportChanges[viewportChanges.length - 1]).toEqual({ x: 120, y: -45, scale: 0.1 });

      view.destroy();
    });

    it("focusNode() and focusEdge() center on existing elements and return false for missing IDs", () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer(800, 600);
      document.body.appendChild(container);

      const view = new GraphView(container, SAMPLE_SCHEMA, { usePanZoom: true });
      view.setGraph(snapshot);

      const viewportEl = container.querySelector<HTMLElement>(".pgv-viewport")!;
      viewportEl.getBoundingClientRect = vi.fn(() => ({
        width: 800,
        height: 600,
        top: 0,
        left: 0,
        right: 800,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON: () => {},
      }));

      expect(view.focusNode("does-not-exist")).toBe(false);
      expect(view.focusEdge("does-not-exist")).toBe(false);

      expect(view.focusNode("n1")).toBe(true);
      const layout = view.getLayout()!;
      const n1Pos = layout.positions.get("n1")!;
      const n1Size = layout.nodeSizes?.get("n1") ?? layout.nodeSize;
      expect(view.getViewport()).toEqual({
        x: 400 - (n1Pos.x + n1Size.width / 2),
        y: 300 - (n1Pos.y + n1Size.height / 2),
        scale: 1,
      });

      expect(view.focusEdge("e1")).toBe(true);
      expect(view.getViewport().scale).toBe(1);

      // fitToView() and resetView() both work programmatically
      view.setViewport({ x: 999, y: 999, scale: 3 });
      view.fitToView();
      const afterFit = view.getViewport();
      expect(afterFit.scale).toBeLessThanOrEqual(1);
      expect(afterFit.x).not.toBe(999);

      view.setViewport({ x: -500, y: -500, scale: 2 });
      view.resetView();
      expect(view.getViewport()).toEqual(afterFit);

      view.destroy();
    });
  });

  describe("State getters/setters and lightweight updates", () => {
    it("exposes getGraph, getLayout, getSelection and performs in-place DOM updates in setSelection()", () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer();
      document.body.appendChild(container);

      const view = new GraphView(container, SAMPLE_SCHEMA, { usePanZoom: true });
      expect(view.getGraph()).toBeNull();
      expect(view.getLayout()).toBeNull();

      view.setGraph(snapshot);
      expect(view.getGraph()).toBe(snapshot);
      expect(view.getLayout()).not.toBeNull();

      const stageBefore = container.querySelector(".pgv-graph-stage");
      const nodeBefore = container.querySelector<HTMLElement>('.pgv-graph-node[data-node-id="n1"]');
      const edgeBefore = container.querySelector<SVGElement>('.pgv-graph-edge[data-edge-id="e1"]');
      expect(nodeBefore).not.toBeNull();
      expect(edgeBefore).not.toBeNull();

      view.setSelection({ nodes: new Set(["n1"]), edges: new Set(["e1"]) });

      // Must update DOM in place without rebuilding stage or nodes
      expect(container.querySelector(".pgv-graph-stage")).toBe(stageBefore);
      expect(container.querySelector('.pgv-graph-node[data-node-id="n1"]')).toBe(nodeBefore);
      expect(nodeBefore!.classList.contains("pgv-selected")).toBe(true);
      expect(nodeBefore!.getAttribute("aria-pressed")).toBe("true");
      expect(edgeBefore!.classList.contains("pgv-selected")).toBe(true);
      expect(edgeBefore!.getAttribute("aria-pressed")).toBe("true");

      // Defensive copy from getSelection()
      const sel = view.getSelection();
      expect(sel.nodes.has("n1")).toBe(true);
      expect(sel.edges.has("e1")).toBe(true);
      (sel.nodes as Set<string>).clear();
      expect(view.getSelection().nodes.has("n1")).toBe(true);

      // updateOptions with only { selection } also preserves DOM identity
      view.updateOptions({ selection: { nodes: new Set(), edges: new Set() } });
      expect(container.querySelector(".pgv-graph-stage")).toBe(stageBefore);
      expect(nodeBefore!.classList.contains("pgv-selected")).toBe(false);
      expect(edgeBefore!.classList.contains("pgv-selected")).toBe(false);

      view.destroy();
    });

    it("supports collapsedNodes persistence, setCollapsedNodes(), onCollapseChange, and preserves collapsedNodes during history navigation", () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer();
      document.body.appendChild(container);

      const collapseEvents: ReadonlySet<string>[] = [];
      const view = new GraphView(container, SAMPLE_SCHEMA, {
        usePanZoom: true,
        maxHistory: 5,
        collapsedNodes: ["pkg"],
        onCollapseChange: (ids) => collapseEvents.push(ids),
      });
      view.setGraph(snapshot);

      // Initial collapsed state restored
      expect(view.getCollapsedNodes().has("pkg")).toBe(true);
      expect(container.querySelector('.pgv-graph-node[data-node-id="n1"]')).toBeNull();

      // Programmatic setCollapsedNodes expands without firing user callback
      view.setCollapsedNodes([]);
      expect(view.getCollapsedNodes().size).toBe(0);
      expect(container.querySelector('.pgv-graph-node[data-node-id="n1"]')).not.toBeNull();
      expect(collapseEvents.length).toBe(0);

      // User click on collapse toggle fires onCollapseChange
      const toggleBtn = container.querySelector<HTMLButtonElement>(
        '.pgv-compound-node[data-node-id="pkg"] .pgv-compound-node-header > .pgv-node-collapse-toggle'
      );
      expect(toggleBtn).not.toBeNull();
      toggleBtn!.click();
      expect(collapseEvents.length).toBe(1);
      expect(collapseEvents[0].has("pkg")).toBe(true);
      const collapsedStage = container.querySelector(".pgv-graph-stage:not(.old-stage)");
      expect(collapsedStage).not.toBeNull();
      expect(collapsedStage!.querySelector('.pgv-graph-node[data-node-id="n1"]')).toBeNull();

      // Apply a diff and navigate history backwards: pkg must remain collapsed!
      const diff = createGraphDiff({
        addedNodes: [{ id: "n3", tags: ["function"], attributes: { name: "gamma" } }],
      });
      view.applyDiff(diff);
      const afterDiffStage = container.querySelector(".pgv-graph-stage:not(.old-stage)");
      expect(afterDiffStage).not.toBeNull();
      expect(afterDiffStage!.querySelector('.pgv-graph-node[data-node-id="n3"]')).not.toBeNull();
      expect(afterDiffStage!.querySelector('.pgv-graph-node[data-node-id="n1"]')).toBeNull();

      // Open history panel and step back
      const historyToggle = container.querySelector<HTMLButtonElement>('button[aria-label="Toggle History Navigation"]');
      expect(historyToggle).not.toBeNull();
      historyToggle!.click();

      const prevBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Previous Graph Snapshot"]');
      expect(prevBtn).not.toBeNull();
      prevBtn!.click();

      const activeStage = container.querySelector(".pgv-graph-stage:not(.old-stage)");
      expect(activeStage).not.toBeNull();
      expect(activeStage!.querySelector('.pgv-graph-node[data-node-id="n3"]')).toBeNull();
      expect(activeStage!.querySelector('.pgv-graph-node[data-node-id="n1"]')).toBeNull();
      expect(view.getLayout()?.positions.has("n1")).toBe(false);
      expect(view.getCollapsedNodes().has("pkg")).toBe(true);

      view.destroy();
    });
  });

  describe("Export APIs and restricted-host controls", () => {
    it("exports JSON and images programmatically and routes UI downloads through onExport", async () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer();
      document.body.appendChild(container);

      const exported: ExportResult[] = [];
      const view = new GraphView(container, SAMPLE_SCHEMA, {
        usePanZoom: true,
        selection: { nodes: new Set(["n1"]), edges: new Set() },
        onExport: (res) => {
          exported.push(res);
        },
      });

      expect(() => view.exportJson()).toThrow("Cannot export JSON from an empty graph view.");
      await expect(view.exportImage("svg")).rejects.toThrow("Cannot export image from an empty graph view.");

      view.setGraph(snapshot);

      const jsonStr = view.exportJson();
      const parsed = JSON.parse(jsonStr);
      expect(parsed.nodes.length).toBe(3);
      expect(parsed.selection).toEqual({ nodes: ["n1"], edges: [] });

      const svgUrl = await view.exportImage("svg");
      expect(svgUrl.startsWith("data:image/svg+xml")).toBe(true);
      const pngUrl = await view.exportImage("png");
      expect(pngUrl.startsWith("data:image/png")).toBe(true);
      const jpegUrl = await view.exportImage("jpeg");
      expect(jpegUrl.startsWith("data:image/jpeg")).toBe(true);

      // Clicking UI download button invokes onExport instead of browser <a download>
      const downloadBtn = container.querySelector<HTMLButtonElement>(".pgv-download-action-btn");
      expect(downloadBtn).not.toBeNull();
      downloadBtn!.click();

      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(exported.length).toBe(1);
      expect(exported[0].format).toBe("svg");
      expect(exported[0].mimeType).toBe("image/svg+xml");
      expect(exported[0].filename.endsWith(".svg")).toBe(true);
      expect(exported[0].data).toBe(svgUrl);

      view.destroy();
    });

    it("supports granular control visibility options for sandboxed hosts", () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer();
      document.body.appendChild(container);

      const view = new GraphView(container, SAMPLE_SCHEMA, {
        usePanZoom: true,
        controls: {
          fullscreen: false,
          download: false,
          minimap: false,
        },
      });
      view.setGraph(snapshot);

      expect(container.querySelector(".pgv-controls")).not.toBeNull();
      expect(container.querySelector('button[aria-label="Enter Fullscreen"]')).toBeNull();
      expect(container.querySelector(".pgv-download-action-btn")).toBeNull();
      expect(container.querySelector('button[aria-label="Toggle Minimap"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Toggle Search"]')).not.toBeNull();
      expect(container.querySelector(".pgv-zoom-group")).not.toBeNull();

      // Hiding entire controls panel preserves viewport
      view.updateOptions({ controls: { visible: false } });
      expect(container.querySelector(".pgv-controls")).toBeNull();
      expect(container.querySelector(".pgv-viewport")).not.toBeNull();

      view.destroy();
    });
  });

  describe("Interaction hooks and viewport ResizeObserver", () => {
    it("fires onNodeDoubleClick, onEdgeDoubleClick, and onContextMenu for node, edge, and canvas", () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer();
      document.body.appendChild(container);

      const onNodeDoubleClick = vi.fn();
      const onEdgeDoubleClick = vi.fn();
      const contextMenuTargets: GraphContextMenuTarget[] = [];

      const view = new GraphView(container, SAMPLE_SCHEMA, {
        usePanZoom: true,
        onNodeDoubleClick,
        onEdgeDoubleClick,
        onContextMenu: (target) => contextMenuTargets.push(target),
      });
      view.setGraph(snapshot);

      const nodeEl = container.querySelector<HTMLElement>('.pgv-graph-node[data-node-id="n1"]')!;
      const edgeEl = container.querySelector<SVGElement>('.pgv-graph-edge[data-edge-id="e1"]')!;
      const viewportEl = container.querySelector<HTMLElement>(".pgv-viewport")!;
      const controlsEl = container.querySelector<HTMLElement>(".pgv-controls")!;

      nodeEl.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(onNodeDoubleClick).toHaveBeenCalledTimes(1);
      expect(onNodeDoubleClick.mock.calls[0][0]).toBe("n1");

      edgeEl.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      expect(onEdgeDoubleClick).toHaveBeenCalledTimes(1);
      expect(onEdgeDoubleClick.mock.calls[0][0]).toBe("e1");

      nodeEl.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      edgeEl.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      viewportEl.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      controlsEl.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

      expect(contextMenuTargets).toEqual([
        { type: "node", id: "n1" },
        { type: "edge", id: "e1" },
        { type: "canvas" },
      ]);

      view.destroy();
    });

    it("observes container resizes, auto-fits when transitioning from 0x0 to visible, and disconnects on destroy()", () => {
      const snapshot = createSampleGraph();
      let currentWidth = 0;
      let currentHeight = 0;
      const container = document.createElement("div");
      container.getBoundingClientRect = vi.fn(() => ({
        width: currentWidth,
        height: currentHeight,
        top: 0,
        left: 0,
        right: currentWidth,
        bottom: currentHeight,
        x: 0,
        y: 0,
        toJSON: () => {},
      }));
      document.body.appendChild(container);

      let resizeCallback: ResizeObserverCallback | null = null;
      const disconnectSpy = vi.fn();
      const OriginalResizeObserver = globalThis.ResizeObserver;

      class MockResizeObserver {
        constructor(cb: ResizeObserverCallback) {
          resizeCallback = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {
          disconnectSpy();
        }
      }

      globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

      try {
        const resizes: Array<{ width: number; height: number }> = [];
        const view = new GraphView(container, SAMPLE_SCHEMA, {
          usePanZoom: true,
          onResize: (size) => resizes.push(size),
        });
        view.setGraph(snapshot);

        expect(resizeCallback).not.toBeNull();

        // Transition from 0x0 -> 800x600 (e.g. VS Code hidden tab becomes active)
        currentWidth = 800;
        currentHeight = 600;
        const viewportEl = container.querySelector<HTMLElement>(".pgv-viewport")!;
        viewportEl.getBoundingClientRect = container.getBoundingClientRect;

        resizeCallback!(
          [{ contentRect: { width: 800, height: 600 } } as unknown as ResizeObserverEntry],
          {} as ResizeObserver
        );

        expect(resizes).toEqual([{ width: 800, height: 600 }]);
        expect(view.getViewport().x).not.toBe(0);

        view.destroy();
        expect(disconnectSpy).toHaveBeenCalledTimes(1);
      } finally {
        globalThis.ResizeObserver = OriginalResizeObserver;
      }
    });
  });

  describe("Reactive theming", () => {
    it("reacts to prefers-color-scheme changes in 'auto' mode, supports setTheme(), and cleans up on destroy()", () => {
      const snapshot = createSampleGraph();
      const container = createSizedContainer();
      document.body.appendChild(container);

      let isDark = false;
      const listeners = new Set<(e: MediaQueryListEvent) => void>();
      const originalMatchMedia = window.matchMedia;

      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        get matches() {
          return isDark;
        },
        media: query,
        addEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void, opts?: { signal?: AbortSignal }) => {
          listeners.add(listener);
          opts?.signal?.addEventListener("abort", () => {
            listeners.delete(listener);
          });
        },
        removeEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void) => {
          listeners.delete(listener);
        },
      }));

      try {
        const themeChanges: Array<"light" | "dark"> = [];
        const view = new GraphView(container, SAMPLE_SCHEMA, {
          theme: "auto",
          onThemeChange: (t) => themeChanges.push(t),
        });
        view.setGraph(snapshot);

        expect(view.getTheme()).toBe("light");
        expect(container.querySelector(".pgv-graph-view")?.classList.contains("pgv-light")).toBe(true);

        // OS switches to dark
        isDark = true;
        for (const l of Array.from(listeners)) {
          l({ matches: true } as MediaQueryListEvent);
        }

        expect(view.getTheme()).toBe("dark");
        expect(container.querySelector(".pgv-graph-view")?.classList.contains("pgv-dark")).toBe(true);
        expect(themeChanges).toEqual(["dark"]);

        // Explicit setTheme("light") detaches auto listener
        view.setTheme("light");
        expect(view.getTheme()).toBe("light");
        expect(listeners.size).toBe(0);

        // Re-enabling "auto" re-attaches listener and syncs with current OS preference (dark)
        view.setTheme("auto");
        expect(view.getTheme()).toBe("dark");
        expect(listeners.size).toBe(1);

        // destroy() detaches listener
        view.destroy();
        expect(listeners.size).toBe(0);
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });
  });
});
