import { describe, it, expect } from "vitest";
import { sanitizeString } from "../../src/model";

describe("CSS Expression Sanitization", () => {
  it("blocks simple expression", () => {
    const input = "expression(alert(1))";
    const result = sanitizeString(input);
    expect(result).toBe("blocked-expr(alert(1))");
  });

  it("blocks expression with obfuscated control characters", () => {
    const input = "e\x00xpression(alert(1))";
    const result = sanitizeString(input);
    expect(result).toBe("blocked-expr(alert(1))");
  });

  it("does not block safe words ending in expression", () => {
    const input = "myexpression(val)";
    const result = sanitizeString(input);
    expect(result).toBe("myexpression(val)");
  });
});
