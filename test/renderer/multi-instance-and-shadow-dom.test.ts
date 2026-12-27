import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GraphView } from "../../src/renderer";
import { createGraphSnapshot, type GraphSnapshotJson } from "../../src/model";
import { verticalLayout } from "../../src/layout";
import { PGV_STYLE_CSS } from "../../src/standalone";

const SAMPLE_SCHEMA = { containment: ["contains"] } as const;

function createCompoundSampleGraph() {
  const json: GraphSnapshotJson = {
    schema: SAMPLE_SCHEMA,
    nodes: [
      { id: "pkg", tags: ["package"], attributes: { name: "core" } },
      { id: "fn_a", tags: ["function"], attributes: { name: "alpha" } },
      { id: "fn_b", tags: ["function"], attributes: { name: "beta" } },
    ],
    edges: [
      { id: "c1", source: "pkg", target: "fn_a", tags: ["contains"], attributes: {} },
      { id: "c2", source: "pkg", target: "fn_b", tags: ["contains"], attributes: {} },
      { id: "e1", source: "fn_a", target: "fn_b", tags: ["call"], attributes: {} },
    ],
  };
  return createGraphSnapshot(json);
}

function createSizedContainer(): HTMLDivElement {
  const el = document.createElement("div");
  el.getBoundingClientRect = vi.fn(() => ({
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
  return el;
}

describe("Multi-instance isolation, lifecycle cleanup, and Shadow DOM support", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  describe("Multi-instance DOM ID scoping", () => {
    it("generates globally unique IDs and locally scoped aria-controls across simultaneous views", () => {
      const snapshot = createCompoundSampleGraph();
      const containerA = createSizedContainer();
      const containerB = createSizedContainer();
      document.body.append(containerA, containerB);

      const viewA = new GraphView(containerA, SAMPLE_SCHEMA, {
        usePanZoom: true,
        useThemeToggle: true,
        smartView: { graphTypes: ["CFG", "DFG"] },
      });
      const viewB = new GraphView(containerB, SAMPLE_SCHEMA, {
        usePanZoom: true,
        useThemeToggle: true,
        smartView: { graphTypes: ["CFG", "DFG"] },
      });

      viewA.setGraph(snapshot);
      viewB.setGraph(snapshot);

      // Open the search bar in both views so search input, dropdown, and live region IDs are rendered
      const searchToggleA = containerA.querySelector<HTMLButtonElement>('button[aria-label="Toggle Search"]');
      const searchToggleB = containerB.querySelector<HTMLButtonElement>('button[aria-label="Toggle Search"]');
      expect(searchToggleA).not.toBeNull();
      expect(searchToggleB).not.toBeNull();
      searchToggleA!.click();
      searchToggleB!.click();

      // Every ID in the document must be globally unique
      const elementsWithId = Array.from(document.querySelectorAll("[id]"));
      expect(elementsWithId.length).toBeGreaterThan(10);

      const seenIds = new Set<string>();
      for (const el of elementsWithId) {
        expect(seenIds.has(el.id), `Duplicate DOM id detected: ${el.id}`).toBe(false);
        seenIds.add(el.id);
      }

      // Every aria-controls reference inside each container must resolve to an element inside that same container
      for (const container of [containerA, containerB]) {
        const controllers = Array.from(container.querySelectorAll("[aria-controls]"));
        expect(controllers.length).toBeGreaterThanOrEqual(5);

        for (const controller of controllers) {
          const targetId = controller.getAttribute("aria-controls")!;
          expect(targetId).toBeTruthy();
          const targets = Array.from(container.querySelectorAll("[id]")).filter((el) => el.id === targetId);
          expect(targets.length, `Expected aria-controls="${targetId}" to resolve inside its own container`).toBe(1);
        }
      }

      viewA.destroy();
      viewB.destroy();
    });
  });

  describe("GraphView.destroy() listener cleanup", () => {
    it("removes container click, keydown, and fullscreenchange listeners so remounting does not leak or duplicate callbacks", () => {
      const snapshot = createCompoundSampleGraph();
      const layout = verticalLayout(snapshot, { containmentTags: new Set(["contains"]) }, SAMPLE_SCHEMA);
      const container = createSizedContainer();
      document.body.appendChild(container);

      const onNodeClick1 = vi.fn();
      const view1 = new GraphView(container, SAMPLE_SCHEMA, {
        layout,
        usePanZoom: true,
        onNodeClick: onNodeClick1,
      });
      view1.setGraph(snapshot);

      const firstNode = container.querySelector<HTMLElement>('.pgv-graph-node[data-node-id="fn_a"]');
      expect(firstNode).not.toBeNull();
      firstNode!.click();
      expect(onNodeClick1).toHaveBeenCalledTimes(1);

      // Destroy view1 and mount view2 into the exact same container
      view1.destroy();

      const onNodeClick2 = vi.fn();
      const view2 = new GraphView(container, SAMPLE_SCHEMA, {
        layout,
        usePanZoom: true,
        onNodeClick: onNodeClick2,
      });
      view2.setGraph(snapshot);

      const secondNode = container.querySelector<HTMLElement>('.pgv-graph-node[data-node-id="fn_a"]');
      expect(secondNode).not.toBeNull();
      secondNode!.click();

      expect(onNodeClick1).toHaveBeenCalledTimes(1);
      expect(onNodeClick2).toHaveBeenCalledTimes(1);

      // Keyboard activation should only reach view2
      secondNode!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(onNodeClick1).toHaveBeenCalledTimes(1);
      expect(onNodeClick2).toHaveBeenCalledTimes(2);

      // Dispatching fullscreenchange on container after view2.destroy() should not re-render into container
      view2.destroy();
      expect(container.children.length).toBe(0);
      container.dispatchEvent(new Event("fullscreenchange"));
      expect(container.children.length).toBe(0);
    });

    it("re-attaches container events cleanly if setGraph() is called again after destroy()", () => {
      const snapshot = createCompoundSampleGraph();
      const layout = verticalLayout(snapshot, { containmentTags: new Set(["contains"]) }, SAMPLE_SCHEMA);
      const container = createSizedContainer();
      document.body.appendChild(container);

      const onNodeClick = vi.fn();
      const view = new GraphView(container, SAMPLE_SCHEMA, {
        layout,
        onNodeClick,
      });
      view.setGraph(snapshot);
      view.destroy();

      // Re-mount using the same GraphView instance
      view.setGraph(snapshot);
      const node = container.querySelector<HTMLElement>('.pgv-graph-node[data-node-id="fn_a"]');
      expect(node).not.toBeNull();
      node!.click();
      expect(onNodeClick).toHaveBeenCalledTimes(1);

      view.destroy();
    });
  });

  describe("Shadow DOM compatibility", () => {
    it("restores search input and node collapse toggle focus inside an open ShadowRoot", () => {
      const snapshot = createCompoundSampleGraph();
      const host = document.createElement("div");
      document.body.appendChild(host);
      const shadowRoot = host.attachShadow({ mode: "open" });

      const container = createSizedContainer();
      shadowRoot.appendChild(container);

      const view = new GraphView(container, SAMPLE_SCHEMA, {
        usePanZoom: true,
        theme: "light",
      });
      view.setGraph(snapshot);

      // 1. Search input focus restoration across re-renders inside ShadowRoot
      const searchBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Toggle Search"]');
      expect(searchBtn).not.toBeNull();
      searchBtn!.click();

      const searchInput = container.querySelector<HTMLInputElement>('input[role="searchbox"]');
      expect(searchInput).not.toBeNull();
      searchInput!.focus();
      expect(shadowRoot.activeElement).toBe(searchInput);

      // Trigger a full re-render while search input has focus
      view.updateOptions({ theme: "dark" });

      const rerenderedInput = container.querySelector<HTMLInputElement>('input[role="searchbox"]');
      expect(rerenderedInput).not.toBeNull();
      expect(shadowRoot.activeElement).toBe(rerenderedInput);

      // 2. Collapse toggle focus restoration across collapse/expand inside ShadowRoot
      const compoundNode = container.querySelector<HTMLElement>('.pgv-compound-node[data-node-id="pkg"]');
      expect(compoundNode).not.toBeNull();
      const toggleBtn = compoundNode!.querySelector<HTMLButtonElement>(".pgv-compound-node-header > .pgv-node-collapse-toggle");
      expect(toggleBtn).not.toBeNull();

      toggleBtn!.focus();
      expect(shadowRoot.activeElement).toBe(toggleBtn);
      toggleBtn!.click();

      const collapsedToggle = container.querySelector<HTMLButtonElement>('.pgv-compound-node[data-node-id="pkg"] .pgv-node-collapse-toggle');
      expect(collapsedToggle).not.toBeNull();
      expect(shadowRoot.activeElement).toBe(collapsedToggle);

      view.destroy();
    });

    it.each(["open", "closed"] as const)(
      "keeps dropdown open on clicks inside container and closes on clicks outside host in a %s ShadowRoot",
      (mode) => {
        const snapshot = createCompoundSampleGraph();
        const host = document.createElement("div");
        const outsideButton = document.createElement("button");
        outsideButton.textContent = "Outside";
        document.body.append(host, outsideButton);

        const shadowRoot = host.attachShadow({ mode });
        const container = createSizedContainer();
        shadowRoot.appendChild(container);

        const view = new GraphView(container, SAMPLE_SCHEMA, {
          usePanZoom: true,
          useThemeToggle: true,
        });
        view.setGraph(snapshot);

        const downloadDropdownBtn = container.querySelector<HTMLButtonElement>(".pgv-download-dropdown-btn");
        expect(downloadDropdownBtn).not.toBeNull();
        downloadDropdownBtn!.click();

        const dropdownMenu = container.querySelector<HTMLElement>(".pgv-dropdown-menu");
        expect(dropdownMenu).not.toBeNull();
        expect(dropdownMenu!.classList.contains("open")).toBe(true);

        // Clicking inside the dropdown menu container (crossing the ShadowRoot boundary to document) must NOT close it
        dropdownMenu!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
        expect(dropdownMenu!.classList.contains("open")).toBe(true);

        // Clicking an unrelated element outside the shadow host MUST close it
        outsideButton.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
        expect(dropdownMenu!.classList.contains("open")).toBe(false);

        view.destroy();
      }
    );

    it("detects fullscreen state via ShadowRoot.fullscreenElement", () => {
      const snapshot = createCompoundSampleGraph();
      const host = document.createElement("div");
      document.body.appendChild(host);
      const shadowRoot = host.attachShadow({ mode: "open" });

      const container = createSizedContainer();
      shadowRoot.appendChild(container);

      const view = new GraphView(container, SAMPLE_SCHEMA, {
        usePanZoom: true,
      });
      view.setGraph(snapshot);

      // Simulate fullscreenElement on the ShadowRoot while document.fullscreenElement is the host
      Object.defineProperty(shadowRoot, "fullscreenElement", {
        value: container,
        writable: true,
        configurable: true,
      });
      Object.defineProperty(document, "fullscreenElement", {
        value: host,
        writable: true,
        configurable: true,
      });

      container.dispatchEvent(new Event("fullscreenchange"));
      const exitBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Exit Fullscreen"]');
      expect(exitBtn).not.toBeNull();

      // Clear fullscreen
      Object.defineProperty(shadowRoot, "fullscreenElement", {
        value: null,
        writable: true,
        configurable: true,
      });
      Object.defineProperty(document, "fullscreenElement", {
        value: null,
        writable: true,
        configurable: true,
      });

      container.dispatchEvent(new Event("fullscreenchange"));
      const enterBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Enter Fullscreen"]');
      expect(enterBtn).not.toBeNull();

      view.destroy();
    });
  });

  describe("CSS scoping and container queries", () => {
    it("scopes node selectors to .pgv-graph-node and uses @container queries for responsive breakpoints", () => {
      // Must not define unprefixed .graph-node CSS rules
      expect(PGV_STYLE_CSS).not.toMatch(/(^|[\s,}])\.graph-node\b/);
      expect(PGV_STYLE_CSS).toContain(".pgv-graph-node");

      // Must establish inline-size container and use @container instead of viewport @media (max-width: 640px)
      expect(PGV_STYLE_CSS).toContain("container-type: inline-size");
      expect(PGV_STYLE_CSS).toContain("@container (max-width: 640px)");
      expect(PGV_STYLE_CSS).not.toContain("@media (max-width: 640px)");
      expect(PGV_STYLE_CSS).not.toContain("@media (pointer: coarse) and (max-width: 640px)");
    });
  });
});
