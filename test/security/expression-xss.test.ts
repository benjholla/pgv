import { describe, it, expect } from "vitest";
import { sanitizeString } from "../../src/model";

describe("sanitizeString expression", () => {
  it("blocks css expression with control characters", () => {
    const input = "width: e\x00xpression(alert(1))";
    expect(sanitizeString(input)).toContain("blocked-expr");
    const input2 = "e\x09x\x09p\x09r\x09e\x09s\x09s\x09i\x09o\x09n (alert(1))";
    expect(sanitizeString(input2)).toContain("blocked-expr");
  });
});
