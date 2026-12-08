import { openDB, type DBSchema } from "idb";
import type { ShotRecord } from "../types";

interface GolfDB extends DBSchema {
  shots: { key: string; value: ShotRecord };
  videos: { key: string; value: Blob };
}

const dbPromise = openDB<GolfDB>("golf-coach", 1, {
  upgrade(db) {
    db.createObjectStore("shots", { keyPath: "id" });
    db.createObjectStore("videos");
  },
});

export async function listShots(): Promise<ShotRecord[]> {
  const shots = await (await dbPromise).getAll("shots");
  return shots.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveShot(shot: ShotRecord): Promise<void> {
  await (await dbPromise).put("shots", shot);
}

export async function saveVideo(id: string, blob: Blob): Promise<void> {
  await (await dbPromise).put("videos", blob, id);
}

export async function getVideo(id: string): Promise<Blob | undefined> {
  return (await dbPromise).get("videos", id);
}

export async function deleteShot(id: string): Promise<void> {
  const db = await dbPromise;
  const tx = db.transaction(["shots", "videos"], "readwrite");
  await Promise.all([tx.objectStore("shots").delete(id), tx.objectStore("videos").delete(id), tx.done]);
}

/** 請瀏覽器不要在空間不足時自動清掉資料（不保證一定答應） */
export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | undefined> {
  if (!navigator.storage?.estimate) return undefined;
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  return { usage, quota };
}

// ---- 設定（存在 localStorage） ----

const KEY_API = "golfcoach.apiKey";
const KEY_FRAMES = "golfcoach.sendFrames";
const KEY_SETUP = "golfcoach.setup";

export const settings = {
  get apiKey(): string {
    return localStorage.getItem(KEY_API) ?? "";
  },
  set apiKey(v: string) {
    const t = v.trim();
    if (t) localStorage.setItem(KEY_API, t);
    else localStorage.removeItem(KEY_API);
  },
  get sendFrames(): boolean {
    return localStorage.getItem(KEY_FRAMES) !== "false";
  },
  set sendFrames(v: boolean) {
    localStorage.setItem(KEY_FRAMES, String(v));
  },
  get setup(): unknown {
    try {
      return JSON.parse(localStorage.getItem(KEY_SETUP) ?? "null");
    } catch {
      return null;
    }
  },
  set setup(v: unknown) {
    localStorage.setItem(KEY_SETUP, JSON.stringify(v));
  },
};
