"""The encoding of song files (text_encoding.py, song_encoding.py)."""
import io
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import song_encoding as S  # noqa: E402
from pipeline import text_encoding as E  # noqa: E402


def song(title, words, extra=""):
    return f"#TITLE:{title}\r\n#ARTIST:Test\r\n{extra}#MP3:a.mp3\r\n#BPM:300\r\n: 0 4 5 {words}\r\nE\r\n"


PL = {"cp1250": E.CP1250, "iso8859_2": E.ISO2, "cp852": E.CP852, "cp1252": E.CP1252, "cp1251": E.CP1251}


@pytest.mark.parametrize("title,words,codec,extra", [
    ("Święta", "Będę śpiewać całą noc", "cp1250", ""), ("Święta", "Będę śpiewać całą noc", "iso8859_2", ""),
    ("Święta", "Będę śpiewać całą noc", "cp852", ""), ("Koń", "na", "cp1250", ""), ("ŻÓŁĆ", "na", "cp1250", ""),
    ("ŻÓŁĆ GĘŚLĄ JAŹŃ", "na", "iso8859_2", ""), ("Sen", "„Będę” – mówi…", "cp1250", ""), ("Don’t", "can’t", "cp1252", ""),
    ("Beyoncé", "na", "cp1252", ""), ("Schöne Grüße", "über Straßen", "cp1252", ""),
    ("Être là", "ça va très bien, où es-tu, garçon, cœur", "cp1252", ""), ("Mañana", "¿Qué soñó el niño?", "cp1252", ""),
    ("Så skön", "på väg", "cp1252", ""), ("Катюша", "Расцветали яблони и груши", "cp1251", ""),
    ("Я и ты", "мы с тобой", "cp1251", "#LANGUAGE:Russian\r\n"), ("Żółć", "żółć", "cp1250", ""),
    ("Příliš žluťoučký", "kůň", "cp1250", "#LANGUAGE:Czech\r\n"),
])
def test_detected(title, words, codec, extra):
    text = song(title, words, extra)
    a = E.analyze(text.encode(codec))
    assert a.status == E.CONVERT
    # several encodings may give the same text; the text is what counts
    assert E.convert(text.encode(codec), a.encoding, []) == (text.encode(), [])


@pytest.mark.parametrize("title,words,codec", [("Μια αγάπη", "για το καλοκαίρι θα είμαι κι εγώ", "cp1253"),
                                               ("사랑해요", "안녕하세요 나는 너를 사랑해", "cp949")])
def test_only_a_guess(title, words, codec):
    assert E.analyze(song(title, words).encode(codec)).status == E.UNCERTAIN


@pytest.mark.parametrize("text", [
    song("Święta", "Będę"), song("Plain", "text"), song("Plain", "text", "#ENCODING:CP1250\r\n"),
    song("Święta", "text", "#ENCODING:Auto\r\n"), song("Święta", "text", "#ENCODING:UTF-8\r\n"),
    "#VERSION:1.0.0\r\n" + song("Święta", "text", "#ENCODING:CP1250\r\n")])
def test_nothing_to_do(text):
    assert E.analyze(text.encode()).status == E.OK


def test_tags_marks_and_utf16():
    a = E.analyze(song("Święta", "Będę", "#ENCODING:CP1250\r\n").encode("cp1250"))
    assert (a.status, a.encoding) == (E.CONVERT, E.CP1250)
    assert E.convert(song("Święta", "Będę", "#ENCODING:CP1250\r\n").encode("cp1250"), E.CP1250, [])[0] == \
        song("Święta", "Będę", "#ENCODING:UTF8\r\n").encode()
    data = song("Święta", "Będę", "#Encoding: CP1252\n").encode()
    a = E.analyze(data)
    assert (a.status, a.wrong_tag) == (E.CONVERT, "CP1252")
    assert E.convert(data, E.UTF8, [])[0] == song("Święta", "Będę", "#Encoding:UTF8\n").encode()
    a = E.analyze(song("Święta", "Będę śpiewać całą noc", "#ENCODING:CP1252\r\n").encode("cp1250"))
    assert (a.status, a.encoding) == (E.UNCERTAIN, E.CP1250)
    for data in (E.BOM + song("Święta", "Będę").encode(), song("Święta", "Będę").encode("utf-16")):
        a = E.analyze(data)
        assert a.status == E.CONVERT and a.bom
        done = E.convert(data, a.encoding, [])[0]
        assert done == song("Święta", "Będę").encode() and E.analyze(done).status == E.OK


def test_what_is_not_a_song():
    assert E.analyze("Zażółć gęślą jaźń".encode("cp1250")).status == E.NO_SONG
    assert E.analyze(b"").status == E.NO_SONG
    assert E.analyze(song("A", "b").encode() + b"\0\1\2\0").status == E.UNREADABLE


def test_useless_fields():
    text = ("#TITLE:Żaba\r\n#ENCODING:CP1250\r\n#GENRE:\r\n#ALBUM:Płyta\r\n#RELATIVE:yes\r\n#resolution: 4\r\n#MP3:a.mp3\r\n"
            ": 0 1 2 #ALBUM:x\r\nE\r\n")
    data = text.encode("cp1250")
    done, removed = E.convert(data, E.CP1250, ["ENCODING", "RESOLUTION", ""])
    assert done.decode() == "#TITLE:Żaba\r\n#ALBUM:Płyta\r\n#RELATIVE:yes\r\n#MP3:a.mp3\r\n: 0 1 2 #ALBUM:x\r\nE\r\n"
    assert removed == ["#ENCODING:CP1250", "#GENRE:", "#resolution: 4"]
    assert E.convert(data, E.CP1250, ["ALBUM"])[0].decode() == text.replace("CP1250", "UTF8").replace("#ALBUM:Płyta\r\n", "")


def test_the_view_of_the_game():
    data = song("Święta", "Będę śpiewać").encode("cp1250")
    assert E.names_of(E.as_the_game(data)) == ("Test", "Œwiêta")
    now, then = E.sample(E.as_the_game(data), song("Święta", "Będę śpiewać"))
    assert (now, then) == ("Bêdê œpiewaæ", "Będę śpiewać")
    now, then = E.sample(E.as_the_game(song("Święta", "la").encode("cp1250")), song("Święta", "la"))
    assert then == "Test – Święta"


# ----------------------------------------------------------------------- files

@pytest.fixture
def run(tmp_path, monkeypatch):
    def go(action, **plan):
        p = tmp_path / "plan.json"
        p.write_text(json.dumps(plan), encoding="utf-8")
        out = io.StringIO()
        monkeypatch.setattr(sys, "__stdout__", out)
        S.main([action, "--plan", str(p)])
        return json.loads(out.getvalue().splitlines()[-1])
    return go


@pytest.fixture
def songs(tmp_path):
    d = tmp_path / "songs"
    files = {
        "a": (d / "Zażółć" / "piosenka ąę.TXT", song("Święta", "Będę śpiewać całą noc").encode("cp1250")),
        "b": (d / "B" / "b.txt", song("Źródło", "ścieżka", "#ENCODING:CP1250\r\n").encode("cp1250")),
        "c": (d / "C" / "c.txt", song("Żaba", "śpi").encode("iso8859_2")),
        "d": (d / "D" / "ok.txt", song("Święta", "Będę").encode()),
        "x": (d / "license.txt", "Zażółć".encode("cp1250")),
    }
    for p, data in files.values():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    return d, files


def test_check_and_convert(run, songs):
    d, files = songs
    r = run("check", dir=str(d))
    assert (r["checked"], r["unreadable"], len(r["files"])) == (4, 0, 3)
    assert all(f["status"] == "convert" for f in r["files"])
    assert all(p.read_bytes() == data for p, data in files.values())

    a, b, c = (files[k][0] for k in "abc")
    b.with_name("song_data.json").write_text("{}")
    c.write_bytes(files["c"][1] + b"\r\n")  # edited since the check
    assert run("convert", files=r["files"]) == {"done": 2, "changed": 1, "failed": []}
    assert a.read_bytes() == song("Święta", "Będę śpiewać całą noc").encode()
    assert c.read_bytes() == files["c"][1] + b"\r\n"
    # the previous version stays next to the song, and is no song itself
    [kept] = a.parent.glob("piosenka ąę.TXT.*.bak")
    assert kept.read_bytes() == files["a"][1]
    assert len(list(b.parent.glob("*.bak"))) == 2
    assert [Path(f["file"]).name for f in run("check", dir=str(d))["files"]] == ["c.txt"]


def test_another_encoding_chosen_by_the_user(run, songs):
    f = str(songs[1]["a"][0])
    r = run("preview", file=f, encoding="ISO-8859-2")
    assert r["title"] != "Święta" and r["encoding"] == "ISO-8859-2"
    assert run("preview", file=f, encoding="CP1250")["title"] == "Święta"
    assert run("preview", file=f, encoding="UTF-8")["status"] == "uncertain"


def test_nothing_changes_when_the_backup_fails(run, songs, monkeypatch):
    d, files = songs

    def full(*_):
        raise OSError("disk full")
    monkeypatch.setattr(S.shutil, "copyfile", full)
    r = run("convert", files=run("check", dir=str(d))["files"])
    assert r["done"] == 0 and len(r["failed"]) == 3
    assert all(p.read_bytes() == data for p, data in files.values())
