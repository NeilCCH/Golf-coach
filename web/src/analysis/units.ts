/** 軀幹（骨盆中心到頸部）長度的一般值，把「軀幹長」比例換成大家看得懂的公分 */
export const TORSO_CM = 50;

/** 軀幹長比例 → 公分（四捨五入） */
export function toCm(ratio: number): number {
  return Math.round(Math.abs(ratio) * TORSO_CM);
}

/** 頭部位移文字：水平「往畫面右 3 公分」、垂直「下沉 8 公分」 */
export function shiftText(x: number, y: number | undefined): string {
  const h = toCm(x) === 0 ? "水平不動" : `往畫面${x > 0 ? "右" : "左"} ${toCm(x)} 公分`;
  if (y === undefined) return h;
  const v = toCm(y) === 0 ? "高度不變" : `${y > 0 ? "抬高" : "下沉"} ${toCm(y)} 公分`;
  return `${h}・${v}`;
}
