import { describe, it, expect } from "vitest";
import { sanitizeString } from "../../src/model";

describe("sanitizeString - CSS Expression Bypass", () => {
    it("strips expression even with control characters", () => {
        const payload = "e\x00x\x09pression(alert(1))";
        const sanitized = sanitizeString(payload);
        expect(sanitized).toContain("blocked-expr");
        expect(sanitized).not.toContain("expression(alert(1))");
    });
});
