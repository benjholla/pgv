import { describe, it, expect, afterEach } from "vitest";
import { PGV_STYLE_CSS, injectStyles } from "../../src/standalone";

describe("Standalone style injection", () => {
  afterEach(() => {
    document.head.querySelectorAll("style[data-pgv-styles]").forEach((el) => el.remove());
  });

  it("exports non-empty PGV base CSS string", () => {
    expect(typeof PGV_STYLE_CSS).toBe("string");
    expect(PGV_STYLE_CSS).toContain(".pgv-graph-view");
  });

  it("injects stylesheet idempotently into document.head", () => {
    const first = injectStyles(document);
    const second = injectStyles(document);

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(document.head.querySelectorAll("style[data-pgv-styles]").length).toBe(1);
    expect(first!.textContent).toContain(".pgv-graph-view");
  });

  it("injects stylesheet idempotently into a ShadowRoot", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });

    const first = injectStyles(shadow);
    const second = injectStyles(shadow);

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(shadow.querySelectorAll("style[data-pgv-styles]").length).toBe(1);
    expect(first!.textContent).toContain(".pgv-graph-view");
  });

  it("avoids permanent will-change layer promotion on compound nodes and pan-zoom layer", () => {
    const compoundRule = PGV_STYLE_CSS.match(/\.pgv-compound-node\s*\{[^}]*\}/)?.[0] ?? "";
    const panZoomLayerRule = PGV_STYLE_CSS.match(/\.pgv-pan-zoom-layer\s*\{[^}]*\}/)?.[0] ?? "";

    expect(compoundRule).not.toBe("");
    expect(compoundRule).not.toMatch(/\bwill-change\s*:/);
    expect(panZoomLayerRule).not.toBe("");
    expect(panZoomLayerRule).not.toMatch(/\bwill-change\s*:/);
  });

  it("isolates .pgv-viewport stacking context below control overlays", () => {
    const viewportRule = PGV_STYLE_CSS.match(/\.pgv-viewport\s*\{[^}]*\}/)?.[0] ?? "";
    const bottomContainerRule = PGV_STYLE_CSS.match(/\.pgv-bottom-container\s*\{[^}]*\}/)?.[0] ?? "";
    const topContainerRule = PGV_STYLE_CSS.match(/\.pgv-top-container\s*\{[^}]*\}/)?.[0] ?? "";

    expect(viewportRule).toMatch(/\bisolation\s*:\s*isolate\b/);
    expect(viewportRule).toMatch(/\bz-index\s*:\s*0\b/);
    expect(bottomContainerRule).toMatch(/\bz-index\s*:\s*10\b/);
    expect(topContainerRule).toMatch(/\bz-index\s*:\s*10\b/);
  });

  it("avoids redundant nested backdrop-filter on panels inside .pgv-controls", () => {
    const minimapRule = PGV_STYLE_CSS.match(/\.pgv-minimap\s*\{[^}]*\}/)?.[0] ?? "";
    const historyRule = PGV_STYLE_CSS.match(/\.pgv-history-panel\s*\{[^}]*\}/)?.[0] ?? "";

    expect(minimapRule).not.toBe("");
    expect(minimapRule).not.toMatch(/\bbackdrop-filter\s*:/);
    expect(historyRule).not.toBe("");
    expect(historyRule).not.toMatch(/\bbackdrop-filter\s*:/);
  });
});

