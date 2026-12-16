import { describe, expect, it } from "vitest";
import { parseDecimal } from "../src/ui/DecimalInput";

describe("parseDecimal", () => {
  it("keeps decimals and accepts a comma", () => {
    expect(parseDecimal("12.5")).toBe(12.5);
    expect(parseDecimal("12,5")).toBe(12.5);
    expect(parseDecimal("-4.2")).toBe(-4.2);
  });
  it("treats unfinished input as empty", () => {
    expect(parseDecimal("")).toBeUndefined();
    expect(parseDecimal("-")).toBeUndefined();
    expect(parseDecimal(".")).toBeUndefined();
    expect(parseDecimal("12.")).toBe(12);
  });
});
