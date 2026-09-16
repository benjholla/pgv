import { describe, it, expect } from "vitest";
import { sanitizeString } from "../../src/model";

describe("sanitizeString XSS CSS expression bypass", () => {
  it("blocks CSS expressions obfuscated with control characters", () => {
    expect(sanitizeString("style=e\x00xpression(alert(1))")).toBe("style=blocked-expr(alert(1))");
    expect(sanitizeString("style=e\x09xpression(alert(1))")).toBe("style=blocked-expr(alert(1))");
    expect(sanitizeString("style=e\x0Axpression(alert(1))")).toBe("style=blocked-expr(alert(1))");
  });
});
