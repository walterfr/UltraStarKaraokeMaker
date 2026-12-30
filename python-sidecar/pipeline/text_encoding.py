# -*- coding: utf-8 -*-
"""
text_encoding.py - which encoding is a song file (.txt) in?

Old song files come in the encodings of old Windows and DOS, and nothing in the
file says which one. Every candidate is tried and the result is judged like a
reader would: Polish letters inside words are good, signs in the middle of a
word or a capital letter after a small one are bad. When no candidate clearly
wins, the answer is "uncertain" and the user decides.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

UTF8, UTF16LE, UTF16BE = "UTF-8", "UTF-16 LE", "UTF-16 BE"
CP1250, ISO2, CP852, CP1252, CP1251 = "CP1250", "ISO-8859-2", "CP852", "CP1252", "CP1251"
ENCODINGS = [CP1250, ISO2, CP852, CP1252, CP1251, UTF8, UTF16LE, UTF16BE]
_CODEC = {CP1250: "cp1250", ISO2: "iso8859_2", CP852: "cp852", CP1252: "cp1252", CP1251: "cp1251",
          UTF8: "utf-8", UTF16LE: "utf-16-le", UTF16BE: "utf-16-be"}
_TRIED = [CP1252, CP1250, ISO2, CP852, CP1251]  # the order decides a draw

NO_SONG, OK, CONVERT, UNCERTAIN, UNREADABLE = "none", "ok", "convert", "uncertain", "unreadable"
BOM = b"\xef\xbb\xbf"

# header fields the game does not use; "" stands for every field without a value
USELESS = ["ENCODING", "RESOLUTION", "", "ALBUM", "SOURCE", "YOUTUBE", "LENGTH", "FIXER"]

CENTRAL = ("polish", "polski", "czech", "slovak", "hungarian", "croatian", "slovenian", "romanian", "bosnian")
CYRILLIC = ("russian", "ukrainian", "bulgarian", "belarusian")
WESTERN = ("german", "french", "spanish", "italian", "portuguese", "dutch", "swedish", "norwegian", "danish",
           "finnish", "icelandic", "catalan", "galician")

_POLISH = set("ĄąĆćĘęŁłŚśŹź")
_SHARED = set("ÁÂÄÇÉËÍÎÓÔÖÚÜÝßáâäçéëíîóôöúüý")  # the same in Central and Western Europe
_WEST_ONLY = set("ÀÃÅÆÈÊÌÏÒÕØÙÛàãåæèêìïòõøùû")
_MARKS = set("\u00a0§«»\u00ad°´·–—‘’‚‛“”„…‹›")
_VOWELS = set("AEIOUYaeiouyÀÁÂÃÄÅÆÈÉÊËÌÍÎÏÒÓÔÕÖÙÚÛÜàáâãäåæèéêëìíîïòóôõöùúûüĄąĘę")
_COMMON_CYRILLIC = set("аеиноті" "АЕИНОТІ")
_SPECIAL = re.compile(r"[^\x00-\x7f]")
_RUN = re.compile(r"[^\x00-\x7f]{5,}")  # Polish has at most four in a row


@dataclass
class Header:
    song: bool = False
    tag: str = ""  # value of #ENCODING as written
    language: str = ""
    version1: bool = False  # format 1.0.0: always UTF-8

    @property
    def encoding(self) -> str:
        return _plain(self.tag)

    @property
    def wrong_for_utf8(self) -> bool:
        return not self.version1 and self.encoding in ("CP1250", "CP1252", "LOCALE")


@dataclass
class Analysis:
    status: str = NO_SONG
    encoding: str = UTF8
    bom: bool = False
    wrong_tag: str = ""


def _plain(name: str) -> str:
    return name.strip().replace("-", "").upper()


def lines_of(text: str) -> list[str]:
    """Lines with their ends (CRLF, LF or CR)."""
    return re.findall(r"[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+", text)


def split_tag(line: str) -> tuple[str, str] | None:
    m = re.match(r"#([^:]*):(.*)", line.rstrip("\r\n"))
    return (m.group(1).strip().upper(), m.group(2).strip()) if m else None


def _header_lines(lines: list[str]) -> int:
    n = 0
    while n < len(lines) and lines[n].startswith("#"):
        n += 1
    return n


def read_header(text: str) -> Header:
    h = Header()
    lines = lines_of(text)
    for line in lines[:_header_lines(lines)]:
        tag = split_tag(line)
        if not tag:
            continue
        name, value = tag
        if name == "ENCODING" and value:
            h.tag = value
        elif name == "LANGUAGE":
            h.language = value.lower()
        elif name == "VERSION":
            h.version1 = value[:1] in tuple("123456789")
        elif name in ("TITLE", "ARTIST", "BPM"):
            h.song = True
    return h


def decode(data: bytes, encoding: str) -> tuple[str, bool]:
    """(text, every byte has a meaning in this encoding)."""
    if encoding == UTF8 and data.startswith(BOM):
        data = data[3:]
    codec = _CODEC[encoding]
    try:
        text = data.decode(codec)
        ok = not (encoding in (UTF16LE, UTF16BE) and "\0" in text)
        return text.removeprefix("\ufeff"), ok
    except UnicodeDecodeError:
        return data.decode(codec, errors="replace"), False


def _is_cyrillic(c: str) -> bool:
    return "\u0400" <= c <= "\u04ff"


def _is_letter(c: str) -> bool:
    return c.isalpha() and (c < "\u0250" or _is_cyrillic(c)) and c not in "ªº"


def rate(text: str) -> int:
    """How much the text looks like words of a language that uses these letters."""
    total = 0
    long_runs = [m.span() for m in _RUN.finditer(text)]
    r = 0
    for m in _SPECIAL.finditer(text):
        i, c = m.start(), m.group()
        while r < len(long_runs) and long_runs[r][1] <= i:
            r += 1
        if r < len(long_runs) and long_runs[r][0] <= i:
            total += 3 if _is_cyrillic(c) else -3
            continue
        before = text[i - 1] if i else " "
        after = text[i + 1] if i + 1 < len(text) else " "
        if _is_letter(c) and c.isupper() and _is_letter(before) and not before.isupper():
            total -= 3
            continue
        total += _rate_one(c, before, after)
        if _is_cyrillic(c) and (before < "\x80" and before.isalpha() or after < "\x80" and after.isalpha()):
            total -= 3
    return total


def _rate_one(c: str, before: str, after: str) -> int:
    inside = _is_letter(before) and _is_letter(after)
    if "\x80" <= c <= "\x9f":
        return -6  # control characters
    if c in _MARKS:
        return -2 if inside and c not in "’´\u00ad" else 0
    if c in "¡¿":
        return 1 if _is_letter(after) and not _is_letter(before) else -4
    if c in "Ńń":  # never before a vowel in Polish
        return -3 if after in _VOWELS else 3
    if c in "Żż":  # also the "¿" of Spanish read wrongly
        return -3 if c == "ż" and _is_letter(after) and after.isupper() else 3
    if c in _POLISH:
        return 3
    if c in "Ññ":
        return 3 if after in _VOWELS else -1
    if c in "Œœ":
        return 2 if after in "uUi" else -2
    if c in _SHARED:
        return 1
    if c in _WEST_ONLY:
        return 2
    if _is_cyrillic(c):
        if _is_cyrillic(before) or _is_cyrillic(after):
            return 1
        return -3 if _is_letter(before) or _is_letter(after) else 0
    return -1 if _is_letter(c) else -4


def _language_bonus(language: str, encoding: str) -> int:
    for names, fitting in ((CENTRAL, (CP1250, ISO2, CP852)), (CYRILLIC, (CP1251,)), (WESTERN, (CP1252,))):
        if any(n in language for n in names):
            return 10 if encoding in fitting else 0
    return 0


def _looks_cyrillic(text: str) -> bool:
    """Greek or Korean read as Cyrillic gives letters that Russian rarely uses."""
    letters = _SPECIAL.findall(text)
    return sum(c in _COMMON_CYRILLIC for c in letters) * 100 >= len(letters) * 33


def detect(data: bytes, header: Header) -> tuple[str, str]:
    """(encoding, status) of a file that is not Unicode."""
    texts, scores = {}, {}
    for enc in _TRIED:
        text, ok = decode(data, enc)
        if not ok:
            continue
        texts[enc] = text
        bonus = _language_bonus(header.language, enc)
        scores[enc] = rate(text) + bonus
        if enc == CP1251 and not bonus and not _looks_cyrillic(text):
            scores[enc] -= 100_000
    if not texts:
        return UTF8, UNREADABLE
    best = max(scores, key=lambda e: (scores[e], -_TRIED.index(e)))
    tagged = next((e for e in texts if _plain(e) == header.encoding), None)
    if tagged:  # the tag is right unless the text clearly says otherwise
        if texts[tagged] == texts[best] or scores[best] - scores[tagged] < 6:
            return tagged, CONVERT
        return best, UNCERTAIN
    second = max((scores[e] for e in texts if texts[e] != texts[best]), default=None)
    clear = scores[best] >= 0 and (second is None or scores[best] - second >= 2)
    return best, CONVERT if clear else UNCERTAIN


def analyze(data: bytes) -> Analysis:
    if len(data) < 4:
        return Analysis()
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):  # the game cannot read these at all
        enc = UTF16LE if data[:2] == b"\xff\xfe" else UTF16BE
        text, ok = decode(data, enc)
        return Analysis(UNREADABLE if not ok else CONVERT if read_header(text).song else NO_SONG, enc, True)
    bom = data.startswith(BOM)
    header = read_header(data[3 if bom else 0:].decode("latin-1"))
    if not header.song:
        return Analysis(bom=bom)
    if b"\0" in data:
        return Analysis(UNREADABLE, bom=bom)
    text, ok = decode(data, UTF8)
    if ok:
        # plain ASCII is read correctly with any tag
        wrong = header.tag if not text.isascii() and header.wrong_for_utf8 else ""
        return Analysis(CONVERT if bom or wrong else OK, UTF8, bom, wrong)
    if bom:
        return Analysis(UNREADABLE, bom=True)
    enc, status = detect(data, header)
    return Analysis(status, enc)


def as_the_game(data: bytes) -> str:
    """The text as UltraStar Deluxe shows it now."""
    raw = data[3:] if data.startswith(BOM) else data
    header = read_header(raw.decode("latin-1"))
    text, ok = decode(raw, UTF8)
    if header.version1 or header.encoding == "UTF8":
        return text
    if header.encoding in ("CP1250", "CP1252") and not data.startswith(BOM):
        return raw.decode(header.encoding.lower(), errors="replace")
    return text if ok else raw.decode("cp1252", errors="replace")


def useless_fields(text: str, unwanted: list[str]) -> tuple[str, list[str], list[str]]:
    """(text without them, their names, the removed lines)."""
    lines = lines_of(text)
    n = _header_lines(lines)
    keep, names, removed = [], [], []
    for line in lines[:n]:
        tag = split_tag(line)
        if tag and tag[0] and (tag[0] in unwanted or (not tag[1] and "" in unwanted)):
            names.append(tag[0])
            removed.append(line.rstrip("\r\n"))
        else:
            keep.append(line)
    return "".join(keep + lines[n:]), names, removed


def _right_tag(text: str) -> str:
    lines = lines_of(text)
    for i in range(_header_lines(lines)):
        tag = split_tag(lines[i])
        if tag and tag[0] == "ENCODING" and tag[1] and _plain(tag[1]) not in ("UTF8", "AUTO"):
            end = lines[i][len(lines[i].rstrip("\r\n")):]
            lines[i] = lines[i].split(":", 1)[0] + ":UTF8" + end
    return "".join(lines)


def convert(data: bytes, encoding: str, unwanted: list[str]) -> tuple[bytes, list[str]] | None:
    """(UTF-8 without BOM and with a right tag, removed lines); None = cannot be."""
    text, ok = decode(data, encoding)
    if not ok:
        return None
    text, _, removed = useless_fields(text, unwanted)
    return _right_tag(text).encode("utf-8"), removed


def names_of(text: str) -> tuple[str, str]:
    artist = title = ""
    lines = lines_of(text)
    for line in lines[:_header_lines(lines)]:
        tag = split_tag(line)
        if tag and tag[0] == "ARTIST":
            artist = tag[1]
        elif tag and tag[0] == "TITLE":
            title = tag[1]
    return artist, title


def lyrics_of(text: str) -> str:
    out = []
    for line in lines_of(text):
        if line[:1] in tuple(":*FRG"):
            parts = line.rstrip("\r\n").split(" ", 4)
            if len(parts) == 5:
                out.append(parts[4])
        elif line.startswith("-") and out and not out[-1].endswith(" "):
            out.append(" ")
    return "".join(out)


def sample(now: str, then: str) -> tuple[str, str]:
    """The same piece of the lyrics (or of the names) before and after."""
    a, b = lyrics_of(now), lyrics_of(then)
    at = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), None)
    if at is None:
        x, y = " – ".join(names_of(now)), " – ".join(names_of(then))
        if x != y:
            return x, y
        m = _SPECIAL.search(b)
        at = m.start() if m else 0
    # wrongly read letters may be two or three characters: count the words
    start = max(0, b.rfind(" ", 0, max(0, at - 14)) + 1) if at > 14 else 0
    start_a = max(0, a.rfind(" ", 0, max(0, at - 14)) + 1) if at > 14 else 0
    return a[start_a:start_a + 48].strip(), b[start:start + 48].strip()
