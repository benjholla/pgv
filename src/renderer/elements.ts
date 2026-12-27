import { edgeEndpoints, getHiddenNodes, type LayoutSnapshot } from "../layout";
import { isContainmentEdge, type GraphNode, type GraphSchema, type GraphSnapshot } from "../model";
import { attributeToText, createSvgElement, getNodeTitle, tagToClassName } from "./dom";
import type { GraphViewOptions } from "./types";

let markerIdSequence = 0;

function createArrowMarker(markerId: string): SVGElement {
  return createSvgElement("defs", {}, [
    createSvgElement("marker", {
      "id": markerId,
      "viewBox": "0 0 10 10",
      "refX": "9",
      "refY": "5",
      "markerWidth": "6",
      "markerHeight": "6",
      "orient": "auto-start-reverse",
    }, [
      createSvgElement("path", { "d": "M 0 0 L 10 5 L 0 10 z" }),
    ]),
  ]);
}

export function renderEdges(
  graph: GraphSnapshot,
  layout: LayoutSnapshot,
  options: GraphViewOptions,
  schema: GraphSchema,
  collapsedNodes: ReadonlySet<string> = new Set(),
): SVGSVGElement {
  const edgeLayer = createSvgElement("g", { "class": "pgv-edge-layer-inner" });
  const svg = createSvgElement("svg", {
    "class": "pgv-edge-layer",
    "viewBox": `0 0 ${layout.width} ${layout.height}`,
    "width": `${layout.width}`,
    "height": `${layout.height}`,
    "aria-hidden": "true",
  }, [edgeLayer]) as SVGSVGElement;

  const containmentSet = schema.containment && schema.containment.length > 0 ? new Set(schema.containment) : null;

  // Determine hidden nodes based on collapsed parents
  const hiddenNodes = getHiddenNodes(collapsedNodes, (nodeId) => layout.hierarchy?.get(nodeId)?.children);

  for (const edge of graph.edges.values()) {
    if (hiddenNodes.has(edge.source) || hiddenNodes.has(edge.target)) {
      continue;
    }

    if (containmentSet && isContainmentEdge(edge, containmentSet)) {
      continue;
    }

    const endpoints = edgeEndpoints(edge, layout);

    if (!endpoints) {
      continue;
    }

    // Optimized string builder: avoids array allocations and .map() inside the hot loop.
    let className = "graph-edge pgv-graph-edge";
    for (let i = 0; i < edge.tags.length; i++) {
      className += " " + tagToClassName(edge.tags[i]);
    }

    if (options.selection?.edges.has(edge.id)) {
      className += " pgv-selected";
    }

    const pathPts = endpoints.path;
    let pathData = `M ${pathPts[0].x} ${pathPts[0].y}`;
    for (let i = 1; i < pathPts.length; i++) {
      pathData += ` L ${pathPts[i].x} ${pathPts[i].y}`;
    }

    const markerId = `pgv-arrowhead-${markerIdSequence++}`;
    let edgeAriaLabel = `Edge ${edge.id}`;
    const label = options.edgeLabel?.(edge) ?? null;
    if (label) {
      edgeAriaLabel += `: ${label}`;
    }

    const groupTitle = createSvgElement("title", {});
    groupTitle.textContent = edgeAriaLabel;

    let totalLength = 0;
    const lengths: number[] = [];
    for (let i = 1; i < pathPts.length; i++) {
      const len = Math.abs(pathPts[i].x - pathPts[i - 1].x) + Math.abs(pathPts[i].y - pathPts[i - 1].y);
      lengths.push(len);
      totalLength += len;
    }

    // Trim the visible line slightly before the marker tip so it doesn't bleed through
    const trimAmount = 5;

    const path = createSvgElement("path", {
      "d": pathData,
      "marker-end": `url(#${markerId})`,
      "stroke-dasharray": `${Math.max(0, totalLength - trimAmount)} ${totalLength + trimAmount}`,
    });

    const hitAreaPath = createSvgElement("path", {
      "d": pathData,
      "class": "pgv-edge-hitarea",
    });

    const children = [createArrowMarker(markerId), groupTitle, hitAreaPath, path];

    if (label) {
      // Find middle of the path to place the label
      const halfLen = totalLength / 2;
      let currLen = 0;
      let midX = 0;
      let midY = 0;

      for (let i = 0; i < lengths.length; i++) {
        if (currLen + lengths[i] >= halfLen) {
          const remainder = halfLen - currLen;
          const ratio = lengths[i] === 0 ? 0 : remainder / lengths[i];
          midX = pathPts[i].x + (pathPts[i + 1].x - pathPts[i].x) * ratio;
          midY = pathPts[i].y + (pathPts[i + 1].y - pathPts[i].y) * ratio;
          break;
        }
        currLen += lengths[i];
      }

      const text = createSvgElement("text", {
        "class": "pgv-edge-label",
        "x": `${midX}`,
        "y": `${midY - 8}`,
      });
      text.textContent = label;
      children.push(text);
    }

    const group = createSvgElement("g", {
      "class": className,
      "data-edge-id": edge.id,
      "tabindex": "0",
      "role": "button",
      "aria-pressed": options.selection?.edges.has(edge.id) ? "true" : "false",
      "aria-label": edgeAriaLabel,
    }, children);

    // Explicitly set dataset for DOM querying logic
    (group as unknown as HTMLElement).dataset.edgeId = edge.id;

    edgeLayer.appendChild(group);
  }

  return svg;
}

export function renderNodes(
  graph: GraphSnapshot,
  layout: LayoutSnapshot,
  options: GraphViewOptions,
  collapsedNodes: ReadonlySet<string> = new Set(),
  schema?: GraphSchema,
  onToggleCollapse: (id: string) => void = () => {},
  instanceId: string = "pgv",
): HTMLElement[] {
  const nodes: HTMLElement[] = [];

  const containmentSet = schema?.containment && schema.containment.length > 0 ? new Set(schema.containment) : null;
  let incidentEdgesByNode: Map<string, string[]> | null = null;

  const getIncidentEdgesByNode = (): Map<string, string[]> => {
    if (incidentEdgesByNode) return incidentEdgesByNode;
    const map = new Map<string, string[]>();
    for (const edge of graph.edges.values()) {
      if (containmentSet && isContainmentEdge(edge, containmentSet)) continue;
      let srcList = map.get(edge.source);
      if (!srcList) {
        srcList = [];
        map.set(edge.source, srcList);
      }
      srcList.push(edge.id);
      if (edge.target !== edge.source) {
        let tgtList = map.get(edge.target);
        if (!tgtList) {
          tgtList = [];
          map.set(edge.target, tgtList);
        }
        tgtList.push(edge.id);
      }
    }
    incidentEdgesByNode = map;
    return map;
  };

  const getHiddenCounts = (nodeId: string): { nodes: number; edges: number } => {
    if (!layout.hierarchy?.has(nodeId)) return { nodes: 0, edges: 0 };

    const hiddenChildIds = getHiddenNodes([nodeId], (id) => layout.hierarchy?.get(id)?.children);
    const hiddenNodes = hiddenChildIds.size;
    if (hiddenNodes === 0) return { nodes: 0, edges: 0 };

    const incident = getIncidentEdgesByNode();
    const countedEdges = new Set<string>();
    for (const childId of hiddenChildIds) {
      const edgeIds = incident.get(childId);
      if (!edgeIds) continue;
      for (let i = 0; i < edgeIds.length; i++) {
        countedEdges.add(edgeIds[i]);
      }
    }

    return { nodes: hiddenNodes, edges: countedEdges.size };
  };

  const renderSingleNode = (nodeId: string): HTMLElement | null => {
    const node = graph.nodes.get(nodeId);
    if (!node) return null;

    const position = layout.positions.get(node.id);
    if (!position) return null;

    const isCompound = layout.hierarchy?.has(node.id) && layout.hierarchy.get(node.id)!.children.length > 0;

    const element = document.createElement("div");

    let className = isCompound ? "pgv-compound-node" : "graph-node pgv-graph-node";
    for (let i = 0; i < node.tags.length; i++) {
      className += " " + tagToClassName(node.tags[i]);
    }

    if (options.selection?.nodes.has(node.id)) {
      className += " pgv-selected";
    }

    const isCollapsed = collapsedNodes.has(node.id);
    if (isCollapsed) {
      className += " pgv-node-collapsed";
    }

    element.className = className;
    element.dataset.nodeId = node.id;
    element.id = `${instanceId}-node-${encodeURIComponent(node.id)}`;
    element.setAttribute("tabindex", "0");
    element.setAttribute("role", "button");
    element.setAttribute("aria-pressed", options.selection?.nodes.has(node.id) ? "true" : "false");

    const nodeTitle = getNodeTitle(node, schema, options);
    element.setAttribute("aria-label", `Node ${nodeTitle}`);
    element.title = nodeTitle;

    const nodeSize = layout.nodeSizes?.get(node.id) || layout.nodeSize;
    element.style.width = `${nodeSize.width}px`;

    // Always explicitly apply calculated height to ensure visually consistent boundary with mathematical layout
    element.style.height = `${nodeSize.height}px`;

    const parentId = layout.hierarchy?.get(node.id)?.parent;
    if (parentId && layout.positions.has(parentId)) {
      const parentPos = layout.positions.get(parentId)!;
      element.style.transform = `translate(${position.x - parentPos.x}px, ${position.y - parentPos.y}px)`;
    } else {
      element.style.transform = `translate(${position.x}px, ${position.y}px)`;
    }

    if (isCompound && !isCollapsed) {
      const header = document.createElement("div");
      header.className = "pgv-compound-node-header";

      const title = document.createElement("div");
      title.className = "pgv-node-title";
      title.textContent = nodeTitle;
      title.title = title.textContent;

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "pgv-node-collapse-toggle";
      toggleBtn.title = `Collapse node ${nodeTitle}`;
      toggleBtn.setAttribute("aria-label", `Collapse node ${nodeTitle}`);
      toggleBtn.setAttribute("aria-expanded", "true");
      toggleBtn.setAttribute("aria-controls", element.id);
      toggleBtn.textContent = "[-]";
      toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onToggleCollapse(node.id);
      });

      header.append(title, toggleBtn);
      element.appendChild(header);

      const children = layout.hierarchy!.get(node.id)!.children;
      for (const childId of children) {
        const childEl = renderSingleNode(childId);
        if (childEl) {
          element.appendChild(childEl);
        }
      }
    } else if (isCollapsed) {
      const header = document.createElement("div");
      header.className = "pgv-node-header-collapsed";

      const title = document.createElement("div");
      title.className = "pgv-node-title";
      title.textContent = nodeTitle;
      title.title = title.textContent;

      if (isCompound) {
        const hidden = getHiddenCounts(node.id);
        element.setAttribute("aria-label", `Node ${nodeTitle}, ${hidden.nodes} nodes, ${hidden.edges} edges hidden`);

        const indicator = document.createElement("span");
        indicator.className = "pgv-node-hidden-indicator";
        indicator.title = `${hidden.nodes} nodes, ${hidden.edges} edges hidden`;
        indicator.setAttribute("aria-hidden", "true");
        indicator.textContent = " [...]";
        indicator.style.opacity = "0.6";
        indicator.style.fontSize = "0.9em";
        indicator.style.marginLeft = "4px";
        indicator.style.cursor = "help";
        title.appendChild(indicator);
      }

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "pgv-node-collapse-toggle";
      toggleBtn.title = `Expand node ${nodeTitle}`;
      toggleBtn.setAttribute("aria-label", `Expand node ${nodeTitle}`);
      toggleBtn.setAttribute("aria-expanded", "false");
      toggleBtn.setAttribute("aria-controls", element.id);
      toggleBtn.textContent = "[+]";
      toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onToggleCollapse(node.id);
      });

      header.append(title, toggleBtn);
      element.appendChild(header);
    } else {
      const content = options.nodeContent?.(node) ?? defaultNodeContent(node, nodeTitle);

      if (typeof content === "string") {
        element.textContent = content;
      } else {
        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "pgv-node-collapse-toggle";
        toggleBtn.title = `Collapse node ${nodeTitle}`;
        toggleBtn.setAttribute("aria-label", `Collapse node ${nodeTitle}`);
        toggleBtn.setAttribute("aria-expanded", "true");
        toggleBtn.setAttribute("aria-controls", element.id);
        toggleBtn.textContent = "[-]";
        toggleBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          onToggleCollapse(node.id);
        });

        element.appendChild(content);
        element.appendChild(toggleBtn);
      }
    }

    return element;
  };

  for (const nodeId of graph.nodes.keys()) {
    const parentId = layout.hierarchy?.get(nodeId)?.parent;
    if (!parentId) {
      const el = renderSingleNode(nodeId);
      if (el) {
        nodes.push(el);
      }
    }
  }

  return nodes;
}

function defaultNodeContent(node: GraphNode, resolvedTitle: string): HTMLElement {
  const content = document.createElement("div");
  const title = document.createElement("div");
  const id = document.createElement("div");

  content.className = "pgv-node-content";
  title.className = "pgv-node-title";
  title.textContent = resolvedTitle;
  title.title = title.textContent;
  id.className = "pgv-node-id";
  id.textContent = node.id;
  id.title = node.id;

  content.append(title, id);

  let hasAttributes = false;
  for (const key in node.attributes) {
    if (Object.prototype.hasOwnProperty.call(node.attributes, key)) {
      hasAttributes = true;
      break;
    }
  }

  if (hasAttributes) {
    const list = document.createElement("dl");

    list.className = "pgv-node-attributes";

    for (const key in node.attributes) {
      if (Object.prototype.hasOwnProperty.call(node.attributes, key)) {
        const value = node.attributes[key];
        const term = document.createElement("dt");
        const description = document.createElement("dd");

        term.textContent = key;
        term.title = term.textContent;
        description.textContent = attributeToText(value);
        description.title = description.textContent;
        list.append(term, description);
      }
    }

    content.appendChild(list);
  }

  return content;
}
