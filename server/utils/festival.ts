import { THEME_SEASONS } from "../types/index.js";

export const FX_KINDS = ["snow", "petals", "sparks", "confetti", "stars", "lanterns", "hearts", "leaves", "blossoms", "powder", "bats"] as const;

/** Greeting text per festival: JSON {season: text}. Unknown festivals are ignored, text is trimmed, tags are refused, 80 characters at most. "" = built-in greetings. */
export const cleanGreetings = (raw: unknown): string => {
  if (raw === undefined || raw === null || raw === "") return "";
  let obj: any;
  try { obj = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { throw new Error("Festival greetings are not valid"); }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Festival greetings are not valid");
  const out: Record<string, string> = {};
  for (const [id, text] of Object.entries(obj)) {
    if (!(THEME_SEASONS as readonly string[]).includes(id)) continue;
    const t = String(text ?? "").replace(/\s+/g, " ").trim();
    if (!t) continue;
    if (/[<>]/.test(t)) throw new Error(`The ${id} greeting cannot contain < or >`);
    if (t.length > 80) throw new Error(`The ${id} greeting is too long (80 characters at most)`);
    out[id] = t;
  }
  return Object.keys(out).length ? JSON.stringify(out) : "";
};

/** Which festivals the admin switched on or off: JSON {festival: true|false}. Unknown festivals are ignored; "" = every festival keeps its built-in default. */
export const cleanEnabled = (raw: unknown): string => {
  if (raw === undefined || raw === null || raw === "") return "";
  let obj: any;
  try { obj = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { throw new Error("Festival switches are not valid"); }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Festival switches are not valid");
  const out: Record<string, boolean> = {};
  for (const [id, v] of Object.entries(obj)) {
    if (!(THEME_SEASONS as readonly string[]).includes(id)) continue;
    if (typeof v !== "boolean") throw new Error(`The ${id} switch must be on or off`);
    out[id] = v;
  }
  return Object.keys(out).length ? JSON.stringify(out) : "";
};
