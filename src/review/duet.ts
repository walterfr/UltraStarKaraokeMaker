// Dueto na Revisão (issue #46): cantor de cada nota. Mesmo contrato do writer
// (rust-core/src/ultrastar_writer.rs): 0 solo, 1 P1, 2 P2, 3 ambos. Em dueto o
// writer só grava notas 1/3 no bloco P1 e 2/3 no P2, então uma nota 0 (nota
// nova, pacote antigo) sumiria do .txt; aqui ela herda o cantor da anterior.

export const SINGER_COLORS: Record<number, string> = {
  1: "#22d3ee", // P1: ciano
  2: "#ff4fa3", // P2: rosa/magenta
  3: "#a3e635", // Ambos: verde-limão
};
export const SINGER_STRIP_HEIGHT = 4;

interface HasSinger {
  singer?: number | null;
}

// Cantor válido (1, 2 ou 3) da nota i: o dela, senão o da nota anterior mais
// próxima que tenha um, senão P1.
export function effectiveSinger(notes: HasSinger[], i: number): number {
  for (let j = i; j >= 0; j--) {
    const s = notes[j]?.singer;
    if (s === 1 || s === 2 || s === 3) return s;
  }
  return 1;
}

// Encurta o fim de cada nota que invade a seguinte do MESMO cantor. Em dueto
// P1 e P2 podem cantar juntos; "ambos" conta nos dois (issue #52, mesma regra
// do find_overlaps no rust-core). Espera as notas em ordem de início.
export function fixOverlaps(
  notes: (HasSinger & { start_beat: number; duration_beats: number })[],
  duet: boolean,
): void {
  for (const track of duet ? [1, 2] : [0]) {
    const own = notes.filter((_, i) => {
      const s = duet ? effectiveSinger(notes, i) : 0;
      return s === track || s === 3;
    });
    for (let i = 0; i < own.length - 1; i++) {
      const room = own[i + 1].start_beat - own[i].start_beat;
      if (own[i].duration_beats > room) own[i].duration_beats = Math.max(1, room);
    }
  }
}

// Antes de salvar em dueto: toda nota sem cantor recebe o efetivo.
export function fillDuetSingers(notes: HasSinger[]): void {
  for (let i = 0; i < notes.length; i++) notes[i].singer = effectiveSinger(notes, i);
}

// Harmonia copiada de um cantor para o outro não leva a quebra de frase, e todas
// as harmonias do P2 viravam uma linha só (issue #55). Quebra a linha de um
// cantor onde ele está calado durante toda a troca de linha do outro. Medido em
// 19 duetos humanos: em 284 dos 290 casos assim a quebra já existia.
// ponytail: quebra desmarcada à mão num ponto desses volta ao salvar; guardar a
// recusa na nota se alguém precisar.
export function fillDuetBreaks(song: {
  notes: (HasSinger & { start_beat: number; duration_beats: number })[];
  phrase_breaks_after_index: number[];
}): void {
  const { notes } = song;
  const breaks = new Set(song.phrase_breaks_after_index);
  const end = (i: number) => notes[i].start_beat + notes[i].duration_beats;
  const singers = notes.map((_, i) => effectiveSinger(notes, i));
  const [p1, p2] = [1, 2].map((t) => notes.map((_, i) => i).filter((i) => singers[i] === t || singers[i] === 3));
  const added: number[] = [];
  for (const [own, other] of [[p1, p2], [p2, p1]]) {
    const turns = other.slice(0, -1).flatMap((i, k) => (breaks.has(i) ? [[end(i), notes[other[k + 1]].start_beat]] : []));
    for (let k = 0; k < own.length - 1; k++) {
      const [a, b] = [own[k], own[k + 1]];
      if (!breaks.has(a) && turns.some(([from, to]) => end(a) <= from && notes[b].start_beat >= to)) added.push(a);
    }
  }
  if (added.length > 0) song.phrase_breaks_after_index = [...new Set([...breaks, ...added])].sort((x, y) => x - y);
}
