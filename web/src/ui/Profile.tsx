import { useMemo, useRef, useState } from "preact/hooks";
import { makeAvatar } from "./avatar";
import { computeInsights, MIN_SHOTS_FOR_COMPARISON } from "../profile/insights";
import {
  CARRY_OPTIONS, FREQUENCY_OPTIONS, GOAL_OPTIONS, LIMITATION_OPTIONS, MISS_OPTIONS, SCORE_OPTIONS, VENUE_OPTIONS, YEARS_OPTIONS,
  emptyProfile, type PlayerProfile,
} from "../profile/types";
import {
  FLEX_OPTIONS, KICK_POINT_OPTIONS, headName, isWoodType, newBagClub, weightDirectionLabel, withHeadParts, type Adjustability, type BagClub, type ClubSpecs, type SimSession, type WeightDirection,
} from "../sim/types";
import { getShotVideo, settings } from "../storage/db";
import { historySummary, staleTempoShots } from "../analysis/tempo";
import { analyzeShotVideo } from "../analysis/analyzeShot";
import { CoachError } from "../coach/client";
import { confidenceLabel, lookupClubSpecs, specsToAdjustability } from "../profile/specLookup";
import { CLUBS, handednessLabel, type Handedness, type ShotRecord, type ShotSetup } from "../types";

interface Props {
  /** 批次重新分析舊影片時，只更新分析數據（不清掉 AI 教練的結果） */
  onPatchShot: (id: string, change: Partial<ShotRecord>) => Promise<void>;
  setup: ShotSetup;
  onSetupChange: (s: ShotSetup) => void;
  simSessions: SimSession[];
  videoShots: ShotRecord[];
}

/** 單選：再點一次取消 */
function Choice({ options, value, onChange, label }: { options: string[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <fieldset class="choice">
      <legend>{label}</legend>
      <div class="choice-row">
        {options.map((o) => (
          <button key={o} type="button" class={value === o ? "is-on" : ""} aria-pressed={value === o} onClick={() => onChange(value === o ? "" : o)}>
            {o}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** 複選 */
function Multi<T extends string>({ options, value, onChange, label, hint }: {
  options: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; label: string; hint?: string;
}) {
  return (
    <fieldset class="choice">
      <legend>{label}{hint && <span class="muted">（{hint}）</span>}</legend>
      <div class="choice-row">
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              class={on ? "is-on" : ""}
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

const asOptions = (list: string[]) => list.map((v) => ({ value: v, label: v }));

export function Profile({ setup, onSetupChange, simSessions, videoShots, onPatchShot }: Props) {
  const [profile, setProfile] = useState<PlayerProfile>(() => settings.profile ?? emptyProfile(setup.handedness));
  const [profileSaved, setProfileSaved] = useState(false);
  const [bag, setBag] = useState<BagClub[]>(() => settings.bag);
  const [editingClub, setEditingClub] = useState<BagClub>();
  const [newClub, setNewClub] = useState(() => CLUBS.find((c) => !settings.bag.some((b) => b.club === c)) ?? CLUBS[0]);
  /** 還沒加入的球桿；剛加入的那支從選單消失後，自動換成下一支 */
  const available = CLUBS.filter((c) => !bag.some((b) => b.club === c));
  const pickClub = available.includes(newClub) ? newClub : available[0];
  /** 依球桿長短排序（1 號木在前），清單外的舊名稱放最後 */
  const order = (club: string) => (CLUBS.includes(club) ? CLUBS.indexOf(club) : CLUBS.length);
  const sortedBag = bag.slice().sort((a, b) => order(a.club) - order(b.club));

  const [avatar, setAvatar] = useState(() => settings.avatar);
  const [avatarError, setAvatarError] = useState<string>();
  const avatarInput = useRef<HTMLInputElement>(null);
  const pickAvatar = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setAvatarError(undefined);
    try {
      const url = await makeAvatar(file);
      settings.avatar = url;
      setAvatar(url);
    } catch {
      setAvatarError("這張照片讀不出來，換一張試試（HEIC 可以先在相簿轉成 JPEG）。");
    }
  };
  const removeAvatar = () => {
    settings.avatar = undefined;
    setAvatar(undefined);
  };

  const stale = staleTempoShots(videoShots);
  const [reanalyzing, setReanalyzing] = useState<{ done: number }>();
  const [reanalyzeNote, setReanalyzeNote] = useState<string>();
  const reanalyze = async () => {
    const list = stale;
    let failed = 0;
    setReanalyzeNote(undefined);
    setReanalyzing({ done: 0 });
    for (const [i, shot] of list.entries()) {
      try {
        const blob = await getShotVideo(shot);
        if (!blob) throw new Error("no video");
        const metrics = await analyzeShotVideo(shot, blob);
        await onPatchShot(shot.id, { metrics });
      } catch {
        failed++;
      }
      setReanalyzing({ done: i + 1 });
    }
    setReanalyzing(undefined);
    setReanalyzeNote(failed ? `完成，${failed} 支找不到影片檔或分析失敗。` : "完成，平均已用新數據重算。");
  };

  const insights = useMemo(() => computeInsights(simSessions, videoShots, settings.profile), [simSessions, videoShots, profileSaved]);
  const edit = (patch: Partial<PlayerProfile>) => {
    setProfile((p) => ({ ...p, ...patch }));
    setProfileSaved(false);
  };

  const saveProfile = () => {
    const saved = { ...profile, updatedAt: Date.now() };
    settings.profile = saved;
    setProfile(saved);
    if (saved.handedness !== setup.handedness) onSetupChange({ ...setup, handedness: saved.handedness });
    setProfileSaved(true);
  };

  const saveBag = (next: BagClub[]) => {
    setBag(next);
    settings.bag = next;
  };

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href="#/" aria-label="返回首頁">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <h1 class="h-small grow">我的球友檔案</h1>
      </header>

      <section class="avatar-row">
        <button type="button" class="avatar-large" onClick={() => avatarInput.current?.click()} aria-label={avatar ? "更換頭像" : "設定頭像"}>
          {avatar ? <img src={avatar} alt="我的頭像" /> : <PersonIcon size={40} />}
        </button>
        <span class="grow">
          <strong>頭像</strong>
          <small class="muted block">只存在這台裝置，不會傳給 AI 教練。</small>
          <span class="row">
            <button type="button" class="link" onClick={() => avatarInput.current?.click()}>{avatar ? "更換照片" : "選擇照片"}</button>
            {avatar && <button type="button" class="link danger" onClick={removeAvatar}>移除</button>}
          </span>
          {avatarError && <small class="amber block">{avatarError}</small>}
        </span>
        <input ref={avatarInput} type="file" accept="image/*" hidden onChange={pickAvatar} />
      </section>

      <p class="muted small">
        分三層：你自己才知道的事（下面這份問卷）、你的球袋，以及 App 從模擬器和揮桿影片累積算出的特性。三者都會交給 AI 教練參考。
      </p>

      <section class="card">
        <h2>1. 關於你（約 1 分鐘）</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveProfile();
          }}
        >
          <Multi
            label="慣用手"
            options={(Object.keys(handednessLabel) as Handedness[]).map((h) => ({ value: h, label: handednessLabel[h] }))}
            value={[profile.handedness]}
            onChange={(v) => v.length && edit({ handedness: v[v.length - 1] })}
          />
          <Choice label="平均桿數" options={SCORE_OPTIONS} value={profile.scoreRange} onChange={(v) => edit({ scoreRange: v })} />
          <Choice label="球齡" options={YEARS_OPTIONS} value={profile.yearsPlaying} onChange={(v) => edit({ yearsPlaying: v })} />
          <Multi label="常見失誤" hint="可複選，憑感覺就好" options={MISS_OPTIONS} value={profile.misses} onChange={(v) => edit({ misses: v })} />
          <Choice label="一號木大概飛多遠（Carry）" options={CARRY_OPTIONS} value={profile.driverCarry} onChange={(v) => edit({ driverCarry: v })} />
          <Multi label="練習目標" hint="可複選" options={asOptions(GOAL_OPTIONS)} value={profile.goals} onChange={(v) => edit({ goals: v })} />
          <Multi label="身體需要注意的地方" hint="可不填，AI 教練會避開加重負擔的練習" options={asOptions(LIMITATION_OPTIONS)} value={profile.limitations} onChange={(v) => edit({ limitations: v })} />
          <label>
            其他說明
            <input value={profile.limitationNote} placeholder="例：右膝開過刀，不能大幅扭轉" onInput={(e) => edit({ limitationNote: e.currentTarget.value })} />
          </label>
          <Multi label="常練習的地方" options={asOptions(VENUE_OPTIONS)} value={profile.venues} onChange={(v) => edit({ venues: v })} />
          <Choice label="練習頻率" options={FREQUENCY_OPTIONS} value={profile.practicePerWeek} onChange={(v) => edit({ practicePerWeek: v })} />
          <button type="submit" class="button primary">儲存球友檔案</button>
          {profileSaved && <p class="muted small" role="status">已儲存。</p>}
        </form>
      </section>

      <section class="card">
        <h2>2. 我的球袋</h2>
        <p class="muted small">不用找型號資料庫：填你的型號，再勾「這支桿能怎麼調」。App 給球具建議時，只會建議這支桿做得到的調整。</p>
        {bag.length === 0 && <p class="muted">還沒有球桿。先加一號木。</p>}
        <ul class="list">
          {sortedBag.map((c) => (
            <li key={c.id} class="list-item">
              <button type="button" class="list-link sim-shot-main" onClick={() => setEditingClub(c)}>
                <span class="row"><strong>{c.club}</strong><small class="muted">{headName(c) || "未填型號"}</small></span>
                <span class="muted small">
                  {[c.loft, c.shaft, c.shaftWeight !== undefined ? `${c.shaftWeight} 克` : "", c.flex].filter(Boolean).join("・") || "未填桿身"}
                  {c.adjustable ? "" : "・可調性未填"}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {editingClub ? (
          <BagClubEditor
            club={editingClub}
            onSave={(c) => {
              saveBag(bag.some((b) => b.id === c.id) ? bag.map((b) => (b.id === c.id ? c : b)) : [...bag, c]);
              setEditingClub(undefined);
            }}
            onDelete={() => {
              if (!confirm(`從球袋移除${editingClub.club}？`)) return;
              saveBag(bag.filter((b) => b.id !== editingClub.id));
              setEditingClub(undefined);
            }}
            onCancel={() => setEditingClub(undefined)}
            isNew={!bag.some((b) => b.id === editingClub.id)}
          />
        ) : (
          available.length > 0 && (
            <div class="row">
              <select value={pickClub} onChange={(e) => setNewClub(e.currentTarget.value)} aria-label="要加入的球桿">
                {available.map((c) => <option key={c}>{c}</option>)}
              </select>
              <button type="button" class="button grow" onClick={() => setEditingClub(newBagClub(pickClub))}>加入球袋</button>
            </div>
          )
        )}
        <p class="muted tiny">可加入 1 號木、3／4／5／7／9 號木、2–6 號小雞腿、鐵桿與挖起桿；推桿不用加。</p>
      </section>

      <section class="card">
        <h2>3. App 從數據看到的你</h2>
        {insights.totalShots === 0 && insights.tempo.length === 0 && (
          <p class="muted">還沒有數據。輸入模擬器數據或分析揮桿影片後，這裡會自動整理你的特性。</p>
        )}
        {insights.clubs.length > 0 && (
          <table class="sim-table">
            <thead>
              <tr><th scope="col">球桿</th><th scope="col">桿速</th><th scope="col">Smash</th><th scope="col">Carry</th><th scope="col">主要球路</th></tr>
            </thead>
            <tbody>
              {insights.clubs.map((c) => (
                <tr key={c.club}>
                  <th scope="row">{c.club}<br /><small class="muted">{c.shots} 球</small></th>
                  <td class="mono">{c.clubSpeed !== undefined ? c.clubSpeed.toFixed(0) : "—"}</td>
                  <td class="mono">{c.smash !== undefined ? c.smash.toFixed(2) : "—"}{c.smashSd !== undefined && <small class="muted"><br />±{c.smashSd.toFixed(2)}</small>}</td>
                  <td class="mono">{c.carry !== undefined ? `${c.carry.toFixed(0)} 碼` : "—"}</td>
                  <td>{c.dominantFlight ? <>{c.dominantFlight.name}<br /><small class="muted">{Math.round(c.dominantFlight.share * 100)}% 的球</small></> : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {insights.tempo.map((t) => (
          <p key={t.cameraAngle} class="small">
            揮桿節奏（歷史影片平均）：{historySummary(t)}，上桿 {t.backswing.toFixed(2)} 秒／下桿 {t.downswing.toFixed(2)} 秒，
            <strong>{t.ratio.toFixed(2)} : 1</strong>
          </p>
        ))}
        {insights.tempo.length > 0 && (
          <p class="muted small">有自填設備數據的影片用設備值；只算目前分析方法的結果，疑似慢動作沒換算好的影片不列入。</p>
        )}
        {stale.length > 0 && (
          <div class="notice">
            <span>
              有 {stale.length} 支影片是用舊方法分析的，節奏秒數不準，沒有算進平均。
              {reanalyzing ? ` 重新分析中…（${reanalyzing.done} / ${stale.length}）` : ""}
            </span>
            {!reanalyzing && <button type="button" class="link" onClick={reanalyze}>用新方法重新分析</button>}
          </div>
        )}
        {reanalyzeNote && <p class="muted small">{reanalyzeNote}</p>}
        {insights.comparisons.length > 0 && (
          <>
            <h3 class="sub-h">你的感覺 vs. 數據</h3>
            <ul class="small compare">{insights.comparisons.map((c) => <li key={c}>{c}</li>)}</ul>
          </>
        )}
        {insights.totalShots > 0 && insights.totalShots < MIN_SHOTS_FOR_COMPARISON && (
          <p class="muted small">目前 {insights.totalShots} 球，累積到 {MIN_SHOTS_FOR_COMPARISON} 球以上，才會比對你的自述和數據。</p>
        )}
        {insights.totalShots > 0 && !settings.profile?.updatedAt && (
          <p class="muted small">先儲存上面的「關於你」，才能比對你的感覺和數據。</p>
        )}
      </section>
    </div>
  );
}

function BagClubEditor({ club, isNew, onSave, onDelete, onCancel }: {
  club: BagClub; isNew: boolean; onSave: (c: BagClub) => void; onDelete: () => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState<BagClub>(() => withHeadParts(club));
  const wood = isWoodType(draft.club);
  const adj: Adjustability = draft.adjustable ?? { weights: [], sleeveLoft: false, sleeveLie: false };
  const setAdj = (patch: Partial<Adjustability>) => setDraft((d) => ({ ...d, adjustable: { ...adj, ...patch } }));
  const set = (patch: Partial<BagClub>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <form
      class="bag-editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ ...draft, head: headName(draft), adjustable: adj });
      }}
    >
      <h3 class="sub-h">{isNew ? `加入${draft.club}` : `編輯${draft.club}`}</h3>
      <h4 class="part-h">{wood ? "球頭" : "桿頭"}</h4>
      <div class="grid2">
        <label>
          廠牌
          <input value={draft.brand ?? ""} list="brand-list" placeholder="例：TaylorMade" onInput={(e) => set({ brand: e.currentTarget.value })} />
        </label>
        <label>
          型號
          <input value={draft.model ?? ""} placeholder={wood ? "例：Qi4D" : "例：P790"} onInput={(e) => set({ model: e.currentTarget.value })} />
        </label>
        <label>
          版本
          <input value={draft.version ?? ""} placeholder={wood ? "例：標準版、LS、Max" : "例：標準版、Pro"} onInput={(e) => set({ version: e.currentTarget.value })} />
        </label>
        <label>
          桿面角度
          <input value={draft.loft} placeholder={wood ? "例：10.5°" : "例：30°"} onInput={(e) => set({ loft: e.currentTarget.value })} />
        </label>
      </div>
      <datalist id="brand-list">{BRAND_SUGGESTIONS.map((b) => <option value={b} />)}</datalist>
      <SpecLookup
        club={{ ...draft, head: headName(draft) }}
        onApply={(specs) =>
          setDraft((d) => ({
            ...d,
            specs,
            adjustable: wood ? specsToAdjustability(specs) : d.adjustable,
            loft: d.loft || (specs.lofts.length === 1 ? specs.lofts[0] : d.loft),
          }))
        }
        onClear={() => set({ specs: undefined })}
      />
      {wood && (
        <>
          <Multi
            label="配重可以往哪裡移"
            hint="沒有可調配重就都不勾"
            options={(Object.keys(weightDirectionLabel) as WeightDirection[]).map((w) => ({ value: w, label: weightDirectionLabel[w] }))}
            value={adj.weights}
            onChange={(weights) => setAdj({ weights })}
          />
          <Multi
            label="套筒可以調"
            options={[{ value: "loft", label: "桿面角度（Loft）" }, { value: "lie", label: "Lie 角（直立／平）" }]}
            value={[adj.sleeveLoft && "loft", adj.sleeveLie && "lie"].filter(Boolean) as ("loft" | "lie")[]}
            onChange={(v) => setAdj({ sleeveLoft: v.includes("loft"), sleeveLie: v.includes("lie") })}
          />
          <label>
            目前的配重／套筒設定
            <input value={draft.adjustments} placeholder="例：9g 後方、4g 前方，套筒 STD" onInput={(e) => set({ adjustments: e.currentTarget.value })} />
          </label>
        </>
      )}
      <h4 class="part-h">桿身</h4>
      <div class="grid2">
        <label>
          重量（克）
          <input
            type="number" inputMode="numeric" min="20" max="150"
            value={draft.shaftWeight ?? ""}
            placeholder={wood ? "例：40" : "例：95"}
            onInput={(e) => {
              const n = Number(e.currentTarget.value);
              set({ shaftWeight: e.currentTarget.value && n > 0 ? n : undefined });
            }}
          />
        </label>
        <label>
          型號（選填）
          <input value={draft.shaft} placeholder={wood ? "例：Ventus TR Blue" : "例：Modus 105"} onInput={(e) => set({ shaft: e.currentTarget.value })} />
        </label>
      </div>
      <Choice label="硬度" options={withCurrent(FLEX_OPTIONS, draft.flex)} value={draft.flex} onChange={(flex) => set({ flex })} />
      {wood && (
        <Choice
          label="轉折點"
          options={withCurrent(KICK_POINT_OPTIONS, draft.kickPoint ?? "")}
          value={draft.kickPoint ?? ""}
          onChange={(kickPoint) => set({ kickPoint: kickPoint || undefined })}
        />
      )}
      <label>
        備註
        <input value={draft.notes} onInput={(e) => set({ notes: e.currentTarget.value })} />
      </label>
      <div class="grid2">
        <button type="button" class="button" onClick={onCancel}>取消</button>
        <button type="submit" class="button primary">儲存</button>
      </div>
      {!isNew && <button type="button" class="link danger" onClick={onDelete}>從球袋移除</button>}
    </form>
  );
}

const BRAND_SUGGESTIONS = ["TaylorMade", "Callaway", "Titleist", "PING", "Cobra", "Mizuno", "Srixon", "Honma", "XXIO", "PXG", "Bridgestone", "Cleveland"];

/** 選項裡沒有目前值（舊資料自由輸入）時，把它加進去才看得到 */
function withCurrent(options: string[], current: string): string[] {
  return current && !options.includes(current) ? [...options, current] : options;
}

/** 「AI 上網查規格」：查到後先給球友看，按「套用」才寫進這支桿 */
function SpecLookup({ club, onApply, onClear }: { club: BagClub; onApply: (s: ClubSpecs) => void; onClear: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [found, setFound] = useState<ClubSpecs | undefined>();
  const hasKey = Boolean(settings.apiKey);
  const shown = found ?? club.specs;
  const pending = Boolean(found);

  async function run() {
    setBusy(true);
    setError("");
    try {
      setFound(await lookupClubSpecs(settings.apiKey, {
        club: club.club,
        model: club.head,
        shaft: [club.shaft, club.shaftWeight !== undefined ? `${club.shaftWeight} 克` : "", club.flex, club.kickPoint ? `${club.kickPoint}轉折` : ""].filter(Boolean).join("、"),
      }));
    } catch (e) {
      setError(e instanceof CoachError ? e.message : "查詢失敗，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="spec-lookup">
      <button type="button" class="button" disabled={busy || !club.head.trim() || !hasKey} onClick={run}>
        {busy ? "AI 搜尋中，約 30–90 秒…" : club.specs ? "🔎 重新上網查規格" : "🔎 AI 上網查這支桿的規格"}
      </button>
      {!hasKey && <p class="small muted">需要先到「設定」輸入 Claude API 金鑰。</p>}
      {hasKey && !club.head.trim() && <p class="small muted">先填廠牌和型號（版本有填更準），AI 會查原廠規格和能怎麼調。</p>}
      {error && <p class="error">{error}</p>}
      {shown && (
        <div class={`spec-card${pending ? " is-pending" : ""}`}>
          <div class="spec-head">
            <strong>{shown.model}{shown.year ? `（${shown.year}）` : ""}</strong>
            <span class={`chip${shown.confidence === "high" ? " chip-ok" : shown.confidence === "low" ? " chip-low" : ""}`}>
              可信度{confidenceLabel[shown.confidence]}
            </span>
          </div>
          <dl>
            {shown.lofts.length > 0 && <><dt>桿面角度</dt><dd>{shown.lofts.join("、")}</dd></>}
            <dt>套筒</dt><dd>{shown.sleeve || "不可調／未查到"}</dd>
            <dt>配重</dt><dd>{shown.weightSystem || "不可調／未查到"}</dd>
            {shown.weights.length > 0 && <><dt>可移方向</dt><dd>{shown.weights.map((w) => weightDirectionLabel[w].split("（")[0]).join("、")}</dd></>}
            {shown.stockShafts.length > 0 && <><dt>原廠桿身</dt><dd>{shown.stockShafts.join("、")}</dd></>}
            {shown.otherSpecs.length > 0 && <><dt>其他</dt><dd>{shown.otherSpecs.join("；")}</dd></>}
            {shown.character && <><dt>設計特性</dt><dd>{shown.character}</dd></>}
          </dl>
          {shown.caveats.length > 0 && (
            <ul class="spec-caveats">{shown.caveats.map((c) => <li>{c}</li>)}</ul>
          )}
          {shown.sources.length > 0 && (
            <p class="spec-sources">
              來源：{shown.sources.map((s, i) => (
                <>{i > 0 && "、"}<a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></>
              ))}
            </p>
          )}
          {pending ? (
            <div class="grid2">
              <button type="button" class="button" onClick={() => setFound(undefined)}>不要套用</button>
              <button
                type="button"
                class="button primary"
                onClick={() => {
                  onApply(found!);
                  setFound(undefined);
                }}
              >
                套用到這支桿
              </button>
            </div>
          ) : (
            <p class="small muted">
              已套用（{new Date(shown.fetchedAt).toLocaleDateString("zh-TW")} 查詢）。下方「能怎麼調」已依規格勾好，請對照你手上的桿確認。
              <button type="button" class="link danger" onClick={onClear}>移除規格</button>
            </p>
          )}
          {pending && <p class="small muted">套用後會自動勾好下方「配重」「套筒」可調項目，按「儲存」才會存起來。</p>}
        </div>
      )}
    </div>
  );
}

export function PersonIcon({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>
  );
}
