import { useCallback, useEffect, useState } from "preact/hooks";
import { deleteShot, listShots, requestPersistentStorage, saveShot, saveVideo, settings } from "../storage/db";
import { defaultSetup, type ShotRecord, type ShotSetup, type VideoSource } from "../types";
import { Capture } from "./Capture";
import { Home } from "./Home";
import { Settings } from "./Settings";
import { ShotDetail } from "./ShotDetail";

type Route = { name: "home" } | { name: "capture" } | { name: "settings" } | { name: "shot"; id: string };

function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  if (parts[0] === "capture") return { name: "capture" };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "shot" && parts[1]) return { name: "shot", id: parts[1] };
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
  remove: (id: string) => Promise<void>;
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const [shots, setShots] = useState<ShotRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [setup, setSetupState] = useState<ShotSetup>(loadSetup);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const onHash = () => setRoute(parseRoute(location.hash));
    addEventListener("hashchange", onHash);
    listShots()
      .then(setShots)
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
        await saveVideo(shot.id, blob);
        await saveShot(shot);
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
      await saveShot(shot);
      setShots((list) => list.map((s) => (s.id === shot.id ? shot : s)));
    },
    remove: async (id) => {
      await deleteShot(id);
      setShots((list) => list.filter((s) => s.id !== id));
    },
  };

  let screen;
  switch (route.name) {
    case "capture":
      screen = <Capture setup={setup} onFinished={(blob, fps) => addShot(blob, "camera", fps)} />;
      break;
    case "settings":
      screen = <Settings shots={shots} />;
      break;
    case "shot": {
      const shot = shots.find((s) => s.id === route.id);
      screen = shot ? (
        <ShotDetail key={shot.id} shot={shot} actions={actions} />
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
      {error && (
        <div class="toast" role="alert">
          <span>{error}</span>
          <button type="button" class="link" onClick={() => setError(undefined)}>知道了</button>
        </div>
      )}
    </>
  );
}
