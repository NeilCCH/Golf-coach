import { hasSwing, type CoachFeedback, type ShotSetup, type SimLink, type SwingMetrics } from "../types";
import { isDriver } from "../sim/types";
import { toCm } from "../analysis/units";

/**
 * 不用網路、不用 API 的規則教練：依姿勢數據（和這一球的模擬器數據）挑出最該先處理的一件事。
 * 回傳格式和 AI 教練相同，畫面可以共用。門檻是保守的經驗值，寧可少說也不要亂說。
 */

interface Finding {
  /** 越大越優先 */
  priority: number;
  headline: string;
  evidence: string[];
  drill: string;
  retest: string;
}

const fmt = (v: number, d = 2) => v.toFixed(d);

export function ruleCoach(setup: ShotSetup, m: SwingMetrics, simLink?: SimLink): CoachFeedback {
  const gaps = dataGaps(simLink);

  // 0. 資料不夠，先重拍
  const unreliable = m.issues.find((i) => i.includes("不可靠") || i.includes("偵測不穩定") || i.includes("找不到擊球"));
  if (!hasSwing(m) || m.validFrameRatio < 0.6 || unreliable) {
    return {
      headline: "這支影片需要重拍",
      evidence: m.issues.length ? m.issues : ["找不到完整的揮桿階段。"],
      drill: "手機架在腰的高度、距離約 3 公尺，讓頭頂到球桿最高點、雙腳到球都在畫面內，拍完整揮桿到收桿。",
      retest_metric: "重新分析後，四個動作階段都有時間、有效偵測畫格 80% 以上。",
      confidence: "low",
      needs_reshoot: true,
      reshoot_reason: m.issues[0] ?? "人或球桿可能出框，或偵測不到完整揮桿。",
      data_gaps: gaps,
    };
  }

  const findings = [...postureFindings(setup, m), ...simFindings(setup, simLink)].sort((a, b) => b.priority - a.priority);
  const lowQuality = m.validFrameRatio < 0.8 || m.issues.length > 0;

  if (findings.length === 0) {
    return {
      headline: "這一球的動作數據在正常範圍",
      evidence: [
        m.tempoRatio !== undefined ? `節奏比 ${fmt(m.tempoRatio, 1)} : 1，在常見的 2.5–3.5 之間。` : "節奏數據正常。",
        "頭部與軀幹角度變化沒有超出門檻。",
      ],
      drill: "用同樣的節奏再打 5 球並錄影，看看動作是不是每一球都一樣；穩定比單球漂亮更重要。",
      retest_metric: "5 球的節奏比差距在 0.4 以內。",
      confidence: lowQuality ? "low" : "medium",
      needs_reshoot: false,
      reshoot_reason: "",
      data_gaps: gaps,
    };
  }

  const [main, ...others] = findings;
  return {
    headline: main.headline,
    evidence: [...main.evidence, ...others.slice(0, 3).map((f) => `其他觀察：${f.headline}`)],
    drill: main.drill,
    retest_metric: main.retest,
    confidence: lowQuality ? "low" : "medium",
    needs_reshoot: false,
    reshoot_reason: "",
    data_gaps: gaps,
  };
}

function postureFindings(setup: ShotSetup, m: SwingMetrics): Finding[] {
  const out: Finding[] = [];
  const tempo = m.tempoRatio;
  if (tempo !== undefined && tempo < 2.3) {
    out.push({
      priority: 80,
      headline: "下桿啟動太急，節奏偏快",
      evidence: [`節奏比 ${fmt(tempo, 1)} : 1（常見約 3 : 1）；上桿 ${fmt(m.backswingSeconds!)} 秒、下桿 ${fmt(m.downswingSeconds!)} 秒。`],
      drill: "打 10 球，上桿心裡數「一、二、三」，到頂點後數「四」才下桿；先用 7 成力，重點是頂點完成轉肩再啟動。",
      retest: "同機位重拍，節奏比回到 2.7–3.3。",
    });
  } else if (tempo !== undefined && tempo > 3.8) {
    out.push({
      priority: 60,
      headline: "上桿太慢或頂點停太久",
      evidence: [`節奏比 ${fmt(tempo, 1)} : 1（常見約 3 : 1）；上桿 ${fmt(m.backswingSeconds!)} 秒。`],
      drill: "打 10 球，上桿和下桿用同一個連續的「一～二～三、四」節拍，不要在頂點停住；可以用手機節拍器 70–80 BPM。",
      retest: "同機位重拍，節奏比回到 2.7–3.3。",
    });
  }

  const headUp = m.headShiftY;
  if (headUp !== undefined && headUp > 0.12) {
    out.push({
      priority: 70,
      headline: "擊球時身體起身、頭部抬高",
      evidence: [`準備到擊球，頭部往上移了約 ${toCm(headUp)} 公分。`],
      drill: "打 10 球，想像頭頂被一隻手壓住，擊球後眼睛還看著球原本的位置一拍；先用半揮桿。",
      retest: "頭部上下移動在 4 公分以內。",
    });
  } else if (headUp !== undefined && headUp < -0.15) {
    out.push({
      priority: 55,
      headline: "下桿時身體下沉",
      evidence: [`準備到擊球，頭部往下移了約 ${toCm(-headUp)} 公分。`],
      drill: "打 10 球，下桿時想像左腳往地面踩、把身體往上撐住，保持準備時的高度。",
      retest: "頭部上下移動在 4 公分以內。",
    });
  }

  if (setup.cameraAngle === "downTheLine") {
    const a = m.torsoTiltAddress;
    const i = m.torsoTiltImpact;
    if (a !== undefined && i !== undefined && a - i > 8) {
      out.push({
        priority: 75,
        headline: "擊球時提早起身（前傾角跑掉）",
        evidence: [`軀幹前傾從準備 ${a.toFixed(0)}° 變成擊球 ${i.toFixed(0)}°，少了 ${(a - i).toFixed(0)}°。`],
        drill: "屁股後面放一張椅子或球袋，準備時臀部輕碰；打 10 球半揮桿，擊球時臀部仍要碰到它。",
        retest: "擊球時的前傾角和準備時相差 5° 以內。",
      });
    }
    const hx = m.headShiftX;
    if (hx !== undefined && Math.abs(hx) > 0.25) {
      out.push({
        priority: 50,
        headline: "頭部前後移動過大",
        evidence: [`後方機位看，準備到擊球頭部水平移動約 ${toCm(Math.abs(hx))} 公分。`],
        drill: "打 10 球，準備時在頭部位置對應的地面放一個參考物，揮桿時頭不要越過它。",
        retest: "頭部水平位移在 8 公分以內。",
      });
    }
  } else {
    // 正面機位：右手球友的目標方向在畫面右方
    const toTarget = (v: number | undefined) => (v === undefined ? undefined : setup.handedness === "right" ? v : -v);
    const head = toTarget(m.headShiftX);
    if (head !== undefined && head > 0.2) {
      out.push({
        priority: 72,
        headline: "擊球時頭部往目標衝",
        evidence: [`正面機位看，擊球時頭部往目標方向移動約 ${toCm(head)} 公分；擊球時頭最好留在球後方。`],
        drill: "打 10 球，在頭部前方（目標側）放一根球桿當界線，擊球前頭不能越線；想像骨盆往目標移、頭留在原地。",
        retest: "擊球時頭部往目標方向的位移小於 5 公分。",
      });
    } else if (head !== undefined && head < -0.35) {
      out.push({
        priority: 58,
        headline: "身體往後倒，重心留在後腳",
        evidence: [`正面機位看，擊球時頭部往後（遠離目標）移動約 ${toCm(-head)} 公分。`],
        drill: "打 10 球，收桿時後腳腳尖點地、重心全部在前腳停 3 秒；做不到就先放慢速度。",
        retest: "頭部往後的位移小於 13 公分。",
      });
    }
    const hip = toTarget(m.hipShiftX);
    if (hip !== undefined && hip < -0.05 && (head === undefined || head <= 0.2)) {
      out.push({
        priority: 52,
        headline: "下桿骨盆沒有往目標移動",
        evidence: [`正面機位看，擊球時骨盆反而往後移動約 ${toCm(-hip)} 公分。`],
        drill: "打 10 球，下桿第一個動作是前膝往目標方向推、骨盆跟著移，上半身晚一拍才轉。",
        retest: "擊球時骨盆往目標方向移動 3 公分以上。",
      });
    }
  }
  return out;
}

/** 這一球有模擬器數據時，補上影片看不出來的桿面、路徑與打點 */
function simFindings(setup: ShotSetup, link?: SimLink): Finding[] {
  if (!link) return [];
  const out: Finding[] = [];
  const driver = isDriver(setup.club);
  const smash = link.smash ?? (link.ballSpeed && link.clubSpeed ? link.ballSpeed / link.clubSpeed : undefined);
  const goodSmash = driver ? 1.42 : 1.3;
  if (smash !== undefined && smash < goodSmash - 0.05) {
    out.push({
      priority: 65,
      headline: "擊球點偏離甜蜜點",
      evidence: [`擊球效率 ${smash.toFixed(2)}（${driver ? "一號木" : "這支桿"}理想約 ${goodSmash.toFixed(2)} 以上）。`],
      drill: "桿面貼一張打點貼紙或噴腳粉，打 10 球記錄打點位置；先用 7 成力把打點集中到中間。",
      retest: `擊球效率回到 ${goodSmash.toFixed(2)} 以上。`,
    });
  }
  if (link.faceAngle !== undefined && link.clubPath !== undefined) {
    const f2p = link.faceAngle - link.clubPath;
    if (Math.abs(f2p) > 4) {
      const right = setup.handedness === "right";
      const curveRight = f2p > 0;
      const name = curveRight === right ? "右曲（Fade／Slice）" : "左曲（Draw／Hook）";
      out.push({
        priority: 62,
        headline: `桿面與路徑差距大，球會${curveRight ? "往右" : "往左"}彎`,
        evidence: [`桿面 ${link.faceAngle.toFixed(1)}°、路徑 ${link.clubPath.toFixed(1)}°，桿面相對路徑 ${f2p > 0 ? "+" : ""}${f2p.toFixed(1)}°，球路偏${name}。`],
        drill: curveRight
          ? "打 10 球，握把稍微加強（左手多看到一個指節），擊球時想像左手背轉向地面讓桿面關閉。"
          : "打 10 球，握把稍微減弱，擊球時左手腕保持平直、不要翻腕；收桿時桿面朝向天空。",
        retest: "桿面相對路徑在 ±3° 以內。",
      });
    }
  }
  if (driver && link.aoa !== undefined && link.aoa < -3) {
    out.push({
      priority: 45,
      headline: "一號木入射角太向下",
      evidence: [`入射角 ${link.aoa.toFixed(1)}°，一號木最好接近 0° 或略向上。`],
      drill: "球放在左腳跟內側、Tee 插高一點，準備時脊椎稍微往右傾，打 10 球想像往上掃過球。",
      retest: "入射角回到 -1° 以上。",
    });
  }
  return out;
}

function dataGaps(link?: SimLink): string[] {
  const gaps: string[] = [];
  if (link?.faceAngle === undefined) gaps.push("桿面角");
  if (link?.clubPath === undefined) gaps.push("桿頭路徑");
  if (link?.smash === undefined && !(link?.ballSpeed && link?.clubSpeed)) gaps.push("擊球點");
  return gaps;
}
