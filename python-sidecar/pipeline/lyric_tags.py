# -*- coding: utf-8 -*-
"""
lyric_tags.py - marks the user may write in the lyrics and nobody sings.

  - language tags: "[EN]" on a line of its own or anywhere in a verse; valid
    until the next one. They only decide how the words are split into syllables
    and how numbers are read. The aligner gets the same words, lines and order
    as without them.
  - section headers alone in a line: "[Chorus]", "[Zwrotka 2]", "[Refrão: Ana]".

Each word keeps its language as a str subclass (TaggedWord), so it reaches the
syllable splitting (WordTiming.word) without a parallel list in every function.
The interface has the same rules in src/lyricTags.ts (both read
test/lyric-tags.json in their tests).
"""
from __future__ import annotations

import re

# ISO 639-1 codes of the song language list (src/app/languages.ts).
LANGUAGE_CODES = frozenset(
    "ar ca cs da de el en es eu fa fi fr gl he hi hr hu id it ja ka ko lv ml nl nn no "
    "pl pt ro ru sk sl sv te tl tr uk ur vi zh".split()
)
_TAG_RE = re.compile(r"\[([A-Za-z]{2})\]")

_HEADERS = (
    # Polish
    "zwrotka", "refren", "przedrefren", "pre-refren", "mostek", "wstęp", "zakończenie", "przerywnik",
    "solo gitarowe", "solówka",
    # English
    "verse", "chorus", "pre-chorus", "prechorus", "post-chorus", "bridge", "intro", "outro", "hook",
    "refrain", "interlude", "break", "breakdown", "guitar solo", "solo", "instrumental", "ending",
    # Portuguese
    "verso", "estrofe", "refrão", "pré-refrão", "pós-refrão", "ponte", "introdução", "interlúdio",
    "final", "solo de guitarra",
)
_HEADER_RE = re.compile(
    r"^\[\s*(?:" + "|".join(re.escape(h) for h in sorted(_HEADERS, key=len, reverse=True)) + r")"
    r"(?:\s+(?:\d{1,2}|[ivx]{1,4}|[a-d]))?(?:\s*[(]?\s*[x×]\s*\d{1,2}\s*[)]?)?\s*(?:[:\-–—].*)?\]$",
    re.IGNORECASE,
)


class TaggedWord(str):
    """A word sung in another language than the song's."""

    lang: str

    def __new__(cls, text: str, lang: str) -> "TaggedWord":
        word = super().__new__(cls, text)
        word.lang = lang
        return word


def word_language(word: str, default):
    """Language of a word: its tag, or the language of the song."""
    return getattr(word, "lang", None) or default


def is_header(line: str) -> bool:
    return bool(_HEADER_RE.match(line.strip()))


def split_languages(line: str, current: str | None) -> tuple[list[tuple[str | None, str]], str | None]:
    """
    Pieces (language, text) of a line without its tags, and the language that
    goes on to the next line. None = the language of the song. An unknown code
    in capitals ("[XX]") is dropped and changes nothing; any other text in
    brackets is left alone.
    """
    out: list[tuple[str | None, str]] = []
    pos = 0
    text = ""
    for m in _TAG_RE.finditer(line):
        code = m.group(1).lower()
        known = code in LANGUAGE_CODES
        if not known and not m.group(1).isupper():
            continue
        text += line[pos:m.start()]
        pos = m.end()
        if known and code != current:
            if text.strip():
                out.append((current, text.strip()))
            text = ""
            current = code
        else:
            text += " "
    text += line[pos:]
    if text.strip():
        out.append((current, " ".join(text.split()) if pos else text.strip()))
    return out, current


def strip_marks(line: str) -> str:
    """The sung text of a line: "" for a header, no language tags."""
    if is_header(line):
        return ""
    return " ".join(text for _, text in split_languages(line, None)[0])
