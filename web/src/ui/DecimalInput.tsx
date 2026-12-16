import { useEffect, useRef, useState } from "preact/hooks";

/** 文字轉數字：接受小數點或逗號；空白或不完整（例如只打了「-」）回傳 undefined */
export function parseDecimal(text: string): number | undefined {
  const t = text.trim().replace(",", ".");
  if (t === "" || t === "-" || t === "." || t === "-.") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** 只留下數字、一個小數點和開頭的負號 */
function cleanDecimal(text: string, allowNegative: boolean): string {
  let out = "";
  let dot = false;
  for (const [i, ch] of [...text.replace(/，/g, ",")].entries()) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if ((ch === "." || ch === ",") && !dot) {
      out += ".";
      dot = true;
    } else if (ch === "-" && i === 0 && allowNegative) out += ch;
  }
  return out;
}

/**
 * 可以打小數點的數字欄位。保留使用者打的原文（例如「12.」），
 * 不會在打字途中被轉成數字再填回去而吃掉小數點。
 */
export function DecimalInput({ value, onValue, allowNegative = false, ...rest }: {
  value: number | undefined;
  onValue: (n: number | undefined) => void;
  allowNegative?: boolean;
  placeholder?: string;
  "aria-label"?: string;
  class?: string;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const input = useRef<HTMLInputElement>(null);
  // 外部改了數值（例如切換 L／R、讀到照片）時才同步。正在輸入時不覆蓋，
  // 否則打「0.93」途中的「0」「0.」會被外部的處理改掉。
  useEffect(() => {
    if (document.activeElement === input.current) return;
    if (parseDecimal(text) !== value) setText(value === undefined ? "" : String(value));
  }, [value]);

  return (
    <input
      {...rest}
      ref={input}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onInput={(e) => {
        const t = cleanDecimal(e.currentTarget.value, allowNegative);
        if (t !== e.currentTarget.value) e.currentTarget.value = t;
        setText(t);
        onValue(parseDecimal(t));
      }}
      onBlur={() => {
        if (parseDecimal(text) !== value) setText(value === undefined ? "" : String(value));
      }}
    />
  );
}
