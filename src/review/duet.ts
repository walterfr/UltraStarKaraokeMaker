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

// Antes de salvar em dueto: toda nota sem cantor recebe o efetivo.
export function fillDuetSingers(notes: HasSinger[]): void {
  for (let i = 0; i < notes.length; i++) notes[i].singer = effectiveSinger(notes, i);
}
