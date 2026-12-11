import { describe, expect, it } from "vitest";
import { headName, isWoodType, shaftLine, splitHead, withHeadParts } from "../src/sim/types";

describe("球桿欄位", () => {
  it("木桿／鐵桿分類", () => {
    expect(["1 號木", "3 號木", "混血桿"].every(isWoodType)).toBe(true);
    expect(["7 號鐵", "P 桿", "S 桿"].some(isWoodType)).toBe(false);
  });

  it("舊資料的一行型號拆成廠牌／型號／版本", () => {
    expect(splitHead("TaylorMade Qi4D 標準版")).toEqual({ brand: "TaylorMade", model: "Qi4D", version: "標準版" });
    expect(splitHead("ping g440 max")).toEqual({ brand: "PING", model: "g440", version: "max" });
    expect(splitHead("Callaway Elyte Triple Diamond")).toEqual({ brand: "Callaway", model: "Elyte", version: "Triple Diamond" });
    expect(splitHead("某自組桿頭")).toEqual({ brand: "", model: "某自組桿頭", version: "" });
  });

  it("顯示名稱與桿身說明", () => {
    const e = withHeadParts({ head: "TaylorMade Qi4D 標準版", loft: "", adjustments: "", shaft: "", flex: "X", notes: "", shaftWeight: 40, kickPoint: "中" });
    expect(headName(e)).toBe("TaylorMade Qi4D 標準版");
    expect(shaftLine(e)).toBe("40 克，X 硬度，中轉折");
  });
});
