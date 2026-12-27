import {
  buildDropdownMenu,
  createControlButton,
  createSvgElement,
  setupDropdownCloseEvents,
  toggleDropdownState,
} from "./dom";
import type { ExportFormat, GraphViewOptions } from "./types";

export function renderHistoryPanel(params: {
  historyOpen: boolean;
  historyIndex: number;
  historyLength: number;
  onNavigate: (direction: "left" | "right" | "fast-forward" | "fast-rewind") => void;
}): HTMLElement {
  const { historyOpen, historyIndex, historyLength, onNavigate } = params;
  const controls = document.createElement("div");
  controls.className = `pgv-history-panel ${historyOpen ? "pgv-history-panel-open" : ""}`;
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "History navigation controls");

  const icons = {
    left: "M15 18l-6-6 6-6",
    right: "M9 18l6-6-6-6",
    fastForward: "M13 18l6-6-6-6M5 18l6-6-6-6",
    fastRewind: "M11 18l-6-6 6-6M19 18l-6-6 6-6",
  };

  const rwBtn = createControlButton({
    icon: icons.fastRewind,
    action: () => onNavigate("fast-rewind"),
    label: "Earliest Graph Snapshot",
  });

  const leftBtn = createControlButton({
    icon: icons.left,
    action: () => onNavigate("left"),
    label: "Previous Graph Snapshot",
  });

  if (historyIndex === -1) {
    leftBtn.setAttribute("aria-disabled", "true");
    leftBtn.title = "No previous snapshots available";
    leftBtn.setAttribute("aria-label", "No previous snapshots available");
    rwBtn.setAttribute("aria-disabled", "true");
    rwBtn.title = "Already at earliest snapshot";
    rwBtn.setAttribute("aria-label", "Already at earliest snapshot");
  }

  const rightBtn = createControlButton({
    icon: icons.right,
    action: () => onNavigate("right"),
    label: "Next Graph Snapshot",
  });

  const ffBtn = createControlButton({
    icon: icons.fastForward,
    action: () => onNavigate("fast-forward"),
    label: "Latest Graph Snapshot",
  });

  if (historyIndex >= historyLength - 1) {
    rightBtn.setAttribute("aria-disabled", "true");
    rightBtn.title = "No newer snapshots available";
    rightBtn.setAttribute("aria-label", "No newer snapshots available");
    ffBtn.setAttribute("aria-disabled", "true");
    ffBtn.title = "Already at latest snapshot";
    ffBtn.setAttribute("aria-label", "Already at latest snapshot");
  }

  controls.appendChild(rwBtn);
  controls.appendChild(leftBtn);
  controls.appendChild(rightBtn);
  controls.appendChild(ffBtn);

  return controls;
}

export interface ControlsContext {
  instanceId: string;
  container: HTMLElement;
  options: GraphViewOptions;
  controlsCollapsed: boolean;
  currentTheme: "light" | "dark";
  isFullscreen: boolean;
  searchOpen: boolean;
  historyOpen: boolean;
  historyIndex: number;
  historyLength: number;
  minimapOpen: boolean;
  downloadFormat: ExportFormat;
  getDownloadDropdownOpen: () => boolean;
  setDownloadDropdownOpen: (open: boolean) => void;
  setDownloadFormat: (format: ExportFormat) => void;
  setDownloadAbortController: (controller: AbortController | null) => void;
  setClearSelectionBtn: (btn: HTMLButtonElement | null) => void;
  updateClearSelectionButton: () => void;
  onExpandControls: () => void;
  onCollapseControls: () => void;
  onZoom: (delta: number) => void;
  onPan: (dx: number, dy: number) => void;
  onReset: () => void;
  onToggleSearch: () => void;
  onToggleHistory: () => void;
  onNavigateHistory: (direction: "left" | "right" | "fast-forward" | "fast-rewind") => void;
  onToggleMinimap: () => void;
  onClearSelection: () => void;
  onToggleTheme: () => void;
  onToggleFullscreen: () => void;
  onDownloadGraph: () => void;
  onMountMinimap: (minimap: HTMLElement, canvas: HTMLCanvasElement, viewportBox: HTMLElement) => void;
}

export function renderControls(ctx: ControlsContext): HTMLElement {
  const { instanceId, container, options } = ctx;
  const controls = document.createElement("div");
  controls.className = "pgv-controls";

  const icons = {
    eraser: "M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z M8 12h8",
    plus: "M12 5v14m-7-7h14",
    minus: "M5 12h14",
    up: "M12 19V5m-7 7 7-7 7 7",
    down: "M12 5v14m-7-7 7 7 7-7",
    left: "M19 12H5m7 7-7-7 7-7",
    right: "M5 12h14m-7 7 7-7-7-7",
    reset: "M12 12m-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0 M12 12L12 12",
    sun: "M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0 M3 12h1M20 12h1M12 3v1M12 20v1M5.6 5.6l.7.7M17.7 17.7l.7.7M5.6 17.7l.7-.7M17.7 5.6l.7-.7",
    moon: "M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454z",
    map: "M9 20v-14l-4 2v14l4 -2zM15 4v14l4 -2v-14l-4 2zM9 20l6 -2v-14l-6 2z",
    download: "M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4",
    chevronDown: "M6 9l6 6 6-6",
    search: "M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z",
    history: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z",
    collapse: "M5 12h14",
    expand: "M4 4h16v16H4z",
    fullscreenEnter: "M4 4h6m-6 0v6m16-6h-6m6 0v6m0 10h-6m6 0v-6m-16 6h6m-6 0v-6",
    fullscreenExit: "M10 10H4m6 0V4m4 6h6m-6 0V4m0 10h6m-6 0v6m-4-6H4m6 0v6",
  };

  if (ctx.controlsCollapsed) {
    ctx.setDownloadAbortController(null);
    ctx.setClearSelectionBtn(null);
    const expandBtn = createControlButton({
      icon: icons.expand,
      action: ctx.onExpandControls,
      label: "Expand Controls",
    });
    expandBtn.setAttribute("aria-expanded", "false");
    controls.appendChild(expandBtn);
    return controls;
  }

  const buttonsContainer = document.createElement("div");
  buttonsContainer.className = "pgv-controls-buttons";
  buttonsContainer.setAttribute("role", "group");
  buttonsContainer.setAttribute("aria-label", "Main view controls");

  const controlOpts = options.controls;
  const showPanZoom = Boolean(options.usePanZoom) && controlOpts?.panZoom !== false;
  const showSearch = controlOpts?.search !== false;
  const showHistory = Boolean(options.maxHistory && options.maxHistory > 0) && controlOpts?.history !== false;
  const showMinimap = Boolean(options.usePanZoom) && controlOpts?.minimap !== false;
  const showClearSelection = controlOpts?.clearSelection !== false;
  const showCollapse = controlOpts?.collapse !== false;
  const showFullscreen = controlOpts?.fullscreen !== false;
  const showDownload = controlOpts?.download !== false;

  if (showPanZoom) {
    const zoomButtons = [
      { id: "zoom-in", icon: icons.plus, action: () => ctx.onZoom(0.1), label: "Zoom In" },
      { id: "zoom-out", icon: icons.minus, action: () => ctx.onZoom(-0.1), label: "Zoom Out" },
    ];

    const panButtons = [
      { id: "pan-up", icon: icons.up, action: () => ctx.onPan(0, 40), gridArea: "pan-up", label: "Pan Up" },
      { id: "pan-left", icon: icons.left, action: () => ctx.onPan(40, 0), gridArea: "pan-left", label: "Pan Left" },
      { id: "reset", icon: icons.reset, action: ctx.onReset, gridArea: "reset", label: "Reset View" },
      { id: "pan-right", icon: icons.right, action: () => ctx.onPan(-40, 0), gridArea: "pan-right", label: "Pan Right" },
      { id: "pan-down", icon: icons.down, action: () => ctx.onPan(0, -40), gridArea: "pan-down", label: "Pan Down" },
    ];

    const zoomGroup = document.createElement("div");
    zoomGroup.className = "pgv-control-group pgv-zoom-group";
    zoomGroup.setAttribute("role", "group");
    zoomGroup.setAttribute("aria-label", "Zoom controls");
    for (const btn of zoomButtons) {
      zoomGroup.appendChild(createControlButton(btn));
    }

    const panGroup = document.createElement("div");
    panGroup.className = "pgv-control-group pgv-pan-group";
    panGroup.setAttribute("role", "group");
    panGroup.setAttribute("aria-label", "Pan controls");
    for (const btn of panButtons) {
      const button = createControlButton(btn);
      button.classList.add(`pgv-btn-${btn.id}`);
      button.style.gridArea = btn.gridArea;
      panGroup.appendChild(button);
    }

    buttonsContainer.append(zoomGroup, panGroup);
  }

  const miscGroup = document.createElement("div");
  miscGroup.className = "pgv-misc-group";

  const topButtonsContainer = document.createElement("div");
  topButtonsContainer.className = "pgv-misc-top-buttons";
  topButtonsContainer.setAttribute("role", "group");
  topButtonsContainer.setAttribute("aria-label", "Miscellaneous controls");

  if (showSearch) {
    const searchToggleBtn = createControlButton({
      icon: icons.search,
      action: ctx.onToggleSearch,
      label: "Toggle Search",
    });
    searchToggleBtn.classList.add("pgv-search-toggle-btn");
    searchToggleBtn.setAttribute("aria-pressed", ctx.searchOpen ? "true" : "false");
    topButtonsContainer.appendChild(searchToggleBtn);
  }

  if (showHistory) {
    const historyToggleBtn = createControlButton({
      icon: icons.history,
      action: ctx.onToggleHistory,
      label: "Toggle History Navigation",
    });
    historyToggleBtn.setAttribute("aria-pressed", ctx.historyOpen ? "true" : "false");
    topButtonsContainer.appendChild(historyToggleBtn);
  }

  if (showMinimap) {
    const minimapToggleBtn = createControlButton({
      icon: icons.map,
      action: ctx.onToggleMinimap,
      label: "Toggle Minimap",
    });
    minimapToggleBtn.setAttribute("aria-pressed", ctx.minimapOpen ? "true" : "false");
    topButtonsContainer.appendChild(minimapToggleBtn);
  }

  if (showPanZoom) {
    const mobileResetBtn = createControlButton({
      icon: icons.reset,
      action: ctx.onReset,
      label: "Reset View",
    });
    mobileResetBtn.classList.add("pgv-mobile-reset-btn");
    topButtonsContainer.appendChild(mobileResetBtn);
  }

  if (showClearSelection) {
    const clearBtn = createControlButton({
      icon: icons.eraser,
      action: ctx.onClearSelection,
      label: "Clear Selection",
    });
    ctx.setClearSelectionBtn(clearBtn);
    ctx.updateClearSelectionButton();
    topButtonsContainer.appendChild(clearBtn);
  } else {
    ctx.setClearSelectionBtn(null);
  }

  if (options.useThemeToggle) {
    const themeIcon = ctx.currentTheme === "light" ? icons.sun : icons.moon;
    const themeLabel = `Theme: ${ctx.currentTheme.charAt(0).toUpperCase() + ctx.currentTheme.slice(1)}`;
    topButtonsContainer.appendChild(createControlButton({
      icon: themeIcon,
      action: ctx.onToggleTheme,
      label: themeLabel,
    }));
  }

  if (showCollapse) {
    const collapseBtn = createControlButton({
      icon: icons.collapse,
      action: ctx.onCollapseControls,
      label: "Collapse Controls",
    });
    collapseBtn.setAttribute("aria-expanded", "true");
    topButtonsContainer.appendChild(collapseBtn);
  }

  if (showFullscreen) {
    const fullscreenBtn = createControlButton({
      icon: ctx.isFullscreen ? icons.fullscreenExit : icons.fullscreenEnter,
      action: ctx.onToggleFullscreen,
      label: ctx.isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen",
    });
    fullscreenBtn.setAttribute("aria-pressed", ctx.isFullscreen ? "true" : "false");
    topButtonsContainer.appendChild(fullscreenBtn);
  }

  if (topButtonsContainer.children.length > 0) {
    miscGroup.appendChild(topButtonsContainer);
  }

  if (showDownload) {
    const spacer = document.createElement("div");
    spacer.style.flexGrow = "1";
    miscGroup.appendChild(spacer);

    const downloadGroup = document.createElement("div");
    downloadGroup.className = "pgv-control-split-button";
    downloadGroup.setAttribute("role", "group");
    downloadGroup.setAttribute("aria-label", "Download controls");

    const formatLabels: Record<ExportFormat, string> = {
      svg: " SVG",
      png: " PNG",
      jpeg: "JPEG",
      json: "JSON",
    };

    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "pgv-download-action-btn";
    downloadBtn.setAttribute("aria-label", "Download Graph");
    downloadBtn.setAttribute("title", "Download Graph");
    downloadBtn.appendChild(
      createSvgElement("svg", {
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
        createSvgElement("path", { "d": icons.download }),
      ])
    );
    const span = document.createElement("span");
    span.textContent = formatLabels[ctx.downloadFormat];
    downloadBtn.appendChild(span);
    downloadBtn.addEventListener("click", () => {
      if (downloadBtn.getAttribute("aria-disabled") === "true") return;
      ctx.onDownloadGraph();
    });
    downloadGroup.appendChild(downloadBtn);

    const dropdownBtn = document.createElement("button");
    dropdownBtn.type = "button";
    dropdownBtn.className = "pgv-download-dropdown-btn";
    dropdownBtn.setAttribute("aria-label", "Select Download Format");
    dropdownBtn.setAttribute("title", "Select Download Format");
    dropdownBtn.setAttribute("aria-haspopup", "menu");
    dropdownBtn.setAttribute("aria-controls", `${instanceId}-download-dropdown-menu`);
    dropdownBtn.setAttribute("aria-expanded", ctx.getDownloadDropdownOpen() ? "true" : "false");
    dropdownBtn.appendChild(
      createSvgElement("svg", {
        "aria-hidden": "true",
        "viewBox": "0 0 24 24",
        "width": "14",
        "height": "14",
        "fill": "none",
        "stroke": "currentColor",
        "stroke-width": "2.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }, [
        createSvgElement("path", { "d": icons.chevronDown }),
      ])
    );
    downloadGroup.appendChild(dropdownBtn);

    const closeDropdown = () => {
      ctx.setDownloadDropdownOpen(false);
      toggleDropdownState(false, dropdownBtn, dropdownMenu);
    };

    const formats: readonly ExportFormat[] = ["svg", "png", "jpeg", "json"];
    const dropdownOptions = formats.map((format) => ({
      value: format,
      label: formatLabels[format],
    }));

    const dropdownMenu = buildDropdownMenu({
      menuId: `${instanceId}-download-dropdown-menu`,
      isOpen: ctx.getDownloadDropdownOpen(),
      options: dropdownOptions,
      currentValue: ctx.downloadFormat,
      dropdownBtn,
      onClose: closeDropdown,
      onSelect: (value) => {
        ctx.setDownloadFormat(value);
        ctx.setDownloadDropdownOpen(false);
        toggleDropdownState(false, dropdownBtn, dropdownMenu);
        span.textContent = formatLabels[value];
        const opts = dropdownMenu.querySelectorAll(".pgv-dropdown-option");
        for (let i = 0; i < opts.length; i++) {
          const opt = opts[i];
          if (opt.textContent === formatLabels[value]) {
            opt.classList.add("selected");
            opt.setAttribute("aria-checked", "true");
          } else {
            opt.classList.remove("selected");
            opt.setAttribute("aria-checked", "false");
          }
        }
        dropdownBtn.focus();
      },
    });
    downloadGroup.appendChild(dropdownMenu);

    dropdownBtn.addEventListener("click", (e) => {
      if (dropdownBtn.getAttribute("aria-disabled") === "true") return;
      e.stopPropagation();
      const next = !ctx.getDownloadDropdownOpen();
      ctx.setDownloadDropdownOpen(next);
      toggleDropdownState(next, dropdownBtn, dropdownMenu);
    });

    const abortController = new AbortController();
    ctx.setDownloadAbortController(abortController);
    setupDropdownCloseEvents(ctx.getDownloadDropdownOpen, closeDropdown, dropdownBtn, dropdownMenu, container, abortController);

    miscGroup.appendChild(downloadGroup);
  } else {
    ctx.setDownloadAbortController(null);
  }

  if (miscGroup.children.length > 0) {
    buttonsContainer.appendChild(miscGroup);
  }

  // Add minimap container if pan/zoom is enabled
  if (options.usePanZoom) {
    const minimap = document.createElement("div");
    minimap.className = `pgv-minimap ${ctx.minimapOpen ? "pgv-minimap-open" : ""}`;

    const canvas = document.createElement("canvas");
    canvas.className = "pgv-minimap-canvas";
    // Prevent intrinsic canvas size (300x150) from forcing a wider container on first tick
    canvas.width = 0;
    canvas.height = 0;
    minimap.appendChild(canvas);

    const viewportBox = document.createElement("div");
    viewportBox.className = "pgv-minimap-viewport";
    minimap.appendChild(viewportBox);

    controls.appendChild(minimap);

    if (ctx.minimapOpen) {
      requestAnimationFrame(() => {
        ctx.onMountMinimap(minimap, canvas, viewportBox);
      });
    }
  }

  controls.appendChild(renderHistoryPanel({
    historyOpen: ctx.historyOpen,
    historyIndex: ctx.historyIndex,
    historyLength: ctx.historyLength,
    onNavigate: ctx.onNavigateHistory,
  }));
  controls.appendChild(buttonsContainer);

  return controls;
}
