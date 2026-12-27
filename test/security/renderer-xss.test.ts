import { describe, it, expect, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createGraphSnapshot, XCSG_SCHEMA } from "../../src/model";
import { GraphView, tagToClassName } from "../../src/renderer";

const XSS_PAYLOADS = [
  "<script>alert(1)</script>",
  "<scr<script>ipt>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "<img src=x on\x00error=alert(1)>",
  "<img src=x on\u200Berror=alert(1)>",
  "<svg onload=alert(1)>",
  "<svg><a xlink:href=\"javascript:alert(1)\"><text>click</text></a></svg>",
  "javascript:alert(1)",
  "java\tscript:alert(1)",
  "javascript&colon;alert(1)",
  "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
  "width: e/**/xpression(alert(1))",
  "width: e\x00xpression(alert(1))",
  "<a href=\"https://evil.example\" target=\"_blank\">link</a>",
  "\"><script>alert(1)</script><div class=\"",
  "';alert(1);//",
];

describe("Renderer Safe-Sink XSS Defense", () => {
  let container: HTMLElement | null = null;
  let view: GraphView | null = null;

  afterEach(() => {
    view?.destroy();
    view = null;
    container?.remove();
    container = null;
  });

  it("renders adversarial XSS payloads in IDs, tags, attributes, titles, and edge labels strictly as inert text", () => {
    const attributes: Record<string, string> = {
      "XCSG.name": "<img src=x onerror=alert(1)>",
    };
    XSS_PAYLOADS.forEach((payload, i) => {
      attributes[`key_${i}_${payload}`] = payload;
    });

    const nodeId1 = `node-"<script>alert(1)</script>\\]`;
    const nodeId2 = `node-2-'onerror=alert(1)`;
    const edgeId = `edge-"<svg onload=alert(1)>`;

    const snapshot = createGraphSnapshot({
      nodes: [
        { id: nodeId1, tags: XSS_PAYLOADS, attributes },
        { id: nodeId2, tags: ["\"><script>alert(1)</script>"], attributes: { "XCSG.name": "javascript:alert(1)" } },
      ],
      edges: [
        {
          id: edgeId,
          source: nodeId1,
          target: nodeId2,
          tags: XSS_PAYLOADS,
          attributes: { label: "<script>alert(1)</script>" },
        },
      ],
    });

    container = document.createElement("div");
    document.body.appendChild(container);

    view = new GraphView(container, XCSG_SCHEMA, {
      edgeLabel: (edge) => String(edge.attributes.label ?? ""),
    });
    view.setGraph(snapshot);

    // 1. No injected executable or active HTML elements exist anywhere in the rendered tree
    expect(container.querySelectorAll("script, iframe, object, embed, img, a, style, link, meta, form, base").length).toBe(0);

    // 2. No element anywhere in the rendered tree has an inline on* event handler attribute or javascript: URI
    const allElements = container.querySelectorAll("*");
    for (const el of allElements) {
      for (const attr of Array.from(el.attributes)) {
        expect(attr.name.toLowerCase()).not.toMatch(/^on/);
        if (attr.name.toLowerCase() === "href" || attr.name.toLowerCase() === "xlink:href" || attr.name.toLowerCase() === "src") {
          throw new Error(`Unexpected active URI attribute ${attr.name}="${attr.value}" on <${el.tagName}>`);
        }
      }
    }

    // 3. All tag-derived CSS classes are strictly alphanumeric/hyphen/underscore prefixed with "tag-"
    const renderedNode = Array.from(container.querySelectorAll<HTMLElement>(".pgv-graph-node"))
      .find((el) => el.dataset.nodeId === nodeId1);
    expect(renderedNode).toBeDefined();
    for (const cls of Array.from(renderedNode!.classList)) {
      if (cls.startsWith("tag-")) {
        expect(cls).toMatch(/^tag-[a-z0-9_-]+$/);
      }
    }

    // 4. Payloads are preserved verbatim as inert textContent (lossless display)
    const dds = Array.from(renderedNode!.querySelectorAll("dd")).map((el) => el.textContent);
    for (const payload of XSS_PAYLOADS) {
      expect(dds).toContain(payload);
    }

    // 5. Edge label renders verbatim as inert SVG <text> textContent
    const edgeLabelEl = container.querySelector(".pgv-edge-label");
    expect(edgeLabelEl?.textContent).toBe("<script>alert(1)</script>");
  });

  it("renders string return values from custom nodeContent via inert textContent", () => {
    const snapshot = createGraphSnapshot({
      nodes: [{ id: "n1" }],
      edges: [],
    });

    container = document.createElement("div");
    document.body.appendChild(container);

    view = new GraphView(container, {}, {
      nodeContent: () => "<img src=x onerror=alert(1)><script>alert(2)</script>",
    });
    view.setGraph(snapshot);

    expect(container.querySelectorAll("img, script").length).toBe(0);
    const nodeEl = container.querySelector<HTMLElement>(".pgv-graph-node");
    expect(nodeEl?.textContent).toBe("<img src=x onerror=alert(1)><script>alert(2)</script>");
  });

  it("safely collapses and restores focus for node IDs containing CSS selector metacharacters", () => {
    const trickyId = `node-"foo\\bar[1]><script>`;
    const snapshot = createGraphSnapshot({
      nodes: [{ id: trickyId, attributes: { "XCSG.name": "Tricky Node" } }],
      edges: [],
    });

    container = document.createElement("div");
    document.body.appendChild(container);

    view = new GraphView(container, {});
    view.setGraph(snapshot);

    const toggleBtn = container.querySelector<HTMLButtonElement>(".pgv-node-collapse-toggle");
    expect(toggleBtn).not.toBeNull();
    toggleBtn!.focus();

    // Clicking the collapse toggle triggers #render() with activeCollapseToggleNodeId set.
    // Previously this interpolated nodeId into querySelector('[data-node-id="..."]') and threw SyntaxError.
    expect(() => toggleBtn!.click()).not.toThrow();

    const newToggleBtn = container.querySelector<HTMLButtonElement>(".pgv-node-collapse-toggle");
    expect(newToggleBtn).not.toBeNull();
    expect(document.activeElement).toBe(newToggleBtn);
  });

  it("normalizes arbitrary hostile tags into safe CSS class names", () => {
    for (const payload of XSS_PAYLOADS) {
      expect(tagToClassName(payload)).toMatch(/^tag-[a-z0-9_-]+$/);
    }
  });

  it("enforces the static safe-sink invariant: renderer modules never use HTML-parsing or code-eval sinks", () => {
    const rendererFiles = [
      resolve(__dirname, "../../src/renderer.ts"),
      ...readdirSync(resolve(__dirname, "../../src/renderer"))
        .filter((f) => f.endsWith(".ts"))
        .map((f) => resolve(__dirname, "../../src/renderer", f)),
    ];
    expect(rendererFiles.length).toBeGreaterThan(1);

    for (const filePath of rendererFiles) {
      const source = readFileSync(filePath, "utf8");
      expect(source, `${filePath} must not use innerHTML`).not.toMatch(/\binnerHTML\b/);
      expect(source, `${filePath} must not use outerHTML`).not.toMatch(/\bouterHTML\b/);
      expect(source, `${filePath} must not use insertAdjacentHTML`).not.toMatch(/\binsertAdjacentHTML\b/);
      expect(source, `${filePath} must not use document.write`).not.toMatch(/\bdocument\.write\b/);
      expect(source, `${filePath} must not use eval`).not.toMatch(/\beval\s*\(/);
      expect(source, `${filePath} must not use new Function`).not.toMatch(/\bnew\s+Function\b/);
    }
  });
});
