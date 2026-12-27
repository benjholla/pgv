import {
  buildDropdownMenu,
  createControlButton,
  createSvgElement,
  setupDropdownCloseEvents,
  toggleDropdownState,
} from "./dom";
import type { GraphViewOptions } from "./types";

export interface SmartViewState {
  graphType: string;
  originNodes: string[];
  originEdges: string[];
  forwardSteps?: number;
  reverseSteps?: number;
  previousForwardSteps: number;
  previousReverseSteps: number;
  dropdownOpen: boolean;
  controlsExpanded: boolean;
}

export function createInitialSmartViewState(): SmartViewState {
  return {
    graphType: "",
    originNodes: [],
    originEdges: [],
    forwardSteps: 0,
    reverseSteps: 0,
    previousForwardSteps: 0,
    previousReverseSteps: 0,
    dropdownOpen: false,
    controlsExpanded: true,
  };
}

export interface SmartViewControlsContext {
  instanceId: string;
  container: HTMLElement;
  options: GraphViewOptions;
  state: SmartViewState;
  getSelection: () => GraphViewOptions["selection"];
  setUpdateOriginHighlight: (updater: (() => void) | null) => void;
  setSmartDropdownAbortController: (controller: AbortController | null) => void;
  onTriggerTraversal: () => void;
  onRender: () => void;
}

export function renderSmartViewControls(ctx: SmartViewControlsContext): HTMLElement {
  const { instanceId, container, options, state } = ctx;
  const wrapper = document.createElement("div");
  wrapper.className = "pgv-smart-view-wrapper";

  const controls = document.createElement("div");
  controls.className = "pgv-smart-view-group";
  if (!state.controlsExpanded) {
    ctx.setSmartDropdownAbortController(null);
    ctx.setUpdateOriginHighlight(null);
    const expandBtnGroup = document.createElement("div");
    expandBtnGroup.className = "pgv-control-group";

    const expandBtn = createControlButton({
      icon: "M4 4h16v16H4z",
      action: () => {
        state.controlsExpanded = true;
        ctx.onRender();
      },
      label: "Expand Smart Controls",
    });
    expandBtn.setAttribute("aria-expanded", "false");
    expandBtnGroup.appendChild(expandBtn);
    controls.appendChild(expandBtnGroup);
    wrapper.appendChild(controls);
    return wrapper;
  } else {
    controls.style.justifyContent = "flex-end";
  }

  const topRow = document.createElement("div");
  topRow.className = "pgv-smart-view-top-row";

  const dropdownGroup = document.createElement("div");
  dropdownGroup.className = "pgv-smart-view-dropdown";

  const dropdownBtn = document.createElement("button");
  dropdownBtn.type = "button";
  dropdownBtn.className = "pgv-smart-dropdown-btn";
  dropdownBtn.setAttribute("aria-label", "Select Graph Type");
  dropdownBtn.setAttribute("title", "Select Graph Type");
  dropdownBtn.setAttribute("aria-haspopup", "menu");
  dropdownBtn.setAttribute("aria-controls", `${instanceId}-smart-dropdown-menu`);
  dropdownBtn.setAttribute("aria-expanded", state.dropdownOpen ? "true" : "false");
  dropdownBtn.style.gap = "6px";

  const span = document.createElement("span");
  span.textContent = `${state.graphType || "Graph Type"}`;
  dropdownBtn.appendChild(span);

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
      createSvgElement("path", { "d": "M6 9l6 6 6-6" }),
    ])
  );

  dropdownGroup.appendChild(dropdownBtn);

  const closeDropdown = () => {
    state.dropdownOpen = false;
    toggleDropdownState(false, dropdownBtn, dropdownMenu);
  };

  const graphTypes = options.smartView?.graphTypes || [];
  const dropdownOptions = graphTypes.map((t) => ({ value: t, label: t }));

  const dropdownMenu = buildDropdownMenu({
    menuId: `${instanceId}-smart-dropdown-menu`,
    isOpen: state.dropdownOpen,
    options: dropdownOptions,
    currentValue: state.graphType,
    dropdownBtn,
    onClose: closeDropdown,
    onSelect: (value) => {
      state.graphType = value;
      state.dropdownOpen = false;
      toggleDropdownState(false, dropdownBtn, dropdownMenu);
      span.textContent = `${value}`;

      const opts = dropdownMenu.querySelectorAll(".pgv-dropdown-option");
      for (let i = 0; i < opts.length; i++) {
        const opt = opts[i];
        if ((opt as HTMLElement).dataset.value === value) {
          opt.classList.add("selected");
          opt.setAttribute("aria-checked", "true");
        } else {
          opt.classList.remove("selected");
          opt.setAttribute("aria-checked", "false");
        }
      }
      dropdownBtn.focus();
      ctx.onTriggerTraversal();
    },
  });

  dropdownGroup.appendChild(dropdownMenu);

  dropdownBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.dropdownOpen = !state.dropdownOpen;
    toggleDropdownState(state.dropdownOpen, dropdownBtn, dropdownMenu);
  });

  const abortController = new AbortController();
  ctx.setSmartDropdownAbortController(abortController);
  setupDropdownCloseEvents(() => state.dropdownOpen, closeDropdown, dropdownBtn, dropdownMenu, container, abortController);

  topRow.appendChild(dropdownGroup);

  const originBtnGroup = document.createElement("div");
  originBtnGroup.className = "pgv-control-group";

  const originBtn = createControlButton({
    icon: "M12 2v20m-10-10h20m-3 0a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z",
    action: () => {
      const currentSelection = ctx.getSelection();
      state.originNodes = Array.from(currentSelection?.nodes || []);
      state.originEdges = Array.from(currentSelection?.edges || []);
      ctx.onTriggerTraversal();
      ctx.onRender();
    },
    label: "Set traversal origin from selected nodes/edges",
  });

  // Determine active state of origin button
  // PERF(Bolt): Replaced intermediate Array.from() allocations and O(N*M) array.includes() checks with O(1) Set.has() checks.
  const updateOriginHighlight = () => {
    const selection = ctx.getSelection();
    let isNodesEqual = false;
    if (selection && selection.nodes.size === state.originNodes.length) {
      isNodesEqual = true;
      for (const id of state.originNodes) {
        if (!selection.nodes.has(id)) {
          isNodesEqual = false;
          break;
        }
      }
    }
    let isEdgesEqual = false;
    if (selection && selection.edges.size === state.originEdges.length) {
      isEdgesEqual = true;
      for (const id of state.originEdges) {
        if (!selection.edges.has(id)) {
          isEdgesEqual = false;
          break;
        }
      }
    }
    if (selection && (selection.nodes.size > 0 || selection.edges.size > 0) && isNodesEqual && isEdgesEqual) {
      originBtn.style.color = "var(--pgv-selected-color)";
    } else {
      originBtn.style.color = "";
    }
  };
  updateOriginHighlight();
  ctx.setUpdateOriginHighlight(updateOriginHighlight);

  const collapseIcon = state.controlsExpanded ? "M5 12h14" : "M4 4h16v16H4z";

  const toggleBtn = createControlButton({
    icon: collapseIcon,
    action: () => {
      state.controlsExpanded = !state.controlsExpanded;
      ctx.onRender();
    },
    label: state.controlsExpanded ? "Collapse Smart Controls" : "Expand Smart Controls",
  });
  toggleBtn.setAttribute("aria-expanded", state.controlsExpanded ? "true" : "false");

  originBtnGroup.appendChild(originBtn);
  originBtnGroup.appendChild(toggleBtn);
  originBtnGroup.style.display = "flex";
  originBtnGroup.style.flexDirection = "row";

  topRow.appendChild(originBtnGroup);
  controls.appendChild(topRow);

  const createStepControl = (type: "Reverse" | "Forward", currentVal: number | undefined, prevVal: number) => {
    const row = document.createElement("div");
    row.className = "pgv-smart-step-row";

    const label = document.createElement("span");
    label.className = "pgv-smart-step-label";
    label.textContent = type;
    row.appendChild(label);

    const btnGroup = document.createElement("div");
    btnGroup.className = "pgv-smart-step-btns";
    btnGroup.setAttribute("role", "group");
    btnGroup.setAttribute("aria-label", `${type} Step Controls`);

    const decBtn = document.createElement("button");
    decBtn.type = "button";
    const decDisabled = currentVal === 0;
    decBtn.title = decDisabled ? "Cannot decrease below 0 steps" : `Decrease ${type} Steps`;
    decBtn.setAttribute("aria-label", decBtn.title);
    decBtn.appendChild(
      createSvgElement("svg", {
        "aria-hidden": "true",
        "viewBox": "0 0 24 24",
        "width": "20",
        "height": "20",
        "fill": "none",
        "stroke": "currentColor",
        "stroke-width": "2.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }, [
        createSvgElement("path", { "d": "M5 12h14" }),
      ])
    );
    decBtn.setAttribute("aria-disabled", decDisabled ? "true" : "false");
    decBtn.addEventListener("click", () => {
      if (decBtn.getAttribute("aria-disabled") === "true") return;
      let newVal = currentVal;
      if (currentVal === undefined) {
        newVal = prevVal;
      } else if (currentVal > 0) {
        newVal = currentVal - 1;
      }

      if (type === "Reverse") {
        state.reverseSteps = newVal;
      } else {
        state.forwardSteps = newVal;
      }

      ctx.onTriggerTraversal();
      ctx.onRender();
    });
    btnGroup.appendChild(decBtn);

    const counter = document.createElement("div");
    counter.className = "pgv-smart-step-counter";
    counter.textContent = currentVal === undefined ? "∞" : currentVal.toString();
    btnGroup.appendChild(counter);

    const incBtn = document.createElement("button");
    incBtn.type = "button";
    const incDisabled = currentVal === undefined;
    incBtn.title = incDisabled ? "Cannot increase, already transitively walking" : `Increase ${type} Steps`;
    incBtn.setAttribute("aria-label", incBtn.title);
    incBtn.appendChild(
      createSvgElement("svg", {
        "aria-hidden": "true",
        "viewBox": "0 0 24 24",
        "width": "20",
        "height": "20",
        "fill": "none",
        "stroke": "currentColor",
        "stroke-width": "2.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }, [
        createSvgElement("path", { "d": "M12 5v14m-7-7h14" }),
      ])
    );
    incBtn.setAttribute("aria-disabled", incDisabled ? "true" : "false");
    incBtn.addEventListener("click", () => {
      if (incBtn.getAttribute("aria-disabled") === "true") return;
      let newVal = currentVal;
      if (currentVal === undefined) {
        newVal = 1;
      } else {
        newVal = currentVal + 1;
      }

      if (type === "Reverse") {
        state.reverseSteps = newVal;
      } else {
        state.forwardSteps = newVal;
      }

      ctx.onTriggerTraversal();
      ctx.onRender();
    });
    btnGroup.appendChild(incBtn);

    const infBtn = document.createElement("button");
    infBtn.type = "button";
    const infDisabled = currentVal === undefined;
    infBtn.title = infDisabled ? "Already transitively walking" : `Transitively Walk ${type}`;
    infBtn.setAttribute("aria-label", infBtn.title);
    infBtn.style.fontSize = "18px";
    infBtn.textContent = "∞";
    infBtn.setAttribute("aria-disabled", infDisabled ? "true" : "false");
    infBtn.addEventListener("click", () => {
      if (infBtn.getAttribute("aria-disabled") === "true") return;
      if (type === "Reverse") {
        if (state.reverseSteps !== undefined) {
          state.previousReverseSteps = state.reverseSteps;
        }
        state.reverseSteps = undefined;
      } else {
        if (state.forwardSteps !== undefined) {
          state.previousForwardSteps = state.forwardSteps;
        }
        state.forwardSteps = undefined;
      }
      ctx.onTriggerTraversal();
      ctx.onRender();
    });
    btnGroup.appendChild(infBtn);

    row.appendChild(btnGroup);

    if (type === "Reverse") {
      const shiftUpBtnGroup = document.createElement("div");
      shiftUpBtnGroup.className = "pgv-control-group";

      const shiftUpDisabled = state.forwardSteps === 0;
      const shiftUpBtn = createControlButton({
        icon: "M18 15l-6-6-6 6",
        action: () => {
          if (state.forwardSteps !== undefined && state.forwardSteps > 0) {
            state.forwardSteps--;
            if (state.reverseSteps !== undefined) {
              state.reverseSteps++;
            }
            ctx.onTriggerTraversal();
            ctx.onRender();
          } else if (state.forwardSteps === undefined) {
            if (state.reverseSteps !== undefined) {
              state.reverseSteps++;
            }
            ctx.onTriggerTraversal();
            ctx.onRender();
          }
        },
        label: shiftUpDisabled ? "Cannot shift up: forward steps already 0" : "Shift up (decrement forward, increment reverse)",
      });
      shiftUpBtn.setAttribute("aria-disabled", shiftUpDisabled ? "true" : "false");
      shiftUpBtnGroup.appendChild(shiftUpBtn);
      row.appendChild(shiftUpBtnGroup);
    } else {
      const shiftDownBtnGroup = document.createElement("div");
      shiftDownBtnGroup.className = "pgv-control-group";

      const shiftDownDisabled = state.reverseSteps === 0;
      const shiftDownBtn = createControlButton({
        icon: "M6 9l6 6 6-6",
        action: () => {
          if (state.reverseSteps !== undefined && state.reverseSteps > 0) {
            state.reverseSteps--;
            if (state.forwardSteps !== undefined) {
              state.forwardSteps++;
            }
            ctx.onTriggerTraversal();
            ctx.onRender();
          } else if (state.reverseSteps === undefined) {
            if (state.forwardSteps !== undefined) {
              state.forwardSteps++;
            }
            ctx.onTriggerTraversal();
            ctx.onRender();
          }
        },
        label: shiftDownDisabled ? "Cannot shift down: reverse steps already 0" : "Shift down (decrement reverse, increment forward)",
      });
      shiftDownBtn.setAttribute("aria-disabled", shiftDownDisabled ? "true" : "false");
      shiftDownBtnGroup.appendChild(shiftDownBtn);
      row.appendChild(shiftDownBtnGroup);
    }

    return row;
  };

  controls.appendChild(createStepControl("Reverse", state.reverseSteps, state.previousReverseSteps));
  controls.appendChild(createStepControl("Forward", state.forwardSteps, state.previousForwardSteps));

  wrapper.appendChild(controls);

  return wrapper;
}
