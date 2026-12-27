import { edgeEndpoints, getHiddenNodes, type LayoutSnapshot } from "../layout";
import { isContainmentEdge, traverseDfs, type GraphSchema, type GraphSnapshot } from "../model";
import type { SelectionState, ViewportState } from "./types";

export function updateMinimapViewport(params: {
  container: HTMLElement;
  layout: LayoutSnapshot | null;
  viewportState: ViewportState;
}): void {
  const { container, layout, viewportState } = params;
  if (!layout) return;

  const minimap = container.querySelector<HTMLElement>(".pgv-minimap");
  const viewportBox = container.querySelector<HTMLElement>(".pgv-minimap-viewport");
  if (!minimap || !viewportBox) return;

  const rect = minimap.getBoundingClientRect();
  const padding = 10;
  const availWidth = rect.width - padding * 2;
  const availHeight = rect.height - padding * 2;

  if (layout.width === 0 || layout.height === 0 || availWidth <= 0 || availHeight <= 0) return;

  const mapScale = Math.min(availWidth / layout.width, availHeight / layout.height);
  const offsetX = padding + (availWidth - layout.width * mapScale) / 2;
  const offsetY = padding + (availHeight - layout.height * mapScale) / 2;

  const containerRect = container.getBoundingClientRect();

  // Calculate the visible area in logical layout coordinates
  const viewWidth = containerRect.width / viewportState.scale;
  const viewHeight = containerRect.height / viewportState.scale;

  const viewX = -viewportState.x / viewportState.scale;
  const viewY = -viewportState.y / viewportState.scale;

  // Map to minimap coordinates
  const boxX = offsetX + viewX * mapScale;
  const boxY = offsetY + viewY * mapScale;
  const boxWidth = viewWidth * mapScale;
  const boxHeight = viewHeight * mapScale;

  viewportBox.style.left = `${boxX}px`;
  viewportBox.style.top = `${boxY}px`;
  viewportBox.style.width = `${boxWidth}px`;
  viewportBox.style.height = `${boxHeight}px`;
}

export function drawMinimap(params: {
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  graph: GraphSnapshot;
  layout: LayoutSnapshot;
  collapsedNodes: ReadonlySet<string>;
  schema: GraphSchema;
  selection?: SelectionState;
}): void {
  const { container, canvas, graph, layout, collapsedNodes, schema, selection } = params;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const parent = canvas.parentElement;
  if (!parent) return;
  const rect = parent.getBoundingClientRect();
  canvas.width = rect.width;
  canvas.height = rect.height;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const padding = 10;
  const availWidth = canvas.width - padding * 2;
  const availHeight = canvas.height - padding * 2;

  if (layout.width <= 0 || layout.height <= 0 || availWidth <= 0 || availHeight <= 0) return;

  const scale = Math.min(availWidth / layout.width, availHeight / layout.height);
  const offsetX = padding + (availWidth - layout.width * scale) / 2;
  const offsetY = padding + (availHeight - layout.height * scale) / 2;

  // Get CSS variables for colors from the themed .pgv-graph-view root (falling back to container)
  const themeRoot = container.querySelector<HTMLElement>(".pgv-graph-view") ?? container;
  const computedStyle = getComputedStyle(themeRoot);
  const nodeColor = computedStyle.getPropertyValue("--pgv-minimap-node-color").trim() || "rgba(105, 117, 134, 0.6)";
  const edgeColor = computedStyle.getPropertyValue("--pgv-minimap-edge-color").trim() || "rgba(105, 117, 134, 0.4)";
  const selectedColor = computedStyle.getPropertyValue("--pgv-minimap-selected-color").trim() || "#d97706";

  // Determine hidden nodes based on collapsed parents
  const hiddenNodes = getHiddenNodes(collapsedNodes, (nodeId) => layout.hierarchy?.get(nodeId)?.children);
  const containmentSet = schema.containment && schema.containment.length > 0 ? new Set(schema.containment) : null;

  // Draw nodes - Ensure parents are rendered before their children
  const renderOrder: string[] = [];
  if (layout.hierarchy) {
    const roots: string[] = [];
    for (const [id, data] of layout.hierarchy.entries()) {
      if (!data.parent) {
        roots.push(id);
      }
    }

    const visited = traverseDfs(
      roots,
      (id) => layout.hierarchy!.get(id)?.children,
      (id) => renderOrder.push(id)
    );

    // Fallback for any nodes not reached (e.g. disconnected from hierarchy or malformed)
    for (const id of graph.nodes.keys()) {
      if (!visited.has(id)) {
        renderOrder.push(id);
      }
    }
  } else {
    for (const id of graph.nodes.keys()) {
      renderOrder.push(id);
    }
  }

  for (const nodeId of renderOrder) {
    if (hiddenNodes.has(nodeId)) continue;

    const position = layout.positions.get(nodeId);
    if (!position) continue;

    const nodeSize = layout.nodeSizes?.get(nodeId) || layout.nodeSize;
    const nw = nodeSize.width * scale;
    const nh = nodeSize.height * scale;

    const nx = offsetX + position.x * scale;
    const ny = offsetY + position.y * scale;

    const isSelected = selection?.nodes.has(nodeId);
    const isParent = layout.hierarchy?.has(nodeId) && (layout.hierarchy.get(nodeId)?.children.length || 0) > 0;

    ctx.fillStyle = isSelected ? selectedColor : nodeColor;

    // If it's a selected parent node, make it semi-transparent so it visually distinguishes from children
    // but retains the highlight color tone.
    if (isSelected && isParent) {
      ctx.globalAlpha = 0.5;
    }

    ctx.fillRect(nx, ny, nw, nh);

    if (isSelected && isParent) {
      ctx.globalAlpha = 1.0;
    }
  }

  // Draw edges
  ctx.lineWidth = 1;
  for (const edge of graph.edges.values()) {
    if (hiddenNodes.has(edge.source) || hiddenNodes.has(edge.target)) continue;
    if (containmentSet && isContainmentEdge(edge, containmentSet)) continue;

    const endpoints = edgeEndpoints(edge, layout);
    if (!endpoints) continue;

    ctx.strokeStyle = selection?.edges.has(edge.id) ? selectedColor : edgeColor;
    ctx.beginPath();

    const pathPts = endpoints.path;
    if (pathPts.length > 0) {
      ctx.moveTo(offsetX + pathPts[0].x * scale, offsetY + pathPts[0].y * scale);
      for (let i = 1; i < pathPts.length; i++) {
        ctx.lineTo(offsetX + pathPts[i].x * scale, offsetY + pathPts[i].y * scale);
      }
    }

    ctx.stroke();
  }
}

export function setupMinimap(params: {
  container: HTMLElement;
  minimap: HTMLElement;
  canvas: HTMLCanvasElement;
  signal: AbortSignal;
  getLayout: () => LayoutSnapshot | null;
  getViewportState: () => ViewportState;
  onPanTo: (x: number, y: number) => void;
  onRedraw: (canvas: HTMLCanvasElement) => void;
  onUpdateViewportBox: () => void;
}): ResizeObserver | null {
  const { container, minimap, canvas, signal, getLayout, getViewportState, onPanTo, onRedraw, onUpdateViewportBox } = params;

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      onRedraw(canvas);
      onUpdateViewportBox();
    });

    resizeObserver.observe(minimap);
    resizeObserver.observe(container);
  }

  onRedraw(canvas);
  onUpdateViewportBox();

  let isDraggingMinimap = false;

  const mapToViewport = (clientX: number, clientY: number) => {
    const layout = getLayout();
    if (!layout) return;

    const rect = minimap.getBoundingClientRect();
    const padding = 10;
    const availWidth = rect.width - padding * 2;
    const availHeight = rect.height - padding * 2;

    if (layout.width <= 0 || layout.height <= 0 || availWidth <= 0 || availHeight <= 0) return;

    const mapScale = Math.min(availWidth / layout.width, availHeight / layout.height);
    if (!Number.isFinite(mapScale) || mapScale <= 0) return;
    const offsetX = padding + (availWidth - layout.width * mapScale) / 2;
    const offsetY = padding + (availHeight - layout.height * mapScale) / 2;

    const clickX = clientX - rect.left - offsetX;
    const clickY = clientY - rect.top - offsetY;

    const logicalX = clickX / mapScale;
    const logicalY = clickY / mapScale;

    const viewportState = getViewportState();
    const containerRect = container.getBoundingClientRect();
    const viewWidth = containerRect.width / viewportState.scale;
    const viewHeight = containerRect.height / viewportState.scale;

    onPanTo(
      -(logicalX - viewWidth / 2) * viewportState.scale,
      -(logicalY - viewHeight / 2) * viewportState.scale
    );
  };

  const handlePointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    isDraggingMinimap = true;
    try {
      minimap.setPointerCapture(e.pointerId);
    } catch (_err) {
      // Ignore synthetic/detached pointer capture failures
    }
    mapToViewport(e.clientX, e.clientY);
    e.stopPropagation();
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (!isDraggingMinimap) return;
    mapToViewport(e.clientX, e.clientY);
    e.stopPropagation();
  };

  const handlePointerUp = (e: PointerEvent) => {
    if (!isDraggingMinimap) return;
    isDraggingMinimap = false;
    if (typeof minimap.hasPointerCapture === "function") {
      if (minimap.hasPointerCapture(e.pointerId)) {
        minimap.releasePointerCapture(e.pointerId);
      }
    } else {
      try {
        minimap.releasePointerCapture(e.pointerId);
      } catch (_err) {
        // Ignore
      }
    }
  };

  minimap.addEventListener("pointerdown", handlePointerDown, { signal });
  minimap.addEventListener("pointermove", handlePointerMove, { signal });
  minimap.addEventListener("pointerup", handlePointerUp, { signal });
  minimap.addEventListener("pointercancel", handlePointerUp, { signal });

  return resizeObserver;
}
