import { describe, it, expect } from "vitest";
import { createGraphSnapshot, graphSnapshotToJson, type AttributeValue } from "../../src/model";

describe("Program-Analysis Content Preservation", () => {
  it("preserves realistic source code, generics, expressions, and base64 bytes losslessly across serialization round-trips", () => {
    const attributes: Record<string, AttributeValue> = {
      cppGenerics: "std::set<int> x; std::vector<object> y; template<typename T>",
      javaGenerics: "Map<String, Object> m = new HashMap<String, Object>();",
      cLoop: "for (int one = 0; one < n; one++) { sum += one; }",
      pythonKwargs: "connect(online=True, only=False, on_error=retry)",
      astExpression: "return expression(a + b);",
      jsStringLiteral: "const url = \"javascript:void(0)\";",
      htmlSnippet: "<a href=\"https://example.com\" target=\"_blank\">docs</a>",
      // Base64 payloads containing "+onA=" or "/onZ=" which regex on*= matchers previously corrupted
      sourceCorrespondenceBytes1: { bytes: "QUJD+onA=" },
      sourceCorrespondenceBytes2: { bytes: "QUJD/onZ=" },
    };

    const nodeId = "fn::vector<object>::expression(one=1)";
    const tags = ["XCSG.ControlFlow_Node", "vector<object>", "one=1", "expression(x)"];

    const snap1 = createGraphSnapshot({
      nodes: [{ id: nodeId, tags, attributes }],
      edges: [],
    });

    const node1 = snap1.nodes.get(nodeId)!;
    expect(node1.tags).toEqual(tags);
    expect(node1.attributes).toEqual(attributes);

    // Verify full JSON round-trip preserves every byte and character identically
    const json = graphSnapshotToJson(snap1);
    const snap2 = createGraphSnapshot(json);
    const node2 = snap2.nodes.get(nodeId)!;

    expect(node2.tags).toEqual(tags);
    expect(node2.attributes).toEqual(attributes);
  });
});
