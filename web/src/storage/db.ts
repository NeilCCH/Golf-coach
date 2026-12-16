import { openDB, type DBSchema } from "idb";
import type { ShotRecord } from "../types";
import { emptyEquipment, withHeadParts, type BagClub, type Equipment, type SimSession } from "../sim/types";
import type { PlayerProfile } from "../profile/types";

interface GolfDB extends DBSchema {
  shots: { key: string; value: ShotRecord };
  videos: { key: string; value: Blob };
  simSessions: { key: string; value: SimSession };
}

const dbPromise = openDB<GolfDB>("golf-coach", 2, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      db.createObjectStore("shots", { keyPath: "id" });
      db.createObjectStore("videos");
    }
    if (oldVersion < 2) db.createObjectStore("simSessions", { keyPath: "id" });
  },
});

export async function listSimSessions(): Promise<SimSession[]> {
  const sessions = await (await dbPromise).getAll("simSessions");
  return sessions.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveSimSession(session: SimSession): Promise<void> {
  await (await dbPromise).put("simSessions", session);
}

export async function deleteSimSession(id: string): Promise<void> {
  await (await dbPromise).delete("simSessions", id);
}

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
const KEY_EQUIPMENT = "golfcoach.equipment";
const KEY_BAG = "golfcoach.bag";
const KEY_PROFILE = "golfcoach.profile";
const KEY_AVATAR = "golfcoach.avatar";

function readJson<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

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
  /** 頭像（縮小後的 JPEG data URL），只存在這台裝置，不會送給 AI */
  get avatar(): string | undefined {
    return localStorage.getItem(KEY_AVATAR) ?? undefined;
  },
  set avatar(v: string | undefined) {
    if (v) localStorage.setItem(KEY_AVATAR, v);
    else localStorage.removeItem(KEY_AVATAR);
  },
  /** 球友檔案（自述的部分） */
  get profile(): PlayerProfile | undefined {
    return readJson<PlayerProfile>(KEY_PROFILE);
  },
  set profile(v: PlayerProfile | undefined) {
    if (v) localStorage.setItem(KEY_PROFILE, JSON.stringify(v));
    else localStorage.removeItem(KEY_PROFILE);
  },
  /** 球袋；舊版只有一號木的「球具配置」，第一次讀取時搬進球袋 */
  get bag(): BagClub[] {
    const bag = readJson<BagClub[]>(KEY_BAG);
    if (bag) return bag.map(withHeadParts);
    const old = readJson<Equipment>(KEY_EQUIPMENT);
    if (old && (old.head || old.shaft)) {
      const migrated: BagClub[] = [withHeadParts({ ...emptyEquipment, ...old, id: crypto.randomUUID(), club: "1 號木" })];
      localStorage.setItem(KEY_BAG, JSON.stringify(migrated));
      localStorage.removeItem(KEY_EQUIPMENT);
      return migrated;
    }
    return [];
  },
  set bag(v: BagClub[]) {
    localStorage.setItem(KEY_BAG, JSON.stringify(v));
    localStorage.removeItem(KEY_EQUIPMENT);
  },
};

/** 球袋中對應這個球桿的配置 */
export function bagClubFor(club: string): BagClub | undefined {
  return settings.bag.find((c) => c.club === club);
}
