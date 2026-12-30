"""Language tags and section headers in the lyrics (lyric_tags.py)."""
import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import align as A  # noqa: E402
from pipeline.build_song import join_polish_prepositions  # noqa: E402
from pipeline.ctc_align import _word_chars, tokenize_words  # noqa: E402
from pipeline.lyric_tags import LANGUAGE_CODES, TaggedWord, is_header, split_languages, word_language  # noqa: E402
from pipeline.syllabify import split_word_syllables  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "test" / "lyric-tags.json").read_text(encoding="utf-8"))

PLAIN = "Kocham cię tu\nStay with me tonight\nNie odchodź jeszcze, my love\nmam 20 lat and 20 more"
TAGGED = ("[Zwrotka 1]\nKocham cię tu\n\n[EN]\nStay with me tonight\n[Chorus: Ana]\n[PL]\n"
          "Nie odchodź jeszcze, [EN] my love\n[pl] mam 20 lat [en] and 20 more\n")


def load(tmp_path, text, language="pl"):
    f = tmp_path / "l.txt"
    f.write_text(text, encoding="utf-8")
    return A._load_lyrics_words_with_line_ends(f, language), A._lyric_lines_with_start_index(f, language)


@pytest.mark.parametrize("line", CASES["headers"])
def test_headers(line):
    assert is_header(line)


@pytest.mark.parametrize("line", CASES["sung"])
def test_other_brackets_are_sung(line):
    assert not is_header(line)


@pytest.mark.parametrize("case", CASES["lines"], ids=lambda c: c["line"])
def test_split(case):
    pieces, after = split_languages(case["line"], case["from"])
    assert [list(p) for p in pieces] == case["pieces"]
    assert after == case["to"]


def test_codes_are_those_of_the_language_list():
    ts = (ROOT / "src" / "app" / "languages.ts").read_text(encoding="utf-8")
    assert LANGUAGE_CODES == set(re.findall(r'code: "(\w+)"', ts))


def test_the_aligner_gets_the_same_as_without_tags(tmp_path):
    assert load(tmp_path, TAGGED) == load(tmp_path, PLAIN)


def test_words_know_their_language(tmp_path):
    (words, _, _), _ = load(tmp_path, TAGGED)
    langs = [word_language(w, "pl") for w in words]
    assert langs == ["pl"] * 3 + ["en"] * 4 + ["pl"] * 3 + ["en"] * 2 + ["pl"] * 3 + ["en"] * 3


def test_numbers_and_syllables_follow_the_tag():
    assert _word_chars("20", "pl") == "dwadziescia"
    assert _word_chars(TaggedWord("20", "en"), "pl") == "twenty"
    dictionary = {c: i + 1 for i, c in enumerate("abcdefghijklmnopqrstuvwxyz")}
    assert tokenize_words([TaggedWord("20", "en")], dictionary, "pl") == tokenize_words(["twenty"], dictionary, "en")


def test_duet_with_languages(tmp_path):
    text = "P1: Zostań ze mną\nZanim zgasną światła\nP2: [EN] Stay with me\nP1&P2: [PL] Nie odchodź, [EN] my love"
    (words, ends, singers), lines = load(tmp_path, text)
    assert singers == [1] * 6 + [2] * 3 + [3] * 4
    assert [t for t, _ in lines] == ["Zostań ze mną", "Zanim zgasną światła", "Stay with me", "Nie odchodź, my love"]
    assert word_language(words[-1], "pl") == "en" and word_language(words[-3], "pl") == "pl"


def test_lrc_lines_lose_the_marks():
    lrc = "[00:01.00][EN] Stay with me\n[00:03.00][Chorus]\n[00:04.00]Nie [EN]baby\n[00:06.00][PL]\n"
    assert A.parse_lrc(lrc) == [(1.0, "Stay with me"), (4.0, "Nie baby")]


def test_only_polish_words_join_the_preposition():
    def wt(word, t):
        return A.WordTiming(word=word, start=t, end=t + 0.2, score=1.0)
    out = join_polish_prepositions([wt("w", 0.0), wt("domu", 0.25), wt(TaggedWord("w", "en"), 1.0), wt("domu", 1.25)], "pl")
    assert [str(w.word) for w in out] == ["w domu", "w", "domu"]
    out = join_polish_prepositions([wt(TaggedWord("w", "pl"), 0.0), wt(TaggedWord("domu", "pl"), 0.25)], "en")
    assert [str(w.word) for w in out] == ["w domu"] and out[0].word.lang == "pl"


def test_language_survives_a_realignment():
    from pipeline.realign import line_words
    notes = [{"text": "do", "lang": None}, {"text": "mu "}, {"text": "ba", "lang": "en"}, {"text": "by ", "lang": "en"}]
    words = [w for w, _ in line_words(notes, (0, 3))]
    assert words == ["domu", "baby"]
    assert [word_language(w, "pl") for w in words] == ["pl", "en"]
