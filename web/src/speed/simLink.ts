import { formatValue, SIM_FIELDS, withDerived } from "../sim/types";
import type { SimLink } from "../types";

/** 給 AI 教練的這一球模擬器數據 */
export function simLinkLines(link: SimLink | undefined): string[] {
  if (!link) return [];
  const full = withDerived({ id: "link", ...link });
  const parts = SIM_FIELDS.filter((f) => full[f.key] !== undefined).map((f) => `${f.label} ${formatValue(f.key, full[f.key])}`);
  if (link.shotType) parts.push(`球路 ${link.shotType}`);
  return parts.length ? [`這一球的模擬器實測：${parts.join("；")}（左右方向：L＝左、R＝右）`] : [];
}
