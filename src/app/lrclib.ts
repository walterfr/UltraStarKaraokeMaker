import { dropBrackets } from "../lyricTags";
import { invoke } from "@tauri-apps/api/core";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";
import { version } from "../../package.json";
import { cleanTitle, rankCandidates, type LyricsCandidate } from "./lyricsMatch";

const CLIENT_ID = `USKMaker/${version} (https://github.com/walterfr/UltraStarKaraokeMaker)`;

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
          "Lrclib-Client": CLIENT_ID,
          "User-Agent": CLIENT_ID,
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
    .map((l) => dropBrackets(l).replace(/<[^>]*>/g, "").trim())
    .filter(Boolean)
    .join("\n");
}

/// Resultado de findLyrics: o registro escolhido e o que a tela precisa para
/// montar a mensagem (ver searchLyrics em App.tsx).
export interface LyricsPick {
  primary: LrclibTrack | undefined;
  synced: string | null;
  plain: string;
  durationPickNote: string | null;
  timingFits: boolean;
  searchFailedStatus: number | null;
  known: number | null;
  candidates: LyricsCandidate<LrclibTrack>[];
}

/// Loose LRCLIB search: free text with and without the artist, matched here.
async function searchCandidates(artist: string, title: string, known: number | null) {
  const name = cleanTitle(title);
  const found = await Promise.all(
    [`${artist.trim()} ${name}`, name].map(async (q) => {
      try {
        const r = await lrclibGet<LrclibTrack[]>("search", { q });
        return r.ok && Array.isArray(r.data) ? r.data : [];
      } catch {
        return [];
      }
    }),
  );
  return rankCandidates(found.flat(), artist, title, known);
}

/// The timings of a candidate, only when they can belong to this recording.
export function candidateTiming(c: LyricsCandidate<LrclibTrack>, known: number | null): string | null {
  const lrc = c.track.syncedLyrics?.trim();
  if (!lrc || c.level !== "song") return null;
  if (known && c.track.duration && Math.abs(c.track.duration - known) > MAX_DURATION_DIFF_S) return null;
  return lrcFitsAudio(lrc, known) ? lrc : null;
}

export function candidatePlain(c: LyricsCandidate<LrclibTrack>): string {
  return c.track.plainLyrics?.trim() || lrcToPlain(c.track.syncedLyrics ?? "");
}

/// Escolhe a letra no LRCLIB (/api/get, depois /api/search) e, sem nada, na
/// NetEase. Extraído de searchLyrics (App.tsx) sem mudar a lógica.
export async function findLyrics(
  artist: string,
  title: string,
  trackAlbum: string,
  trackDuration: number | null,
  lang: string,
): Promise<LyricsPick> {
  const wantedAlbum = trackAlbum.trim().toLowerCase();
  const albumMatches = (r: LrclibTrack): boolean => {
    if (!wantedAlbum) return true;
    const ra = (r.albumName ?? "").trim().toLowerCase();
    return !!ra && (ra === wantedAlbum || ra.includes(wantedAlbum) || wantedAlbum.includes(ra));
  };

  let resp: { ok: boolean; status: number; data: LrclibTrack | undefined };
  try {
    if (wantedAlbum) {
      resp = await lrclibGet<LrclibTrack>("get", {
        artist_name: artist.trim(),
        track_name: title.trim(),
        album_name: trackAlbum.trim(),
      });
      if (!resp.ok && resp.status === 404) {
        resp = await lrclibGet<LrclibTrack>("get", {
          artist_name: artist.trim(),
          track_name: title.trim(),
        });
      }
    } else {
      resp = await lrclibGet<LrclibTrack>("get", {
        artist_name: artist.trim(),
        track_name: title.trim(),
      });
    }
  } catch {
    resp = { ok: false, status: 503, data: undefined };
  }
  // ---------------------------------------------------------------
  // ESCOLHA DO REGISTRO
  //
  // O /api/get devolve UM "melhor palpite". A base é colaborativa e a
  // mesma música costuma ter dezenas de registros (edit de rádio, versão
  // de álbum, extendida), então esse palpite pode ser um SEM sincronia -
  // ou um COM sincronia que é de OUTRA gravação. E se o /api/get falhar
  // (404 por variação de grafia ou 503 no endpoint de busca exata), ainda
  // tentamos o /api/search antes de desistir.
  //
  // BUG DA PRIMEIRA VERSÃO (03/09/2026): a checagem de duração só rodava
  // quando o /api/get não trazia sincronia. Se ele trouxesse, o registro
  // era aceito sem conferir o tamanho - e todo o mecanismo de duração
  // ficava de fora justamente no caminho mais comum. A duração tem que
  // decidir QUAL registro, não só servir de plano B.
  //
  // Regra: sincronia é FILTRO (um registro sem tempos não acrescenta
  // nada - o texto puro é igual em todos); a duração ORDENA entre os
  // sincronizados; e além de MAX_DURATION_DIFF_S não é a mesma gravação,
  // é outra montagem, cujos tempos atrapalham mais do que ajudam.
  // ---------------------------------------------------------------
  const primary = resp.ok ? resp.data : undefined;
  const known = trackDuration && trackDuration > 0 ? trackDuration : null;
  const gapOf = (r: LrclibTrack): number | null =>
    known && r.duration ? Math.abs(r.duration - known) : null;

  let synced: string | null = null;
  let plain = "";
  let durationPickNote: string | null = null;
  // O registro escolhido cabe nesta gravacao? Decide a mensagem no fim.
  let timingFits = true;

  if (primary) {
    const primaryGap = gapOf(primary);
    const primaryUsable =
      !!primary.syncedLyrics?.trim() &&
      albumMatches(primary) &&
      (primaryGap === null || primaryGap <= MAX_DURATION_DIFF_S) &&
      // Campo `duration` batendo NAO basta - ver lrcLastSungSecond.
      lrcFitsAudio(primary.syncedLyrics!.trim(), known);

    if (primaryUsable) {
      synced = primary.syncedLyrics!.trim();
      if (primaryGap !== null) durationPickNote = String(Math.round(primaryGap));
    }
  }

  // Procura quando o palpite não serve: sem sincronia, sincronizado mas
  // de uma gravação com outra duração, ou quando /api/get falhou.
  let searchFailedStatus: number | null = !resp.ok && resp.status !== 404 ? resp.status : null;
  if (!synced) {
    try {
      const alt = await lrclibGet<LrclibTrack[]>("search", {
        artist_name: artist.trim(),
        track_name: title.trim(),
      });
      if (alt.ok && Array.isArray(alt.data)) {
        searchFailedStatus = null;
        const wantedArtist = artist.trim().toLowerCase();
        const wantedTitle = title.trim().toLowerCase();

        let candidates = alt.data.filter((r) => r.syncedLyrics?.trim());
        const exact = candidates.filter(
          (r) =>
            (r.artistName ?? "").toLowerCase() === wantedArtist &&
            (r.trackName ?? "").toLowerCase() === wantedTitle
        );
        if (exact.length) candidates = exact;
        if (wantedAlbum) {
          const byAlbum = candidates.filter(albumMatches);
          if (byAlbum.length) candidates = byAlbum;
        }

        if (known && candidates.length) {
          // PRIMEIRO os que realmente CABEM no audio, medidos pelos
          // tempos de DENTRO do arquivo. Entre eles, o que termina mais
          // perto do fim da musica - e o que cobre a gravacao inteira.
          const fitting = candidates.filter((r) =>
            lrcFitsAudio(r.syncedLyrics!.trim(), known)
          );
          if (fitting.length) {
            const byEnd = fitting
              .map((r) => ({
                r,
                d: Math.abs((lrcLastSungSecond(r.syncedLyrics!.trim()) ?? 0) - known),
              }))
              .sort((a, b) => a.d - b.d);
            synced = byEnd[0].r.syncedLyrics!.trim();
            plain = byEnd[0].r.plainLyrics?.trim() || "";
          } else {
            // Nenhum cabe. Nao somos nos que decidimos jogar fora - o
            // sidecar ainda faz essa checagem, e agora o usuario e
            // avisado ANTES de gerar. Melhor o menos ruim do que nada.
            const scored = candidates
              .map((r) => ({ r, d: Math.abs((r.duration ?? 0) - known) }))
              .sort((a, b) => a.d - b.d);
            if (scored[0].d <= MAX_DURATION_DIFF_S) {
              synced = scored[0].r.syncedLyrics!.trim();
              plain = scored[0].r.plainLyrics?.trim() || "";
              durationPickNote = String(Math.round(scored[0].d));
              timingFits = false;
            }
          }
        } else if (candidates.length) {
          // Sem duração conhecida (o usuário não usou "Buscar dados do
          // vídeo"): melhor um sincronizado qualquer que nenhum.
          synced = candidates[0].syncedLyrics!.trim();
          plain = candidates[0].plainLyrics?.trim() || "";
        }

        if (!plain) {
          const firstPlain = alt.data.find((r) => r.plainLyrics?.trim());
          if (firstPlain?.plainLyrics) {
            plain = firstPlain.plainLyrics.trim();
          }
        }
      } else if (!alt.ok && alt.status !== 404) {
        searchFailedStatus = alt.status;
      }
    } catch {
      // Busca alternativa é bônus: falhar nela nunca pode derrubar a
      // consulta principal, que já tinha dado certo.
    }
  }

  // Texto puro: do registro escolhido, senão do palpite, senão derivado
  // do .lrc. Sempre há letra para o usuário revisar, mesmo sem tempos.
  plain =
    plain ||
    primary?.plainLyrics?.trim() ||
    (synced ? lrcToPlain(synced) : "");

  // Loose search: fills in when the exact query found nothing, and always
  // gives the user other versions to choose from.
  const candidates = await searchCandidates(artist, title, known);
  if (!plain && !synced) {
    const songs = candidates.filter((c) => c.level === "song");
    const best = songs.find((c) => candidateTiming(c, known)) ?? songs[0];
    if (best) {
      synced = candidateTiming(best, known);
      plain = candidatePlain(best);
    }
  }
  if (candidates.length) searchFailedStatus = null;

  // Se o LRCLIB não retornou letra (404, sem sincronia, erro HTTP 502/503 ou timeout),
  // tenta NetEase Cloud Music como fallback:
  if (!plain && !synced) {
    try {
      const ne = await invoke<{
        ok: boolean;
        trackName?: string;
        artistName?: string;
        duration?: number;
        syncedLyrics?: string;
        plainLyrics?: string;
      }>("fetch_netease_lyrics", {
        artist: artist.trim(),
        title: title.trim(),
        lang,
      });
      if (ne && ne.ok && (ne.syncedLyrics || ne.plainLyrics)) {
        synced = ne.syncedLyrics?.trim() || null;
        plain = ne.plainLyrics?.trim() || (synced ? lrcToPlain(synced) : "");
        if (known && ne.duration) {
          const gap = Math.abs(ne.duration - known);
          if (gap <= MAX_DURATION_DIFF_S) {
            durationPickNote = String(Math.round(gap));
          }
        }
      }
    } catch {
      // Falha na NetEase é silenciosa: cai na checagem de erro abaixo
    }
  }

  return { primary, synced, plain, durationPickNote, timingFits, searchFailedStatus, known, candidates };
}
