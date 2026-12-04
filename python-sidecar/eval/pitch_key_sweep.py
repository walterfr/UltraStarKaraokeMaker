"""
pitch_key_sweep.py
Mede os itens I1 e I2 do AGENTS.md (ideias do UltraSinger PRs #334/#333) nos
stems cacheados de um run do harness, só na CPU (SwiftF0 e librosa):

I1 (pitch): variantes do resumo por nota dentro das fronteiras das notas do
gold, com a mesma métrica do harness (`pitch_metrics`: corr de contorno e
acerto ±2 st mod 12, medianas subtraídas):
  base   = produção (faixa do modelo 46,875-2093,75 Hz, mediana dos vozeados)
  mask   = quadros fora de 65-1050 Hz (C2-C6) com confiança 0 (pós-filtro)
  band   = fmin/fmax 65/1050 passados ao modelo (ele escolhe dentro da faixa)
  vote   = voto ponderado pela confiança (semitom arredondado) em vez da mediana
  mask+vote, band+vote
Também conta notas do gold acima de C6 (pitch > 24) e quadros vozeados acima
de 1050 Hz dentro das notas (o que o teto cortaria).

I2 (#KEY): tom do instrumental (no_vocals.wav) nos primeiros 90 s (produção
antiga) × música inteira sem quadros com RMS < 1e-3. Referência: tom da
melodia do gold (histograma de classes de altura ponderado pela duração,
mesmos perfis de Krumhansl). Nenhum chart da biblioteca gold tem #KEY.

    python eval/pitch_key_sweep.py --run-dir eval_runs/replay-seedset-2_6_1 --out <dir fora de eval_runs>
"""
import argparse
import json
import math
import os
import statistics
import sys
from pathlib import Path

os.environ.setdefault("CUDA_VISIBLE_DEVICES", "")

import numpy as np

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[0]))
sys.path.insert(0, str(_HERE))

import library_replay as lr  # noqa: E402
import usdx_parse  # noqa: E402

LO_HZ, HI_HZ = 65.0, 1050.0
VARIANTS = ("base", "mask", "band", "vote", "mask+vote", "band+vote")


def _midi(hz):
    return 69.0 + 12.0 * np.log2(np.asarray(hz, float) / 440.0)


def _median(hz, conf):
    return float(np.median(_midi(hz)))


def _vote(hz, conf):
    m = _midi(hz)
    bins = np.round(m).astype(int)
    w = {}
    for b, c in zip(bins, conf):
        w[b] = w.get(b, 0.0) + float(c)
    win = max(w, key=w.get)
    return float(np.median(m[bins == win]))


def score(notes, t, hz, conf, voicing, summarize):
    """Mesma conta de lr.pitch_metrics, com o resumo por nota trocável."""
    gold_p, est = [], []
    for s, e, p in notes:
        mask = (t >= s) & (t < e) & voicing & (hz > 0)
        if mask.sum() < 2:
            continue
        est.append(summarize(hz[mask], conf[mask]))
        gold_p.append(p)
    out = {"coverage": len(gold_p) / len(notes) if notes else 0.0}
    if len(gold_p) < 10:
        return out
    g = np.array(gold_p, float) - np.median(gold_p)
    c = np.array(est, float) - np.median(est)
    d = np.abs(c - g) % 12.0
    d = np.minimum(d, 12.0 - d)
    out["mod12"] = float(np.mean(d <= 2))
    out["corr"] = float(np.corrcoef(g, c)[0, 1]) if g.std() and c.std() else 0.0
    return out


def tracks(vocals: Path, cache: Path):
    if cache.exists():
        d = np.load(cache)
        return {k: d[k] for k in d.files}
    import soundfile as sf
    from pipeline.pitch import PitchExtractor
    dur = sf.info(str(vocals)).duration
    a = PitchExtractor(fmin=46.875, fmax=2093.75).extract_word_track(str(vocals), 0.0, dur)  # faixa antiga
    b = PitchExtractor(fmin=LO_HZ, fmax=HI_HZ).extract_word_track(str(vocals), 0.0, dur)
    d = {"t": a.timestamps, "hz": a.pitch_hz, "conf": a.confidence, "voicing": a.voicing,
         "hz_b": b.pitch_hz, "conf_b": b.confidence, "voicing_b": b.voicing}
    np.savez_compressed(cache, **d)
    return d


def key_full_song(path) -> str | None:
    """Candidato do I2: música inteira, sem quadros com RMS < 1e-3."""
    import librosa
    from pipeline.beatgrid import detect_key_from_chroma
    y, sr = librosa.load(str(path), sr=22050, mono=True)
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
    rms = librosa.feature.rms(y=y, hop_length=512)[0]
    n = min(chroma.shape[1], rms.size)
    keep = rms[:n] >= 1e-3
    return detect_key_from_chroma(chroma[:, :n][:, keep].mean(axis=1)) if keep.any() else None


def gold_key(chart) -> str | None:
    from pipeline.beatgrid import detect_key_from_chroma
    hist = np.zeros(12)
    for line in chart.lines:
        for n in line.notes:
            if n.kind in ("normal", "golden"):
                hist[n.pitch % 12] += n.duration  # pitch 0 = C4 -> classe C
    return detect_key_from_chroma(hist)


def relative_ok(a, b) -> bool:
    """Mesmo tom ou relativo (C major ~ A minor: mesma armadura)."""
    from pipeline.beatgrid import parse_key_string
    pa, pb = parse_key_string(a), parse_key_string(b)
    if not pa or not pb:
        return False
    sig = lambda r, m: r % 12 if m == "major" else (r + 3) % 12  # noqa: E731
    return sig(*pa) == sig(*pb)


def main() -> None:
    root = _HERE.parents[0]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--run-dir", type=Path, default=root / "eval_runs" / "replay-seedset-2_6_1")
    ap.add_argument("--manifest", type=Path, default=root / "eval_runs" / "library_manifest.json")
    ap.add_argument("--out", type=Path, required=True, help="pasta para os caches de pitch e o JSON")
    ap.add_argument("--skip-key", action="store_true")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    from pipeline.beatgrid import detect_musical_key

    man = {s["name"]: s for s in json.loads(args.manifest.read_text(encoding="utf-8"))["songs"]}
    rows = []
    for p in sorted((args.run_dir / "results").glob("*.json")):
        if p.name.endswith(".error.json"):
            continue
        s = man.get(json.loads(p.read_text(encoding="utf-8"))["song"])
        if not s:
            continue
        slug = lr.slugify(s["name"])
        cache = args.run_dir / "cache" / slug
        chart = usdx_parse.read_file(s["gold"])
        notes = lr.gold_notes(chart)
        d = tracks(cache / "vocals.wav", args.out / f"{slug}.npz")
        old = np.load(cache / "pitch.npz")["voicing"].astype(bool)
        n = min(old.size, d["voicing"].size)
        row = {"song": s["name"], "voicing_agree": float(np.mean(old[:n] == d["voicing"][:n])),
               "gold_above_c6": sum(1 for _, _, q in notes if q > 24), "gold_notes": len(notes)}
        in_notes = np.zeros(d["t"].size, bool)
        for a, b, _ in notes:
            in_notes |= (d["t"] >= a) & (d["t"] < b)
        v = d["voicing"] & in_notes
        row["voiced_in_notes"] = int(v.sum())
        row["voiced_above_hi"] = int((v & (d["hz"] > HI_HZ)).sum())
        row["voiced_below_lo"] = int((v & (d["hz"] < LO_HZ)).sum())
        inband = (d["hz"] >= LO_HZ) & (d["hz"] <= HI_HZ)
        for var in VARIANTS:
            summ = _vote if var.endswith("vote") else _median
            if var.startswith("band"):
                tr = (d["hz_b"], d["conf_b"], d["voicing_b"])
            elif var.startswith("mask"):
                tr = (d["hz"], np.where(inband, d["conf"], 0.0), d["voicing"] & inband)
            else:
                tr = (d["hz"], d["conf"], d["voicing"])
            row[var] = score(notes, d["t"], *tr, summ)
        if not args.skip_key:
            inst = cache / "no_vocals.wav"
            row["key_gold"] = gold_key(chart)
            row["key_old"] = detect_musical_key(inst)
            row["key_new"] = key_full_song(inst)
        rows.append(row)
        lr.log(f"[{len(rows)}] {s['name']}: " + " ".join(
            f"{v}={row[v].get('mod12', float('nan')):.3f}" for v in VARIANTS)
            + ("" if args.skip_key else f" key gold={row['key_gold']} old={row['key_old']} new={row['key_new']}"))

    (args.out / "pitch_key_sweep.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n{len(rows)} músicas; concordância de voicing com o pitch.npz do run: "
          f"{statistics.mean(r['voicing_agree'] for r in rows):.4f}")
    tot = sum(r["voiced_in_notes"] for r in rows)
    print(f"notas gold acima de C6: {sum(r['gold_above_c6'] for r in rows)} de "
          f"{sum(r['gold_notes'] for r in rows)} em {sum(1 for r in rows if r['gold_above_c6'])} músicas; "
          f"quadros vozeados dentro das notas > {HI_HZ:.0f} Hz: {sum(r['voiced_above_hi'] for r in rows)}/{tot}, "
          f"< {LO_HZ:.0f} Hz: {sum(r['voiced_below_lo'] for r in rows)}/{tot}")
    print("variante     corr méd/mediana   ±2st mod12 méd/mediana   cobertura   melhora/piora mod12 (>0,02)")
    for var in VARIANTS:
        ok = [r for r in rows if "mod12" in r[var] and "mod12" in r["base"]]
        c = [r[var]["corr"] for r in ok]
        m = [r[var]["mod12"] for r in ok]
        up = sum(1 for r in ok if r[var]["mod12"] - r["base"]["mod12"] > 0.02)
        dn = sum(1 for r in ok if r["base"]["mod12"] - r[var]["mod12"] > 0.02)
        cov = statistics.mean(r[var]["coverage"] for r in rows)
        print(f"{var:11s}  {statistics.mean(c):.3f}/{statistics.median(c):.3f}        "
              f"{statistics.mean(m):.3f}/{statistics.median(m):.3f}              "
              f"{cov:.3f}       {up}/{dn}  (n={len(ok)})")
    if not args.skip_key:
        for k in ("key_old", "key_new"):
            ex = sum(1 for r in rows if r[k] == r["key_gold"])
            rel = sum(1 for r in rows if relative_ok(r[k], r["key_gold"]))
            print(f"{k}: igual ao tom da melodia do gold {ex}/{len(rows)}, mesma armadura {rel}/{len(rows)}")
        print(f"old == new: {sum(1 for r in rows if r['key_old'] == r['key_new'])}/{len(rows)}")


if __name__ == "__main__":
    main()
