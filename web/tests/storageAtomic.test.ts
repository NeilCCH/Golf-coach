import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShotRecord } from "../src/types";

/** 每個測試用一個全新的資料庫 */
async function freshDb() {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  return import("../src/storage/db");
}

const shot = (id: string, extra: Record<string, unknown> = {}): ShotRecord => ({
  id,
  createdAt: 1,
  source: "upload",
  setup: { club: "7 號鐵", handedness: "right", cameraAngle: "faceOn" },
  mimeType: "video/mp4",
  playbackSpeed: "realTime",
  ...extra,
} as unknown as ShotRecord);

describe("adding a shot writes the record and the video together", () => {
  let db: Awaited<ReturnType<typeof freshDb>>;
  beforeEach(async () => {
    db = await freshDb();
  });

  it("saves both on success", async () => {
    await db.addShotWithVideo(shot("a"), new Blob(["video"]));
    expect((await db.listShots()).map((s) => s.id)).toEqual(["a"]);
    expect(await db.getVideo("a")).toBeDefined();
  });

  it("leaves neither behind when the record cannot be written", async () => {
    // 故障注入：紀錄裡有無法存進 IndexedDB 的值（DataCloneError）
    await expect(db.addShotWithVideo(shot("b", { bad: () => 0 }), new Blob(["video"]))).rejects.toBeTruthy();
    expect(await db.listShots()).toEqual([]);
    expect(await db.getVideo("b")).toBeUndefined();
  });

  it("leaves neither behind when the video write fails, e.g. storage is full", async () => {
    // 故障注入：寫影片時回報 QuotaExceededError
    const proto = (await import("fake-indexeddb")).IDBObjectStore.prototype;
    const original = proto.put;
    const spy = vi.spyOn(proto, "put").mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      if (this.name === "videos") throw new DOMException("空間不足", "QuotaExceededError");
      return original.apply(this, args as [unknown, IDBValidKey?]);
    });
    try {
      await expect(db.addShotWithVideo(shot("c"), new Blob(["video"]))).rejects.toThrow("空間不足");
    } finally {
      spy.mockRestore();
    }
    expect(await db.listShots()).toEqual([]);
    expect(await db.getVideo("c")).toBeUndefined();
  });

  it("a failed add does not disturb earlier shots, and a retry works", async () => {
    await db.addShotWithVideo(shot("old"), new Blob(["v1"]));
    await expect(db.addShotWithVideo(shot("new", { bad: () => 0 }), new Blob(["v2"]))).rejects.toBeTruthy();
    await db.addShotWithVideo(shot("new"), new Blob(["v2"]));
    expect((await db.listShots()).map((s) => s.id).sort()).toEqual(["new", "old"]);
    expect(await db.getVideo("old")).toBeDefined();
    expect(await db.getVideo("new")).toBeDefined();
  });

  it("deleting a shot removes the record and the video together", async () => {
    await db.addShotWithVideo(shot("d"), new Blob(["video"]));
    await db.deleteShot("d");
    expect(await db.listShots()).toEqual([]);
    expect(await db.getVideo("d")).toBeUndefined();
  });
});
