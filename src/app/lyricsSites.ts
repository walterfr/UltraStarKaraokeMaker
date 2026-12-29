// Lyrics sites with a strong catalogue in one language. The button only opens
// a search in the browser; the user copies the lyrics. Adding a language is
// one line here.
export interface LyricsSite {
  name: string;
  domain: string;
}

const LYRICS_SITES = new Map<string, LyricsSite>([
  ["pl", { name: "Tekstowo", domain: "tekstowo.pl" }],
  ["pt", { name: "Letras", domain: "letras.mus.br" }],
]);

export function lyricsSiteFor(language: string): LyricsSite | null {
  return LYRICS_SITES.get(language) ?? null;
}
