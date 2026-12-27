import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  CURRENT_SCHEMA_VERSION,
  XCSG_SCHEMA,
  createGraphSnapshot,
  GraphView,
  type GraphSnapshotJson,
} from "../../src/index";
import { getNodeTitle } from "../../src/renderer";

describe("Domain-agnostic node titles & XCSG_SCHEMA integration", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    document.body.innerHTML = "";
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("does not hardcode XCSG.name by default and falls back to label -> name -> id", () => {
    const snapshot = createGraphSnapshot({
      nodes: [
        { id: "n1", attributes: { "XCSG.name": "AtlasOnly" } },
        { id: "n2", attributes: { label: "LabelTitle", name: "NameTitle" } },
        { id: "n3", attributes: { name: "NameOnly" } },
        { id: "n4", attributes: {} },
      ],
      edges: [],
    });

    expect(getNodeTitle(snapshot.nodes.get("n1")!)).toBe("n1");
    expect(getNodeTitle(snapshot.nodes.get("n2")!)).toBe("LabelTitle");
    expect(getNodeTitle(snapshot.nodes.get("n3")!)).toBe("NameOnly");
    expect(getNodeTitle(snapshot.nodes.get("n4")!)).toBe("n4");

    const view = new GraphView(container);
    view.setGraph(snapshot);

    expect(container.querySelector('.pgv-graph-node[data-node-id="n1"] .pgv-node-title')?.textContent).toBe("n1");
    expect(container.querySelector('.pgv-graph-node[data-node-id="n2"] .pgv-node-title')?.textContent).toBe("LabelTitle");
    expect(container.querySelector('.pgv-graph-node[data-node-id="n3"] .pgv-node-title')?.textContent).toBe("NameOnly");
    expect(container.querySelector('.pgv-graph-node[data-node-id="n4"] .pgv-node-title')?.textContent).toBe("n4");

    view.destroy();
  });

  it("loads Atlas/XCSG graphs cleanly via XCSG_SCHEMA preset (containment + XCSG.name titles)", () => {
    const atlasGraph: GraphSnapshotJson = {
      nodes: [
        { id: "fn_main", tags: ["XCSG.Function"], attributes: { "XCSG.name": "main()" } },
        { id: "stmt_1", tags: ["XCSG.ControlFlow_Node"], attributes: { "XCSG.name": "return 0;" } },
      ],
      edges: [
        { id: "c1", source: "fn_main", target: "stmt_1", tags: ["XCSG.Contains"] },
      ],
    };

    const snapshot = createGraphSnapshot(atlasGraph);
    const view = new GraphView(container, XCSG_SCHEMA);
    view.setGraph(snapshot);

    const compoundTitle = container.querySelector('.pgv-compound-node[data-node-id="fn_main"] .pgv-node-title');
    const childTitle = container.querySelector('.pgv-graph-node[data-node-id="stmt_1"] .pgv-node-title');
    expect(compoundTitle?.textContent).toBe("main()");
    expect(childTitle?.textContent).toBe("return 0;");

    view.destroy();
  });

  it("inherits nodeTitleAttributes and containment automatically from snapshot.schema when GraphView schema is omitted", () => {
    const snapshot = createGraphSnapshot({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      schema: {
        containment: ["XCSG.Contains"],
        nodeTitleAttributes: ["XCSG.name"],
      },
      nodes: [
        { id: "pkg", attributes: { "XCSG.name": "MyPackage" } },
        { id: "cls", attributes: { "XCSG.name": "MyClass" } },
      ],
      edges: [
        { id: "e1", source: "pkg", target: "cls", tags: ["XCSG.Contains"] },
      ],
    });

    const view = new GraphView(container);
    view.setGraph(snapshot);

    expect(container.querySelector('.pgv-compound-node[data-node-id="pkg"] .pgv-node-title')?.textContent).toBe("MyPackage");
    expect(container.querySelector('.pgv-graph-node[data-node-id="cls"] .pgv-node-title')?.textContent).toBe("MyClass");

    // exportJson() includes schemaVersion
    const exported = JSON.parse(view.exportJson());
    expect(exported.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(exported.schema.nodeTitleAttributes).toEqual(["XCSG.name"]);

    view.destroy();
  });

  it("lets options.nodeTitle callback override schema and default title resolution", () => {
    const snapshot = createGraphSnapshot({
      nodes: [{ id: "n1", attributes: { "XCSG.name": "AtlasName", label: "GenericLabel" } }],
      edges: [],
    });

    const view = new GraphView(container, XCSG_SCHEMA, {
      nodeTitle: (node) => `Custom:${node.id}`,
    });
    view.setGraph(snapshot);

    expect(container.querySelector('.pgv-graph-node[data-node-id="n1"] .pgv-node-title')?.textContent).toBe("Custom:n1");

    view.destroy();
  });
});
