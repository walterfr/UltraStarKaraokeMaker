# -*- coding: utf-8 -*-
"""Divisão silábica pelo pyphen (`split_word_syllables` com `TABLE_LANGS`
vazio) × tunestudio (tabelas MIT aprendidas do USDB,
`pipeline/syllable_tables.py`) × `novo` (o que o app faz) contra os charts
humanos da biblioteca gold. Desde a troca, o `pyphen` do inglês não tem mais
as exceções `_EN_SPLITS`/"-in'" (antes: 0,425 nas palavras `fora`). Só CPU. Imprime só contagens e frações (nada de letra).

Palavra = notas entre espaços (por linha); sílabas = texto das notas sem `~`
(nota só de `~` é continuação e sai); idioma pelo `#LANGUAGE` (um só idioma).
Métrica: fração de palavras com os mesmos cortes do chart (posições nas
letras, sem caixa nem pontuação), só nas de 2+ sílabas no chart; e, à parte,
fração das de 1 sílaba que ficam inteiras (não parte demais).

`fora` = palavras que não estão na tabela de palavras do tunestudio daquele
idioma. As tabelas vieram de charts do USDB, provavelmente os mesmos da gold:
o número de `todas` com a tabela está inflado (vazamento); `fora` e o
`ts-sem-tabela` (só regras + padrões, que também foram aprendidos do USDB,
mas generalizam) são a estimativa honesta.

    python python-sidecar/eval/syllable_sweep.py --lib "K:\\Ultrastar Songs"
"""
from __future__ import annotations

import argparse
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from eval.usdx_parse import read_file  # noqa: E402
from pipeline import syllable_tables as st  # noqa: E402
from pipeline import syllabify as sy  # noqa: E402
from pipeline.syllabify import split_word_syllables  # noqa: E402


NEW = sy.TABLE_LANGS


def _with_langs(langs, w, code):
    saved, sy.TABLE_LANGS = sy.TABLE_LANGS, langs
    try:
        return split_word_syllables(w, code)
    finally:
        sy.TABLE_LANGS = saved

NAME_TO_CODE = {}
for code, name in st.LANG_NAMES.items():
    NAME_TO_CODE.setdefault(name, code)


def chart_words(chart):
    """Lista de palavras, cada uma = lista de sílabas do chart."""
    for line in chart.lines:
        cur: list[str] = []
        for note in line.notes:
            if note.kind == "freestyle":
                continue
            t = note.text
            if t.startswith(" ") and cur:
                yield cur
                cur = []
            core = t.strip().replace("~", "")
            if core:
                cur.append(core)
            if t.endswith(" ") and cur:
                yield cur
                cur = []
        if cur:
            yield cur


def cuts(syllables):
    out, n = set(), 0
    for s in syllables[:-1]:
        n += sum(c.isalnum() for c in s)
        out.add(n)
    total = n + sum(c.isalnum() for c in syllables[-1]) if syllables else 0
    return frozenset(c for c in out if 0 < c < total)


METHODS = {
    "pyphen": lambda w, code, lang: _with_langs(frozenset(), w, code),
    "novo": lambda w, code, lang: _with_langs(NEW, w, code),
    "ts": lambda w, code, lang: st.syllabify(w, lang),
    "ts-sem-tabela": lambda w, code, lang: st.syllabify(w, lang, use_table=False),
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lib", type=Path, default=Path(r"K:\Ultrastar Songs"))
    ap.add_argument("--min-words", type=int, default=200, help="idioma com menos palavras 2+ não é listado")
    args = ap.parse_args()

    # stats[lang][subset][method] = [acertos, total]; one[lang][method] = [inteiras, total]
    stats = defaultdict(lambda: defaultdict(lambda: defaultdict(lambda: [0, 0])))
    one = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    charts = defaultdict(int)
    for path in sorted(args.lib.rglob("*.txt")):
        try:
            chart = read_file(str(path))
        except Exception:
            continue
        lang = st.LANG_NAMES.get(NAME_TO_CODE.get(re.sub(r"\s*\(.*\)$", "", (chart.language or "").strip().lower()), ""), "")
        if not lang:
            continue
        code = NAME_TO_CODE[lang]
        charts[lang] += 1
        table = st._table(lang)
        for syls in chart_words(chart):
            word = "".join(syls)
            # nota com espaço dentro = sinalefa ("que a" numa nota só): não é
            # uma palavra que o pipeline veria inteira, fica de fora
            if not any(c.isalnum() for c in word) or any(c.isspace() for c in word):
                continue
            gold = cuts(syls)
            if len(gold) == 0:
                for m, f in METHODS.items():
                    one[lang][m][0] += not cuts(f(word, code, lang))
                    one[lang][m][1] += 1
                continue
            subsets = ["todas"] + (["fora"] if st.normalize(word) not in table else [])
            for m, f in METHODS.items():
                ok = cuts(f(word, code, lang)) == gold
                for sub in subsets:
                    stats[lang][sub][m][0] += ok
                    stats[lang][sub][m][1] += 1

    def frac(v):
        return f"{v[0] / v[1]:.3f}" if v[1] else "  -  "

    print(f"{'idioma':<11} {'charts':>6} {'subconj':<6} {'n 2+':>7} " + " ".join(f"{m:>13}" for m in METHODS)
          + f" | {'n 1 síl':>7} " + " ".join(f"{m:>13}" for m in METHODS))
    for lang in sorted(stats, key=lambda k: -stats[k]["todas"]["pyphen"][1]):
        if stats[lang]["todas"]["pyphen"][1] < args.min_words:
            continue
        for sub in ("todas", "fora"):
            s = stats[lang][sub]
            tail = (f" | {one[lang]['pyphen'][1]:>7} " + " ".join(f"{frac(one[lang][m]):>13}" for m in METHODS)
                    if sub == "todas" else "")
            print(f"{lang:<11} {charts[lang] if sub == 'todas' else '':>6} {sub:<6} {s['pyphen'][1]:>7} "
                  + " ".join(f"{frac(s[m]):>13}" for m in METHODS) + tail)


if __name__ == "__main__":
    main()
