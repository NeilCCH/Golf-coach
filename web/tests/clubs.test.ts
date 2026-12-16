import { describe, expect, it } from "vitest";
import { clubDisplayName, clubKindOf, clubOrder } from "../src/clubs";

describe("clubs", () => {
  it("picks the head drawing for each club", () => {
    expect(clubKindOf("1 號木")).toBe("driver");
    expect(clubKindOf("5 號木")).toBe("wood");
    expect(clubKindOf("4 號小雞腿")).toBe("hybrid");
    expect(clubKindOf("混血桿")).toBe("hybrid");
    expect(clubKindOf("7 號鐵")).toBe("iron");
    expect(clubKindOf("S 桿")).toBe("wedge");
  });

  it("writes the full club name", () => {
    expect(clubDisplayName("1 號木")).toBe("1 號木桿");
    expect(clubDisplayName("7 號鐵")).toBe("7 號鐵桿");
    expect(clubDisplayName("4 號小雞腿")).toBe("4 號小雞腿");
    expect(clubDisplayName("P 桿")).toBe("P 桿");
  });

  it("orders by the bag, unknown names last", () => {
    const sorted = ["混血桿", "7 號鐵", "1 號木", "3 號木"].sort((a, b) => clubOrder(a) - clubOrder(b));
    expect(sorted).toEqual(["1 號木", "3 號木", "7 號鐵", "混血桿"]);
  });
});
