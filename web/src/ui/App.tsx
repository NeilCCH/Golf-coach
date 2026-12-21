import { DailyReport } from "./DailyReport";
import { ClubRecords } from "./ClubRecords";
import { Practice } from "./Practice";
import { Compare } from "./Compare";
import { TasksPage, type TaskActions } from "./Tasks";
import type { PracticeTask } from "../practice/tasks";
import { RoundPage, RoundsPage, type RoundActions } from "./Rounds";
import type { Round } from "../round/score";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  deleteShot, deleteSimSession, listShots, listSimSessions, requestPersistentStorage, saveShot, saveSimSession, settings, addShotWithVideo,
  listTasks, saveTask, deleteTask, splitShot, listRounds, saveRound, deleteRound,
} from "../storage/db";
import type { SimSession as SimSessionData } from "../sim/types";
import { SimSession } from "./SimSession";
import { Profile } from "./Profile";
import { bagClubFor } from "../storage/db";
import { defaultSetup, type ShotRecord, type ShotSetup, type VideoSource } from "../types";
import { Capture } from "./Capture";
import { Home } from "./Home";
import { Settings } from "./Settings";
import { ShotDetail } from "./ShotDetail";

type Route =
  | { name: "home" }
  | { name: "capture" }
  | { name: "settings" }
  | { name: "profile" }
  | { name: "shot"; id: string }
  | { name: "sim"; id: string }
  | { name: "club"; club: string }
  | { name: "practice"; day: string; club: string }
  | { name: "compare"; a: string; b: string }
  | { name: "tasks"; id?: string }
  | { name: "rounds" }
  | { name: "round"; id: string }
  | { name: "report"; day?: string };

function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  if (parts[0] === "capture") return { name: "capture" };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "profile") return { name: "profile" };
  if (parts[0] === "shot" && parts[1]) return { name: "shot", id: parts[1] };
  if (parts[0] === "sim" && parts[1]) return { name: "sim", id: parts[1] };
  if (parts[0] === "report") return { name: "report", day: parts[1] || undefined };
  if (parts[0] === "rounds") return { name: "rounds" };
  if (parts[0] === "round" && parts[1]) return { name: "round", id: parts[1] };
  if (parts[0] === "tasks") return { name: "tasks", id: parts[1] || undefined };
  if (parts[0] === "compare" && parts[1] && parts[2]) return { name: "compare", a: parts[1], b: parts[2] };
  if (parts[0] === "practice" && parts[1] && parts[2]) return { name: "practice", day: parts[1], club: decodeURIComponent(parts[2]) };
  if (parts[0] === "club" && parts[1]) return { name: "club", club: decodeURIComponent(parts[1]) };
  return { name: "home" };
}

export function navigate(path: string) {
  location.hash = path;
}

function loadSetup(): ShotSetup {
  const saved = settings.setup as Partial<ShotSetup> | null;
  return { ...defaultSetup, ...(saved ?? {}) };
}

export interface ShotActions {
  update: (shot: ShotRecord) => Promise<void>;
  /** 只改這幾個欄位，套在最新的紀錄上；分析跑很久時，期間填的其他資料不會被蓋掉 */
  patch: (id: string, change: Partial<ShotRecord>) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** 自動剪球：原本的長影片換成好幾球 */
  split: (originalId: string, clips: ShotRecord[]) => Promise<boolean>;
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const [shots, setShots] = useState<ShotRecord[]>([]);
  const shotsRef = useRef<ShotRecord[]>([]);
  shotsRef.current = shots;
  const [simSessions, setSimSessions] = useState<SimSessionData[]>([]);
  const [tasks, setTasks] = useState<PracticeTask[]>([]);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [setup, setSetupState] = useState<ShotSetup>(loadSetup);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const onHash = () => {
      setRoute(parseRoute(location.hash));
      scrollTo(0, 0);
    };
    addEventListener("hashchange", onHash);
    Promise.all([listShots().then(setShots), listSimSessions().then(setSimSessions), listTasks().then(setTasks), listRounds().then(setRounds)])
      .catch(() => setError("無法讀取本機紀錄。"))
      .finally(() => setLoaded(true));
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const setSetup = (s: ShotSetup) => {
    setSetupState(s);
    settings.setup = s;
  };

  const addShot = useCallback(
    async (blob: Blob, source: VideoSource, frameRate?: number) => {
      const shot: ShotRecord = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        source,
        setup,
        mimeType: blob.type || "video/mp4",
        playbackSpeed: "realTime",
        recordedFrameRate: frameRate,
      };
      try {
        // 紀錄和影片同一個交易寫入：失敗時兩邊都不留
        await addShotWithVideo(shot, blob);
      } catch {
        setError("儲存影片失敗，手機空間可能不足。");
        return;
      }
      void requestPersistentStorage();
      setShots((list) => [shot, ...list]);
      navigate(`/shot/${shot.id}`);
    },
    [setup],
  );

  const actions: ShotActions = {
    update: async (shot) => {
      shotsRef.current = shotsRef.current.map((s) => (s.id === shot.id ? shot : s));
      await saveShot(shot);
      setShots((list) => list.map((s) => (s.id === shot.id ? shot : s)));
    },
    patch: async (id, change) => {
      const current = shotsRef.current.find((s) => s.id === id);
      if (!current) return;
      const next = { ...current, ...change };
      shotsRef.current = shotsRef.current.map((s) => (s.id === id ? next : s));
      await saveShot(next);
      setShots((list) => list.map((s) => (s.id === id ? next : s)));
    },
    remove: async (id) => {
      await deleteShot(id);
      setShots((list) => list.filter((s) => s.id !== id));
    },
    split: async (originalId, clips) => {
      try {
        await splitShot(originalId, clips);
      } catch {
        setError("剪球沒有存起來，手機空間可能不足。");
        return false;
      }
      const next = [...shotsRef.current.filter((s) => s.id !== originalId), ...clips].sort((a, b) => b.createdAt - a.createdAt);
      shotsRef.current = next;
      setShots(next);
      return true;
    },
  };

  const newSimSession = async () => {
    const session: SimSessionData = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      club: setup.club,
      handedness: setup.handedness,
      device: simSessions[0]?.device ?? "",
      note: "",
      shots: [],
      equipment: bagClubFor(setup.club),
    };
    try {
      await saveSimSession(session);
    } catch {
      setError("無法建立紀錄，手機空間可能不足。");
      return;
    }
    setSimSessions((list) => [session, ...list]);
    navigate(`/sim/${session.id}`);
  };

  const updateSimSession = async (session: SimSessionData) => {
    setSimSessions((list) => list.map((s) => (s.id === session.id ? session : s)));
    await saveSimSession(session).catch(() => setError("儲存失敗，手機空間可能不足。"));
  };

  const taskActions: TaskActions = {
    tasks,
    save: async (task) => {
      try {
        await saveTask(task);
      } catch {
        setError("練習任務沒有存起來，手機空間可能不足。");
        return;
      }
      setTasks((list) => (list.some((t) => t.id === task.id) ? list.map((t) => (t.id === task.id ? task : t)) : [task, ...list]));
    },
    remove: async (id) => {
      try {
        await deleteTask(id);
      } catch {
        setError("刪除失敗，請再試一次。");
        return;
      }
      setTasks((list) => list.filter((t) => t.id !== id));
    },
  };

  const roundActions: RoundActions = {
    rounds,
    save: async (round) => {
      // 先更新畫面，記分時按鈕才不會卡；存不進去再提示
      setRounds((list) => (list.some((r) => r.id === round.id) ? list.map((r) => (r.id === round.id ? round : r)) : [round, ...list]));
      try {
        await saveRound(round);
        return true;
      } catch {
        setError("記分沒有存起來，手機空間可能不足。");
        return false;
      }
    },
    remove: async (id) => {
      try {
        await deleteRound(id);
      } catch {
        setError("刪除失敗，請再試一次。");
        return;
      }
      setRounds((list) => list.filter((r) => r.id !== id));
    },
  };

  let screen;
  switch (route.name) {
    case "capture":
      screen = <Capture setup={setup} onFinished={(blob, fps) => addShot(blob, "camera", fps)} />;
      break;
    case "profile":
      screen = <Profile onPatchShot={actions.patch} setup={setup} onSetupChange={setSetup} simSessions={simSessions} videoShots={shots} />;
      break;
    case "report":
      screen = <DailyReport day={route.day} shots={shots} simSessions={simSessions} taskActions={taskActions} />;
      break;
    case "club":
      screen = <ClubRecords club={route.club} shots={shots} simSessions={simSessions} onDelete={actions.remove} />;
      break;
    case "practice":
      screen = <Practice day={route.day} club={route.club} shots={shots} simSessions={simSessions} taskActions={taskActions} />;
      break;
    case "compare": {
      const a = shots.find((s) => s.id === route.a);
      const b = shots.find((s) => s.id === route.b);
      screen =
        a && b ? (
          <Compare key={`${a.id}-${b.id}`} a={a} b={b} shots={shots} simSessions={simSessions} />
        ) : (
          <div class="page">
            <p class="muted">{shots.length ? "找不到這兩球的紀錄，可能已被刪除。" : "載入中…"}</p>
            <a class="button" href="#/">回首頁</a>
          </div>
        );
      break;
    }
    case "rounds":
      screen = <RoundsPage roundActions={roundActions} />;
      break;
    case "round": {
      const round = rounds.find((r) => r.id === route.id);
      screen = round ? (
        <RoundPage key={round.id} round={round} roundActions={roundActions} />
      ) : (
        <div class="page">
          <p class="muted">{loaded ? "找不到這場紀錄。" : "讀取中…"}</p>
          <a class="button" href="#/rounds">回記分列表</a>
        </div>
      );
      break;
    }
    case "tasks":
      screen = <TasksPage focus={route.id} shots={shots} simSessions={simSessions} taskActions={taskActions} />;
      break;
    case "settings":
      screen = <Settings shots={shots} simSessions={simSessions} />;
      break;
    case "sim": {
      const session = simSessions.find((s) => s.id === route.id);
      screen = session ? (
        <SimSession
          key={session.id}
          session={session}
          videoShots={shots}
          allSessions={simSessions}
          onChange={updateSimSession}
          onDelete={async () => {
            await deleteSimSession(session.id);
            setSimSessions((list) => list.filter((s) => s.id !== session.id));
            navigate("/");
          }}
        />
      ) : (
        <div class="page">
          <p class="muted">{loaded ? "找不到這筆紀錄。" : "讀取中…"}</p>
          <a class="button" href="#/">回首頁</a>
        </div>
      );
      break;
    }
    case "shot": {
      const shot = shots.find((s) => s.id === route.id);
      screen = shot ? (
        <ShotDetail key={shot.id} shot={shot} actions={actions} simSessions={simSessions} videoShots={shots} />
      ) : (
        <div class="page">
          <p class="muted">{loaded ? "找不到這筆紀錄。" : "讀取中…"}</p>
          <a class="button" href="#/">回首頁</a>
        </div>
      );
      break;
    }
    default:
      screen = (
        <Home
          shots={shots}
          simSessions={simSessions}
          activeTasks={tasks.filter((t) => !t.doneAt).length}
          onNewSimSession={newSimSession}
          setup={setup}
          onSetupChange={setSetup}
          onImport={(blob) => addShot(blob, "library")}
          onDelete={actions.remove}
        />
      );
  }

  return (
    <>
      {screen}
      {route.name !== "home" && route.name !== "capture" && (
        <a class="fab-home" href="#/" aria-label="回到首頁">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7" /><path d="M5 10v10h5v-6h4v6h5V10" /></svg>
          <span>首頁</span>
        </a>
      )}
      {error && (
        <div class="toast" role="alert">
          <span>{error}</span>
          <button type="button" class="link" onClick={() => setError(undefined)}>知道了</button>
        </div>
      )}
    </>
  );
}
