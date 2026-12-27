import styleCss from "./style.css?inline";

export * from "./index";

/**
 * The full PGV base stylesheet as a raw CSS string.
 * Useful when mounting `GraphView` inside a ShadowRoot or custom host container.
 */
export const PGV_STYLE_CSS: string = styleCss;

const PGV_STYLE_ATTR = "data-pgv-styles";

/**
 * Injects the PGV base stylesheet into a `Document` (defaults to `document`) or `ShadowRoot`.
 * Safe to call repeatedly: if the stylesheet has already been injected into the target root,
 * the existing `<style>` element is returned without duplicating it.
 *
 * @param target Optional `Document` or `ShadowRoot` to inject styles into. Defaults to `document`.
 * @returns The injected (or existing) `<style>` element, or `null` if no DOM is available.
 */
export function injectStyles(target?: Document | ShadowRoot): HTMLStyleElement | null {
  if (typeof document === "undefined") {
    return null;
  }

  const root = target ?? document;
  const existing = root.querySelector<HTMLStyleElement>(`style[${PGV_STYLE_ATTR}]`);
  if (existing) {
    return existing;
  }

  const ownerDoc = root instanceof Document ? root : root.ownerDocument ?? document;
  const styleEl = ownerDoc.createElement("style");
  styleEl.setAttribute(PGV_STYLE_ATTR, "true");
  styleEl.textContent = styleCss;

  if (root instanceof Document) {
    (root.head ?? root.documentElement)?.appendChild(styleEl);
  } else {
    root.appendChild(styleEl);
  }

  return styleEl;
}

// Auto-inject styles once when loaded as a standalone browser bundle (e.g. Jupyter / MCP / HTML embed).
if (typeof document !== "undefined") {
  injectStyles(document);
}
