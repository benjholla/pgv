import {
  type GraphSchema,
  createGraphSnapshot,
  GraphView,
  type GraphSnapshot,
  type GraphSnapshotJson,
  type SelectionState,
} from "../../../src";
import "../../../src/style.css";
import "./demo.css";

const graph1Element = requireElement("#graph1");
const graph2Element = requireElement("#graph2");

const layoutOptions = {
  nodeWidth: 240,
  nodeHeight: 94,
  layerSpacing: 152,
  nodeSpacing: 290,
  margin: 36,
};

function requireElement(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);

  if (!element) {
    throw new Error(`Demo shell is missing "${selector}".`);
  }

  return element;
}

class GraphController {
  private currentGraph: GraphSnapshot | null = null;
  private currentSelection: SelectionState = {
    nodes: new Set(),
    edges: new Set(),
  };
  private currentTheme: "light" | "dark" = "light";
  private graphView: GraphView | null = null;

  constructor(private container: HTMLElement, private schema: GraphSchema) {}

  setGraph(graph: GraphSnapshot) {
    this.currentGraph = graph;
    this.updateGraph();
  }

  private updateGraph(): void {
    if (!this.currentGraph) return;

    const options = {
      layoutOptions,
      selection: this.currentSelection,
      usePanZoom: true,
      useThemeToggle: true,
      maxHistory: 0,
      theme: this.currentTheme, // Default to light mode as requested for clinical blog
      controlsCollapsed: true,
      onGraphChange: (graph: GraphSnapshot) => {
        this.currentGraph = graph;
      },
      onThemeChange: (theme: "light" | "dark") => {
        this.currentTheme = theme;
        if (theme === "dark") {
          this.container.classList.add("dark");
        } else {
          this.container.classList.remove("dark");
        }
      },
      onNodeClick: (nodeId: string) => {
        const nodes = new Set(this.currentSelection.nodes);
        if (nodes.has(nodeId)) {
          nodes.delete(nodeId);
        } else {
          nodes.add(nodeId);
        }
        this.currentSelection = { ...this.currentSelection, nodes };
        this.updateGraph();
      },
      onEdgeClick: (edgeId: string) => {
        const edges = new Set(this.currentSelection.edges);
        if (edges.has(edgeId)) {
          edges.delete(edgeId);
        } else {
          edges.add(edgeId);
        }
        this.currentSelection = { ...this.currentSelection, edges };
        this.updateGraph();
      },
      onSelectionChange: (selection: SelectionState) => {
        this.currentSelection = selection;
        this.updateGraph();
      },
    };

    if (!this.graphView) {
      this.graphView = new GraphView(this.container, this.schema, options);
      this.graphView.setGraph(this.currentGraph);
    } else {
      this.graphView.updateOptions(options);
    }
  }
}

async function loadGraphs(): Promise<void> {
  const [graph1Res, graph2Res, schemaRes] = await Promise.all([
    fetch("./sample-call-graph.json"),
    fetch("./sample-call-graph-getbuf.json"),
    fetch("./sample-schema.json"),
  ]);

  if (!graph1Res.ok) {
    throw new Error(`Unable to load first graph JSON: ${graph1Res.status}`);
  }
  if (!graph2Res.ok) {
    throw new Error(`Unable to load second graph JSON: ${graph2Res.status}`);
  }
  if (!schemaRes.ok) {
    throw new Error(`Unable to load schema JSON: ${schemaRes.status}`);
  }

  const [graph1Json, graph2Json, schema] = (await Promise.all([
    graph1Res.json(),
    graph2Res.json(),
    schemaRes.json(),
  ])) as [GraphSnapshotJson, GraphSnapshotJson, GraphSchema];

  const graph1 = createGraphSnapshot(graph1Json);
  const graph2 = createGraphSnapshot(graph2Json);

  const controller1 = new GraphController(graph1Element, graph1.schema ?? schema);
  controller1.setGraph(graph1);

  const controller2 = new GraphController(graph2Element, graph2.schema ?? schema);
  controller2.setGraph(graph2);
}

loadGraphs().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);

  graph1Element.textContent = message;
  graph2Element.textContent = message;
});
