// Volumes da Revisão (0-100), lembrados entre sessões. localStorage pode
// faltar ou falhar (WebView restrito): aí vale o padrão.
export const KEYS_VOLUME_KEY = "uskmaker-review-keys-volume";
// conexão automática do teclado MIDI (Windows): ligada até o usuário desligar no botão
const MIDI_AUTO_KEY = "uskmaker-review-midi-auto";
export function readMidiAuto(): boolean {
  try {
    return localStorage.getItem(MIDI_AUTO_KEY) !== "0";
  } catch {
    return true;
  }
}
export function storeMidiAuto(on: boolean): void {
  try {
    localStorage.setItem(MIDI_AUTO_KEY, on ? "1" : "0");
  } catch {
    /* sem armazenamento: só não lembra */
  }
}
export const CLICK_VOLUME_KEY = "uskmaker-review-click-volume";
export function readStoredVolume(key: string, fallback: number): number {
  return readStoredNumber(key, fallback, 0, 100);
}
// Sing-along: dificuldade (0 Fácil, 1 Médio, 2 Difícil) e atraso do microfone (ms).
// Gravados com storeVolume (só escreve o número).
export const MIC_DIFFICULTY_KEY = "uskmaker-review-mic-difficulty";
export const MIC_LATENCY_KEY = "uskmaker-review-mic-latency-ms";
export function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const v = Number(localStorage.getItem(key));
    return localStorage.getItem(key) !== null && isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  } catch {
    return fallback;
  }
}
export function storeVolume(key: string, v: number): void {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* sem armazenamento: só não lembra */
  }
}
// Cópia antes de salvar: ligada até o usuário desligar na janela das cópias.
const BACKUP_KEY = "uskmaker-review-backup";
export function readBackupOn(): boolean {
  return readStoredNumber(BACKUP_KEY, 1, 0, 1) === 1;
}
export function storeBackupOn(on: boolean): void {
  storeVolume(BACKUP_KEY, on ? 1 : 0);
}
