# -*- coding: utf-8 -*-
"""Simulação offline do C1 (fusão por linha, ctc_align.fuse_lines) sobre o cache.

Parte do resultado REAL do app (align_app.json, orquestração do main.py) e
aplica a função de produção com o Whisper em cache em dois cenários:
  prod   - só onde a arbitragem roda (mesmo gatilho do _align_stage_ctc), com o
           Whisper dela (align.json; falta -> align_verify.json);
  verify - Whisper simples (align_verify.json) em toda música com CTC, como o
           modo verificação (C7) faz.
Mede w_1s do harness por música e, nas linhas trocadas, a 1ª palavra contra o
chart (boa: errada > 1 s -> certa; ruim: o contrário). Só leitura; sem GPU.

  python eval/fusion_sim.py --run-dir eval_runs/replay-seedset-2_6_1
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
from pathlib import Path

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[0]))
sys.path.insert(0, str(_HERE))

import library_replay as lr  # noqa: E402
import usdx_parse  # noqa: E402
from main import CTC_RESCUE_LOW_FRAC  # noqa: E402
from pipeline import ctc_align as C  # noqa: E402
from pipeline.align import WordTiming, _load_lyrics_words_with_line_ends  # noqa: E402
from pipeline.proc_utils import ensure_ffmpeg_on_path  # noqa: E402


def _w1s(g, hyp):
    return lr.timing_stats(g, hyp, lr.match_words(g, hyp))["within_1s"]


def fuse(cache, song, g, base, other) -> dict:
    import whisperx

    _, line_ends, _ = _load_lyrics_words_with_line_ends(cache / "lyrics.txt", song.get("lang"))
    ts = [WordTiming(word=w["text"], start=w["start"], end=w["end"], score=w["score"] or 0.0,
                     is_line_end=le, source=w["source"]) for w, le in zip(base, line_ends)]
    silent = C.words_on_silence(ts, whisperx.load_audio(str(cache / "vocals.wav")))
    before = [w.start for w in ts]
    n = C.fuse_lines(ts, other, silent, C.line_start_disagreement(ts, other))
    gi = {j: i for i, j in lr.match_words(g, base)}
    good = bad = 0
    for k in (k for k in range(len(ts)) if (k == 0 or ts[k - 1].is_line_end) and k in gi):
        if before[k] != ts[k].start:
            ok0 = abs(before[k] - g[gi[k]]["start"]) <= 1.0
            ok1 = abs(ts[k].start - g[gi[k]]["start"]) <= 1.0
            good, bad = good + (ok1 and not ok0), bad + (ok0 and not ok1)
    return dict(w=_w1s(g, lr._timings_to_dicts(ts)), n=n, good=good, bad=bad)


def main() -> None:
    root = _HERE.parents[0]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--run-dir", type=Path, default=root / "eval_runs" / "replay-seedset-2_6_1")
    ap.add_argument("--manifest", type=Path, default=root / "eval_runs" / "library_manifest.json")
    args = ap.parse_args()
    ensure_ffmpeg_on_path()
    man = {s["name"]: s for s in json.loads(args.manifest.read_text(encoding="utf-8"))["songs"]}

    rows = []
    for p in sorted((args.run_dir / "results-app").glob("*.json")):
        if p.name.endswith(".error.json"):
            continue
        song = man[json.loads(p.read_text(encoding="utf-8"))["song"]]
        cache = args.run_dir / "cache" / lr.slugify(song["name"])
        app = json.loads((cache / "align_app.json").read_text(encoding="utf-8"))
        g = lr.gold_words(usdx_parse.read_file(song["gold"]))
        base = app["words"]
        r = dict(song=song["name"], w0=_w1s(g, base))
        if app["aligner_used"] == "ctc":
            raw = json.loads((cache / "align_ctc.json").read_text(encoding="utf-8"))["words"]
            arb = C.should_try_whisper_fallback(raw, low_frac_threshold=CTC_RESCUE_LOW_FRAC)
            load = lambda f: json.loads((cache / f).read_text(encoding="utf-8"))["words"]  # noqa: E731
            ver = fuse(cache, song, g, base, load("align_verify.json")) if (cache / "align_verify.json").exists() else None
            r["verify"] = ver
            r["prod"] = (fuse(cache, song, g, base, load("align.json")) if (cache / "align.json").exists()
                         else ver) if arb else None
        rows.append(r)

    base = [r["w0"] for r in rows]
    print(f"musicas: {len(rows)} | CTC mantido: {sum('verify' in r for r in rows)}"
          f" | arbitragem roda: {sum(r.get('prod') is not None for r in rows)}")
    for name in ("base", "prod", "verify"):
        xs = [(r.get(name) or {}) for r in rows]
        vals = [x.get("w", r["w0"]) for x, r in zip(xs, rows)]
        print(f"{name:7s} media={statistics.mean(vals):.4f} mediana={statistics.median(vals):.4f}"
              f" colapsos(<0,5)={sum(v < 0.5 for v in vals)}"
              f" melhora>0,05={sum(v - b > 0.05 for v, b in zip(vals, base))}"
              f" piora>0,05={sum(b - v > 0.05 for v, b in zip(vals, base))}"
              f" | linhas trocadas={sum(x.get('n', 0) for x in xs)}"
              f" boas={sum(x.get('good', 0) for x in xs)} ruins={sum(x.get('bad', 0) for x in xs)}")
    for r in rows:
        for name in ("prod", "verify"):
            x = r.get(name)
            if x and x["n"]:
                print(f"  {name:6s} {r['song'][:50]:50s} linhas={x['n']:2d} boas={x['good']} ruins={x['bad']}"
                      f" w_1s {r['w0']:.3f} -> {x['w']:.3f}")


if __name__ == "__main__":
    main()
