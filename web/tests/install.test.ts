import { describe, expect, it } from "vitest";
import { installHint } from "../src/ui/install";

describe("install hint", () => {
  it("gives Android and iPhone steps", () => {
    expect(installHint("Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/131")).toContain("Android");
    expect(installHint("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari")).toContain("iPhone");
  });
});
