"""The encoding of song files (text_encoding.py, song_encoding.py)."""
import io
import json
import sqlite3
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
    names = iter(f"2026-01-01_00-00-{i:02d}" for i in range(60))
    monkeypatch.setattr(S, "stamp", lambda: next(names))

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


def test_backup_is_never_inside_the_songs(tmp_path):
    d = tmp_path / "songs"
    for preferred in (tmp_path, d, d / "B"):
        assert S.backup_base(preferred, [d]) == tmp_path / S.BACKUP_DIR
    root = tmp_path.anchor
    assert S.backup_base(Path(root), [Path(root)]) is None


def test_the_whole_way(run, songs, tmp_path):
    d, files = songs
    base = dict(dirs=[str(d)], backupBase=str(tmp_path))
    r = run("check", **base)
    assert (r["checked"], len(r["files"])) == (4, 3) and all(f["status"] == "convert" for f in r["files"])
    assert all(p.read_bytes() == data for p, data in files.values())
    pick = [dict(file=f["file"], encoding=f["encoding"], md5=f["md5"]) for f in r["files"]]

    a, b, c = (files[k][0] for k in "abc")
    c.write_bytes(files["c"][1] + b"\r\n")  # edited since the check
    done = run("convert", files=pick, **base)
    assert (done["done"], done["changed"], done["failed"]) == (2, 1, 0)
    assert a.read_bytes() == song("Święta", "Będę śpiewać całą noc").encode() and c.read_bytes() == files["c"][1] + b"\r\n"
    assert len(run("check", **base)["files"]) == 1

    b.write_bytes(b.read_bytes() + b"\r\n")  # edited since the conversion
    [backup] = run("backups", **base)["backups"]
    assert backup["count"] == 2 and not backup["full"]
    rows = {f["title"]: f for f in run("open", dir=backup["dir"])["files"]}
    assert (rows["Święta"]["state"], rows["Święta"]["selected"], rows["Święta"]["what"], rows["Święta"]["from"]) == ("ready", True, ["encoding"], "CP1250")
    assert (rows["Źródło"]["state"], rows["Źródło"]["selected"]) == ("changed", False)
    r = run("restore", dir=backup["dir"], files=[rows["Święta"]])
    assert r["done"] == 1 and a.read_bytes() == files["a"][1]
    rows = {f["title"]: f for f in run("open", dir=backup["dir"])["files"]}
    assert rows["Święta"]["state"] == "original"
    a.write_bytes(b"#TITLE:x\n")  # while the list is shown
    assert run("restore", dir=backup["dir"], files=[rows["Święta"]])["changed"] == 1
    a.unlink()
    states = {f["title"]: f["state"] for f in run("open", dir=backup["dir"])["files"]}
    assert states["Święta"] == "missing"
    a.parent.rmdir()
    assert "noFolder" in {f["state"] for f in run("open", dir=backup["dir"])["files"]}


def test_copy_of_everything_and_the_history(run, songs, tmp_path):
    d, files = songs
    base = dict(dirs=[str(d)], backupBase=str(d))
    full = run("copy", **base)
    assert full["done"] == 4 and full["backup"].endswith("_full")
    for fields in ([], ["ENCODING"]):  # two conversions
        r = run("check", fields=fields, **base)
        run("convert", fields=fields, files=r["files"], **base)
    backups = run("backups", **base)["backups"]
    assert [b["full"] for b in backups] == [False, False, True]
    third, second, first = ({f["file"]: f for f in run("open", dir=b["dir"])["files"]} for b in backups)
    b = str(files["b"][0])
    assert (third[b]["state"], third[b]["what"], third[b]["fields"]) == ("ready", ["fields"], "ENCODING")
    assert second[b]["state"] == "tool" and first[b]["state"] == "tool" and first[b]["what"] == ["encoding", "fields"]
    run("restore", dir=backups[2]["dir"], files=[f for f in first.values() if f["selected"]])
    assert all(p.read_bytes() == data for p, data in files.values())


def test_without_a_backup_there_is_a_log(run, songs, tmp_path):
    d, _ = songs
    r = run("check", dirs=[str(d)])
    done = run("convert", dirs=[str(d)], backup=False, logDir=str(tmp_path / "logs"), files=r["files"])
    assert done["done"] == 3 and done["backup"] is None and "CP1250 -> UTF-8" in open(done["log"], encoding="utf-8").read()


def test_nothing_changes_when_the_backup_fails(run, songs, tmp_path):
    d, files = songs
    (tmp_path / S.BACKUP_DIR).write_text("a file, not a folder")
    r = run("check", dirs=[str(d)])
    assert run("convert", dirs=[str(d)], backupBase=str(tmp_path), files=r["files"])["error"] == "no_backup"
    assert all(p.read_bytes() == data for p, data in files.values())


def test_another_encoding_chosen_by_the_user(run, songs):
    f = str(songs[1]["a"][0])
    r = run("preview", file=f, encoding="ISO-8859-2")
    assert r["title"] != "Święta" and r["encoding"] == "ISO-8859-2"
    assert run("preview", file=f, encoding="CP1250")["title"] == "Święta"
    assert run("preview", file=f, encoding="UTF-8")["status"] == "uncertain"


def test_scores_and_playlists_follow(run, songs, tmp_path):
    d, _ = songs
    game = tmp_path / "game"
    (game / "playlists").mkdir(parents=True)
    con = sqlite3.connect(game / "Ultrastar.db")
    con.execute("CREATE TABLE us_songs (ID INTEGER PRIMARY KEY, Artist TEXT, Title TEXT, TimesPlayed INTEGER)")
    con.execute("CREATE TABLE us_scores (SongID INTEGER, Score INTEGER)")
    con.executemany("INSERT INTO us_songs VALUES (?,?,?,1)", [(1, "Test", "Œwiêta"), (2, "Test", "Źródło"), (3, "Test", "¯aba"), (4, "Test", "Żaba")])
    con.executemany("INSERT INTO us_scores VALUES (?,?)", [(1, 10), (3, 30), (3, 31), (4, 40)])
    con.commit()
    con.close()
    upl = game / "playlists" / "moja.upl"
    upl.write_text("#Name: Moja\r\nTest : Œwiêta\r\nTest : Inna\r\n", encoding="utf-8", newline="")

    def table(q):
        c = sqlite3.connect(game / "Ultrastar.db")
        try:
            return c.execute(q).fetchall()
        finally:
            c.close()
    base = dict(dirs=[str(d)], backupBase=str(tmp_path), game=str(game))
    before = table("SELECT * FROM us_songs"), table("SELECT * FROM us_scores"), upl.read_bytes()
    r = run("check", **base)
    done = run("convert", files=r["files"], **base)
    assert done["done"] == 3
    assert table("SELECT Title FROM us_songs WHERE ID = 1") == [("Święta",)]
    assert table("SELECT Score FROM us_scores WHERE SongID = 4 ORDER BY Score") == [(30,), (31,), (40,)]
    assert upl.read_bytes().decode() == "#Name: Moja\r\nTest : Święta\r\nTest : Inna\r\n"
    [b] = run("backups", **base)["backups"]
    rows = run("open", dir=b["dir"])["files"]
    run("restore", dir=b["dir"], files=rows, game=str(game))
    assert (table("SELECT * FROM us_songs"), table("SELECT * FROM us_scores"), upl.read_bytes()) == before
