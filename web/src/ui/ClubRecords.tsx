import { useState } from "preact/hooks";
import type { SimSession } from "../sim/types";
import type { ShotRecord } from "../types";
import { clubDisplayName } from "../clubs";
import { ClubArt } from "./ClubArt";
import { ShotRow, SimRow } from "./RecordRows";

interface Props {
  club: string;
  shots: ShotRecord[];
  simSessions: SimSession[];
  onDelete: (id: string) => Promise<void>;
}

type Tab = "video" | "sim";
/** 記住上次看的分頁；看完一筆回來時停在同一個分頁 */
let lastTab: Tab = "video";

/** 同一支桿的所有紀錄：實際揮桿（影片）和模擬器分開看 */
export function ClubRecords({ club, shots, simSessions, onDelete }: Props) {
  const videos = shots.filter((s) => s.setup.club === club);
  const sims = simSessions.filter((s) => s.club === club);
  const [tab, setTabState] = useState<Tab>(() => (lastTab === "sim" ? (sims.length ? "sim" : "video") : videos.length ? "video" : "sim"));
  const setTab = (t: Tab) => {
    lastTab = t;
    setTabState(t);
  };

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href="#/" aria-label="返回首頁">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <h1 class="h-small grow">{clubDisplayName(club)}</h1>
      </header>

      <div class="club-hero">
        <ClubArt club={club} size={88} />
        <p class="muted small">
          影片 {videos.length} 支・模擬器 {sims.length} 場
        </p>
      </div>

      <div class="segmented" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "video"} class={tab === "video" ? "is-on" : ""} onClick={() => setTab("video")}>
          實際揮桿 {videos.length}
        </button>
        <button type="button" role="tab" aria-selected={tab === "sim"} class={tab === "sim" ? "is-on" : ""} onClick={() => setTab("sim")}>
          模擬器 {sims.length}
        </button>
      </div>

      {tab === "video" ? (
        videos.length ? (
          <ul class="list">{videos.map((s) => <ShotRow key={s.id} shot={s} onDelete={onDelete} />)}</ul>
        ) : (
          <p class="muted">這支桿還沒有揮桿影片。</p>
        )
      ) : sims.length ? (
        <ul class="list">{sims.map((s) => <SimRow key={s.id} session={s} />)}</ul>
      ) : (
        <p class="muted">這支桿還沒有模擬器紀錄。</p>
      )}
    </div>
  );
}
