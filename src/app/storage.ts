import type { PipelineResult, QueueItem, QueueStatus, SourceMode } from "./types";

// Persistência leve da tela principal (localStorage): preferências e fila.
export const SETTINGS_KEY = "uskmaker-settings";
export const WINDOW_KEY = "uskmaker-window";

export interface PersistedSettings {
  sourceMode: SourceMode;
  language: string;
  outDir: string;
  withVideo: boolean;
  bgVideo: boolean;
  cleanWork: boolean;
  cleanExtras: boolean;
  withStems: boolean;
  keepOriginal: boolean;
  duet: boolean;
  backtrack: boolean;
  keepHarmonies: boolean;
  yargExport: boolean;
  mp4Export: boolean;
  midiExport: boolean;
  whisperModel: string;
  // Navegador de onde o yt-dlp lê os cookies do YouTube ("" = desligado).
  ytCookiesBrowser: string;
  romanize: boolean;
  strictLrc?: boolean;
  // C7 é padrão com GPU desde 03/12. Chave nova (a antiga guardava o `false` do
  // padrão velho); ausente = automático: ligado só se o torch vê a GPU.
  verifyAlignmentOn?: boolean;
  audioFormat: "ogg" | "mp3";
  maxVideoResolution: number;
}

// UltraStar Deluxe program used by "Test in UltraStar" ("" = not known yet).
const GAME_KEY = "uskmaker-ultrastar";

export function loadGame(): string {
  try {
    return localStorage.getItem(GAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveGame(exe: string) {
  try {
    localStorage.setItem(GAME_KEY, exe);
  } catch {
    // not remembered: it is looked for again next time
  }
}

export const QUEUE_KEY = "uskmaker-queue";

export function loadSettings(): Partial<PersistedSettings> {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function parseQueueItems(raw: unknown): QueueItem[] {
  if (!Array.isArray(raw)) return [];
  const validStatuses = new Set<QueueStatus>(["pending", "running", "done", "error", "cancelled", "skipped"]);
  const out: QueueItem[] = [];
  let seq = 1;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.artist !== "string" || typeof rec.title !== "string") continue;
    if (!rec.input || typeof rec.input !== "object") continue;
    const rawStatus =
      typeof rec.status === "string" && validStatuses.has(rec.status as QueueStatus)
        ? (rec.status as QueueStatus)
        : "pending";
    // Se o app fechou no meio de uma música ("running"), volta para "pending" para retomar depois.
    const status: QueueStatus = rawStatus === "running" ? "pending" : rawStatus;
    const id = typeof rec.id === "number" && Number.isFinite(rec.id) ? rec.id : seq++;
    out.push({
      id,
      artist: rec.artist,
      title: rec.title,
      input: rec.input as Record<string, unknown>,
      status,
      result: rec.result && typeof rec.result === "object" ? (rec.result as PipelineResult) : undefined,
      error: typeof rec.error === "string" ? rec.error : undefined,
      cleaned: typeof rec.cleaned === "boolean" ? rec.cleaned : undefined,
    });
  }
  return out;
}

export function loadSavedQueue(): QueueItem[] {
  try {
    return parseQueueItems(JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]"));
  } catch {
    return [];
  }
}
