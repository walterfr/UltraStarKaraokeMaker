// Marks in the lyrics that nobody sings - language tags ("[EN]",
// valid until the next one) and section headers alone in a line ("[Chorus]").
// Same rules as python-sidecar/pipeline/lyric_tags.py; test/lyric-tags.json
// is read by the tests of both.
import { LANGUAGES } from "./app/languages.ts";

const CODES = new Set(LANGUAGES.map((l) => l.code));
const TAG = /\[([A-Za-z]{2})\]/g;

const HEADERS = [
  "zwrotka", "refren", "przedrefren", "pre-refren", "mostek", "wstęp", "zakończenie", "przerywnik",
  "solo gitarowe", "solówka",
  "verse", "chorus", "pre-chorus", "prechorus", "post-chorus", "bridge", "intro", "outro", "hook",
  "refrain", "interlude", "break", "breakdown", "guitar solo", "solo", "instrumental", "ending",
  "verso", "estrofe", "refrão", "pré-refrão", "pós-refrão", "ponte", "introdução", "interlúdio",
  "final", "solo de guitarra",
].sort((a, b) => b.length - a.length);
const HEADER = new RegExp(
  `^\\[\\s*(?:${HEADERS.join("|")})(?:\\s+(?:\\d{1,2}|[ivx]{1,4}|[a-d]))?` +
  "(?:\\s*[(]?\\s*[x×]\\s*\\d{1,2}\\s*[)]?)?\\s*(?:[:\\-–—].*)?\\]$", "iu");

export const isHeader = (line: string): boolean => HEADER.test(line.trim());

export interface Piece {
  lang: string | null; // null = the language of the song
  text: string;
}

/** Pieces of a line without its tags, and the language that goes on after it. */
export function splitLanguages(line: string, current: string | null): { pieces: Piece[]; current: string | null } {
  const pieces: Piece[] = [];
  let text = "";
  let pos = 0;
  const add = () => {
    const clean = text.split(/\s+/).filter(Boolean).join(" ");
    if (clean) pieces.push({ lang: current, text: clean });
    text = "";
  };
  for (const m of line.matchAll(TAG)) {
    const code = m[1].toLowerCase();
    const known = CODES.has(code);
    if (!known && m[1] !== m[1].toUpperCase()) continue;
    text += line.slice(pos, m.index);
    pos = m.index + m[0].length;
    if (known && code !== current) {
      add();
      current = code;
    } else {
      text += " ";
    }
  }
  text += line.slice(pos);
  add();
  return { pieces, current };
}

/** The sung lines, each as its pieces; headers and empty lines are left out. */
export function sungLines(lyrics: string): Piece[][] {
  const out: Piece[][] = [];
  let current: string | null = null;
  for (const line of lyrics.split("\n")) {
    if (!line.trim() || isHeader(line)) continue;
    const r = splitLanguages(line, current);
    current = r.current;
    if (r.pieces.length) out.push(r.pieces);
  }
  return out;
}

export const sungText = (lyrics: string): string =>
  sungLines(lyrics).map((l) => l.map((p) => p.text).join(" ")).join("\n");

/** Text per language: "" holds what is in the language of the song. */
export function textByLanguage(lyrics: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const piece of sungLines(lyrics).flat()) {
    const key = piece.lang ?? "";
    out.set(key, `${out.get(key) ?? ""}${piece.text}\n`);
  }
  return out;
}

/** Codes in capitals that are no language of the list ("[XX]", "[GB]"). */
export function unknownTags(lyrics: string): string[] {
  const all = [...lyrics.matchAll(TAG)].map((m) => m[1]);
  return [...new Set(all.filter((c) => c === c.toUpperCase() && !CODES.has(c.toLowerCase())))];
}

/** Brackets removed from an .lrc line, except the language tags. */
export const dropBrackets = (line: string): string =>
  line.replace(/\[[^\]]*\]/g, (tag) => (/^\[[A-Za-z]{2}\]$/.test(tag) && CODES.has(tag.slice(1, 3).toLowerCase()) ? tag : ""));
