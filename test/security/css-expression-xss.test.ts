import { describe, it, expect } from "vitest";
import { sanitizeString } from "../../src/model";

describe("CSS Expression XSS in sanitizeString", () => {
  it("should block normal css expression", () => {
    const input = "width: expression(alert(1))";
    expect(sanitizeString(input)).toBe("width: blocked-expr(alert(1))");
  });

  it("should block css expression with control characters", () => {
    const input = "width: e\x00xpression(alert(1))";
    expect(sanitizeString(input)).toBe("width: blocked-expr(alert(1))");
  });
});
