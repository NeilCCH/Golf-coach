import { describe, expect, it } from "vitest";
import { photoDraft } from "../src/sim/photoDraft";
import type { SimLink } from "../src/types";

describe("re-reading a simulator photo", () => {
  const original: SimLink = { ballSpeed: 150, spin: 2400, sessionId: "s1", simShotId: "x1" };

  it("builds the draft only from the new read: fields it missed stay blank", () => {
    const draft = photoDraft({ ballSpeed: 142, carry: 210 });
    expect(draft).toEqual({ ballSpeed: 142, carry: 210 });
    expect(draft.spin).toBeUndefined();
  });

  it("drops the old session link and bookkeeping fields from the read", () => {
    const draft = photoDraft({ id: "new", excluded: true, ballSpeed: 142, sessionId: "s1", simShotId: "x1" } as never);
    expect(draft).toEqual({ ballSpeed: 142 });
    expect(draft.sessionId).toBeUndefined();
    expect(draft.simShotId).toBeUndefined();
  });

  it("skips empty and non-numeric values so they show as blank", () => {
    expect(photoDraft({ ballSpeed: 142, spin: undefined, carry: Number.NaN })).toEqual({ ballSpeed: 142 });
  });

  it("does not touch the original link", () => {
    const before = { ...original };
    photoDraft({ ballSpeed: 142 });
    expect(original).toEqual(before);
  });
});
