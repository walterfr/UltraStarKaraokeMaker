"""
musicxml.py - reads a score in MusicXML (.musicxml, .xml, .mxl).

read_score() gives the voices with their syllables and the piece cut into
sections (verse, refrain) in the order in which the score plays them, with
repeats, endings and D.C./D.S. already followed. Times are in quarter notes.

Only the sung voices are listed; the instruments go to `Section.chords`.
"""
from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree as ET

from .i18n import t

STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
EXTENSIONS = (".musicxml", ".xml", ".mxl")
MAX_BYTES = 40_000_000
MAX_PASSES = 400  # a broken set of repeats must not go on for ever

VERSE, REFRAIN = "verse", "refrain"
_REFRAIN_RE = re.compile(r"\b(ref|refr|refren|refrain|refrão|chorus|chór ref|kehrvers)\b", re.I)
_VERSE_RE = re.compile(r"\b(zwr|zwrot\w*|verse|strophe|strofa|estrofe|verso)\b", re.I)
_ROLE_RE = (
    ("choir", re.compile(r"ch[óo]r|choir|satb|sopran|soprano|\balt\b|\balto\b|tenor|\bbas\b|bass", re.I)),
    ("second", re.compile(r"(voice|vocal|voz|g[łl]os|solo|stimme)\s*(2|ii)\b|drugi|second|segunda|harmony|backing", re.I)),
    ("main", re.compile(r"melod|solo|lead|voice|vocal|voz|g[łl]os|canto|śpiew|vocals?", re.I)),
)


class ScoreError(ValueError):
    """The message is meant for the user."""


@dataclass
class ScoreNote:
    start: float  # quarter notes from the beginning of the section (or measure)
    length: float
    pitch: int  # semitones from C4
    # lyric line -> text; "" = the syllable of the previous note goes on
    lyrics: dict[int, str] = field(default_factory=dict)


@dataclass
class Voice:
    id: str
    name: str
    role: str  # main, second, choir
    count: int = 0


@dataclass
class Section:
    kind: str  # verse, refrain
    length: float
    notes: dict[str, list[ScoreNote]]  # voice id -> notes
    chords: list[tuple[float, float, int]]  # instruments: start, length, pitch
    lines: list[list[str]]  # texts of the stanzas written under the notes: syllables
    first_measure: str = ""


@dataclass
class Score:
    title: str
    author: str
    tempo: float | None  # quarter notes per minute
    voices: list[Voice]
    sections: list[Section]

    @property
    def stanzas(self) -> int:
        return max((len(s.lines) for s in self.sections if s.kind == VERSE), default=0)


# ------------------------------------------------------------------------- file

def _root(path: Path) -> ET.Element:
    if path.suffix.lower() == ".mscz" or path.suffix.lower() == ".mscx":
        raise ScoreError(t("score.mscz"))
    try:
        if zipfile.is_zipfile(path):
            with zipfile.ZipFile(path) as z:
                name = None
                if "META-INF/container.xml" in z.namelist():
                    box = ET.fromstring(z.read("META-INF/container.xml"))
                    name = next((e.get("full-path") for e in box.iter() if _tag(e) == "rootfile"), None)
                name = name or next(n for n in z.namelist() if n.endswith((".xml", ".musicxml")) and "META-INF" not in n)
                if z.getinfo(name).file_size > MAX_BYTES:
                    raise ScoreError(t("score.not_score", file=path.name))
                data = z.read(name)
        else:
            if path.stat().st_size > MAX_BYTES:
                raise ScoreError(t("score.not_score", file=path.name))
            data = path.read_bytes()
        # entities are how an XML file can grow without end; scores have none
        if b"<!ENTITY" in data:
            raise ScoreError(t("score.not_score", file=path.name))
        root = ET.fromstring(data)
    except ScoreError:
        raise
    except (OSError, ET.ParseError, zipfile.BadZipFile, KeyError, StopIteration) as e:
        raise ScoreError(t("score.not_score", file=path.name)) from e
    for e in root.iter():
        e.tag = _tag(e)
    if root.tag == "score-timewise":
        raise ScoreError(t("score.timewise"))
    if root.tag != "score-partwise":
        raise ScoreError(t("score.not_score", file=path.name))
    return root


def _tag(e) -> str:
    return e.tag.rsplit("}", 1)[-1] if isinstance(e.tag, str) else ""


def _int(e, name: str, default: int = 0) -> int:
    try:
        return int(float(e.findtext(name) or default))
    except ValueError:
        return default


# --------------------------------------------------------------------- measures

@dataclass
class _Measure:
    number: str
    length: float = 0.0
    notes: dict[str, list[ScoreNote]] = field(default_factory=dict)
    marks: list[str] = field(default_factory=list)
    forward: bool = False
    backward: int = 0  # how many times it is played
    endings: set[int] = field(default_factory=set)
    double_bar: bool = False
    segno: bool = False
    coda: bool = False
    jump: str = ""  # dacapo, dalsegno
    tocoda: bool = False
    fine: bool = False
    tempo: float | None = None


def _lyrics(note) -> dict[int, str]:
    out: dict[int, str] = {}
    for i, ly in enumerate(note.findall("lyric")):
        num = re.search(r"\d+", ly.get("number") or "")
        line = int(num.group()) if num else i + 1
        text = "".join((e.text or "") if e.tag != "elision" else (e.text or " ") for e in ly if e.tag in ("text", "elision"))
        text = re.sub(r"[\s\u00a0\u203f]+", " ", text).strip()
        # "1. Dzi" - the number of the stanza is not sung
        text = re.sub(r"^\d{1,2}\s*[.)]\s*", "", text)
        if not text:
            continue
        syllabic = ly.findtext("syllabic") or "single"
        out[line] = text if syllabic in ("begin", "middle") else text + " "
    return out


def _read_part(part, transpose_default: int = 0) -> list[_Measure]:
    out: list[_Measure] = []
    div, transpose = 1.0, transpose_default
    tied: dict[tuple[str, int], ScoreNote] = {}
    endings: set[int] = set()
    for m in part.findall("measure"):
        me = _Measure(m.get("number") or str(len(out) + 1))
        me.endings = set(endings)
        now = 0.0
        last = 0.0
        for e in m:
            if e.tag == "attributes":
                div = float(e.findtext("divisions") or div) or 1.0
                for tr in e.findall("transpose"):
                    transpose = _int(tr, "chromatic") + 12 * _int(tr, "octave-change")
            elif e.tag == "backup":
                now -= float(e.findtext("duration") or 0) / div
            elif e.tag == "forward":
                now += float(e.findtext("duration") or 0) / div
            elif e.tag in ("direction", "sound"):
                for w in e.iter():
                    if w.tag in ("rehearsal", "words") and (w.text or "").strip():
                        me.marks.append(w.text.strip())
                    elif w.tag == "segno":
                        me.segno = True
                    elif w.tag == "coda":
                        me.coda = True
                    elif w.tag == "sound":
                        me.tempo = me.tempo or (float(w.get("tempo")) if w.get("tempo") else None)
                        me.jump = "dacapo" if w.get("dacapo") else "dalsegno" if w.get("dalsegno") else me.jump
                        me.tocoda = me.tocoda or bool(w.get("tocoda"))
                        me.fine = me.fine or bool(w.get("fine"))
                        me.segno = me.segno or bool(w.get("segno"))
                        me.coda = me.coda or bool(w.get("coda"))
                    elif w.tag == "metronome" and me.tempo is None:
                        unit = {"half": 2.0, "quarter": 1.0, "eighth": 0.5}.get(w.findtext("beat-unit") or "", 1.0)
                        unit *= 1.5 if w.find("beat-unit-dot") is not None else 1.0
                        try:
                            me.tempo = float(w.findtext("per-minute") or "") * unit
                        except ValueError:
                            pass
            elif e.tag == "barline":
                style = e.findtext("bar-style") or ""
                me.double_bar = me.double_bar or (style in ("light-light", "light-heavy") and e.get("location") != "left")
                rep = e.find("repeat")
                if rep is not None and rep.get("direction") == "forward":
                    me.forward = True
                elif rep is not None:
                    me.backward = max(2, int(rep.get("times") or 2))
                end = e.find("ending")
                if end is not None:
                    nums = {int(x) for x in re.findall(r"\d+", end.get("number") or "")}
                    if end.get("type") == "start":
                        endings = nums
                        me.endings = set(nums)
                    else:
                        endings = set()
            elif e.tag == "note":
                if e.find("grace") is not None or e.find("cue") is not None:
                    continue
                dur = float(e.findtext("duration") or 0) / div
                chord = e.find("chord") is not None
                start = last if chord else now
                pitch = e.find("pitch")
                if pitch is not None and dur > 0:
                    p = (STEPS.get(pitch.findtext("step") or "C", 0) + _int(pitch, "alter")
                         + 12 * (_int(pitch, "octave", 4) - 4) + transpose)
                    voice = e.findtext("voice") or "1"
                    ties = {x.get("type") for x in e.findall("tie")}
                    old = tied.pop((voice, p), None)
                    lyr = _lyrics(e)
                    if old is not None and "stop" in ties and not lyr:
                        old.length += dur
                        # a tie over the bar line: the note belongs to its first measure
                        if "start" in ties:
                            tied[(voice, p)] = old
                    else:
                        n = ScoreNote(start, dur, p, lyr)
                        me.notes.setdefault(voice, []).append(n)
                        if "start" in ties:
                            tied[(voice, p)] = n
                if not chord:
                    last = now
                    now += dur
            me.length = max(me.length, now)
        out.append(me)
    return out


def _voices_of(part_id: str, name: str, measures: list[_Measure]) -> list[tuple[str, str, list[list[ScoreNote]], bool]]:
    """(id, name, notes of every measure, sung) - chords become separate voices,
    the top note first."""
    keys = sorted({v for m in measures for v in m.notes}, key=lambda v: (len(v), v))
    sung = {v: any(n.lyrics for m in measures for n in m.notes.get(v, [])) for v in keys}
    any_sung = any(sung.values())
    out = []
    for v in keys:
        size = 1
        for m in measures:
            starts: dict[float, int] = {}
            for n in m.notes.get(v, []):
                starts[n.start] = starts.get(n.start, 0) + 1
            size = max(size, *starts.values(), 1) if starts else size
        layers = min(size, 4)
        # a voice without words next to one with words sings the same words
        is_sung = sung[v] or (any_sung and _same_rhythm(measures, v, [k for k in keys if sung[k]]))
        split: list[list[list[ScoreNote]]] = [[] for _ in range(layers)]
        for m in measures:
            groups: dict[float, list[ScoreNote]] = {}
            for n in m.notes.get(v, []):
                groups.setdefault(n.start, []).append(n)
            rows: list[list[ScoreNote]] = [[] for _ in range(layers)]
            for start in sorted(groups):
                g = sorted(groups[start], key=lambda n: -n.pitch)
                words = next((n.lyrics for n in g if n.lyrics), {})
                for k in range(layers):
                    # one note where the others are chords: everybody sings it
                    n = g[min(k, len(g) - 1)]
                    rows[k].append(ScoreNote(n.start, n.length, n.pitch, dict(n.lyrics or words)))
            for k in range(layers):
                split[k].append(rows[k])
        for k in range(layers):
            many = len(keys) > 1 or layers > 1
            label = name + (f" {len(out) + 1}" if many else "")
            out.append((f"{part_id}.{v}.{k}", label.strip(), split[k], is_sung))
    return out


def _same_rhythm(measures: list[_Measure], voice: str, others: list[str]) -> bool:
    mine = {(i, n.start) for i, m in enumerate(measures) for n in m.notes.get(voice, [])}
    theirs = {(i, n.start) for i, m in enumerate(measures) for v in others for n in m.notes.get(v, [])}
    return bool(mine) and len(mine & theirs) >= 0.7 * len(mine)


# ---------------------------------------------------------------------- playing

def _play_order(ms: list[_Measure]) -> list[tuple[int, int]]:
    """(measure, pass) in the order of playing."""
    out: list[tuple[int, int]] = []
    start, i, turn = 0, 0, 1
    jumped = False
    while i < len(ms) and len(out) < MAX_PASSES * max(1, len(ms)):
        m = ms[i]
        if m.forward and i != start:
            start, turn = i, 1
        if m.endings and turn not in m.endings and not jumped:
            i += 1
            continue
        if jumped and m.endings and turn not in m.endings and any(turn in x.endings for x in ms):
            i += 1
            continue
        out.append((i, turn))
        if jumped and m.fine:
            break
        if jumped and m.tocoda:
            to = next((k for k in range(i + 1, len(ms)) if ms[k].coda), None)
            if to is not None:
                i, start, turn = to, to, 1
                continue
        if m.backward and turn < m.backward and not jumped:
            turn += 1
            i = start
            continue
        if m.backward:
            start, turn = i + 1, 1
        if m.jump and not jumped:
            jumped = True
            i = next((k for k, x in enumerate(ms) if x.segno), 0) if m.jump == "dalsegno" else 0
            # after a jump the repeats are not played: the last ending counts
            turn = max((n for x in ms for n in x.endings), default=1)
            start = i
            continue
        i += 1
    return out


def _title(root) -> tuple[str, str]:
    title = (root.findtext("work/work-title") or root.findtext("movement-title") or "").strip()
    author = next((c.text.strip() for c in root.findall("identification/creator")
                   if (c.text or "").strip() and c.get("type") in (None, "composer", "lyricist", "arranger")), "")
    if not title:
        words = [(float(w.get("font-size") or 0), (w.text or "").strip()) for w in root.findall("credit/credit-words")]
        words = [w for w in words if w[1]]
        title = max(words, default=(0, ""), key=lambda w: w[0])[1]
    return title, author


def _role(name: str, index: int) -> str:
    for role, rx in _ROLE_RE:
        if rx.search(name):
            return role if role != "main" or index == 0 else "second"
    return "main" if index == 0 else "second" if index == 1 else "choir"


def read_score(path: Path) -> Score:
    root = _root(path)
    names = {p.get("id"): (p.findtext("part-name") or "").strip() for p in root.findall("part-list/score-part")}
    parts = [(p.get("id") or f"P{i + 1}", _read_part(p)) for i, p in enumerate(root.findall("part"))]
    parts = [(i, m) for i, m in parts if m]
    if not parts:
        raise ScoreError(t("score.empty"))

    rows = [(pid, *row) for pid, ms in parts for row in _voices_of(pid, names.get(pid) or "", ms)]
    sung = [r for r in rows if r[4]]
    if not sung:  # a melody without words is still a melody: its first voice
        if not rows:
            raise ScoreError(t("score.empty"))
        sung = rows[:1]
    others = [r for r in rows if r not in sung]
    named_main = next((i for i, r in enumerate(sung) if _role(r[2], 0) == "main"), 0)
    voices: list[Voice] = []
    for i, (_, vid, name, notes, _) in enumerate(sung):
        role = "main" if i == named_main else _role(name, i if i != 0 else 1)
        voices.append(Voice(vid, name, role, sum(map(len, notes))))

    # marks, repeats and bar lines are often written only in the first part
    count = max(len(m) for _, m in parts)
    guide = [_Measure(str(i + 1)) for i in range(count)]
    for _, ms in parts:
        for g, m in zip(guide, ms):
            g.number = m.number
            g.length = max(g.length, m.length)
            g.marks += [x for x in m.marks if x not in g.marks]
            for k in ("forward", "double_bar", "segno", "coda", "tocoda", "fine"):
                setattr(g, k, getattr(g, k) or getattr(m, k))
            g.backward = max(g.backward, m.backward)
            g.endings |= m.endings
            g.jump = g.jump or m.jump
            g.tempo = g.tempo or m.tempo

    tempo = next((g.tempo for g in guide if g.tempo), None)
    title, author = _title(root)
    sections = _sections(guide, [(r[1], r[3]) for r in sung], [r[3] for r in others])
    if not any(s.notes for s in sections):
        raise ScoreError(t("score.empty"))
    return Score(title, author, tempo, voices, sections)


def _kind_of_marks(marks: list[str]) -> str | None:
    for m in marks:
        if _REFRAIN_RE.search(m):
            return REFRAIN
        if _VERSE_RE.search(m):
            return VERSE
    return None


def _sections(guide: list[_Measure], voices, instruments) -> list[Section]:
    order = _play_order(guide)

    def lines_in(i: int) -> set[int]:
        return {k for _, notes in voices if i < len(notes) for n in notes[i] for k in n.lyrics}

    # cut where the score says so: a mark, the end of a repeat, a double bar,
    # or where several lines of text become one
    # MuseScore draws the bar at the end of every repeat; a double bar inside
    # the text of one stanza would cut it, so it counts only between the two
    cuts: set[int] = set()
    kind_at: dict[int, str] = {}
    for i, g in enumerate(guide):
        k = _kind_of_marks(g.marks)
        if k:
            cuts.add(i)
            kind_at[i] = k
        if i and guide[i - 1].backward:
            cuts.add(i)
        if i and g.forward:
            cuts.add(i)
        a, b = (lines_in(i - 1), lines_in(i)) if i else (set(), set())
        if a and b and (len(a) > 1) != (len(b) > 1):
            cuts.add(i)

    groups: list[list[tuple[int, int]]] = []
    for step in order:
        prev = groups[-1][-1] if groups else None
        if prev is None or (step[0] in cuts and step[0] == prev[0] + 1) or (step[0] != prev[0] + 1 and not _same_block(guide, prev[0], step[0])):
            groups.append([])
        groups[-1].append(step)

    out: list[Section] = []
    multi = any(len(lines_in(i)) > 1 for i in range(len(guide)))
    for g in groups:
        lines = set().union(*(lines_in(i) for i, _ in g))
        first = g[0][0]
        kind = next((kind_at[i] for i in range(first, -1, -1) if i in kind_at), None) if kind_at else None
        if kind is None:
            kind = REFRAIN if multi and len(lines) <= 1 and out else VERSE
        out.append(_build(g, guide, voices, instruments, kind, lines))
    # the same music again (a refrain written once, played after each stanza)
    seen: list[Section] = []
    for s in out:
        if any(s.kind == o.kind and _same_music(s, o) for o in seen):
            continue
        if s.notes:
            seen.append(s)
    return seen


def _same_block(guide: list[_Measure], a: int, b: int) -> bool:
    """A step back at the end of a repeat goes on with the same section."""
    return b < a and guide[a].backward > 0


def _same_music(a: Section, b: Section) -> bool:
    key = lambda s: {v: [(n.start, n.pitch) for n in ns] for v, ns in s.notes.items()}  # noqa: E731
    return key(a) == key(b)


def _build(steps, guide, voices, instruments, kind: str, lines: set[int]) -> Section:
    passes = 1 + max(sum(1 for i, _ in steps if i == s) for s, _ in steps) - 1
    order = sorted(lines) or [1]
    stanzas = max(1, -(-len(order) // passes))
    notes: dict[str, list[ScoreNote]] = {}
    texts: list[list[str]] = [[] for _ in range(stanzas)]
    chords: list[tuple[float, float, int]] = []
    seen: dict[int, int] = {}
    at = 0.0
    words_from = _word_voice(steps, voices)
    for i, _ in steps:
        turn = seen.get(i, 0)
        seen[i] = turn + 1
        for vid, ms in voices:
            for n in ms[i] if i < len(ms) else []:
                mine = {}
                for s in range(stanzas):
                    k = s * passes + turn
                    # a line written once is sung in every pass
                    line = order[k] if k < len(order) else order[-1] if len(order) == 1 else None
                    text = n.lyrics.get(line) if line is not None else None
                    if text is None and len(n.lyrics) == 1 and len(order) > 1:
                        text = next(iter(n.lyrics.values()))
                    mine[s + 1] = text or ""
                copy = ScoreNote(at + n.start, n.length, n.pitch, mine)
                notes.setdefault(vid, []).append(copy)
                if vid == words_from:
                    for s in range(stanzas):
                        if mine[s + 1]:
                            texts[s].append(mine[s + 1])
        for ms in instruments:
            chords += [(at + n.start, n.length, n.pitch) for n in (ms[i] if i < len(ms) else [])]
        at += guide[i].length
    for v in list(notes):
        notes[v].sort(key=lambda n: n.start)
    return Section(kind, at, notes, chords, [x for x in texts if x], guide[steps[0][0]].number)


def _word_voice(steps, voices) -> str | None:
    best = max(((sum(1 for i, _ in steps for n in (ms[i] if i < len(ms) else []) if n.lyrics), -k, vid)
                for k, (vid, ms) in enumerate(voices)), default=None)
    return best[2] if best and best[0] else (voices[0][0] if voices else None)
