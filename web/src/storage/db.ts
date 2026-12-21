import { openDB, type DBSchema } from "idb";
import { videoKey, type ShotRecord } from "../types";
import { emptyEquipment, withHeadParts, type BagClub, type Equipment, type SimSession } from "../sim/types";
import type { PlayerProfile } from "../profile/types";
import type { PracticeTask } from "../practice/tasks";
import type { Round } from "../round/score";

interface GolfDB extends DBSchema {
  shots: { key: string; value: ShotRecord };
  videos: { key: string; value: Blob };
  simSessions: { key: string; value: SimSession };
  tasks: { key: string; value: PracticeTask };
  rounds: { key: string; value: Round };
}

const dbPromise = openDB<GolfDB>("golf-coach", 4, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      db.createObjectStore("shots", { keyPath: "id" });
      db.createObjectStore("videos");
    }
    if (oldVersion < 2) db.createObjectStore("simSessions", { keyPath: "id" });
    if (oldVersion < 3) db.createObjectStore("tasks", { keyPath: "id" });
    if (oldVersion < 4) db.createObjectStore("rounds", { keyPath: "id" });
  },
});

export async function listRounds(): Promise<Round[]> {
  const rounds = await (await dbPromise).getAll("rounds");
  return rounds.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveRound(round: Round): Promise<void> {
  await (await dbPromise).put("rounds", round);
}

export async function deleteRound(id: string): Promise<void> {
  await (await dbPromise).delete("rounds", id);
}

export async function listTasks(): Promise<PracticeTask[]> {
  const tasks = await (await dbPromise).getAll("tasks");
  return tasks.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveTask(task: PracticeTask): Promise<void> {
  await (await dbPromise).put("tasks", task);
}

export async function deleteTask(id: string): Promise<void> {
  await (await dbPromise).delete("tasks", id);
}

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

/**
 * 新增一支影片：紀錄和影片檔放在同一個交易裡，任何一邊寫入失敗（例如空間不足）
 * 整筆都不會留下，不會出現有紀錄沒影片、或有影片沒紀錄的情況。
 */
export async function addShotWithVideo(shot: ShotRecord, blob: Blob): Promise<void> {
  const db = await dbPromise;
  const tx = db.transaction(["shots", "videos"], "readwrite");
  // 交易中止時每個寫入請求都會失敗；先接住，只由 tx.done 回報結果，避免沒處理到的錯誤
  const pending: Promise<unknown>[] = [];
  try {
    pending.push(tx.objectStore("videos").put(blob, shot.id).catch(() => undefined));
    pending.push(tx.objectStore("shots").put(shot).catch(() => undefined));
  } catch (e) {
    // 寫入在送出時就失敗（例如資料無法儲存）：中止交易，前面已送出的那筆也不會留下
    try { tx.abort(); } catch { /* 已經中止 */ }
    await Promise.all([...pending, tx.done.catch(() => undefined)]);
    throw e;
  }
  await Promise.all(pending);
  await tx.done;
}

export async function getVideo(id: string): Promise<Blob | undefined> {
  return (await dbPromise).get("videos", id);
}

/** 這一球的影片檔；剪出來的球回傳整支原影片，播放時再跳到片段 */
export async function getShotVideo(shot: Pick<ShotRecord, "id" | "clip">): Promise<Blob | undefined> {
  return getVideo(videoKey(shot));
}

/** 刪除一球；影片檔沒有其他球在用時才一起刪 */
export async function deleteShot(id: string): Promise<void> {
  const db = await dbPromise;
  const tx = db.transaction(["shots", "videos"], "readwrite");
  const shots = tx.objectStore("shots");
  const shot = await shots.get(id);
  const key = shot ? videoKey(shot) : id;
  await shots.delete(id);
  const others = (await shots.getAll()).some((s) => videoKey(s) === key);
  if (!others) await tx.objectStore("videos").delete(key);
  await tx.done;
}

/**
 * 自動剪球：原本的長影片紀錄換成好幾球，同一個交易完成。
 * 影片檔留在原代號下，剪出來的球都指向它。
 */
export async function splitShot(originalId: string, clips: ShotRecord[]): Promise<void> {
  const db = await dbPromise;
  const tx = db.transaction(["shots", "videos"], "readwrite");
  const pending: Promise<unknown>[] = [];
  try {
    pending.push(tx.objectStore("shots").delete(originalId).catch(() => undefined));
    for (const c of clips) pending.push(tx.objectStore("shots").put(c).catch(() => undefined));
  } catch (e) {
    try { tx.abort(); } catch { /* 已經中止 */ }
    await Promise.all([...pending, tx.done.catch(() => undefined)]);
    throw e;
  }
  await Promise.all(pending);
  await tx.done;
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
  /** 記分時螢幕保持亮著（預設開） */
  get keepAwake(): boolean {
    return localStorage.getItem("golfcoach.keepAwake") !== "false";
  },
  set keepAwake(v: boolean) {
    localStorage.setItem("golfcoach.keepAwake", String(v));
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
