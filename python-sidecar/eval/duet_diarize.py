"""
duet_diarize.py
I5 (estudo de viabilidade): dá para separar P1/P2 de um dueto agrupando a voz
de cada linha em 2 clusters? Mede contra os duetos da biblioteca gold.

Para cada linha do gold, recorta o stem de vocais no intervalo da linha
(1ª nota -> fim da última), tira um vetor por linha e agrupa em 2:
  mfcc  - média e desvio de 20 MFCC (librosa), padronizados na música
  wespk - embedding de locutor WeSpeaker ResNet34 do pipeline
          pyannote/speaker-diarization-community-1 JÁ em cache no HF (offline, CPU)
Agrupamento: K-Means e aglomerativo (Ward no mfcc; cosseno/média no wespk).

Métrica: acurácia por linha contra P1/P2 do gold, na melhor das 2 permutações.
Linha "ambos" (sobrepõe no tempo uma linha da outra faixa: o formato novo grava
o trecho cantado junto nas duas faixas) não conta. Triviais na mesma régua:
"tudo um cantor" (= fração da maioria) e alternância linha a linha.

    python eval/duet_diarize.py --stems --device cpu   # Demucs das que faltam
    python eval/duet_diarize.py                         # mede (só CPU)
Saída em eval_runs/duet-i5/ (fora do git).
"""
from __future__ import annotations

import argparse
import csv
import glob
import json
import os
import re
import shutil
import statistics
import sys
from pathlib import Path

import numpy as np

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[0]))
sys.path.insert(0, str(_HERE))

import usdx_parse  # noqa: E402

RUNS = _HERE.parents[0] / "eval_runs"
OUT = RUNS / "duet-i5"
SR = 16000
BOTH_OVERLAP = 0.25   # linha que divide >= 25% do tempo com a outra faixa = "ambos"
MIN_LINE_S = 0.5      # linha curta demais para embedding fica de fora


def slug(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", name).strip("_")[:80]


def scan(lib: str) -> list[dict]:
    """Duetos (linha 'P2' no .txt) com áudio na pasta; um chart por áudio
    (prefere o que tem [DUET] no nome)."""
    by_audio: dict[str, dict] = {}
    for root, _, files in os.walk(lib):
        for f in files:
            if not f.lower().endswith(".txt"):
                continue
            p = os.path.join(root, f)
            t = open(p, "rb").read().decode("latin-1")
            if not re.search(r"(?m)^P\s*2\s*$", t):
                continue
            hdr = dict(re.findall(r"(?m)^#([A-Z0-9]+):(.*)$", t))
            aud = os.path.join(root, (hdr.get("AUDIO") or hdr.get("MP3") or "").strip())
            if not os.path.isfile(aud):
                continue
            old = by_audio.get(aud)
            if old is None or ("[DUET]" in f and "[DUET]" not in os.path.basename(old["gold"])):
                by_audio[aud] = {"name": os.path.basename(root), "gold": p, "audio": aud}
    return sorted(by_audio.values(), key=lambda d: d["name"])


def cached_vocals(song: dict) -> Path | None:
    """vocals.wav já separado (Demucs) do MESMO arquivo de áudio."""
    own = OUT / "stems" / slug(song["name"]) / "vocals.wav"
    if own.exists():
        return own
    man = json.load(open(RUNS / "library_manifest.json", encoding="utf-8"))
    names = {slug(s["name"]) for s in man["songs"] if s["mp3"] == song["audio"]}
    for run in sorted(glob.glob(str(RUNS / "replay-seedset*"))):
        if "roformer" in run:
            continue
        for n in names:
            v = Path(run) / "cache" / n / "vocals.wav"
            if v.exists():
                return v
    return None


def make_stems(songs: list[dict], device: str) -> None:
    from pipeline.separate import separate_vocals
    for s in songs:
        if cached_vocals(s):
            continue
        dst = OUT / "stems" / slug(s["name"])
        tmp = dst / "demucs_tmp"
        st = separate_vocals(Path(s["audio"]), tmp, device=device)
        shutil.move(str(st.vocals), str(dst / "vocals.wav"))
        shutil.rmtree(tmp, ignore_errors=True)
        print(f"stem ok: {s['name']}", flush=True)


def gold_lines(gold: str) -> list[dict]:
    """Linhas com faixa 1/2, intervalo em s e marca 'ambos'."""
    ch = usdx_parse.read_file(gold)
    spb = ch.seconds_per_beat()
    out = []
    for ln in ch.lines:
        if ln.track not in (1, 2) or not ln.notes:
            continue
        a = ch.beat_to_time(ln.notes[0].start_beat)
        b = ch.beat_to_time(ln.notes[-1].start_beat + ln.notes[-1].duration)
        out.append({"track": ln.track, "t0": a, "t1": max(b, a + spb)})
    for x in out:
        ov = sum(max(0.0, min(x["t1"], y["t1"]) - max(x["t0"], y["t0"]))
                 for y in out if y["track"] != x["track"])
        x["both"] = ov >= BOTH_OVERLAP * (x["t1"] - x["t0"])
    return sorted(out, key=lambda x: x["t0"])


def best_acc(pred: np.ndarray, truth: np.ndarray) -> float:
    """Acurácia na melhor das 2 permutações (rótulos 0/1)."""
    a = float(np.mean(pred == truth))
    return max(a, 1.0 - a)


def feats_mfcc(segs: list[np.ndarray]) -> np.ndarray:
    import librosa
    v = []
    for y in segs:
        m = librosa.feature.mfcc(y=y, sr=SR, n_mfcc=20)
        v.append(np.concatenate([m.mean(1), m.std(1)]))
    v = np.array(v)
    return (v - v.mean(0)) / (v.std(0) + 1e-9)


_WESPK = None


def feats_wespk(segs: list[np.ndarray]) -> np.ndarray:
    global _WESPK
    import torch
    if _WESPK is None:
        os.environ["HF_HUB_OFFLINE"] = "1"
        from pyannote.audio import Model
        d = glob.glob(os.path.expanduser(
            r"~\.cache\huggingface\hub\models--pyannote--speaker-diarization-community-1"
            r"\snapshots\*\embedding"))
        if not d:
            raise SystemExit("embedding WeSpeaker não está em cache (não baixo nada)")
        _WESPK = Model.from_pretrained(d[0]).eval()
    v = []
    with torch.no_grad():
        for y in segs:
            v.append(_WESPK(torch.from_numpy(y).float()[None, None]).numpy()[0])
    v = np.array(v)
    return v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-9)


def cluster(x: np.ndarray, kind: str, cosine: bool) -> np.ndarray:
    from sklearn.cluster import AgglomerativeClustering, KMeans
    if kind == "kmeans":
        return KMeans(2, n_init=10, random_state=0).fit_predict(x)
    if cosine:
        return AgglomerativeClustering(2, metric="cosine", linkage="average").fit_predict(x)
    return AgglomerativeClustering(2, linkage="ward").fit_predict(x)


def measure(songs: list[dict]) -> list[dict]:
    import librosa
    rows = []
    for s in songs:
        voc = cached_vocals(s)
        if voc is None:
            print(f"sem stem, pulei: {s['name']}", flush=True)
            continue
        y, _ = librosa.load(str(voc), sr=SR, mono=True)
        lines = [ln for ln in gold_lines(s["gold"]) if ln["t1"] - ln["t0"] >= MIN_LINE_S]
        solo = [ln for ln in lines if not ln["both"]]
        segs = [y[int(ln["t0"] * SR):int(ln["t1"] * SR)] for ln in solo]
        keep = [i for i, g in enumerate(segs) if len(g) >= MIN_LINE_S * SR]
        solo, segs = [solo[i] for i in keep], [segs[i] for i in keep]
        truth = np.array([ln["track"] - 1 for ln in solo])
        if len(solo) < 4 or truth.min() == truth.max():
            print(f"poucas linhas solo ou um cantor só, pulei: {s['name']}", flush=True)
            continue
        alt = np.arange(len(solo)) % 2
        row = {"song": s["name"], "lines": len(lines), "both": len(lines) - len(solo),
               "solo": len(solo), "p1_frac": round(float(1 - truth.mean()), 3),
               "trivial": round(best_acc(np.zeros_like(truth), truth), 3),
               "alternate": round(best_acc(alt, truth), 3)}
        for fname, fn, cos in (("mfcc", feats_mfcc, False), ("wespk", feats_wespk, True)):
            x = fn(segs)
            for kind in ("kmeans", "agglo"):
                row[f"{fname}_{kind}"] = round(best_acc(cluster(x, kind, cos), truth), 3)
        print(json.dumps(row, ensure_ascii=False), flush=True)
        rows.append(row)
    return rows


def summarize(rows: list[dict]) -> str:
    cols = [c for c in rows[0] if c in ("trivial", "alternate") or "_" in c and c != "p1_frac"]
    out = [f"n = {len(rows)} duetos, {sum(r['solo'] for r in rows)} linhas solo, "
           f"{sum(r['both'] for r in rows)} 'ambos' fora",
           "método            média  mediana  >=0,8"]
    for c in cols:
        v = [r[c] for r in rows]
        out.append(f"{c:<16} {statistics.mean(v):6.3f}  {statistics.median(v):6.3f}  "
                   f"{sum(a >= 0.8 for a in v):3d}/{len(v)}")
    return "\n".join(out)


def _self_check() -> None:
    assert best_acc(np.array([1, 1, 0]), np.array([0, 0, 1])) == 1.0
    assert abs(best_acc(np.array([0, 0, 0, 0]), np.array([0, 0, 0, 1])) - 0.75) < 1e-9
    ch = usdx_parse.parse("#BPM:15\n#GAP:0\nP1\n: 0 2 0 a\n- 3\n: 4 2 0 b\nP2\n: 0 2 0 c\n- 10\n"
                          ": 10 2 0 d\nE\n")
    assert [(ln.track, ln.notes[0].text) for ln in ch.lines] == [(1, "a"), (1, "b"), (2, "c"), (2, "d")]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--lib", default=r"K:\Ultrastar Songs")
    ap.add_argument("--stems", action="store_true", help="separa (Demucs) o que falta e sai")
    ap.add_argument("--device", default="cpu")
    args = ap.parse_args()
    _self_check()
    OUT.mkdir(parents=True, exist_ok=True)
    songs = scan(args.lib)
    json.dump(songs, open(OUT / "duets.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{len(songs)} duetos com áudio", flush=True)
    if args.stems:
        make_stems(songs, args.device)
        return 0
    rows = measure(songs)
    with open(OUT / "results.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    s = summarize(rows)
    (OUT / "summary.txt").write_text(s + "\n", encoding="utf-8")
    print(s)
    return 0


if __name__ == "__main__":
    sys.exit(main())
