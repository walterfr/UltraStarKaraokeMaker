# -*- coding: utf-8 -*-
"""Métricas por nota: a nota gerada está certa? (item J3)

Definições reimplementadas de `byzeni/tunestudio`
(training/src/tunestudio_training/metrics.py, MIT, Copyright (c) 2026 Nina
Franke), no estilo do mir_eval:

- casamento um-para-um pelo início, pares mais próximos primeiro, dentro de
  `ONSET_TOL` = 100 ms;
- `note_f1`: início + tom em módulo 12 (classe de altura: o jogo compara
  assim, ver `library_replay.pitch_metrics`); `note_f1_abs`: tom absoluto
  (os dois lados são pitch UltraStar, 0 = C4; a oitava do gold é escolha
  do charter, então este é só informativo);
- `note_f1_off`: `note_f1` + fim a menos de max(100 ms, 20% da nota gold);
- `onset_f1`: só o início, qualquer tom;
- `syllable_f1`: só inícios de sílaba (notas cujo texto não é "~"/vazio):
  sincronia da letra. **Diferença do tunestudio:** aqui entra nota de
  qualquer tipo (o app grava "F" em sílaba sem quadro vozeado, e o gold tem
  rap/freestyle), porque sílaba é letra, não tom;
- quadros de `HOP` = 10 ms com o tom da nota: `frame_f1` = F1 do tempo de
  nota com a classe de altura certa (recall sobre o tempo de nota do gold,
  precisão sobre o nosso, sem contar o nosso tempo embaixo de rap/freestyle
  do gold); `pitch_exact` (`_abs`) = onde os dois têm nota, fração com a
  mesma classe de altura (o mesmo tom).

Notas: tuplas (início s, fim s, pitch UltraStar, texto, tipo), tipo como em
`usdx_parse.NOTE_CHARS` ("normal", "golden", "freestyle", "rap", "rapgolden").
"""
from __future__ import annotations

import numpy as np

HOP = 0.01
ONSET_TOL = 0.1
OFFSET_TOL = 0.1
PITCHED = ("normal", "golden")


def chart_notes(chart) -> list[tuple]:
    """Notas de um `usdx_parse.Chart` em segundos (duetos já achatados)."""
    return [(chart.beat_to_time(n.start_beat), chart.beat_to_time(n.start_beat + n.duration),
             n.pitch, n.text, n.kind) for line in chart.lines for n in line.notes]


def _f1(ref: list, gen: list, pitch: str | None = None, offsets: bool = False) -> float:
    """F1 do casamento um-para-um pelo início; `pitch` = "mod12"/"abs"."""
    if not ref or not gen:
        return 0.0
    pairs = []
    for i, r in enumerate(ref):
        for j, g in enumerate(gen):
            d = abs(g[0] - r[0])
            if d > ONSET_TOL:
                continue
            if pitch == "mod12" and (g[2] - r[2]) % 12:
                continue
            if pitch == "abs" and g[2] != r[2]:
                continue
            if offsets and abs(g[1] - r[1]) > max(OFFSET_TOL, 0.2 * (r[1] - r[0])):
                continue
            pairs.append((d, i, j))
    used_r, used_g = set(), set()
    for _, i, j in sorted(pairs):
        if i not in used_r and j not in used_g:
            used_r.add(i)
            used_g.add(j)
    hits = len(used_r)
    return 2 * hits / (len(ref) + len(gen))


def _frames(notes: list, n: int) -> np.ndarray:
    out = np.full(n, np.nan)
    for s, e, p, *_ in notes:
        out[max(int(s / HOP), 0):max(int(e / HOP), 0)] = p
    return out


def note_scores(hyp: list[tuple], gold: list[tuple]) -> dict:
    hp = [n for n in hyp if n[4] in PITCHED]
    gp = [n for n in gold if n[4] in PITCHED]
    syl = lambda ns: [n for n in ns if n[3].strip() not in ("~", "")]  # noqa: E731
    out = {"n_hyp": len(hp), "n_gold": len(gp),
           "syllable_f1": _f1(syl(gold), syl(hyp)),
           "onset_f1": _f1(gp, hp),
           "note_f1": _f1(gp, hp, "mod12"),
           "note_f1_abs": _f1(gp, hp, "abs"),
           "note_f1_off": _f1(gp, hp, "mod12", offsets=True)}
    if not gp:  # gold só de rap/freestyle: não há tom para julgar
        return {**{k: None for k in ("onset_f1", "note_f1", "note_f1_abs", "note_f1_off", "frame_f1",
                                     "pitch_exact", "pitch_exact_abs")},
                **{k: (round(v, 3) if isinstance(v, float) else v) for k, v in out.items()
                   if k in ("n_hyp", "n_gold", "syllable_f1")}}
    n = int(max((e for _, e, *_ in hyp + gold), default=0.0) / HOP) + 2
    r, g = _frames(gp, n), _frames(hp, n)
    unpitched = ~np.isnan(_frames([x for x in gold if x[4] not in PITCHED], n))
    rv, gv = ~np.isnan(r), ~np.isnan(g) & ~unpitched
    both = rv & gv
    diff = g[both] - r[both]
    hits = int(np.sum(diff % 12 == 0))
    p_, r_ = hits / max(gv.sum(), 1), hits / max(rv.sum(), 1)
    out["frame_f1"] = 2 * p_ * r_ / (p_ + r_) if hits else 0.0
    out["pitch_exact"] = hits / both.sum() if both.any() else 0.0
    out["pitch_exact_abs"] = float(np.mean(diff == 0)) if both.any() else 0.0
    return {k: (round(float(v), 3) if isinstance(v, float) else v) for k, v in out.items()}
