# -*- coding: utf-8 -*-
"""
Testes de split_word_syllables (syllabify.py) - sem GPU/modelo, só a lógica
de hifenização + tratamento de pontuação.

Rodar:  python -m pytest tests/ -v   (ou python tests/test_syllabify_logic.py)
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline.syllabify import split_word_syllables


def test_punctuation_only_token_yields_no_syllables():
    # um "'" isolado por espaço na letra não tem conteúdo cantável
    assert split_word_syllables("'") == []
    assert split_word_syllables("...") == []


def test_internal_punctuation_stays_unsplit():
    # contração com apóstrofo NO MEIO: a hifenização pt_BR não sabe lidar
    # com isso e isolaria o "'" como se fosse sílaba própria - mantemos a
    # palavra inteira como uma sílaba só em vez de arriscar isso.
    assert split_word_syllables("It's") == ["It's"]
    assert split_word_syllables("d'água") == ["d'água"]


def test_normal_word_still_hyphenates():
    syllables = split_word_syllables("coração")
    assert len(syllables) >= 3
    assert "".join(syllables) == "coração"


def test_edge_punctuation_still_preserved_on_real_syllables():
    syllables = split_word_syllables("saudade,")
    assert syllables[-1].endswith(",")
    assert "".join(syllables) == "saudade,"


def test_empty_word_yields_empty_list():
    assert split_word_syllables("") == []


if __name__ == "__main__":
    import inspect
    failed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and inspect.isfunction(fn):
            try:
                fn()
                print(f"  ok: {name}")
            except AssertionError as e:
                failed += 1
                print(f"FALHOU: {name}: {e}")
    print("FALHAS:", failed)
    sys.exit(1 if failed else 0)


def test_english_uses_learned_split():
    # pt_BR partia "lo-ve"; a divisão aprendida dos charts (tunestudio) não, e
    # canta "different" em 2 sílabas como os charters (eval/syllable_sweep.py)
    assert split_word_syllables("love", "en") == ["love"]
    assert split_word_syllables("different", "en") == ["diffe", "rent"]


def test_english_sung_contractions_keep_punctuation():
    assert split_word_syllables("Gonna,", "en") == ["Gon", "na,"]


def test_swedish_uses_swedish_hyphenation():
    assert split_word_syllables("kärleken", "sv") == ["kär", "le", "ken"]


def test_unknown_language_keeps_pt_br():
    assert split_word_syllables("coração", "xx") == split_word_syllables("coração")


def test_english_two_syllable_words_missed_by_tex_hyphenation():
    assert split_word_syllables("around?", "en") == ["a", "round?"]
    assert split_word_syllables("Over", "en") == ["O", "ver"]
    assert split_word_syllables("clover", "en") == ["clo", "ver"]
    assert split_word_syllables("tonight", "en") == ["to", "night"]


def test_english_colloquial_g_drop_in_words_split_cleanly():
    # "Look-in'" (regra antiga) acertava 850/3109 dessas palavras nos charts;
    # a divisão aprendida ("Loo-kin'") acerta 2667/3109
    assert split_word_syllables("Lookin'", "en") == ["Loo", "kin'"]
    assert split_word_syllables("wonderin'", "en") == ["won", "de", "rin'"]


def test_learned_split_languages_keep_punctuation_and_letters():
    assert split_word_syllables("coração,", "pt") == ["co", "ra", "ção,"]
    assert split_word_syllables("impossível...", "pt") == ["im", "pos", "sí", "vel..."]
    for word, lang in [("¿mañana?", "es"), ("l'amore", "it"), ("Schmetterling!", "de")]:
        syls = split_word_syllables(word, lang)
        assert "".join(syls) == word and len(syls) >= 2


def test_unmeasured_language_stays_on_pyphen():
    from pipeline import syllabify
    assert "sv" not in syllabify.TABLE_LANGS


def test_polish_uses_its_own_dictionary():
    assert split_word_syllables("śpiewamy", "pl") == ["śpie", "wa", "my"]
    assert split_word_syllables("Dzisiaj,", "pl") == ["Dzi", "siaj,"]
    assert split_word_syllables("oczy", "pl") == ["o", "czy"]


def test_japanese_kana_splits_into_moras():
    assert split_word_syllables("どこまでも", "ja") == ["ど", "こ", "ま", "で", "も"]
    assert split_word_syllables("乗って", "ja") == ["乗っ", "て"]
    assert split_word_syllables("しょうゆ", "ja") == ["しょ", "う", "ゆ"]
    assert split_word_syllables("ラーメン", "ja") == ["ラー", "メ", "ン"]


def test_cjk_kanji_and_punctuation_preservation():
    assert split_word_syllables("「今夜」", "ja") == ["「今", "夜」"]
    assert split_word_syllables("世界、", "ja") == ["世", "界、"]
    assert split_word_syllables("你好", "zh") == ["你", "好"]

