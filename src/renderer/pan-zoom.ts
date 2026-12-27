import type { LayoutSnapshot } from "../layout";
import type { GraphSnapshot } from "../model";
import { PGV_VIEWPORT_CLASS } from "./dom";
import type { ViewportState } from "./types";

export function computeZoomViewport(
  current: ViewportState,
  layout: LayoutSnapshot | null,
  viewport: HTMLElement | null,
  delta: number,
  cx?: number,
  cy?: number
): ViewportState {
  if (!layout || !viewport) {
    return {
      x: current.x,
      y: current.y,
      scale: Math.max(0.1, current.scale + delta),
    };
  }

  const rect = viewport.getBoundingClientRect();
  const zoomCenterX = cx ?? (rect.width / 2);
  const zoomCenterY = cy ?? (rect.height / 2);

  const oldScale = current.scale;
  const minScale = Math.min(0.1, oldScale);
  const newScale = Math.max(minScale, oldScale + delta);

  const logicalX = (zoomCenterX - current.x) / oldScale;
  const logicalY = (zoomCenterY - current.y) / oldScale;

  const clampedLogicalX = Math.max(0, Math.min(logicalX, layout.width));
  const clampedLogicalY = Math.max(0, Math.min(logicalY, layout.height));

  const physicalX = clampedLogicalX * oldScale + current.x;
  const physicalY = clampedLogicalY * oldScale + current.y;

  return {
    x: physicalX - clampedLogicalX * newScale,
    y: physicalY - clampedLogicalY * newScale,
    scale: newScale,
  };
}

export function computeFitViewport(
  layout: LayoutSnapshot | null,
  viewport: HTMLElement | null
): ViewportState {
  if (!layout || !viewport) {
    return { x: 0, y: 0, scale: 1 };
  }

  const rect = viewport.getBoundingClientRect();
  const padding = 40;

  const availWidth = Math.max(1, rect.width - padding * 2);
  const availHeight = Math.max(1, rect.height - padding * 2);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (layout.positions && layout.nodeSizes) {
    for (const [id, pos] of layout.positions.entries()) {
      const size = layout.nodeSizes.get(id);
      if (size) {
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + size.width);
        maxY = Math.max(maxY, pos.y + size.height);
      }
    }
  }

  // Fallback to layout dimensions if bounding box is invalid
  if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) {
    minX = 0;
    minY = 0;
    maxX = layout.width || 1;
    maxY = layout.height || 1;
  }

  const actualWidth = maxX - minX;
  const actualHeight = maxY - minY;

  const layoutWidth = Math.max(1, actualWidth);
  const layoutHeight = Math.max(1, actualHeight);

  let scale = Math.min(availWidth / layoutWidth, availHeight / layoutHeight);

  // Cap max scale to 1 to avoid over-zooming tiny graphs
  if (scale > 1) {
    scale = 1;
  }

  const cx = (rect.width - layoutWidth * scale) / 2 - minX * scale;
  const cy = (rect.height - layoutHeight * scale) / 2 - minY * scale;

  return { x: cx, y: cy, scale };
}

export function computeFocusElementViewport(
  container: HTMLElement,
  graph: GraphSnapshot | null,
  layout: LayoutSnapshot | null,
  type: "node" | "edge",
  id: string
): ViewportState | null {
  if (!layout) return null;

  let focusX = 0;
  let focusY = 0;
  let found = false;

  if (type === "node") {
    const pos = layout.positions.get(id);
    if (pos) {
      const size = layout.nodeSizes?.get(id) ?? layout.nodeSize;
      focusX = pos.x + size.width / 2;
      focusY = pos.y + size.height / 2;
      found = true;
    }
  } else {
    const edge = graph?.edges.get(id);
    if (edge) {
      const sourcePos = layout.positions.get(edge.source);
      const targetPos = layout.positions.get(edge.target);
      if (sourcePos && targetPos) {
        const sourceSize = layout.nodeSizes?.get(edge.source) ?? layout.nodeSize;
        // Focus shifted slightly from source node towards target
        focusX = sourcePos.x + sourceSize.width / 2 + (targetPos.x - sourcePos.x) * 0.1;
        focusY = sourcePos.y + sourceSize.height / 2 + (targetPos.y - sourcePos.y) * 0.1;
        found = true;
      }
    }
  }

  if (!found) {
    return null;
  }

  const viewportElement = container.querySelector<HTMLElement>(`.${PGV_VIEWPORT_CLASS}`);
  const boundsElement = viewportElement ?? container;
  const rect = boundsElement.getBoundingClientRect();
  const vw = boundsElement.clientWidth || rect.width;
  const vh = boundsElement.clientHeight || rect.height;

  return {
    x: vw / 2 - focusX,
    y: vh / 2 - focusY,
    scale: 1,
  };
}

export function setupPanZoomEvents(params: {
  viewport: HTMLElement;
  signal: AbortSignal;
  getIsDragging: () => boolean;
  setIsDragging: (dragging: boolean) => void;
  onPan: (dx: number, dy: number) => void;
  onZoom: (delta: number, cx?: number, cy?: number) => void;
}): void {
  const { viewport, signal, getIsDragging, setIsDragging, onPan, onZoom } = params;
  const activePointers = new Map<number, PointerEvent>();
  let lastPanDistance = 0;
  let startX = 0;
  let startY = 0;

  const trySetPointerCapture = (pointerId: number) => {
    try {
      viewport.setPointerCapture(pointerId);
    } catch (_err) {
      // Ignore synthetic/detached pointer capture failures
    }
  };

  viewport.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;

    if (activePointers.size === 0) {
      setIsDragging(false);
      startX = e.clientX;
      startY = e.clientY;
    }

    activePointers.set(e.pointerId, e);

    if (activePointers.size === 2) {
      trySetPointerCapture(e.pointerId);
      const iter = activePointers.values();
      const p1 = iter.next().value!;
      const p2 = iter.next().value!;
      const dx = p1.clientX - p2.clientX;
      const dy = p1.clientY - p2.clientY;
      lastPanDistance = Math.hypot(dx, dy);
    }
  }, { signal });

  viewport.addEventListener("pointermove", (e) => {
    if (!activePointers.has(e.pointerId)) return;

    const lastPointer = activePointers.get(e.pointerId)!;
    activePointers.set(e.pointerId, e);

    if (activePointers.size === 1) {
      if (!getIsDragging() && Math.hypot(e.clientX - startX, e.clientY - startY) > 5) {
        setIsDragging(true);
        trySetPointerCapture(e.pointerId);
      }
      if (getIsDragging()) {
        const dx = e.clientX - lastPointer.clientX;
        const dy = e.clientY - lastPointer.clientY;
        onPan(dx, dy);
      }
    } else if (activePointers.size === 2) {
      setIsDragging(true);
      const iter = activePointers.values();
      const p1 = iter.next().value!;
      const p2 = iter.next().value!;
      const dx = p1.clientX - p2.clientX;
      const dy = p1.clientY - p2.clientY;
      const distance = Math.hypot(dx, dy);

      // Calculate a reasonable delta for zooming based on pinch distance
      if (lastPanDistance > 0) {
        const zoomSpeed = 0.005; // adjust for sensitivity
        const delta = (distance - lastPanDistance) * zoomSpeed;
        const rect = viewport.getBoundingClientRect();
        const cx = (p1.clientX + p2.clientX) / 2 - rect.left;
        const cy = (p1.clientY + p2.clientY) / 2 - rect.top;
        onZoom(delta, cx, cy);
      }
      lastPanDistance = distance;
    }
  }, { signal });

  const handlePointerUp = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);

    if (activePointers.size < 2) {
      lastPanDistance = 0;
    }

    // JSDOM does not implement hasPointerCapture, so we just wrap in try/catch or check if present
    if (typeof viewport.hasPointerCapture === "function") {
      if (viewport.hasPointerCapture(e.pointerId)) {
        viewport.releasePointerCapture(e.pointerId);
      }
    } else {
      try {
        viewport.releasePointerCapture(e.pointerId);
      } catch (_err) {
        // Ignore
      }
    }
  };

  viewport.addEventListener("pointerup", handlePointerUp, { signal });
  viewport.addEventListener("pointercancel", handlePointerUp, { signal });

  viewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    const rect = viewport.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    onZoom(delta, cx, cy);
  }, { passive: false, signal });
}
