import { describe, it, expect } from "vitest";
import { createGraphSnapshot, graphSnapshotToJson, serializeJsonForHtml } from "../../src/model";

describe("serializeJsonForHtml", () => {
  it("escapes HTML-significant characters and JS line separators to prevent </script> breakout", () => {
    const snapshot = createGraphSnapshot({
      nodes: [
        {
          id: "n1",
          attributes: {
            scriptBreakout: "</script><script>alert(1)</script>",
            htmlComment: "<!-- comment -->",
            ampersand: "a & b",
            lineSeparators: "line1\u2028line2\u2029line3",
          },
        },
      ],
      edges: [],
    });

    const json = graphSnapshotToJson(snapshot);
    const htmlSafe = serializeJsonForHtml(json);

    // Must not contain raw <, >, &, U+2028, or U+2029
    expect(htmlSafe).not.toContain("<");
    expect(htmlSafe).not.toContain(">");
    expect(htmlSafe).not.toContain("&");
    expect(htmlSafe).not.toContain("\u2028");
    expect(htmlSafe).not.toContain("\u2029");
    expect(htmlSafe.toLowerCase()).not.toContain("</script");

    // Must round-trip identically via JSON.parse
    expect(JSON.parse(htmlSafe)).toEqual(json);
  });

  it("throws TypeError for non-JSON-serializable top-level undefined", () => {
    expect(() => serializeJsonForHtml(undefined)).toThrow(TypeError);
  });
});
