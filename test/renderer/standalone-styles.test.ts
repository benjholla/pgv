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
});
