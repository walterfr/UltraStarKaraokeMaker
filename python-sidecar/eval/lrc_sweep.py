"""
lrc_sweep.py
Mede, na CPU e sem GPU, como o .lrc restringe o CTC (item C3 do AGENTS.md):
partição dura (lrc_blocks, LRC_MODE "hard") contra âncoras com folga
(align_anchored, "soft" com tolerância N s), com o .lrc tirado do gold e
deslocado por linha em até ±J s (library_replay.gold_lrc_text, mesma semente
do harness). Roda o ponto de entrada real (align_lyrics_ctc_to_audio) com as
emissões já guardadas em cache/<música>/emissions_ctc.pt (star_sweep.py):
mede só o CTC cru, sem resgates nem Whisper. Música sem emissões é pulada.

Caminhos: "lrclib" = .lrc não aprovado (o que o harness --lrc gold mede:
global primeiro, .lrc só se verified_lrc_starts confirmar); "strict" = .lrc
aprovado/strict_lrc (o .lrc restringe direto).

    python eval/lrc_sweep.py --run-dir eval_runs/replay-seedset-2_6_1 --out %TEMP%/lrc_sweep.json
"""
import argparse
import json
import statistics
import sys
import tempfile
from pathlib import Path

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[0]))
sys.path.insert(0, str(_HERE))

import library_replay as lr  # noqa: E402
import usdx_parse  # noqa: E402

JITTERS = (0.0, 0.5, 1.0, 2.0)
METHODS = ("hard", "soft1", "soft2", "soft3")  # softN = tolerância de N s


def main() -> None:
    root = _HERE.parents[0]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--run-dir", type=Path, default=root / "eval_runs" / "replay-seedset-2_6_1")
    ap.add_argument("--manifest", type=Path, default=root / "eval_runs" / "library_manifest.json")
    ap.add_argument("--out", type=Path, default=Path(tempfile.gettempdir()) / "lrc_sweep.json")
    ap.add_argument("--paths", default="lrclib,strict")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    import torch
    import whisperx
    from pipeline import ctc_align as C

    man = {s["name"]: s for s in json.loads(args.manifest.read_text(encoding="utf-8"))["songs"]}
    tmp = Path(tempfile.mkdtemp(prefix="lrc_sweep_"))
    rows, skipped = [], 0
    for p in sorted((args.run_dir / "results").glob("*.json")):
        if p.name.endswith(".error.json"):
            continue
        s = man.get(json.loads(p.read_text(encoding="utf-8"))["song"])
        cache = args.run_dir / "cache" / lr.slugify(s["name"]) if s else None
        if not cache or not (cache / "lyrics.txt").exists() or not (cache / "emissions_ctc.pt").exists():
            skipped += 1
            continue
        chart = usdx_parse.read_file(s["gold"])
        gwords = lr.gold_words(chart)
        language = lr.normalize_language(chart.language)
        em, frame_s = torch.load(cache / "emissions_ctc.pt")
        audio = whisperx.load_audio(str(cache / "vocals.wav"))
        C.compute_emissions = lambda *a, **k: (em.clone(), frame_s)
        whisperx.load_audio = lambda *a, **k: audio

        def run(lrc_path, strict, method):
            C.LRC_ANCHOR_TOL_S = float(method[4:]) if method.startswith("soft") else 1.0
            mode = "soft" if method.startswith("soft") else "hard"
            tim = C.align_lyrics_ctc_to_audio(cache / "vocals.wav", cache / "lyrics.txt", language, "cpu",
                                              synced_lyrics_path=lrc_path, strict_lrc=strict, lrc_mode=mode)
            if tim is None:
                return None
            hyp = lr._timings_to_dicts(tim)
            st = lr.timing_stats(gwords, hyp, lr.match_words(gwords, hyp))
            return (st["within_1s"], st["onset"]["median_ms"] if st["onset"] else None)

        row = {"song": s["name"], "none": run(None, False, "hard")}
        for j in JITTERS:
            lrc = tmp / f"j{j:g}.lrc"
            lrc.write_text(lr.gold_lrc_text(gwords, j), encoding="utf-8")
            for path in args.paths.split(","):
                for m in METHODS:
                    row[f"{path}|{j:g}|{m}"] = run(lrc, path == "strict", m)
        rows.append(row)
        lr.log(f"[{len(rows)}] {s['name']}: none={row['none'][0] if row['none'] else '-'} " + " ".join(
            f"{k}={v[0]:.3f}" for k, v in row.items() if k not in ("song", "none") and v and k.endswith("|hard")))
        args.out.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
        if args.limit and len(rows) >= args.limit:
            break

    print(f"\n{len(rows)} músicas ({skipped} sem emissões/letra puladas). "
          "w_1s média/mediana, colapsos (<0,5), onset mediano (mediana das músicas), "
          "melhora/piora (>0,05) contra hard do mesmo caminho e jitter")
    ok = [r for r in rows if r["none"]]
    w = [r["none"][0] for r in ok]
    print(f"sem .lrc: {statistics.mean(w):.3f} / {statistics.median(w):.3f}  col {sum(x < 0.5 for x in w)}")
    for path in args.paths.split(","):
        for j in JITTERS:
            for m in METHODS:
                k, base = f"{path}|{j:g}|{m}", f"{path}|{j:g}|hard"
                ok = [r for r in rows if r.get(k) and r.get(base)]
                w = [r[k][0] for r in ok]
                d = [r[k][0] - r[base][0] for r in ok]
                on = [r[k][1] for r in ok if r[k][1] is not None]
                print(f"{path:>6} ±{j:<3g} {m:>5}: {statistics.mean(w):.3f} / {statistics.median(w):.3f}  "
                      f"col {sum(x < 0.5 for x in w):2d}  onset {statistics.median(on):5.1f} ms  "
                      f"+{sum(x > 0.05 for x in d)} -{sum(x < -0.05 for x in d)}  (n={len(ok)})")


if __name__ == "__main__":
    main()
