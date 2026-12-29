// Loose matching of LRCLIB records, for when the exact artist/title query finds
// nothing: "Nareszcie (Męskie Granie 2026)" is listed as plain "Nareszcie", and
// the credited artists are often written in another order. No Tauri here, so
// the tests can import it.
export interface TrackLike {
  plainLyrics: string | null;
  syncedLyrics: string | null;
  trackName?: string;
  artistName?: string;
  duration?: number;
}

/// "song": same title and a shared artist. "title": same title, other artist
/// (a cover has the same words, but its timings are from another recording).
export type MatchLevel = "song" | "title";

export interface LyricsCandidate<T extends TrackLike = TrackLike> {
  track: T;
  level: MatchLevel;
}

export function norm(s: string | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/// Title without the additions YouTube puts in it.
export function cleanTitle(title: string): string {
  const cleaned = title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s[|].*$/, " ")
    .replace(/\s(?:feat|ft|prod)\b\.?.*$/i, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || title.trim();
}

/// Every credited name, including the ones in the title's brackets.
export function artistNames(artist: string | undefined, title: string | undefined): string[] {
  const inBrackets = [...(title ?? "").matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1]);
  return [artist ?? "", ...inBrackets]
    .flatMap((s) => s.split(/[,;&/+]|\s(?:x|i|and|vs|oraz)\s|\b(?:feat|ft|prod)\b\.?/i))
    .map((s) => norm(s).replace(/\b(?:19|20)\d\d\b/g, "").trim())
    .filter((s) => s.length >= 3 && !/^(live|remix|official.*|remaster.*)$/.test(s));
}

const within = (a: string, b: string) => ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);

export function matchLevel(track: TrackLike, artist: string, title: string): MatchLevel | null {
  if (norm(cleanTitle(track.trackName ?? "")) !== norm(cleanTitle(title))) return null;
  const wanted = artistNames(artist, title);
  const found = artistNames(track.artistName, track.trackName);
  return wanted.some((w) => found.some((f) => within(w, f))) ? "song" : "title";
}

/// Best first: right artist, then timed lyrics, then the closest duration.
export function rankCandidates<T extends TrackLike>(
  tracks: T[], artist: string, title: string, audioSeconds: number | null, limit = 8,
): LyricsCandidate<T>[] {
  const seen = new Set<string>();
  const out: LyricsCandidate<T>[] = [];
  for (const track of tracks) {
    if (!track.plainLyrics?.trim() && !track.syncedLyrics?.trim()) continue;
    const level = matchLevel(track, artist, title);
    const key = `${norm(track.artistName)}|${Math.round(track.duration ?? 0)}|${!!track.syncedLyrics}`;
    if (!level || seen.has(key)) continue;
    seen.add(key);
    out.push({ track, level });
  }
  const gap = (c: LyricsCandidate<T>) =>
    audioSeconds && c.track.duration ? Math.abs(c.track.duration - audioSeconds) : 0;
  const rank = (c: LyricsCandidate<T>) => (c.level === "song" ? 0 : 2) + (c.track.syncedLyrics?.trim() ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || gap(a) - gap(b)).slice(0, limit);
}
