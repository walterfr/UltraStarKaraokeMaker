"""Scores in MusicXML: reading and the words for the lyrics field. Own melody and words."""
import json
import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline.i18n import set_ui_lang  # noqa: E402
from pipeline.musicxml import ScoreError, read_score  # noqa: E402
from pipeline.score_lyrics import _lead, lyrics_of, main  # noqa: E402


@pytest.fixture(autouse=True)
def english(monkeypatch):
    monkeypatch.setenv("USKMAKER_LANG", "en")
    set_ui_lang("en")
    yield
    set_ui_lang(None)


NAMES = {0: ("C", 0), 1: ("C", 1), 2: ("D", 0), 3: ("E", -1), 4: ("E", 0), 5: ("F", 0), 6: ("F", 1), 7: ("G", 0),
         8: ("A", -1), 9: ("A", 0), 10: ("B", -1), 11: ("B", 0)}


def note(pitch, length, lyrics=(), voice=1, chord=False, extra=""):
    if pitch is None:
        return f"<note><rest/><duration>{int(length * 2)}</duration><voice>{voice}</voice></note>"
    step, alter = NAMES[pitch % 12]
    words = "".join(f'<lyric number="{k}"><syllabic>{s}</syllabic><text>{x}</text></lyric>' for k, s, x in lyrics)
    return (f"<note>{'<chord/>' if chord else ''}<pitch><step>{step}</step><alter>{alter}</alter><octave>{4 + pitch // 12}</octave></pitch>"
            f"<duration>{int(length * 2)}</duration><voice>{voice}</voice>{extra}{words}</note>")


def score(*parts, title="Próba"):
    """parts: (name, [content of each measure])"""
    head = "".join(f'<score-part id="P{i}"><part-name>{n}</part-name></score-part>' for i, (n, _) in enumerate(parts))
    body = "".join(
        f'<part id="P{i}">' + "".join(
            f'<measure number="{k + 1}">{"<attributes><divisions>2</divisions></attributes>" if k == 0 else ""}{m}</measure>'
            for k, m in enumerate(ms)) + "</part>" for i, (_, ms) in enumerate(parts))
    return (f'<?xml version="1.0" encoding="UTF-8"?><score-partwise><work><work-title>{title}</work-title></work>'
            f"<part-list>{head}</part-list>{body}</score-partwise>")


REPEAT = '<barline location="right"><repeat direction="backward"/></barline>'
MARK = "<direction><direction-type><rehearsal>{}</rehearsal></direction-type></direction>"

# "-" at the end: the word goes on
VERSE = [(0, 1, "La-", "do-"), (2, .5, "tem", "łem"), (4, .5, "na", "nad"), (5, 1, "łą-", "sta-"), (7, 1, "ce", "wem"),
         (9, .5, "śpie-", "trzci-"), (7, .5, "wa", "na"), (5, .5, "wia-", "szu-"), (4, .5, "trak,", "mi.")]
CHORUS = [(12, 1, "Hej"), (11, .5, "ho,"), (9, .5, "hej"), (7, 1, "ho,"), (9, 1, "wo-"), (5, .5, "ła"), (4, .5, "e-"), (2, .5, "cho"),
          (0, 1.5, "nam.")]


def _lyric(line, word):
    return (line, "begin" if word.endswith("-") else "end", word.rstrip("-"))


def _measures(rows, lines):
    return ["".join(note(p, d, [_lyric(k + 1, w[k]) for k in range(lines)]) for p, d, *w in rows[i:i + 5])
            for i in range(0, len(rows), 5)]


def carol(path: Path) -> Path:
    """A verse of two lines (a repeat) and a refrain, marked by name."""
    v, r = _measures(VERSE, 2), _measures(CHORUS, 1)
    v[0] = MARK.format("Zwrotka") + v[0]
    v[-1] += note(None, 1) + REPEAT
    r[0] = MARK.format("Ref.") + r[0]
    path.write_text(score(("Śpiew", v + r)), encoding="utf-8")
    return path


def write(tmp_path, text, name="a.musicxml"):
    p = tmp_path / name
    p.write_text(text, encoding="utf-8")
    return p


def test_a_verse_with_a_repeat_and_a_refrain(tmp_path):
    s = read_score(carol(tmp_path / "a.xml"))
    assert (s.title, [x.kind for x in s.sections], [v.role for v in s.voices]) == ("Próba", ["verse", "refrain"], ["main"])
    verse, refrain = s.sections
    assert [n.pitch for n in _lead(verse)] == [x[0] for x in VERSE] * 2
    assert "".join(verse.lines[0]) == "Latem na łące śpiewa wiatrak, dołem nad stawem trzcina szumi. "
    assert len(verse.lines) == 1 and len(refrain.lines[0]) == len(CHORUS)


def test_lines_under_one_melody_are_stanzas(tmp_path):
    m = "".join(note(p, 1, [(1, "single", a), (2, "single", b), (3, "single", c)]) for p, a, b, c in ((0, "raz", "dwa", "trzy"), (2, "x", "y", "z")))
    s = read_score(write(tmp_path, score(("Voice", [m]))))
    assert s.stanzas == 3 and ["".join(x) for x in s.sections[0].lines] == ["raz x ", "dwa y ", "trzy z "]


def test_choir_chords_and_two_voices_on_one_staff(tmp_path):
    m = (note(7, 1, [(1, "single", "la")]) + note(4, 1, chord=True) + note(9, 1, [(1, "single", "li")]) + note(5, 1, chord=True)
         + "<backup><duration>4</duration></backup>" + note(0, 1, voice=2) + note(-3, 1, voice=2))
    piano = note(-12, 2)
    s = read_score(write(tmp_path, score(("Chór", [m]), ("Piano", [piano]))))
    assert [[n.pitch for n in s.sections[0].notes[v.id]] for v in s.voices] == [[7, 9], [4, 5], [0, -3]]
    assert s.sections[0].chords == [(0.0, 2.0, -12)]


def test_endings_and_da_capo(tmp_path):
    end1 = '<barline location="left"><ending number="1" type="start"/></barline>'
    end1b = '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>'
    end2 = '<barline location="left"><ending number="2" type="start"/></barline>'
    w = lambda p, x="a": note(p, 1, [(1, "single", x)])  # noqa: E731
    s = read_score(write(tmp_path, score(("Voice", [w(0), end1 + w(1) + end1b, end2 + w(2)]))))
    assert [n.pitch for x in s.sections for n in _lead(x)] == [0, 1, 0, 2]
    fine = '<direction><direction-type><words>Fine</words></direction-type><sound fine="yes"/></direction>'
    dc = '<direction><direction-type><words>D.C.</words></direction-type><sound dacapo="yes"/></direction>'
    s = read_score(write(tmp_path, score(("Voice", [w(0) + fine, w(5), w(7) + dc]))))
    assert [n.pitch for n in _lead(s.sections[0])][:3] == [0, 5, 7]


def test_ties_and_compressed_files(tmp_path):
    m = [note(0, 1, [(1, "single", "la")], extra='<tie type="start"/>'), note(0, 2, extra='<tie type="stop"/>') + note(2, 1, [(1, "single", "li")])]
    text = score(("Voice", m))
    p = tmp_path / "a.mxl"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("META-INF/container.xml", '<container><rootfiles><rootfile full-path="x.xml"/></rootfiles></container>')
        z.writestr("x.xml", text)
    line = _lead(read_score(p).sections[0])
    assert [(n.pitch, n.length) for n in line] == [(0, 3.0), (2, 1.0)]


def test_wrong_files_say_what_to_do(tmp_path):
    for name, data, word in (("a.mscz", "x", "MuseScore"), ("a.xml", "<html/>", "MusicXML"), ("b.xml", "to nie xml", "MusicXML"),
                             ("c.xml", '<!DOCTYPE a [<!ENTITY b "c">]><score-partwise/>', "MusicXML")):
        with pytest.raises(ScoreError, match=word):
            read_score(write(tmp_path, data, name))
    with pytest.raises(ScoreError, match="notes"):
        read_score(write(tmp_path, score(("Voice", [note(None, 4)]))))


def test_two_verses_with_the_refrain_after_each(tmp_path):
    def row(*words):
        return [_lyric(k + 1, w) for k, w in enumerate(words)]
    verse = "".join(note(p, 1, row(a, b)) for p, a, b in (
        (0, "Raz", "Trzy"), (2, "dwa", "czte-"), (4, "i", "ry"), (5, "już,", "tu,")))
    refrain = "".join(note(p, 1, row(a)) for p, a in ((7, "Hej"), (5, "la"), (4, "la"), (2, "la!")))
    p = write(tmp_path, score(("Voice", [MARK.format("Verse") + verse, MARK.format("Chorus") + refrain])))
    assert lyrics_of(read_score(p)) == "Raz dwa i już,\n\nHej la la la!\n\nTrzy cztery tu,\n\nHej la la la!"


def test_lines_end_at_rests_and_a_held_syllable_stays_together(tmp_path):
    m = [note(0, 1, [(1, "single", "Jeden")]) + note(2, 1) + note(4, 1, [(1, "single", "dwa")]) + note(5, 1, [(1, "single", "trzy")])
         + note(None, 1), "".join(note(0, 1, [(1, "single", w)]) for w in ("cztery", "pięć", "sześć", "siedem"))]
    assert lyrics_of(read_score(write(tmp_path, score(("Voice", m))))).split("\n") == ["Jeden dwa trzy", "cztery pięć sześć siedem"]


def test_command_prints_one_json(tmp_path, capsys):
    main(["--file", str(carol(tmp_path / "a.xml"))])
    r = json.loads(capsys.readouterr().out)
    assert r["title"] == "Próba" and r["lyrics"].split("\n") == [
        "Latem na łące śpiewa wiatrak,", "dołem nad stawem trzcina szumi.", "", "Hej ho, hej ho, woła echo nam."]
    main(["--file", str(write(tmp_path, score(("Voice", [note(0, 4)])), "b.xml"))])
    assert "no words" in json.loads(capsys.readouterr().out)["error"]
