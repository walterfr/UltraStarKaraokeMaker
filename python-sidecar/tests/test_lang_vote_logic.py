# -*- coding: utf-8 -*-
"""
Idioma por votação (D3): recorte das janelas com voz e soma das probabilidades.
Sinais sintéticos, sem GPU.
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.align import voiced_windows, vote_language  # noqa: E402

SR = 16000


def _tone(seconds):
    t = np.arange(int(seconds * SR)) / SR
    return (0.3 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)


def test_silencio_sai_e_menos_de_5s_de_voz_da_vazio():
    # 4 s de voz no meio de 60 s de silêncio: abaixo do mínimo de canto.
    audio = np.concatenate([np.zeros(28 * SR, np.float32), _tone(4), np.zeros(28 * SR, np.float32)])
    assert voiced_windows(audio, SR) == []
    assert voiced_windows(np.zeros(60 * SR, np.float32), SR) == []


def test_janelas_so_com_voz_e_sobra_curta_descartada():
    # 62 s de voz espalhados em silêncio: 2 janelas de 30 s; a sobra de 2 s cai.
    parts = []
    for _ in range(31):
        parts += [_tone(2), np.zeros(3 * SR, np.float32)]
    w = voiced_windows(np.concatenate(parts), SR, max_windows=None)
    assert [len(c) for c in w] == [30 * SR, 30 * SR]


def test_limite_de_janelas_pega_espalhadas():
    audio = np.concatenate([_tone(30) * (i + 1) / 10 for i in range(9)])
    w = voiced_windows(audio, SR, max_windows=3)
    # 1ª, do meio e última (amplitude identifica a janela)
    assert [round(float(np.abs(c).max()), 2) for c in w] == [0.03, 0.15, 0.27]


def test_voto_soma_probabilidades():
    # Intro em inglês com confiança alta não vence duas janelas em português.
    probs = [{"en": 0.9, "pt": 0.1}, {"pt": 0.7, "en": 0.3}, {"pt": 0.8, "es": 0.2}]
    lang, p = vote_language(probs)
    assert lang == "pt" and abs(p - 1.6 / 3) < 1e-9
    assert vote_language([]) is None
