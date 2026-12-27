import type { AttributeValue, GraphNode, GraphSchema } from "../model";
import type { GraphViewOptions } from "./types";

export const PGV_VIEWPORT_CLASS = "pgv-viewport";

export function createSvgElement(tag: string, attrs: Record<string, string>, children: Element[] = []): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const key in attrs) {
    if (Object.prototype.hasOwnProperty.call(attrs, key)) {
      el.setAttribute(key, attrs[key]);
    }
  }
  for (const child of children) {
    el.appendChild(child);
  }
  return el;
}

export function createControlButton(btn: { icon: string; action: () => void; label: string }): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", btn.label);
  button.setAttribute("title", btn.label);

  const svg = createSvgElement("svg", {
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
    createSvgElement("path", { "d": btn.icon }),
  ]);
  button.appendChild(svg);

  button.addEventListener("click", (e) => {
    if (button.getAttribute("aria-disabled") === "true") return;
    e.preventDefault();
    e.stopPropagation();
    btn.action();
  });
  return button;
}

// Cache computed class names for graph tags to avoid redundant string allocations
// and regex evaluations during render loops.
const tagCache = new Map<string, string>();

/**
 * Converts a raw semantic tag string into a safe, normalized CSS class name.
 * Results are memoized for rendering performance.
 *
 * @internal
 * @param tag The semantic tag to normalize.
 * @returns A CSS-safe class name (e.g. `tag-entry`).
 */
export function tagToClassName(tag: string): string {
  let result = tagCache.get(tag);
  if (result !== undefined) {
    return result;
  }

  const normalized = tag
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  result = `tag-${normalized || "untagged"}`;

  if (tagCache.size > 10000) {
    tagCache.clear();
  }
  tagCache.set(tag, result);

  return result;
}

export function attributeToText(value: AttributeValue): string {
  if (typeof value === "object" && value !== null) {
    if ("integer" in value) return String(value.integer);
    if ("float" in value) return String(value.float);
    if ("bytes" in value) return `[bytes: ${value.bytes}]`;
  }
  return String(value);
}

const DEFAULT_NODE_TITLE_ATTRIBUTES = ["label", "name"] as const;

/**
 * Resolves the human-readable display title for a node.
 *
 * Resolution order:
 * 1. `options.nodeTitle(node)` if provided.
 * 2. First non-empty string attribute matching `schema.nodeTitleAttributes` (or `["label", "name"]` if omitted).
 * 3. `node.id`.
 *
 * @internal
 */
export function getNodeTitle(
  node: GraphNode,
  schema?: GraphSchema,
  options?: Pick<GraphViewOptions, "nodeTitle">
): string {
  if (options?.nodeTitle) {
    const customTitle = options.nodeTitle(node);
    if (customTitle.length > 0) {
      return customTitle;
    }
  }

  const titleAttrs = schema?.nodeTitleAttributes ?? DEFAULT_NODE_TITLE_ATTRIBUTES;
  for (let i = 0; i < titleAttrs.length; i++) {
    const candidate = node.attributes[titleAttrs[i]];
    if (typeof candidate === "string" && candidate.length > 0) {
      return candidate;
    }
  }

  return node.id;
}

export interface DropdownOption<T> {
  value: T;
  label: string;
}

export function buildDropdownMenu<T extends string>(options: {
  menuId: string;
  isOpen: boolean;
  options: readonly DropdownOption<T>[];
  currentValue: T;
  onSelect: (value: T) => void;
  onClose: () => void;
  dropdownBtn: HTMLButtonElement;
}): HTMLElement {
  const dropdownMenu = document.createElement("div");
  dropdownMenu.className = "pgv-dropdown-menu";
  dropdownMenu.id = options.menuId;
  dropdownMenu.setAttribute("role", "menu");
  if (options.isOpen) {
    dropdownMenu.classList.add("open");
  }

  for (let i = 0; i < options.options.length; i++) {
    const optDef = options.options[i];
    const option = document.createElement("div");
    option.className = "pgv-dropdown-option";
    option.setAttribute("role", "menuitemradio");
    option.dataset.value = optDef.value;
    option.setAttribute("tabindex", "0");
    if (options.currentValue === optDef.value) {
      option.setAttribute("aria-checked", "true");
      option.classList.add("selected");
    } else {
      option.setAttribute("aria-checked", "false");
    }
    option.textContent = optDef.label;

    option.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        options.onClose();
        options.dropdownBtn.focus();
        return;
      }
      handleDropdownKeyboardNavigation(e, option, dropdownMenu);
    });

    option.addEventListener("click", () => {
      options.onSelect(optDef.value);
    });

    dropdownMenu.appendChild(option);
  }

  return dropdownMenu;
}

export function handleDropdownKeyboardNavigation(e: KeyboardEvent, option: HTMLElement, dropdownMenu: HTMLElement): void {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    option.click();
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    const next = option.nextElementSibling as HTMLElement | null;
    if (next) {
      next.focus();
    } else {
      (dropdownMenu.firstElementChild as HTMLElement)?.focus();
    }
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    const prev = option.previousElementSibling as HTMLElement | null;
    if (prev) {
      prev.focus();
    } else {
      (dropdownMenu.lastElementChild as HTMLElement)?.focus();
    }
  }
}

export function toggleDropdownState(isOpen: boolean, btn: HTMLButtonElement, menu: HTMLElement): void {
  btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  if (isOpen) {
    menu.classList.add("open");
    const firstOption = menu.querySelector(".pgv-dropdown-option") as HTMLElement | null;
    if (firstOption) {
      firstOption.focus();
    }
  } else {
    menu.classList.remove("open");
  }
}

export function setupDropdownCloseEvents(
  getIsOpen: () => boolean,
  close: () => void,
  btn: HTMLButtonElement,
  _menu: HTMLElement,
  container: HTMLElement,
  abortController: AbortController
): void {
  const insideClicks = new WeakSet<Event>();

  container.addEventListener("keydown", (e) => {
    if (getIsOpen() && e.key === "Escape") {
      e.stopPropagation();
      close();
      btn.focus();
    }
  }, { signal: abortController.signal });

  container.addEventListener("click", (e) => {
    insideClicks.add(e);
  }, { capture: true, signal: abortController.signal });

  document.addEventListener("click", (e) => {
    if (!getIsOpen() || insideClicks.has(e)) {
      return;
    }
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    const isInside = path.length > 0
      ? path.includes(container)
      : (e.target instanceof Node && container.contains(e.target));
    if (!isInside) {
      close();
    }
  }, { signal: abortController.signal });
}
