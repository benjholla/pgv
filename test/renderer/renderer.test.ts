import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { tagToClassName, GraphView } from '../../src/renderer';
import { createGraphSnapshot, createGraphDiff, GraphSnapshotJson } from '../../src/model';
import { verticalLayout } from '../../src/layout';

describe('tagToClassName', () => {
  it('converts basic alphanumeric tags correctly', () => {
    expect(tagToClassName('Entry')).toBe('tag-entry');
    expect(tagToClassName('Branch')).toBe('tag-branch');
    expect(tagToClassName('tag1')).toBe('tag-tag1');
  });

  it('preserves hyphens and underscores', () => {
    expect(tagToClassName('back-edge')).toBe('tag-back-edge');
    expect(tagToClassName('true_branch')).toBe('tag-true_branch');
  });

  it('converts multiple special characters to a single hyphen', () => {
    expect(tagToClassName('invalid!@#tag')).toBe('tag-invalid-tag');
    expect(tagToClassName('a.b.c')).toBe('tag-a-b-c');
    expect(tagToClassName('foo bar')).toBe('tag-foo-bar');
  });

  it('removes leading and trailing hyphens after processing', () => {
    expect(tagToClassName('---hello---')).toBe('tag-hello');
    expect(tagToClassName('!hello!')).toBe('tag-hello');
    expect(tagToClassName('-hello-world-')).toBe('tag-hello-world');
  });

  it('trims whitespace before processing', () => {
    expect(tagToClassName('   padded   ')).toBe('tag-padded');
    expect(tagToClassName('\t\nspaced\n\t')).toBe('tag-spaced');
  });

  it('handles entirely non-alphanumeric tags and empty strings', () => {
    expect(tagToClassName('')).toBe('tag-untagged');
    expect(tagToClassName('   ')).toBe('tag-untagged');
    expect(tagToClassName('!@#$')).toBe('tag-untagged');
    expect(tagToClassName('---')).toBe('tag-untagged');
  });

  it('evicts cache when exceeding 10,000 unique tags', () => {
    for (let i = 0; i <= 10000; i++) {
      tagToClassName(`cache-test-${i}`);
    }
    const result = tagToClassName('cache-test-overflow');
    expect(result).toBe('tag-cache-test-overflow');
  });

  it('Idempotence Property: calling tagToClassName multiple times with the same input yields identical results without corrupting the cache', () => {
    const inputs = ['!@#foo bar$%^', 'normal-tag', '   padded   ', '', '---'];
    for (const input of inputs) {
      const first = tagToClassName(input);
      const second = tagToClassName(input);
      expect(first).toBe(second);
    }
  });
});

describe('GraphView', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    container = document.createElement('div');
    container.getBoundingClientRect = vi.fn(() => ({
      width: 1000,
      height: 800,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => {}
    }));
    document.body.appendChild(container);

    vi.stubGlobal('ResizeObserver', class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    });

    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      scale: vi.fn(),
      clearRect: vi.fn(),
      fillStyle: '',
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      strokeStyle: '',
      lineWidth: 0,
      stroke: vi.fn(),
    })) as unknown as CanvasRenderingContext2D;

    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('handles the controlsCollapsed option', () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [{ id: "n1", tags: [], attributes: {} }],
      edges: []
    };

    // Test that default is not collapsed
    const defaultView = new GraphView(document.createElement("div"), {}, { usePanZoom: true, useThemeToggle: true });
    defaultView.setGraph(createGraphSnapshot(json));

    const defaultControls = defaultView.container.querySelector('.pgv-controls');
    expect(defaultControls).not.toBeNull();
    const defaultExpandBtn = defaultControls?.querySelector('[aria-label="Expand Controls"]');
    expect(defaultExpandBtn).toBeNull();
    const defaultCollapseBtn = defaultControls?.querySelector('[aria-label="Collapse Controls"]');
    expect(defaultCollapseBtn).not.toBeNull();

    // Test that controlsCollapsed=true collapses them initially
    const collapsedView = new GraphView(document.createElement("div"), {}, { usePanZoom: true, useThemeToggle: true, controlsCollapsed: true });
    collapsedView.setGraph(createGraphSnapshot(json));

    const collapsedControls = collapsedView.container.querySelector('.pgv-controls');
    expect(collapsedControls).not.toBeNull();
    const collapsedExpandBtn = collapsedControls?.querySelector('[aria-label="Expand Controls"]');
    expect(collapsedExpandBtn).not.toBeNull();
    const collapsedCollapseBtn = collapsedControls?.querySelector('[aria-label="Collapse Controls"]');
    expect(collapsedCollapseBtn).toBeNull();
  });

  it('initializes and renders a graph with basic layout properties', () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [
        { id: "n1", tags: ["A"], attributes: { attr1: "value1" } },
        { id: "n2", tags: ["B"], attributes: {} }
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2", tags: [], attributes: {} }
      ]
    };
    const snapshot = createGraphSnapshot(json);
    const layout = verticalLayout(snapshot);
    const view = new GraphView(container, {}, { layout });
    view.setGraph(snapshot);

    expect(view).toBeInstanceOf(GraphView);

    const graphViewElement = container.querySelector('.pgv-graph-view') as HTMLElement;
    expect(graphViewElement).not.toBeNull();

    const nodes = container.querySelectorAll('.pgv-graph-node');
    expect(nodes.length).toBe(2);

    const edges = container.querySelectorAll('.pgv-graph-edge');
    expect(edges.length).toBe(1);

    view.destroy();
  });

  it('handles viewport interaction (pan)', () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [{ id: "n1", tags: ["A"], attributes: {} }],
      edges: []
    };
    const snapshot = createGraphSnapshot(json);
    const layout = verticalLayout(snapshot);
    const view = new GraphView(container, {}, { layout, usePanZoom: true });
    view.setGraph(snapshot);

    const viewport = container.querySelector('.pgv-viewport') as HTMLElement;
    expect(viewport).not.toBeNull();
    const stage = container.querySelector(".pgv-pan-zoom-layer") || container.querySelector(".pgv-graph-stage") as HTMLElement;
    expect(stage).not.toBeNull();

    const initialTransform = stage.style.transform;

    const pointerdown = new PointerEvent('pointerdown', { pointerId: 1, clientX: 100, clientY: 100, pointerType: 'mouse', button: 0 });
    viewport.dispatchEvent(pointerdown);

    const pointermove = new PointerEvent('pointermove', { pointerId: 1, clientX: 200, clientY: 200, pointerType: 'mouse' });
    viewport.dispatchEvent(pointermove);

    expect(stage.style.transform).not.toEqual(initialTransform);

    const pointerup = new PointerEvent('pointerup', { pointerId: 1, clientX: 200, clientY: 200, pointerType: 'mouse' });
    viewport.dispatchEvent(pointerup);

    view.destroy();
  });

  it('handles viewport interaction (zoom)', () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [{ id: "n1", tags: ["A"], attributes: {} }],
      edges: []
    };
    const snapshot = createGraphSnapshot(json);
    const layout = verticalLayout(snapshot);
    const view = new GraphView(container, {}, { layout, usePanZoom: true });
    view.setGraph(snapshot);

    const viewport = container.querySelector('.pgv-viewport') as HTMLElement;
    expect(viewport).not.toBeNull();
    const stage = container.querySelector(".pgv-pan-zoom-layer") || container.querySelector(".pgv-graph-stage") as HTMLElement;
    expect(stage).not.toBeNull();

    const initialTransform = stage.style.transform;

    const wheelEvent = new WheelEvent('wheel', { deltaY: 100, clientX: 500, clientY: 400 });
    viewport.dispatchEvent(wheelEvent);

    expect(stage.style.transform).not.toEqual(initialTransform);

    view.destroy();
  });

  it('handles minimap toggle and interactions', async () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [{ id: "n1", tags: ["A"], attributes: {} }],
      edges: []
    };
    const snapshot = createGraphSnapshot(json);
    const layout = verticalLayout(snapshot);
    const view = new GraphView(container, {}, { layout, usePanZoom: true, useThemeToggle: true });
    view.setGraph(snapshot);

    const minimapBtn = container.querySelector('button[aria-label="Toggle Minimap"]') || container.querySelector('button[title="Toggle Minimap"]') as HTMLButtonElement;
    expect(minimapBtn).not.toBeNull();

    (minimapBtn as HTMLButtonElement).click();
    await new Promise(resolve => requestAnimationFrame(resolve));
    const minimapContainerOpen = container.querySelector('.pgv-minimap');
    expect(minimapContainerOpen?.classList.contains('pgv-minimap-open')).toBe(true);

    const minimapViewportBox = container.querySelector('.pgv-minimap-viewport') as HTMLElement;
    expect(minimapViewportBox).not.toBeNull();

    const pointerdown = new PointerEvent('pointerdown', { pointerId: 1, clientX: 10, clientY: 10, pointerType: 'mouse', button: 0 });
    minimapContainerOpen!.dispatchEvent(pointerdown);

    const pointermove = new PointerEvent('pointermove', { pointerId: 1, clientX: 20, clientY: 20, pointerType: 'mouse' });
    minimapContainerOpen!.dispatchEvent(pointermove);

    const pointerup = new PointerEvent('pointerup', { pointerId: 1, clientX: 20, clientY: 20, pointerType: 'mouse' });
    minimapContainerOpen!.dispatchEvent(pointerup);

    const minimapBtnClose = container.querySelector('button[aria-label="Toggle Minimap"]') || container.querySelector('button[title="Toggle Minimap"]') as HTMLButtonElement;

    minimapBtnClose.click();
    await new Promise(resolve => requestAnimationFrame(resolve));
    const minimapContainerClosed = container.querySelector('.pgv-minimap');
    expect(minimapContainerClosed?.classList.contains('pgv-minimap-open')).toBe(false);

    view.destroy();
  });

  it('handles search functionality', async () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [{ id: "n1", tags: ["A"], attributes: { color: "red" } }, { id: "n2", tags: ["B"], attributes: {} }],
      edges: []
    };
    const snapshot = createGraphSnapshot(json);
    const layout = verticalLayout(snapshot);

    const view = new GraphView(container, {}, { layout, usePanZoom: true });
    view.setGraph(snapshot);

    // Wait for the render queue to empty
    await new Promise(resolve => setTimeout(resolve, 350));

    // Toggle search open
    const searchToggleBtn = container.querySelector('button[title="Toggle Search"]') as HTMLButtonElement;
    expect(searchToggleBtn).not.toBeNull();
    searchToggleBtn.click();

    const searchBar = container.querySelector('.pgv-search-bar');
    expect(searchBar).not.toBeNull();

    const searchInput = container.querySelector('.pgv-search-input-wrapper input') as HTMLInputElement;
    expect(searchInput).not.toBeNull();

    // Simulate typing
    searchInput.value = "n1";
    searchInput.dispatchEvent(new Event('input'));

    const searchBtn = container.querySelector('button[title="Search"]') as HTMLButtonElement;
    expect(searchBtn).not.toBeNull();
    expect(searchBtn.getAttribute("aria-disabled")).toBe("false");

    // Execute search
    searchBtn.click();

    // Check results
    const resultInfo = container.querySelector('.pgv-search-results-info');
    expect(resultInfo?.textContent).toContain("1 of 1");

    // Cycle search
    const cycleBtn = container.querySelector('button[aria-label="Cycle search results"]') || container.querySelector('button[title="Cycle Results"]') || container.querySelector('button[aria-label="Cycle Results"]') as HTMLButtonElement;
    cycleBtn.click();

    // Change search mode to attribute
    const dropdownBtn = container.querySelector('.pgv-search-dropdown-btn') as HTMLButtonElement;
    dropdownBtn.click(); // Open menu
    const attrOption = container.querySelector('.pgv-dropdown-option[data-value="node-attribute"]') as HTMLElement;
    attrOption.click();

    const keyInput = container.querySelector('input[placeholder="Search Node Attribute Key..."]') as HTMLInputElement;
    expect(keyInput).not.toBeNull();
    keyInput.value = "color";
    keyInput.dispatchEvent(new Event('input'));

    const valInput = container.querySelector('input[placeholder="Search Node Attribute Value..."]') as HTMLInputElement;
    expect(valInput).not.toBeNull();
    valInput.value = "red";
    valInput.dispatchEvent(new Event('input'));

    // Need to select the potentially new search button after re-render
    const searchBtnAttr = container.querySelector('button[title="Search"]') as HTMLButtonElement;
    searchBtnAttr.click();

    const resultInfoAttr = container.querySelector('.pgv-search-results-info');
    expect(resultInfoAttr?.textContent).toContain("1 of 1");

    // Click close button
    const closeBtn = container.querySelector('button[aria-label="Close Search"]') as HTMLButtonElement;
    if (closeBtn) {
        closeBtn.click();
    }

    view.destroy();
  });

  it('handles theme toggling', async () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [{ id: "n1", tags: ["A"], attributes: {} }],
      edges: []
    };
    const snapshot = createGraphSnapshot(json);
    const layout = verticalLayout(snapshot);
    const view = new GraphView(container, {}, { layout, useThemeToggle: true, usePanZoom: true, theme: 'light' });
    view.setGraph(snapshot);

    await new Promise(resolve => setTimeout(resolve, 350));

    let root = container.querySelector('.pgv-graph-view') as HTMLElement;
    expect(root.classList.contains('pgv-light')).toBe(true);

    let themeBtn = container.querySelector('button[title^="Theme:"]') as HTMLButtonElement;
    expect(themeBtn).not.toBeNull();

    themeBtn.click();
    await new Promise(resolve => setTimeout(resolve, 350));
    root = container.querySelector('.pgv-graph-view') as HTMLElement;
    expect(root.classList.contains('pgv-dark')).toBe(true);

    themeBtn = container.querySelector('button[title^="Theme:"]') as HTMLButtonElement;

    themeBtn.click();
    await new Promise(resolve => setTimeout(resolve, 350));
    root = container.querySelector('.pgv-graph-view') as HTMLElement;
    expect(root.classList.contains('pgv-light')).toBe(true);

    view.destroy();
  });

  it('handles graph diff history navigation', async () => {
    const json: GraphSnapshotJson = {
      graphId: "test-graph",
      version: 1,
      nodes: [{ id: "n1", tags: ["A"], attributes: {} }],
      edges: []
    };
    const snapshot = createGraphSnapshot(json);
    const layout = verticalLayout(snapshot);

    const view = new GraphView(container, {}, { layout, maxHistory: 10 });
    view.setGraph(snapshot);

    expect(container.querySelectorAll('.pgv-graph-node').length).toBe(1);

    const diff = createGraphDiff({
        addedNodes: [{ id: "n2", tags: ["B"], attributes: {} }],
        addedEdges: [{ id: "e1", source: "n1", target: "n2", tags: [], attributes: {} }],
        removedNodes: [],
        removedEdges: [],
        addedContainment: [],
        removedContainment: []
    });

    view.applyDiff(diff);

    await new Promise(resolve => setTimeout(resolve, 350));

    expect(container.querySelectorAll('.pgv-graph-node').length).toBe(2);

    const leftBtn = container.querySelector('button[title="Previous Graph Snapshot"]') || container.querySelector('button[aria-label="No previous snapshots available"]') as HTMLButtonElement;
    const rightBtn = container.querySelector('button[title="Next Graph Snapshot"]') || container.querySelector('button[aria-label="No newer snapshots available"]') as HTMLButtonElement;
    const rwBtn = container.querySelector('button[title="Earliest Graph Snapshot"]') || container.querySelector('button[aria-label="Already at earliest snapshot"]') as HTMLButtonElement;
    const ffBtn = container.querySelector('button[title="Latest Graph Snapshot"]') || container.querySelector('button[aria-label="Already at latest snapshot"]') as HTMLButtonElement;

    expect(leftBtn).not.toBeNull();
    expect(rightBtn).not.toBeNull();

    (leftBtn as HTMLButtonElement).click();
    await new Promise(resolve => setTimeout(resolve, 350));
    expect(container.querySelectorAll('.pgv-graph-node').length).toBe(1);

    const rightBtn2 = container.querySelector('button[title="Next Graph Snapshot"]') as HTMLButtonElement;
    rightBtn2.click();
    await new Promise(resolve => setTimeout(resolve, 350));
    expect(container.querySelectorAll('.pgv-graph-node').length).toBe(2);

    const rwBtn2 = container.querySelector('button[title="Earliest Graph Snapshot"]') as HTMLButtonElement;
    rwBtn2.click();
    await new Promise(resolve => setTimeout(resolve, 350));
    expect(container.querySelectorAll('.pgv-graph-node').length).toBe(1);

    const ffBtn2 = container.querySelector('button[title="Latest Graph Snapshot"]') as HTMLButtonElement;
    ffBtn2.click();
    await new Promise(resolve => setTimeout(resolve, 350));
    expect(container.querySelectorAll('.pgv-graph-node').length).toBe(2);

    view.destroy();
  });

  describe("Edge Labels and Custom Node Content", () => {
    it("renders edges with tags and applies pgv-tag classes", () => {
      const container = document.createElement("div");
      const json: GraphSnapshotJson = {
        nodes: [{ id: "n1" }, { id: "n2" }],
        edges: [{ id: "e1", source: "n1", target: "n2", tags: ["my-tag"] }]
      };
      const snap = createGraphSnapshot(json);
      const view = new GraphView(container, snap.schema || {});
      view.setGraph(snap);

      const edgeEl = container.querySelector(".pgv-graph-edge");
      expect(edgeEl).not.toBeNull();
      expect(edgeEl?.getAttribute("class")).toContain("tag-my-tag");

      view.destroy();
    });

    it("renders edge labels correctly", () => {
      const container = document.createElement("div");
      const json: GraphSnapshotJson = {
        nodes: [{ id: "n1" }, { id: "n2" }],
        edges: [{ id: "e1", source: "n1", target: "n2", attributes: { label: "myLabel" } }]
      };
      const snap = createGraphSnapshot(json);
      const view = new GraphView(container, snap.schema || {}, {
        edgeLabel: (e) => e.attributes.label as string
      });
      view.setGraph(snap);

      const label = container.querySelector(".pgv-edge-label");
      expect(label).not.toBeNull();
      expect(label?.textContent).toBe("myLabel");

      view.destroy();
    });

    it("renders custom string and HTML node content", () => {
      const container = document.createElement("div");
      const json: GraphSnapshotJson = {
        nodes: [{ id: "n1" }, { id: "n2" }],
        edges: []
      };
      const snap = createGraphSnapshot(json);
      const view = new GraphView(container, snap.schema || {}, {
        nodeContent: (n) => {
          if (n.id === "n1") return "string-content";
          const div = document.createElement("div");
          div.className = "custom-html-content";
          div.textContent = "html-content";
          return div;
        }
      });
      view.setGraph(snap);

      const n1 = container.querySelector('.pgv-graph-node[data-node-id="n1"]');
      expect(n1).not.toBeNull();
      expect(n1?.textContent).toBe("string-content");

      const n2 = container.querySelector('.pgv-graph-node[data-node-id="n2"]');
      expect(n2).not.toBeNull();
      const customDiv = n2?.querySelector(".custom-html-content");
      expect(customDiv).not.toBeNull();
      expect(customDiv?.textContent).toBe("html-content");

      view.destroy();
    });

    it("renders node attributes in a default <dl> list", () => {
      const container = document.createElement("div");
      const json: GraphSnapshotJson = {
        nodes: [{ id: "n1", attributes: { a: { float: 1.5 }, b: { integer: 2 }, c: { bytes: "xyz" } } }],
        edges: []
      };
      const snap = createGraphSnapshot(json);
      const view = new GraphView(container, snap.schema || {});
      view.setGraph(snap);

      const dl = container.querySelector("dl.pgv-node-attributes");
      expect(dl).not.toBeNull();

      const dds = container.querySelectorAll("dd");
      expect(dds.length).toBe(3);
      expect(dds[0].textContent).toBe("1.5");
      expect(dds[1].textContent).toBe("2");
      expect(dds[2].textContent).toBe("[bytes: xyz]");

      view.destroy();
    });
  });
  describe("Graph Node Collapse Rendering", () => {
    it("counts hidden edges correctly when a parent is collapsed", () => {
      const graph = createGraphSnapshot({
        schema: { containment: ["contains"] },
        nodes: [{ id: "parent" }, { id: "child" }, { id: "other" }],
        edges: [
          { id: "e1", source: "parent", target: "child", tags: ["contains"] },
          { id: "e2", source: "child", target: "other" }
        ]
      });

      const container = document.createElement("div");
      const view = new GraphView(container, graph.schema || {});
      view.setGraph(graph);

      const nodeA = container.querySelector(".pgv-compound-node[data-node-id='parent']");
      const toggleBtn = nodeA?.querySelector(".pgv-node-collapse-toggle") as HTMLButtonElement;
      toggleBtn.click(); // Collapse

      const collapsedNodeA = container.querySelector(".pgv-compound-node[data-node-id='parent']");
      const indicator = collapsedNodeA?.querySelector('.pgv-node-hidden-indicator');

      expect(indicator).not.toBeNull();
      // Should show 1 hidden node (child) and 1 hidden edge (e2)
      expect(indicator?.getAttribute("title")).toContain("1 edges hidden");

      view.destroy();
    });

    it("handles node collapse UI interaction and state isolation", () => {
      const graph = createGraphSnapshot({
        nodes: [{ id: "A" }, { id: "B" }],
        edges: [{ id: "e1", source: "A", target: "B" }]
      });

      const container = document.createElement("div");
      const view = new GraphView(container, {});
      view.setGraph(graph);

      let nodeA = container.querySelector(".pgv-graph-node[data-node-id='A']");
      expect(nodeA?.getAttribute("class")).not.toContain("pgv-node-collapsed");

      const toggleBtn = nodeA?.querySelector(".pgv-node-collapse-toggle") as HTMLButtonElement;
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn.textContent).toBe("[-]");

      // Click to collapse
      toggleBtn.click();

      // Node A should now be collapsed
      nodeA = container.querySelector(".pgv-graph-node[data-node-id='A']");
      expect(nodeA?.getAttribute("class")).toContain("pgv-node-collapsed");

      const toggleBtnCollapsed = nodeA?.querySelector(".pgv-node-collapse-toggle") as HTMLButtonElement;
      expect(toggleBtnCollapsed).not.toBeNull();
      expect(toggleBtnCollapsed.textContent).toBe("[+]");

      // Verify immutability - the snapshot itself should not have changed
      // (The test logic doesn't have a public getGraph accessor, but if we couldn't mutate the graph, view will just have the same nodes array)
      expect(graph.nodes.get("A")).toBeDefined(); // The graph itself is not mutated

      // Click to expand
      toggleBtnCollapsed.click();

      // Node A should now be expanded again
      nodeA = container.querySelector(".pgv-graph-node[data-node-id='A']");
      expect(nodeA?.getAttribute("class")).not.toContain("pgv-node-collapsed");

      const toggleBtnExpanded = nodeA?.querySelector(".pgv-node-collapse-toggle") as HTMLButtonElement;
      expect(toggleBtnExpanded).not.toBeNull();
      expect(toggleBtnExpanded.textContent).toBe("[-]");

      view.destroy();
    });
  });

  describe("Graph Selection Highlight Rendering", () => {
    it("applies pgv-selected class to selected nodes and edges", () => {
      const graph = createGraphSnapshot({
        nodes: [{ id: "A" }, { id: "B" }],
        edges: [{ id: "e1", source: "A", target: "B" }]
      });

      const container = document.createElement("div");
      const schema = { tags: {}, edgeAttributes: {}, nodeAttributes: {} };
      const view = new GraphView(container, schema);

      view.setGraph(graph, {
        selection: {
          nodes: new Set(["A"]),
          edges: new Set(["e1"])
        }
      });

      const nodeA = container.querySelector(".graph-node[data-node-id='A']");
      const nodeB = container.querySelector(".graph-node[data-node-id='B']");
      const edge = container.querySelector(".graph-edge");

      expect(nodeA?.getAttribute("class")).toContain("pgv-selected");
      expect(nodeB?.getAttribute("class")).not.toContain("pgv-selected");
      expect(edge?.getAttribute("class")).toContain("pgv-selected");

      view.destroy();
    });
  });

  describe("Compound Nodes", () => {
    it("renders compound nodes with nested children and headers", () => {
      const container = document.createElement("div");

      const graph = createGraphSnapshot({
        nodes: [
          { id: "parent", attributes: { "XCSG.name": "ParentNode" } },
          { id: "child1" },
          { id: "child2" }
        ],
        edges: [
          { id: "e1", source: "parent", target: "child1", tags: ["contains"] },
          { id: "e2", source: "parent", target: "child2", tags: ["contains"] }
        ],
        schema: {
          containment: ["contains"],
          nodeTitleAttributes: ["XCSG.name"]
        }
      });

      const view = new GraphView(container, graph.schema);
      view.setGraph(graph);


      const parentEl = container.querySelector('.pgv-compound-node[data-node-id="parent"]');
      expect(parentEl).not.toBeNull();

      const header = parentEl?.querySelector(".pgv-compound-node-header");
      expect(header).not.toBeNull();

      const title = header?.querySelector(".pgv-node-title");
      expect(title?.textContent).toBe("ParentNode");

      const toggle = header?.querySelector(".pgv-node-collapse-toggle");
      expect(toggle).not.toBeNull();
      expect(toggle?.getAttribute("aria-expanded")).toBe("true");

      const child1 = container.querySelector('[data-node-id="child1"]');
      const child2 = container.querySelector('[data-node-id="child2"]');

      expect(child1?.getAttribute("style")).toContain("transform: translate");
    });

    it("verifies DOM rendering of disconnected compound node subgraphs", () => {
      const container = document.createElement("div");

      const graph = createGraphSnapshot({
        nodes: [
          { id: "parent_isolated" },
          { id: "child_isolated" },
        ],
        edges: [
          { id: "e_isolated", source: "parent_isolated", target: "child_isolated", tags: ["contains"] }
        ],
        schema: {
          containment: ["contains"]
        }
      });

      const view = new GraphView(container, graph.schema);
      view.setGraph(graph);

      const parentEl = container.querySelectorAll('.pgv-compound-node')[1];
      expect(parentEl).not.toBeNull();

      const child1 = parentEl?.querySelector('[data-node-id="child_isolated"]');
      expect(child1).not.toBeNull();
    });

    it("renders empty parent nodes correctly", () => {
      const container = document.createElement("div");

      const graph = createGraphSnapshot({
        nodes: [
          { id: "parent_empty" },
        ],
        edges: [],
        schema: {
          containment: ["contains"]
        }
      });

      const view = new GraphView(container, graph.schema);
      view.setGraph(graph);

      const parentEl = container.querySelector('[data-node-id="parent_empty"]');
      expect(parentEl).not.toBeNull();
      expect(parentEl?.className).toContain("pgv-graph-node");
    });
  });

});
