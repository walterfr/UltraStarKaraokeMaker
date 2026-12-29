import type { USNote } from "./songTypes";
import { effectiveSinger } from "./duet.ts";

// Cor de preenchimento por proveniência do timing - o olho do revisor deve
// ir direto para o laranja ("interpolated" = timestamp estimado, não medido
// no áudio). Golden/freestyle têm prioridade sobre a proveniência (são
// informação de jogo, não de confiança).
export const SOURCE_COLORS: Record<string, string> = {
  anchor: "#3d6fd6", // medido: match exato com a transcrição
  fuzzy: "#2f9e8f", // medido: match aproximado de grafia
  realign: "#7a5cd6", // medido: 2º passe de forced alignment na janela
  lrc: "#c05a9e", // semi-medido: início de linha da letra sincronizada (LRCLIB)
  interpolated: "#d6802f", // ESTIMADO: interpolação entre vizinhas - revisar!
  ctc: "#3d6fd6", // medido: letra inteira alinhada de uma vez (ctc_align.py)
  confirmed: "#3fa34d", // conferida pelo usuário na revisão (tecla K): deixa de ser suspeita
  // "ctc_low" não tem cor própria: é o vermelho de LOW_CONFIDENCE_COLOR (ver
  // isLowConfidenceAnchor) - mesma falha, "medido mas suspeito".
};
export const DEFAULT_NOTE_COLOR = "#3d6fd6";

// Nota MEDIDA (source != interpolated) mas com score fonético baixo - um
// match que existe, mas é suspeito (ex.: casou com o evento acústico
// errado quando vocal de apoio sobrepõe o lead). Cor própria: "nunca medido"
// (laranja, acima) e "medido mas suspeito" (aqui) são falhas diferentes -
// vale a pena o revisor distinguir uma da outra.
export const LOW_CONFIDENCE_COLOR = "#d64f4f";
// Conservador de propósito: o próprio align.py documenta que vogais
// cantadas esticadas/vibrato derrubam o score do whisperx mesmo quando o
// timing está correto (score 0.00-0.35 é normal ali). Um threshold baixo
// mira abaixo do "normal-mas-correto" e ainda assim pega mais casos da
// região corrompida do que teria visibilidade nenhuma.
const LOW_SCORE_ANCHOR_THRESHOLD = 0.15;

export function isLowConfidenceAnchor(n: USNote): boolean {
  if (n.note_type === "F") return false; // já sinalizado por outro caminho (freestyle)
  if (n.source == null || n.source === "interpolated" || n.source === "confirmed") return false; // "interpolated" já tem cor; "confirmed" o usuário conferiu
  // Alinhamento CTC: a confiança é julgada por LINHA no sidecar (ctc_align.
  // LOW_LINE_SCORE) - o score por palavra dele não é o score fonético do
  // whisperx, e o limiar acima marcaria nota boa demais.
  if (n.source === "ctc_low") return true;
  if (n.source === "ctc") return false;
  return typeof n.score === "number" && n.score < LOW_SCORE_ANCHOR_THRESHOLD;
}

// Nota desenhada em vermelho/laranja: timing incerto. É o critério das
// "linhas suspeitas" da toolbar (suspectLines.ts).
export function isSuspectNote(n: USNote): boolean {
  return n.note_type !== "F" && (isLowConfidenceAnchor(n) || n.source === "interpolated");
}

// Salto de pitch isolado que NÃO é múltiplo de oitava (issue #7): o
// extrator de pitch (SwiftF0) às vezes trava com alta confiança na
// harmonia de apoio em vez da voz principal - descoberto medindo contra
// charts de referência (ex.: harmonia uma quinta/7 semitons acima). Nenhum
// sinal barato (variância dentro da nota, cobertura, confiança média)
// discriminou isso de forma confiável pra corrigir automaticamente sem
// gastar GPU em toda música (medido: 3 sinais testados, nenhum funcionou -
// ver issue #7). `snap_octave_outliers` (build_song.py) já corrige saltos
// de OITAVA (12/24 semitons); isto pega o que sobra - mesmo padrão
// (comparar com as DUAS vizinhas imediatas), só que sinalizando pro
// usuário revisar em vez de tentar adivinhar a correção.
const PITCH_JUMP_THRESHOLD = 5; // semitons - o caso real medido é 7 (quinta)
const PITCH_NEIGHBOR_AGREE_THRESHOLD = 3; // vizinhas têm que concordar entre si

// Em dueto as vizinhas são as do MESMO cantor: numa harmonia P1/P2 as notas se
// intercalam no array e a distância entre as vozes parecia salto (issue #55).
function neighbor(notes: USNote[], i: number, step: 1 | -1, duet: boolean): USNote | undefined {
  if (!duet) return notes[i + step];
  const own = effectiveSinger(notes, i);
  for (let j = i + step; j >= 0 && j < notes.length; j += step) {
    const s = effectiveSinger(notes, j);
    if (s === own || s === 3 || own === 3) return notes[j];
  }
  return undefined;
}

export function isPitchOutlier(notes: USNote[], i: number, duet: boolean): boolean {
  const n = notes[i];
  if (n.note_type === "F") return false; // freestyle não tem pitch significativo
  if (n.source === "confirmed") return false; // checked by the user: must leave the doubtful count
  const prev = neighbor(notes, i, -1, duet);
  const next = neighbor(notes, i, 1, duet);
  if (!prev || !next) return false;
  if (prev.note_type === "F" || next.note_type === "F") return false;
  const devPrev = Math.abs(n.pitch - prev.pitch);
  const devNext = Math.abs(n.pitch - next.pitch);
  const neighborsAgree = Math.abs(prev.pitch - next.pitch) <= PITCH_NEIGHBOR_AGREE_THRESHOLD;
  return devPrev >= PITCH_JUMP_THRESHOLD && devNext >= PITCH_JUMP_THRESHOLD && neighborsAgree;
}
