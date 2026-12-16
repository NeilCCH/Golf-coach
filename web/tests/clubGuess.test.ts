import { describe, expect, it } from "vitest";
import { clubKind, clubMismatch, guessClubKind } from "../src/analysis/clubGuess";
import type { CameraAngle, ShotRecord } from "../src/types";

function shot(id: string, club: string, stance?: number, reach?: number, angle: CameraAngle = "faceOn"): ShotRecord {
  return {
    id, createdAt: 0, source: "camera", mimeType: "video/mp4", playbackSpeed: "realTime",
    setup: { club, handedness: "right", cameraAngle: angle, goal: "" },
    metrics: { phases: {}, validFrameRatio: 1, analyzedFrameCount: 100, issues: [], addressStance: stance, addressReach: reach, analyzerVersion: 4 },
  } as ShotRecord;
}

describe("club kind", () => {
  it("sorts clubs into woods, hybrids and irons", () => {
    expect(clubKind("1 號木")).toBe("wood");
    expect(clubKind("5 號木")).toBe("wood");
    expect(clubKind("4 號小雞腿")).toBe("hybrid");
    expect(clubKind("混血桿")).toBe("hybrid");
    expect(clubKind("7 號鐵")).toBe("iron");
    expect(clubKind("S 桿")).toBe("iron");
  });
});

describe("guess from posture", () => {
  const history = [
    shot("w1", "1 號木", 1.25), shot("w2", "1 號木", 1.3), shot("w3", "3 號木", 1.2),
    shot("i1", "7 號鐵", 0.95), shot("i2", "8 號鐵", 1.0), shot("i3", "P 桿", 0.9),
  ];

  it("learns from the player's own videos", () => {
    expect(guessClubKind(shot("x", "7 號鐵", 1.27), history)).toMatchObject({ kind: "wood", basis: "personal" });
    expect(guessClubKind(shot("x", "1 號木", 0.93), history)).toMatchObject({ kind: "iron", basis: "personal" });
    // 介於兩者之間：不猜
    expect(guessClubKind(shot("x", "7 號鐵", 1.1), history)).toBeUndefined();
  });

  it("only flags a mismatch, and not once confirmed or for hybrids", () => {
    expect(clubMismatch(shot("x", "1 號木", 1.27), history)).toBeUndefined();
    expect(clubMismatch(shot("x", "7 號鐵", 1.27), history)?.kind).toBe("wood");
    expect(clubMismatch({ ...shot("x", "7 號鐵", 1.27), clubChecked: true }, history)).toBeUndefined();
    expect(clubMismatch(shot("x", "4 號小雞腿", 1.27), history)).toBeUndefined();
  });

  it("uses only clear generic cues before there is personal data", () => {
    expect(guessClubKind(shot("x", "7 號鐵", 1.4), [])).toMatchObject({ kind: "wood", basis: "generic" });
    expect(guessClubKind(shot("x", "7 號鐵", 1.1), [])).toBeUndefined();
    // 後方機位沒有一般經驗值
    expect(guessClubKind(shot("x", "7 號鐵", undefined, 0.8, "downTheLine"), [])).toBeUndefined();
  });

  it("does not guess when the player's woods and irons look the same", () => {
    const flat = [1.0, 1.02, 0.98].flatMap((v, i) => [shot(`w${i}`, "1 號木", v), shot(`i${i}`, "7 號鐵", v + 0.01)]);
    expect(guessClubKind(shot("x", "7 號鐵", 1.3), flat)).toBeUndefined();
  });
});
