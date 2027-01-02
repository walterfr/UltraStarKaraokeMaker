// "2026-12-26_21-49_2" -> "26.12.2026, 21:49 (2)" (en: "2026-12-26, 21:49 (2)");
// null for a copy without a date.
export function backupLabel(id: string, lang: string): string | null {
  const m = id.match(/^(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)(?:_(\d+))?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, n] = m;
  const date = lang === "pl" ? `${d}.${mo}.${y}` : lang === "pt" || lang === "es" ? `${d}/${mo}/${y}` : `${y}-${mo}-${d}`;
  return `${date}, ${h}:${mi}${n ? ` (${n})` : ""}`;
}
