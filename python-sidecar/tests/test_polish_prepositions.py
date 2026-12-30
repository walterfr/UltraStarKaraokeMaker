"""Polish "w" and "z" share the first note of the next word."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline.align import WordTiming  # noqa: E402
from pipeline.build_song import join_polish_prepositions  # noqa: E402
from pipeline.syllabify import split_word_syllables  # noqa: E402


def _words(*items):
    return [WordTiming(word=w, start=s, end=e, score=0.9, is_line_end=last, singer=singer)
            for w, s, e, last, singer in items]


def _join(*items, language="pl"):
    return [(w.word, w.start, w.end) for w in join_polish_prepositions(_words(*items), language)]


def test_joined_preposition_is_not_a_syllable():
    assert split_word_syllables("w domu", "pl") == ["w do", "mu"]
    assert split_word_syllables("z tobą,", "pl") == ["z to", "bą,"]


def test_w_and_z_join_the_next_word_only_in_polish():
    items = (("jestem", 0, 1, False, 0), ("w", 1.0, 1.1, False, 0), ("domu", 1.2, 2, True, 0))
    assert _join(*items) == [("jestem", 0, 1), ("w domu", 1.0, 2)]
    assert len(_join(*items, language="cs")) == 3
    assert len(_join(*items, language=None)) == 3


def test_a_distant_preposition_does_not_stretch_the_note():
    assert _join(("Z", 1.0, 1.1, False, 0), ("tobą", 3.0, 4, True, 0)) == [("Z tobą", 3.0, 4)]


def test_not_joined_across_lines_or_singers():
    assert len(_join(("w", 1, 2, True, 0), ("domu", 2, 3, True, 0))) == 2
    assert len(_join(("w", 1, 2, False, 1), ("domu", 2, 3, True, 2))) == 2
    assert _join(("w", 1, 2, False, 0)) == [("w", 1, 2)]


def test_input_is_not_modified():
    words = _words(("w", 1.0, 1.1, False, 0), ("domu", 1.2, 2, True, 0))
    join_polish_prepositions(words, "pl")
    assert [w.word for w in words] == ["w", "domu"]


def test_a_line_anchored_by_hand_stays_confirmed():
    words = _words(("W", 1.0, 1.1, False, 0), ("domu", 1.2, 2, True, 0))
    words[0].source = "confirmed"
    assert join_polish_prepositions(words, "pl")[0].source == "confirmed"
