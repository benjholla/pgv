import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createGraphDiff, createGraphSnapshot, GraphModelError } from "../../src/model";
import { verticalLayout } from "../../src/layout";
import { GraphView } from "../../src/renderer";
import { computeZoomViewport } from "../../src/renderer/pan-zoom";
import { compileMatcher, matchElement } from "../../src/renderer/search";

describe("GraphView robustness, lifecycle, and regression fixes", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    document.body.innerHTML = "";
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.removeChild(container);
  });

  describe("History tracking and atomic diff validation", () => {
    it("applies diffs cleanly with maxHistory: 0 without blocking or leaking history", () => {
      const base = createGraphSnapshot({ nodes: [{ id: "n0" }], edges: [] });
      const view = new GraphView(container, {}, { maxHistory: 0 });
      view.setGraph(base);

      for (let i = 1; i <= 25; i++) {
        const diff = createGraphDiff({
          addedNodes: [{ id: `n${i}` }],
          addedEdges: [{ id: `e${i}`, source: `n${i - 1}`, target: `n${i}` }],
        });
        view.applyDiff(diff);
      }

      expect(view.getGraph()?.nodes.size).toBe(26);
      expect(view.getGraph()?.edges.size).toBe(25);
      view.destroy();
    });

    it("does not corrupt history or state when an invalid diff throws GraphModelError", () => {
      const base = createGraphSnapshot({ nodes: [{ id: "n1" }], edges: [] });
      const view = new GraphView(container, {}, { maxHistory: 2 });
      view.setGraph(base);

      const d1 = createGraphDiff({ addedNodes: [{ id: "n2" }] });
      const d2 = createGraphDiff({ addedNodes: [{ id: "n3" }] });
      view.applyDiff(d1);
      view.applyDiff(d2);

      // Invalid diff: edge referencing non-existent node
      const badDiff = createGraphDiff({
        addedEdges: [{ id: "eBad", source: "n1", target: "missing" }],
      });
      expect(() => view.applyDiff(badDiff)).toThrow(GraphModelError);

      // View state and history must remain intact and navigable
      expect(view.getGraph()?.nodes.has("n3")).toBe(true);
      expect(view.getGraph()?.edges.has("eBad")).toBe(false);

      // Navigate back to earliest (should still be base: only n1, NOT evicted by failed d3!)
      const historyToggle = container.querySelector<HTMLButtonElement>("[aria-label='Toggle History Navigation']")!;
      historyToggle.click();
      const rwBtn = container.querySelector<HTMLButtonElement>("[aria-label='Earliest Graph Snapshot']")!;
      rwBtn.click();
      expect(Array.from(view.getGraph()!.nodes.keys())).toEqual(["n1"]);

      // Also validate invalid diff rejected atomically while viewing a past state
      const ffBtn = container.querySelector<HTMLButtonElement>("[aria-label='Latest Graph Snapshot']")!;
      // Re-open or navigate to n2 (index 0) so expiry doesn't block us
      const nextBtn = container.querySelector<HTMLButtonElement>("[aria-label='Next Graph Snapshot']")!;
      nextBtn.click();
      expect(view.getGraph()?.nodes.has("n2")).toBe(true);
      expect(view.getGraph()?.nodes.has("n3")).toBe(false);

      expect(() => view.applyDiff(badDiff)).toThrow(GraphModelError);
      // Stepping forward to latest must still succeed without throwing
      ffBtn.click();
      expect(view.getGraph()?.nodes.has("n3")).toBe(true);

      view.destroy();
    });
  });

  describe("Rapid FLIP animations and post-destroy timer/rAF safety", () => {
    it("handles rapid consecutive applyDiff calls without leaving stale stages active", () => {
      vi.useFakeTimers();
      try {
        const base = createGraphSnapshot({ nodes: [{ id: "n1" }], edges: [] });
        const view = new GraphView(container, {}, { usePanZoom: true });
        view.setGraph(base);

        view.applyDiff(createGraphDiff({ addedNodes: [{ id: "n2" }] }));
        vi.advanceTimersByTime(50);
        view.applyDiff(createGraphDiff({ addedNodes: [{ id: "n3" }] }));

        vi.advanceTimersByTime(400);

        const stages = container.querySelectorAll(".pgv-graph-stage");
        expect(stages.length).toBe(1);
        expect(stages[0].classList.contains("old-stage")).toBe(false);
        expect(stages[0].querySelector('[data-node-id="n3"]')).not.toBeNull();
        view.destroy();
      } finally {
        vi.useRealTimers();
      }
    });

    it("cancels scheduled rAF reset on destroy() so onViewportChange is never called post-destroy", () => {
      const rafCallbacks: FrameRequestCallback[] = [];
      vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });
      const cancelSpy = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {});

      const onViewportChange = vi.fn();
      const base = createGraphSnapshot({ nodes: [{ id: "n1" }], edges: [] });
      const view = new GraphView(container, {}, { usePanZoom: true, onViewportChange });
      view.setGraph(base);
      view.destroy();

      expect(cancelSpy).toHaveBeenCalled();
      // Even if a mock runner still invokes queued callbacks, destroyed view must ignore them
      for (const cb of rafCallbacks) {
        cb(16);
      }
      expect(onViewportChange).not.toHaveBeenCalled();
    });
  });

  describe("updateOptions and Smart View live selection", () => {
    it("syncs controlsCollapsed in updateOptions", () => {
      const base = createGraphSnapshot({ nodes: [{ id: "n1" }], edges: [] });
      const view = new GraphView(container, {}, { usePanZoom: true });
      view.setGraph(base);

      expect(container.querySelector("[aria-label='Expand Controls']")).toBeNull();
      view.updateOptions({ controlsCollapsed: true });
      expect(container.querySelector("[aria-label='Expand Controls']")).not.toBeNull();

      view.updateOptions({ controlsCollapsed: false });
      expect(container.querySelector("[aria-label='Expand Controls']")).toBeNull();
      expect(container.querySelector("[aria-label='Collapse Controls']")).not.toBeNull();
      view.destroy();
    });

    it("uses the latest selection in Smart View after in-place setSelection()", () => {
      const base = createGraphSnapshot({
        nodes: [{ id: "n1" }, { id: "n2" }],
        edges: [{ id: "e1", source: "n1", target: "n2" }],
      });
      const onSmartTraversal = vi.fn();
      const view = new GraphView(container, {}, {
        usePanZoom: true,
        smartView: { graphTypes: ["CFG", "DFG"] },
        onSmartTraversal,
      });
      view.setGraph(base);

      // Update selection in place (does not rebuild controls DOM)
      view.setSelection({ nodes: new Set(["n2"]), edges: new Set(["e1"]) });

      const originBtn = container.querySelector<HTMLButtonElement>(
        "[aria-label='Set traversal origin from selected nodes/edges']"
      )!;
      expect(originBtn).not.toBeNull();
      originBtn.click();

      expect(onSmartTraversal).toHaveBeenCalledWith(
        expect.objectContaining({
          graphType: "CFG",
          originNodes: ["n2"],
          originEdges: ["e1"],
        })
      );
      view.destroy();
    });
  });

  describe("Search typed attributes, non-word whole-word tokens, and stale result reset", () => {
    it("matches integer, float, boolean, and bytes attribute values in all and attribute search modes", () => {
      const graph = createGraphSnapshot({
        nodes: [
          {
            id: "b1",
            attributes: {
              line: { integer: 42 },
              weight: { float: 3.1415 },
              reachable: true,
              raw: { bytes: "AQIDBA==" },
            },
          },
          { id: "b2", attributes: { label: "other" } },
        ],
        edges: [],
      });
      const b1 = graph.nodes.get("b1")!;
      const b2 = graph.nodes.get("b2")!;

      for (const query of ["42", "3.1415", "true", "AQIDBA=="]) {
        const valueMatcher = compileMatcher(query, false, false, false);
        const keyMatcher = compileMatcher("", false, false, false);
        expect(matchElement(b1, { mode: "all", query, keyQuery: "" }, "node", valueMatcher, keyMatcher)).toBe(true);
        expect(matchElement(b1, { mode: "node-attribute", query, keyQuery: "" }, "node", valueMatcher, keyMatcher)).toBe(true);
        expect(matchElement(b2, { mode: "all", query, keyQuery: "" }, "node", valueMatcher, keyMatcher)).toBe(false);
      }

      // Attribute key + numeric value pair
      const valM = compileMatcher("42", true, false, false);
      const keyM = compileMatcher("line", true, false, false);
      expect(matchElement(b1, { mode: "attribute", query: "42", keyQuery: "line" }, "node", valM, keyM)).toBe(true);
    });

    it("supports whole-word matching for program-analysis tokens starting/ending with punctuation", () => {
      const initMatcher = compileMatcher("<init>", true, false, false);
      expect(initMatcher("<init>")).toBe(true);
      expect(initMatcher("call <init>()")).toBe(true);
      expect(initMatcher("foo<init>bar")).toBe(false);

      const varMatcher = compileMatcher("$tmp", true, false, false);
      expect(varMatcher("$tmp")).toBe(true);
      expect(varMatcher("x = $tmp + 1")).toBe(true);
      expect(varMatcher("x = $tmp2 + 1")).toBe(false);
    });

    it("clears stale search results when setGraph replaces the graph", () => {
      const g1 = createGraphSnapshot({ nodes: [{ id: "alpha" }], edges: [] });
      const g2 = createGraphSnapshot({ nodes: [{ id: "beta" }], edges: [] });
      const view = new GraphView(container, {}, { usePanZoom: true });
      view.setGraph(g1);

      container.querySelector<HTMLButtonElement>("button[title='Toggle Search']")!.click();
      const input = container.querySelector<HTMLInputElement>(".pgv-search-input-wrapper input")!;
      input.value = "alpha";
      input.dispatchEvent(new Event("input"));
      container.querySelector<HTMLButtonElement>("button[title='Search']")!.click();
      expect(container.querySelector(".pgv-search-results-info")?.textContent).toBe("1 of 1");

      // Switch graph — cycle results must be disabled and no longer claim "1 of 1"
      view.setGraph(g2);
      const cycleBtn = container.querySelector<HTMLButtonElement>("[aria-label='No results to cycle']");
      expect(cycleBtn?.getAttribute("aria-disabled")).toBe("true");
      expect(container.querySelector(".pgv-search-results-info")?.textContent).toBe("0 results");
      view.destroy();
    });
  });

  describe("Minimap safety, observer cleanup, and zoom floor", () => {
    it("does not produce NaN viewport coordinates or throw NotFoundError on zero-size/unpaired pointer events", async () => {
      const base = createGraphSnapshot({ nodes: [{ id: "n1" }], edges: [] });
      const view = new GraphView(container, {}, { usePanZoom: true });
      view.setGraph(base);

      container.querySelector<HTMLButtonElement>("[aria-label='Toggle Minimap']")!.click();
      await new Promise((r) => setTimeout(r, 30));

      const minimap = container.querySelector<HTMLElement>(".pgv-minimap")!;
      expect(minimap).not.toBeNull();

      // Pointerup without prior pointerdown (e.g. released over minimap) must not throw
      expect(() => {
        minimap.dispatchEvent(new PointerEvent("pointerup", { pointerId: 99, pointerType: "mouse" }));
      }).not.toThrow();

      // Clicking zero-size minimap in JSDOM must keep viewport coordinates finite
      minimap.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, button: 0, clientX: 5, clientY: 5, pointerType: "mouse" }));
      minimap.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, button: 0, clientX: 5, clientY: 5, pointerType: "mouse" }));

      const vp = view.getViewport();
      expect(Number.isFinite(vp.x)).toBe(true);
      expect(Number.isFinite(vp.y)).toBe(true);
      expect(Number.isFinite(vp.scale)).toBe(true);

      // Closing minimap should tear down cleanly without throwing
      container.querySelector<HTMLButtonElement>("[aria-label='Toggle Minimap']")!.click();
      view.destroy();
    });

    it("disconnects minimap ResizeObserver immediately when the minimap is closed", async () => {
      const disconnectSpy = vi.fn();
      const observeSpy = vi.fn();
      class MockResizeObserver {
        observe = observeSpy;
        unobserve = vi.fn();
        disconnect = disconnectSpy;
      }
      vi.stubGlobal("ResizeObserver", MockResizeObserver);

      try {
        const base = createGraphSnapshot({ nodes: [{ id: "n1" }], edges: [] });
        const view = new GraphView(container, {}, { usePanZoom: true });
        view.setGraph(base);

        // Open minimap and let rAF mount it
        container.querySelector<HTMLButtonElement>("[aria-label='Toggle Minimap']")!.click();
        await new Promise((r) => setTimeout(r, 30));

        const disconnectsBeforeClose = disconnectSpy.mock.calls.length;
        // Close minimap -> minimap ResizeObserver must be disconnected
        container.querySelector<HTMLButtonElement>("[aria-label='Toggle Minimap']")!.click();
        expect(disconnectSpy.mock.calls.length).toBeGreaterThan(disconnectsBeforeClose);

        view.destroy();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("does not jump scale upward when zooming out from a fit scale smaller than 0.1", () => {
      const graph = createGraphSnapshot({ nodes: [{ id: "n1" }], edges: [] });
      const layout = verticalLayout(graph);
      const viewport = document.createElement("div");

      const current = { x: 0, y: 0, scale: 0.03 };
      const zoomedOut = computeZoomViewport(current, layout, viewport, -0.1, 100, 100);
      expect(zoomedOut.scale).toBeLessThanOrEqual(current.scale);
      expect(zoomedOut.scale).toBeGreaterThan(0);
    });
  });
});
