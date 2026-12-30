// "Text encoding": data of the window and the marking of differences.
export const ENCODINGS = ["CP1250", "ISO-8859-2", "CP852", "CP1252", "CP1251", "UTF-8", "UTF-16 LE", "UTF-16 BE"];
/** Header fields the game does not use; "" = every field without a value. */
export const USELESS = ["ENCODING", "RESOLUTION", "", "ALBUM", "SOURCE", "YOUTUBE", "LENGTH", "FIXER"];

export interface EncodingRow {
  file: string;
  status: "convert" | "uncertain" | "unreadable";
  artist: string;
  title: string;
  encoding: string;
  now: string;
  then: string;
  fields: string[];
  bom: boolean;
  wrongTag: string;
  md5: string;
}
export interface CheckResult { checked: number; unreadable: number; files: EncodingRow[] }
export interface DoneResult { done: number; changed: number; failed: number; log: string; backup: string | null }
export interface BackupEntry { dir: string; name: string; count: number; full: boolean }
export interface RestoreRow {
  id: number;
  file: string;
  artist: string;
  title: string;
  state: "ready" | "tool" | "changed" | "missing" | "original" | "noFolder" | "damaged";
  selected: boolean;
  current: string;
  from: string;
  fields: string;
  what: ("encoding" | "fields" | "text")[];
}
export const canRestore = (r: RestoreRow) => ["ready", "tool", "changed", "missing"].includes(r.state);

export interface Piece { text: string; differs: boolean }

/** Both texts cut into words; `differs` where the two are not the same. */
export function compareWords(now: string, then: string): { now: Piece[]; then: Piece[] } {
  const a = now.split(/(\s+)/);
  const b = then.split(/(\s+)/);
  const pieces = (own: string[], other: string[]) => {
    const out: Piece[] = [];
    own.forEach((text, i) => {
      if (!text) return;
      const differs = own.length === other.length && text !== other[i];
      const last = out[out.length - 1];
      if (last && last.differs === differs) last.text += text;
      else out.push({ text, differs });
    });
    return out;
  };
  return { now: pieces(a, b), then: pieces(b, a) };
}

/** "2026-12-27_19-05-10" → "2026-12-27 19:05". */
export function backupTime(name: string): string {
  const m = name.match(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})/);
  return m ? `${m[1]} ${m[2]}:${m[3]}` : name;
}
