import { fetch as httpFetch } from "@tauri-apps/plugin-http";

// GET JSON no LRCLIB pelo plugin http do Tauri (sem CORS). O plugin da v2 segue
// a API `fetch` padrão; este helper devolve o mesmo formato {ok,status,data}
// do `http.fetch` da v1, para a lógica de escolha de registro não mudar.
// Inclui retentativas automáticas com backoff curto para absorver os HTTP 503/502/504
// intermitentes comuns na API pública do LRCLIB sem exigir novo clique do usuário.
const LRCLIB_RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const LRCLIB_RETRY_DELAYS_MS = [600, 1400, 2800];

export async function lrclibGet<T>(
  path: "get" | "search",
  query: Record<string, string>
): Promise<{ ok: boolean; status: number; data: T }> {
  const url = `https://lrclib.net/api/${path}?${new URLSearchParams(query)}`;
  let lastStatus = 503;

  for (let attempt = 0; attempt <= LRCLIB_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, LRCLIB_RETRY_DELAYS_MS[attempt - 1]));
    }
    try {
      const resp = await httpFetch(url, {
        method: "GET",
        // o LRCLIB pede que clientes se identifiquem
        headers: {
          "Lrclib-Client": "USKMaker/2.3.0 (https://github.com/walterfr/UltraStarKaraokeMaker)",
          "User-Agent": "USKMaker/2.3.0 (https://github.com/walterfr/UltraStarKaraokeMaker)",
        },
        signal: AbortSignal.timeout(12_000),
      });
      lastStatus = resp.status;
      if (resp.ok) {
        return { ok: true, status: resp.status, data: (await resp.json()) as T };
      }
      if (!LRCLIB_RETRY_STATUSES.has(resp.status)) {
        return { ok: false, status: resp.status, data: undefined as T };
      }
    } catch (err) {
      if (attempt === LRCLIB_RETRY_DELAYS_MS.length) {
        throw err;
      }
    }
  }

  return { ok: false, status: lastStatus, data: undefined as T };
}

/// Resposta do LRCLIB (https://lrclib.net/docs) - API aberta, sem chave.
export interface LrclibTrack {
  plainLyrics: string | null;
  syncedLyrics: string | null;
  instrumental?: boolean;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
}

/// Diferença máxima de duração, em segundos, para aceitar os TEMPOS de um
/// registro do LRCLIB como sendo desta gravação.
///
/// Abaixo disto é a mesma música com ripagem/codificação levemente diferente,
/// e os tempos servem. Acima, é outra montagem - versão extendida, ao vivo,
/// edit de rádio com um verso a menos - cujos tempos não estão "um pouco
/// errados", estão errados de um jeito que atrapalha. Nesse caso o pipeline
/// fica só com o texto puro, que é o comportamento de antes.
export const MAX_DURATION_DIFF_S = 15;

// Espelha lrc_duration_mismatch (python-sidecar/pipeline/align.py). Os dois
// números têm de andar juntos: se divergirem, a UI escolhe um .lrc que o
// sidecar depois joga fora - exatamente o que queremos parar de fazer.
export const LRC_HARD_MARGIN_S = 5;
export const LRC_MIN_COVERAGE = 0.5;

/**
 * Último instante REALMENTE cantado num .lrc: o maior timestamp que ainda
 * tem texto depois dele. Linhas só com timestamp (marcadores de fim ou de
 * trecho instrumental) não contam - é a mesma regra do parse_lrc do sidecar.
 *
 * POR QUE ISTO EXISTE, e não basta olhar o campo `duration` do registro:
 * o LRCLIB é colaborativo e esse campo PODE ESTAR ERRADO. Caso real
 * (2026-09-06, "Peter Murphy - Cuts You Up"): o registro 19409675 declara
 * 254,8 s - batendo com a gravação - e carrega uma letra que vai até 5:12.
 * Escolhendo pelo campo, pegávamos justamente esse; o sidecar então
 * descartava a letra e a música saía com 17 linhas espremidas em 8 segundos.
 * Os tempos DENTRO do arquivo não mentem; o metadado ao lado dele, sim.
 */
export function lrcLastSungSecond(lrc: string): number | null {
  let last: number | null = null;
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const tail = stamps[stamps.length - 1];
    const after = raw.slice((tail.index ?? 0) + tail[0].length).replace(/<[^>]*>/g, '').trim();
    if (!after) continue;
    for (const m of stamps) {
      const secs =
        parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (m[3] ? parseFloat("0." + m[3]) : 0);
      if (last === null || secs > last) last = secs;
    }
  }
  return last;
}

/** O .lrc pode ser desta gravação? Mesma regra do sidecar, aplicada ANTES. */
export function lrcFitsAudio(lrc: string, audioSeconds: number | null): boolean {
  if (!audioSeconds || audioSeconds <= 0) return true; // sem duração não dá para julgar
  const last = lrcLastSungSecond(lrc);
  if (last === null) return false;
  if (last > audioSeconds + LRC_HARD_MARGIN_S) return false;
  return last / audioSeconds >= LRC_MIN_COVERAGE;
}

export function fmtMMSS(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/// Converte um .lrc em letra "plana" (uma linha por frase, sem timestamps) -
/// usado quando o LRCLIB só devolve a versão sincronizada.
export function lrcToPlain(lrc: string): string {
  return lrc
    .split("\n")
    .map((l) => l.replace(/\[[^\]]*\]/g, "").replace(/<[^>]*>/g, "").trim())
    .filter(Boolean)
    .join("\n");
}
