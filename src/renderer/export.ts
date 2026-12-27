import { toJpeg, toPng, toSvg } from "html-to-image";
import type { LayoutSnapshot } from "../layout";
import { CURRENT_SCHEMA_VERSION, graphSnapshotToJson, type GraphSnapshot } from "../model";
import { createSvgElement } from "./dom";
import type { ExportFormat, ExportResult, SelectionState } from "./types";

const EXPORT_MIME_TYPES: Record<ExportFormat, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpeg: "image/jpeg",
  json: "application/json",
};

const FORMAT_LABELS: Record<ExportFormat, string> = {
  svg: " SVG",
  png: " PNG",
  jpeg: "JPEG",
  json: "JSON",
};

export function buildExportJson(graph: GraphSnapshot, selection?: SelectionState): string {
  const json: Record<string, unknown> = {
    schemaVersion: graph.schemaVersion ?? CURRENT_SCHEMA_VERSION,
    ...graphSnapshotToJson(graph),
  };
  if (selection) {
    json.selection = {
      nodes: Array.from(selection.nodes),
      edges: Array.from(selection.edges),
    };
  }
  return JSON.stringify(json, null, 2);
}

export async function exportGraphImage(
  container: HTMLElement,
  stage: HTMLElement,
  layout: LayoutSnapshot,
  format: "svg" | "png" | "jpeg" = "svg"
): Promise<string> {
  // We want to export the entire graph, ignoring current viewport transform
  let minX = 0;
  let minY = 0;
  let maxX = layout.width;
  let maxY = layout.height;

  for (const [id, pos] of layout.positions.entries()) {
    const size = layout.nodeSizes?.get(id) || layout.nodeSize;
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x + size.width > maxX) maxX = pos.x + size.width;
    if (pos.y + size.height > maxY) maxY = pos.y + size.height;
  }

  const exportWidth = maxX - minX;
  const exportHeight = maxY - minY;

  // Get the computed styles to extract the CSS variables applied by the theme.
  // Theme rules (.pgv-graph-view, .pgv-graph-view.pgv-dark) live on the view root
  // inside `container`, so query `.pgv-graph-view` first (which also inherits any
  // custom overrides set on `container` itself).
  const themeRoot = container.querySelector<HTMLElement>(".pgv-graph-view") ?? container;
  const containerStyle = window.getComputedStyle(themeRoot);
  const themeVariables: Record<string, string> = {};
  for (let i = 0; i < containerStyle.length; i++) {
    const prop = containerStyle[i];
    if (prop.startsWith("--pgv-")) {
      const val = containerStyle.getPropertyValue(prop).trim();
      if (val) {
        themeVariables[prop] = val;
      }
    }
  }
  // Explicitly query key theme variables in case CSSOM iteration omits inherited custom properties.
  const criticalThemeVars = [
    "--pgv-color-bg",
    "--pgv-color-fg",
    "--pgv-edge-color",
    "--pgv-selected-color",
    "--pgv-edge-label-fg",
    "--pgv-edge-label-bg",
  ];
  for (let i = 0; i < criticalThemeVars.length; i++) {
    const prop = criticalThemeVars[i];
    if (!themeVariables[prop]) {
      const val = containerStyle.getPropertyValue(prop).trim();
      if (val) {
        themeVariables[prop] = val;
      }
    }
  }

  const options = {
    width: exportWidth,
    height: exportHeight,
    backgroundColor: themeVariables["--pgv-color-bg"] || "transparent",
    style: {
      ...themeVariables,
      transform: `translate(${-minX}px, ${-minY}px)`, // Override the translate/scale for pan and zoom, shifting for negative bounds
      transformOrigin: "top left",
    },
    filter: (node: HTMLElement | SVGElement) => {
      const className = node.getAttribute ? (node.getAttribute("class") || "") : "";

      // Exclude the controls from the image if we ever capture the container directly
      if (
        className.includes("pgv-controls") ||
        className.includes("pgv-history-panel") ||
        className.includes("pgv-top-container") ||
        className.includes("pgv-bottom-container")
      ) {
        return false;
      }
      // Exclude interactive hit areas from the final image
      if (className.includes("pgv-edge-hitarea")) {
        return false;
      }
      return true;
    },
  };

  // html-to-image has issues copying CSS variables down into nested contexts properly during cloning.
  // To ensure elements (edges, compound nodes, SVG text) render correctly, we temporarily inline
  // the computed critical properties before exporting, and then remove them afterward.
  const edgeColor = themeVariables["--pgv-edge-color"] || "#697586";
  const selectedColor = themeVariables["--pgv-selected-color"] || "#2563eb";
  const labelFg = themeVariables["--pgv-edge-label-fg"] || "#445160";
  const labelBg = themeVariables["--pgv-edge-label-bg"] || "#f9fbfd";

  const originalStyles = new Map<Element, string | null>();

  const applyInlineStyle = (el: Element, styleStr: string) => {
    originalStyles.set(el, el.getAttribute("style"));
    el.setAttribute("style", (el.getAttribute("style") || "") + ";" + styleStr);
  };

  // To prevent html-to-image from dropping rgba alpha channels due to a transparent clone context,
  // explicitly give the stage element the global background color so nested elements blend correctly.
  if (themeVariables["--pgv-color-bg"]) {
    applyInlineStyle(stage, `background-color: ${themeVariables["--pgv-color-bg"]}`);
  }

  // Query only the specific functional layers to avoid massive getComputedStyle overhead on arbitrary children.
  const allElements = stage.querySelectorAll<HTMLElement | SVGElement>(
    ".pgv-graph-node, .pgv-compound-node, .pgv-compound-node-header, .pgv-node-title, .pgv-node-id, .pgv-node-attributes dt, .pgv-node-attributes dd, .pgv-graph-edge > path:not(.pgv-edge-hitarea), .pgv-graph-edge marker path, .pgv-edge-label, .pgv-edge-hitarea"
  );
  for (let i = 0; i < allElements.length; i++) {
    const el = allElements[i];
    const isPath = el.tagName.toLowerCase() === "path";
    const isText = el.tagName.toLowerCase() === "text";
    const isGraphNode =
      el.classList.contains("pgv-graph-node") ||
      el.classList.contains("pgv-compound-node") ||
      el.classList.contains("pgv-compound-node-header");
    const isTextElement =
      el.classList.contains("pgv-node-title") ||
      el.classList.contains("pgv-node-id") ||
      el.tagName.toLowerCase() === "dt" ||
      el.tagName.toLowerCase() === "dd";

    const isSelected = el.closest(".pgv-selected") !== null;
    const computed = window.getComputedStyle(el);

    let inline = "";

    // For standard HTML nodes (like compound nodes and node boundaries)
    if ((isGraphNode || isTextElement) && el instanceof HTMLElement) {
      const bg = computed.getPropertyValue("background-color");
      const shadow = computed.getPropertyValue("box-shadow");
      const border = computed.getPropertyValue("border");
      const borderTop = computed.getPropertyValue("border-top");
      const borderRight = computed.getPropertyValue("border-right");
      const borderBottom = computed.getPropertyValue("border-bottom");
      const borderLeft = computed.getPropertyValue("border-left");
      const borderRadius = computed.getPropertyValue("border-radius");
      const color = computed.getPropertyValue("color");

      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") inline += `background-color: ${bg};`;
      if (shadow && shadow !== "none") inline += `box-shadow: ${shadow};`;
      if (border && border !== "none" && border !== "") inline += `border: ${border};`;
      if (borderTop && borderTop !== "none" && borderTop !== "") inline += `border-top: ${borderTop};`;
      if (borderRight && borderRight !== "none" && borderRight !== "") inline += `border-right: ${borderRight};`;
      if (borderBottom && borderBottom !== "none" && borderBottom !== "") inline += `border-bottom: ${borderBottom};`;
      if (borderLeft && borderLeft !== "none" && borderLeft !== "") inline += `border-left: ${borderLeft};`;
      if (borderRadius && borderRadius !== "0px") inline += `border-radius: ${borderRadius};`;
      if (color && color !== "") inline += `color: ${color};`;
    }

    // For SVG elements inside edges
    if (el instanceof SVGElement) {
      const inEdgeLayer = el.closest(".pgv-edge-layer") !== null;
      if (inEdgeLayer && isPath) {
        if (el.classList.contains("pgv-edge-hitarea")) {
          // html-to-image doesn't reliably filter nested SVG elements, so we explicitly hide them here
          inline += `display: none;`;
        } else {
          const isMarker = el.closest("marker") !== null;

          if (!isMarker) {
            // It's a main edge path
            const computedStroke = computed.getPropertyValue("stroke");
            const computedStrokeWidth = computed.getPropertyValue("stroke-width");
            const computedStrokeLinecap = computed.getPropertyValue("stroke-linecap");

            const finalStroke = isSelected ? selectedColor : (computedStroke !== "none" && computedStroke ? computedStroke : edgeColor);
            const finalStrokeWidth = computedStrokeWidth || "2px";

            inline += `fill: transparent; stroke: ${finalStroke}; stroke-linecap: ${computedStrokeLinecap || "round"}; stroke-width: ${finalStrokeWidth};`;
          } else {
            // It's an arrowhead marker path
            const edgeGroup = el.closest(".pgv-graph-edge");
            const mainPath = edgeGroup
              ? Array.from(edgeGroup.children).find(
                  (child) => child.tagName.toLowerCase() === "path" && !child.classList.contains("pgv-edge-hitarea")
                )
              : undefined;
            const computedFill = mainPath ? window.getComputedStyle(mainPath).getPropertyValue("stroke") : computed.getPropertyValue("fill");

            const finalFill = isSelected ? selectedColor : (computedFill !== "none" && computedFill ? computedFill : edgeColor);

            inline += `fill: ${finalFill}; stroke: none;`;
          }
        }
      }

      if (inEdgeLayer && isText) {
        const computedFill = computed.getPropertyValue("fill");
        const computedStroke = computed.getPropertyValue("stroke");

        const finalFill = computedFill !== "none" && computedFill ? computedFill : labelFg;
        const finalStroke = computedStroke !== "none" && computedStroke ? computedStroke : labelBg;

        inline += `fill: ${finalFill}; stroke: ${finalStroke}; paint-order: stroke; stroke-width: 4px; font-size: 12px; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; text-anchor: middle; stroke-linejoin: round; pointer-events: none;`;
      }
    }

    if (inline) {
      applyInlineStyle(el, inline);
    }
  }

  try {
    switch (format) {
      case "png":
        return await toPng(stage, options);
      case "jpeg":
        return await toJpeg(stage, options);
      case "svg":
      default:
        return await toSvg(stage, options);
    }
  } finally {
    // Restore original styles
    for (const [el, style] of originalStyles) {
      if (style === null) {
        el.removeAttribute("style");
      } else {
        el.setAttribute("style", style);
      }
    }
  }
}

export async function runDownloadAction(params: {
  container: HTMLElement;
  format: ExportFormat;
  exportJson: () => string;
  exportImage: (format: "svg" | "png" | "jpeg") => Promise<string>;
  onExport?: (result: ExportResult) => void | Promise<void>;
}): Promise<void> {
  const { container, format, exportJson, exportImage, onExport } = params;

  const downloadBtn = container.querySelector<HTMLButtonElement>(".pgv-download-action-btn");
  const dropdownBtn = container.querySelector<HTMLButtonElement>(".pgv-download-dropdown-btn");
  let originalBtnChildren: Element[] = [];
  let originalDownloadTitle = "";
  let originalDropdownTitle = "";

  if (downloadBtn && dropdownBtn) {
    originalBtnChildren = Array.from(downloadBtn.children);
    originalDownloadTitle = downloadBtn.title;
    originalDropdownTitle = dropdownBtn.title;

    downloadBtn.setAttribute("aria-disabled", "true");
    dropdownBtn.setAttribute("aria-disabled", "true");

    downloadBtn.title = "Downloading graph...";
    downloadBtn.setAttribute("aria-label", downloadBtn.title);
    dropdownBtn.title = "Download in progress";
    dropdownBtn.setAttribute("aria-label", dropdownBtn.title);

    downloadBtn.replaceChildren(
      createSvgElement("svg", {
        "class": "pgv-spinner",
        "aria-hidden": "true",
        "viewBox": "0 0 24 24",
        "width": "16",
        "height": "16",
        "fill": "none",
        "stroke": "currentColor",
        "stroke-width": "2.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }, [
        createSvgElement("line", { "x1": "12", "y1": "2", "x2": "12", "y2": "6" }),
        createSvgElement("line", { "x1": "12", "y1": "18", "x2": "12", "y2": "22" }),
        createSvgElement("line", { "x1": "4.93", "y1": "4.93", "x2": "7.76", "y2": "7.76" }),
        createSvgElement("line", { "x1": "16.24", "y1": "16.24", "x2": "19.07", "y2": "19.07" }),
        createSvgElement("line", { "x1": "2", "y1": "12", "x2": "6", "y2": "12" }),
        createSvgElement("line", { "x1": "18", "y1": "12", "x2": "22", "y2": "12" }),
        createSvgElement("line", { "x1": "4.93", "y1": "19.07", "x2": "7.76", "y2": "16.24" }),
        createSvgElement("line", { "x1": "16.24", "y1": "7.76", "x2": "19.07", "y2": "4.93" }),
      ])
    );
    const spinnerSpan = document.createElement("span");
    spinnerSpan.textContent = FORMAT_LABELS[format];
    downloadBtn.appendChild(spinnerSpan);

    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const ext = format === "jpeg" ? "jpg" : format;
    const filename = `graph-${timestamp}.${ext}`;
    const mimeType = EXPORT_MIME_TYPES[format];

    if (format === "json") {
      const data = exportJson();
      if (onExport) {
        await onExport({ format, filename, mimeType, data });
        return;
      }
      const blob = new Blob([data], { type: mimeType });
      const dataUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download = filename;
      link.href = dataUrl;
      link.click();
      URL.revokeObjectURL(dataUrl);
      return;
    }

    try {
      const dataUrl = await exportImage(format);
      if (onExport) {
        await onExport({ format, filename, mimeType, data: dataUrl });
        return;
      }
      const link = document.createElement("a");
      link.download = filename;
      link.href = dataUrl;
      link.click();
    } catch (error) {
      console.error("Failed to download graph image:", error);
    }
  } finally {
    if (downloadBtn && dropdownBtn) {
      downloadBtn.replaceChildren(...originalBtnChildren);
      downloadBtn.removeAttribute("aria-disabled");
      dropdownBtn.removeAttribute("aria-disabled");
      downloadBtn.title = originalDownloadTitle;
      downloadBtn.setAttribute("aria-label", originalDownloadTitle);
      dropdownBtn.title = originalDropdownTitle;
      dropdownBtn.setAttribute("aria-label", originalDropdownTitle);
    }
  }
}
