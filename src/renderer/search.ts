import type { AttributeValue, GraphEdge, GraphNode, GraphSnapshot } from "../model";
import { buildDropdownMenu, createSvgElement, setupDropdownCloseEvents, toggleDropdownState } from "./dom";

export type SearchMode =
  | "all"
  | "id"
  | "node-id"
  | "edge-id"
  | "node-tag"
  | "node-attribute"
  | "edge-tag"
  | "edge-attribute"
  | "tag"
  | "attribute";

export const ATTRIBUTE_SEARCH_MODES = new Set<string>(["node-attribute", "edge-attribute", "attribute"]);
const NODE_SEARCH_MODES = new Set<string>(["all", "id", "node-id", "node-tag", "node-attribute", "tag", "attribute"]);
const EDGE_SEARCH_MODES = new Set<string>(["all", "id", "edge-id", "edge-tag", "edge-attribute", "tag", "attribute"]);

export const SEARCH_MODES: ReadonlyArray<{ value: SearchMode; label: string }> = [
  { value: "all", label: "Everywhere" },
  { value: "node-id", label: "Node Id" },
  { value: "node-tag", label: "Node Tag" },
  { value: "node-attribute", label: "Node Attribute" },
  { value: "edge-id", label: "Edge Id" },
  { value: "edge-tag", label: "Edge Tag" },
  { value: "edge-attribute", label: "Edge Attribute" },
  { value: "id", label: "Element Id" },
  { value: "tag", label: "Element Tag" },
  { value: "attribute", label: "Element Attribute" },
];

export interface SearchState {
  open: boolean;
  dropdownOpen: boolean;
  mode: SearchMode;
  query: string;
  keyQuery: string;
  caseSensitiveKey: boolean;
  exactKey: boolean;
  caseSensitiveValue: boolean;
  exactValue: boolean;
  regexKey: boolean;
  regexValue: boolean;
  results: Array<{ type: "node" | "edge"; id: string }>;
  cycleIndex: number;
}

export function createInitialSearchState(): SearchState {
  return {
    open: false,
    dropdownOpen: false,
    mode: "all",
    query: "",
    keyQuery: "",
    caseSensitiveKey: false,
    exactKey: false,
    caseSensitiveValue: false,
    exactValue: false,
    regexKey: false,
    regexValue: false,
    results: [],
    cycleIndex: -1,
  };
}

function matchAttributeValue(value: AttributeValue, matcher: (text: string) => boolean): boolean {
  if (typeof value === "string") {
    return matcher(value);
  }
  if (typeof value === "boolean") {
    return matcher(value ? "true" : "false");
  }
  if (value !== null && typeof value === "object") {
    if ("integer" in value) return matcher(String(value.integer));
    if ("float" in value) return matcher(String(value.float));
    if ("bytes" in value) return matcher(value.bytes);
  }
  return false;
}

export function compileMatcher(
  query: string,
  exact: boolean,
  caseSensitive: boolean,
  isRegex: boolean
): (text: string) => boolean {
  if (!query) return () => false;

  if (isRegex) {
    try {
      let pattern = query;
      if (exact) {
        pattern = `\\b(?:${pattern})\\b`;
      }
      const flags = caseSensitive ? "" : "i";
      const regex = new RegExp(pattern, flags);
      return (text: string) => (text ? regex.test(text) : false);
    } catch (_e) {
      // Invalid regex, silently fail match
      return () => false;
    }
  }

  if (exact) {
    const escapedQ = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const flags = caseSensitive ? "" : "i";
    // Use \b when the token boundary is a word character, and lookaround boundaries
    // when it starts/ends with punctuation (e.g. "<init>", "$var", "foo()") so
    // whole-word matching works on program-analysis identifiers too.
    const startBoundary = /^\w/.test(query) ? "\\b" : "(?<!\\w)";
    const endBoundary = /\w$/.test(query) ? "\\b" : "(?!\\w)";
    const regex = new RegExp(`${startBoundary}${escapedQ}${endBoundary}`, flags);
    return (text: string) => (text ? regex.test(text) : false);
  }

  if (caseSensitive) {
    return (text: string) => (text ? text.includes(query) : false);
  } else {
    // PERF(Bolt): toLowerCase().includes() is ~1.6x faster than RegExp.test() for simple case-insensitive searches
    const queryLower = query.toLowerCase();
    return (text: string) => (text ? text.toLowerCase().includes(queryLower) : false);
  }
}

export function matchElement(
  element: GraphNode | GraphEdge,
  state: Pick<SearchState, "mode" | "query" | "keyQuery">,
  type: "node" | "edge",
  valueMatcher: (text: string) => boolean,
  keyMatcher: (text: string) => boolean
): boolean {
  const { mode } = state;
  if (mode === "all") {
    if (valueMatcher(element.id)) return true;
    for (let i = 0; i < element.tags.length; i++) {
      if (valueMatcher(element.tags[i])) return true;
    }
    // PERF(Bolt): Using for...in avoids intermediate array allocation from Object.entries
    for (const k in element.attributes) {
      if (Object.prototype.hasOwnProperty.call(element.attributes, k)) {
        if (valueMatcher(k)) return true;
        if (matchAttributeValue(element.attributes[k], valueMatcher)) return true;
      }
    }
    return false;
  } else if (mode === "id" || mode === `${type}-id`) {
    return valueMatcher(element.id);
  } else if (mode === `${type}-tag` || mode === "tag") {
    for (let i = 0; i < element.tags.length; i++) {
      if (valueMatcher(element.tags[i])) return true;
    }
    return false;
  } else if (mode === `${type}-attribute` || mode === "attribute") {
    // PERF(Bolt): Using for...in avoids intermediate array allocation from Object.entries
    for (const k in element.attributes) {
      if (Object.prototype.hasOwnProperty.call(element.attributes, k)) {
        const keyMatch = !state.keyQuery || keyMatcher(k);
        if (keyMatch) {
          if (!state.query) return true;
          if (matchAttributeValue(element.attributes[k], valueMatcher)) return true;
        }
      }
    }
    return false;
  }
  return false;
}

export function traverseSearchResults(
  graph: GraphSnapshot | null,
  state: SearchState,
  valueMatcher: (text: string) => boolean,
  keyMatcher: (text: string) => boolean,
  onMatch: (type: "node" | "edge", id: string) => void
): void {
  if (!graph) return;

  const searchNodes = NODE_SEARCH_MODES.has(state.mode);
  const searchEdges = EDGE_SEARCH_MODES.has(state.mode);

  if (searchNodes) {
    for (const node of graph.nodes.values()) {
      if (matchElement(node, state, "node", valueMatcher, keyMatcher)) {
        onMatch("node", node.id);
      }
    }
  }

  if (searchEdges) {
    for (const edge of graph.edges.values()) {
      if (matchElement(edge, state, "edge", valueMatcher, keyMatcher)) {
        onMatch("edge", edge.id);
      }
    }
  }
}

export function getSearchPreviewCount(graph: GraphSnapshot | null, state: SearchState): number {
  if (!graph) return 0;

  const isAttributeMode = ATTRIBUTE_SEARCH_MODES.has(state.mode);
  if (!isAttributeMode && !state.query) return 0;
  if (isAttributeMode && !state.keyQuery && !state.query) return 0;

  const valueMatcher = compileMatcher(state.query, state.exactValue, state.caseSensitiveValue, state.regexValue);
  const keyMatcher = compileMatcher(state.keyQuery, state.exactKey, state.caseSensitiveKey, state.regexKey);

  let count = 0;
  traverseSearchResults(graph, state, valueMatcher, keyMatcher, () => count++);
  return count;
}

function createSearchToggle(label: string, active: boolean, iconNode: Node, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `pgv-search-toggle ${active ? "active" : ""}`;
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.setAttribute("aria-pressed", active ? "true" : "false");
  btn.appendChild(iconNode);
  btn.addEventListener("click", () => {
    onClick();
    btn.classList.toggle("active");
    btn.setAttribute("aria-pressed", btn.classList.contains("active") ? "true" : "false");
  });
  return btn;
}

function createSearchInputGroup(
  instanceId: string,
  modeLabel: string,
  isKey: boolean,
  isAttributeMode: boolean,
  initialValue: string,
  onInput: (val: string) => void,
  onEnter: (e: KeyboardEvent) => void,
  onClear: () => void,
  options: {
    caseSensitive: boolean;
    exact: boolean;
    regex: boolean;
    onCaseSensitiveChange: () => void;
    onExactChange: () => void;
    onRegexChange: () => void;
  }
): { wrapper: HTMLDivElement; input: HTMLInputElement } {
  const wrapper = document.createElement("div");
  wrapper.className = "pgv-search-input-wrapper";

  const innerWrapper = document.createElement("div");
  innerWrapper.className = "pgv-search-input-inner";

  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 1000;
  const label = isKey ? `Search ${modeLabel} Key` : (isAttributeMode ? `Search ${modeLabel} Value` : `Search ${modeLabel}`);
  input.setAttribute("aria-label", label);
  input.setAttribute("role", "searchbox");
  input.setAttribute("aria-controls", `${instanceId}-search-results-info`);
  input.placeholder = `${label}...`;
  input.value = initialValue;

  const clearBtn = document.createElement("button");
  clearBtn.className = "pgv-search-clear-btn";
  clearBtn.type = "button";
  clearBtn.setAttribute("aria-label", "Clear search");
  clearBtn.title = "Clear";
  clearBtn.appendChild(
    createSvgElement("svg", {
      "aria-hidden": "true",
      "viewBox": "0 0 24 24",
      "width": "16",
      "height": "16",
      "fill": "none",
      "stroke": "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }, [
      createSvgElement("circle", { "cx": "12", "cy": "12", "r": "10" }),
      createSvgElement("line", { "x1": "15", "y1": "9", "x2": "9", "y2": "15" }),
      createSvgElement("line", { "x1": "9", "y1": "9", "x2": "15", "y2": "15" }),
    ])
  );

  const updateClearBtn = () => {
    clearBtn.style.display = input.value ? "flex" : "none";
  };
  updateClearBtn();

  input.addEventListener("input", (e) => {
    onInput((e.target as HTMLInputElement).value);
    updateClearBtn();
  });
  input.addEventListener("keydown", onEnter);

  clearBtn.addEventListener("click", () => {
    input.value = "";
    updateClearBtn();
    onClear();
    input.focus();
  });

  innerWrapper.appendChild(input);
  innerWrapper.appendChild(clearBtn);
  wrapper.appendChild(innerWrapper);

  const toggles = document.createElement("div");
  toggles.className = "pgv-search-toggles";
  const matchCaseIcon = document.createTextNode("Aa");
  const matchWholeWordIcon = document.createElement("span");
  matchWholeWordIcon.style.textDecoration = "underline";
  matchWholeWordIcon.style.fontStyle = "normal";
  matchWholeWordIcon.style.fontFamily = "monospace";
  matchWholeWordIcon.textContent = "ab";
  const matchRegexIcon = document.createTextNode(".*");

  toggles.appendChild(createSearchToggle("Match Case", options.caseSensitive, matchCaseIcon, options.onCaseSensitiveChange));
  toggles.appendChild(createSearchToggle("Match Whole Word", options.exact, matchWholeWordIcon, options.onExactChange));
  toggles.appendChild(createSearchToggle("Use Regular Expression", options.regex, matchRegexIcon, options.onRegexChange));
  wrapper.appendChild(toggles);

  return { wrapper, input };
}

export interface SearchControlsContext {
  instanceId: string;
  container: HTMLElement;
  state: SearchState;
  getGraph: () => GraphSnapshot | null;
  setSearchAbortController: (controller: AbortController) => void;
  setSearchInputRef: (input: HTMLInputElement | null) => void;
  setSearchKeyInputRef: (input: HTMLInputElement | null) => void;
  setUpdateSearchUI: (updater: (() => void) | null) => void;
  onExecuteSearch: () => void;
  onCycleSearch: () => void;
  onClearSelection: () => void;
  onCloseSearch: () => void;
}

export function renderSearchControls(ctx: SearchControlsContext): HTMLElement {
  const { instanceId, container, state } = ctx;

  const bar = document.createElement("div");
  bar.className = "pgv-search-bar";
  bar.setAttribute("role", "search");

  const searchDropdownContainer = document.createElement("div");
  searchDropdownContainer.className = "pgv-search-dropdown-container";

  const dropdownBtn = document.createElement("button");
  dropdownBtn.type = "button";
  dropdownBtn.className = "pgv-search-dropdown-btn";
  dropdownBtn.setAttribute("aria-label", "Search mode");
  dropdownBtn.setAttribute("title", "Search mode");
  dropdownBtn.setAttribute("aria-haspopup", "menu");
  dropdownBtn.setAttribute("aria-controls", `${instanceId}-search-dropdown-menu`);
  dropdownBtn.setAttribute("aria-expanded", state.dropdownOpen ? "true" : "false");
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
  searchDropdownContainer.appendChild(dropdownBtn);

  const closeDropdown = () => {
    state.dropdownOpen = false;
    toggleDropdownState(false, dropdownBtn, dropdownMenu);
  };

  const dropdownMenu = buildDropdownMenu({
    menuId: `${instanceId}-search-dropdown-menu`,
    isOpen: state.dropdownOpen,
    options: SEARCH_MODES,
    currentValue: state.mode,
    dropdownBtn,
    onClose: closeDropdown,
    onSelect: (value) => {
      state.mode = value;
      state.dropdownOpen = false;
      toggleDropdownState(false, dropdownBtn, dropdownMenu);

      state.results = [];
      state.cycleIndex = -1;

      const parent = bar.parentElement;
      if (parent) {
        const newBar = renderSearchControls(ctx);
        parent.replaceChild(newBar, bar);
        const newBtn = newBar.querySelector(".pgv-search-dropdown-btn") as HTMLElement | null;
        if (newBtn) {
          newBtn.focus();
        }
      }
    },
  });
  searchDropdownContainer.appendChild(dropdownMenu);

  dropdownBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.dropdownOpen = !state.dropdownOpen;
    toggleDropdownState(state.dropdownOpen, dropdownBtn, dropdownMenu);
  });

  const abortController = new AbortController();
  ctx.setSearchAbortController(abortController);
  setupDropdownCloseEvents(() => state.dropdownOpen, closeDropdown, dropdownBtn, dropdownMenu, container, abortController);

  bar.appendChild(searchDropdownContainer);

  const inputsContainer = document.createElement("div");
  inputsContainer.className = "pgv-search-inputs";

  const isAttributeMode = ATTRIBUTE_SEARCH_MODES.has(state.mode);
  const modeLabel = SEARCH_MODES.find((m) => m.value === state.mode)?.label || "Everywhere";

  const handleEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      if (state.results.length > 0) {
        ctx.onCycleSearch();
      } else {
        ctx.onExecuteSearch();
      }
    }
  };

  const info = document.createElement("div");
  info.className = "pgv-search-results-info";
  info.id = `${instanceId}-search-results-info`;
  info.setAttribute("aria-live", "polite");
  info.setAttribute("aria-atomic", "true");

  const searchBtn = document.createElement("button");
  searchBtn.type = "button";
  searchBtn.title = "Search";
  searchBtn.setAttribute("aria-label", "Execute search");
  searchBtn.appendChild(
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
      createSvgElement("circle", { "cx": "11", "cy": "11", "r": "8" }),
      createSvgElement("line", { "x1": "21", "y1": "21", "x2": "16.65", "y2": "16.65" }),
    ])
  );
  searchBtn.addEventListener("click", () => {
    if (searchBtn.getAttribute("aria-disabled") === "true") return;
    ctx.onExecuteSearch();
  });

  const cycleBtn = document.createElement("button");
  cycleBtn.type = "button";
  cycleBtn.title = "Cycle Results";
  cycleBtn.setAttribute("aria-label", "Cycle search results");
  cycleBtn.setAttribute("aria-disabled", state.results.length === 0 ? "true" : "false");
  cycleBtn.appendChild(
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
      createSvgElement("path", { "d": "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }),
      createSvgElement("path", { "d": "M3 3v5h5" }),
    ])
  );

  const updateSearchBtnState = () => {
    const isQueryEmpty = isAttributeMode ? (!state.keyQuery && !state.query) : !state.query;

    searchBtn.setAttribute("aria-disabled", isQueryEmpty ? "true" : "false");
    searchBtn.title = isQueryEmpty ? "Enter a query to search" : "Search";
    searchBtn.setAttribute("aria-label", searchBtn.title);
    cycleBtn.setAttribute("aria-disabled", state.results.length === 0 ? "true" : "false");
    cycleBtn.title = state.results.length === 0 ? "No results to cycle" : "Cycle Results";
    cycleBtn.setAttribute("aria-label", cycleBtn.title);

    if (isQueryEmpty) {
      info.textContent = "";
    } else if (state.results.length > 0) {
      info.textContent = `${state.cycleIndex + 1} of ${state.results.length}`;
    } else {
      const previewCount = getSearchPreviewCount(ctx.getGraph(), state);
      info.textContent = `${previewCount} result${previewCount === 1 ? "" : "s"}`;
    }
  };
  updateSearchBtnState();
  ctx.setUpdateSearchUI(updateSearchBtnState);

  if (isAttributeMode) {
    const keyGroup = createSearchInputGroup(
      instanceId,
      modeLabel,
      true,
      true,
      state.keyQuery,
      (val) => {
        state.keyQuery = val;
        state.results = [];
        state.cycleIndex = -1;
        updateSearchBtnState();
      },
      handleEnter,
      () => {
        state.keyQuery = "";
        state.results = [];
        state.cycleIndex = -1;
        ctx.onClearSelection();
        ctx.onExecuteSearch();
        updateSearchBtnState();
      },
      {
        caseSensitive: state.caseSensitiveKey,
        exact: state.exactKey,
        regex: state.regexKey,
        onCaseSensitiveChange: () => {
          state.caseSensitiveKey = !state.caseSensitiveKey;
          state.results = [];
          state.cycleIndex = -1;
          updateSearchBtnState();
        },
        onExactChange: () => {
          state.exactKey = !state.exactKey;
          state.results = [];
          state.cycleIndex = -1;
          updateSearchBtnState();
        },
        onRegexChange: () => {
          state.regexKey = !state.regexKey;
          state.results = [];
          state.cycleIndex = -1;
          updateSearchBtnState();
        },
      }
    );
    ctx.setSearchKeyInputRef(keyGroup.input);
    inputsContainer.appendChild(keyGroup.wrapper);
  }

  const valueGroup = createSearchInputGroup(
    instanceId,
    modeLabel,
    false,
    isAttributeMode,
    state.query,
    (val) => {
      state.query = val;
      state.results = [];
      state.cycleIndex = -1;
      updateSearchBtnState();
    },
    handleEnter,
    () => {
      state.query = "";
      state.results = [];
      state.cycleIndex = -1;
      ctx.onClearSelection();
      ctx.onExecuteSearch();
      updateSearchBtnState();
    },
    {
      caseSensitive: state.caseSensitiveValue,
      exact: state.exactValue,
      regex: state.regexValue,
      onCaseSensitiveChange: () => {
        state.caseSensitiveValue = !state.caseSensitiveValue;
        state.results = [];
        state.cycleIndex = -1;
        updateSearchBtnState();
      },
      onExactChange: () => {
        state.exactValue = !state.exactValue;
        state.results = [];
        state.cycleIndex = -1;
        updateSearchBtnState();
      },
      onRegexChange: () => {
        state.regexValue = !state.regexValue;
        state.results = [];
        state.cycleIndex = -1;
        updateSearchBtnState();
      },
    }
  );
  ctx.setSearchInputRef(valueGroup.input);
  inputsContainer.appendChild(valueGroup.wrapper);

  bar.appendChild(inputsContainer);

  const actionsContainer = document.createElement("div");
  actionsContainer.className = "pgv-search-actions";
  actionsContainer.setAttribute("role", "group");
  actionsContainer.setAttribute("aria-label", "Search actions");

  cycleBtn.addEventListener("click", () => {
    if (cycleBtn.getAttribute("aria-disabled") === "true") return;
    if (state.results.length > 0) {
      ctx.onCycleSearch();
    } else {
      ctx.onExecuteSearch();
    }
  });

  actionsContainer.appendChild(searchBtn);
  actionsContainer.appendChild(cycleBtn);
  actionsContainer.appendChild(info);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.title = "Close Search (Esc)";
  closeBtn.setAttribute("aria-label", "Close Search");
  closeBtn.style.marginLeft = "auto";
  closeBtn.appendChild(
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
      createSvgElement("line", { "x1": "18", "y1": "6", "x2": "6", "y2": "18" }),
      createSvgElement("line", { "x1": "6", "y1": "6", "x2": "18", "y2": "18" }),
    ])
  );

  closeBtn.addEventListener("click", ctx.onCloseSearch);
  actionsContainer.appendChild(closeBtn);
  bar.appendChild(actionsContainer);

  bar.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      ctx.onCloseSearch();
    }
  });

  return bar;
}
