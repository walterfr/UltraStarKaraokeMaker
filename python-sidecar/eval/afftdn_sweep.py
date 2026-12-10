"""
afftdn_sweep.py
Mede a ideia de backlog "pré-filtro de redução de ruído FFT na voz" (ffmpeg
`afftdn`) antes do pitch, nos stems cacheados de um run do harness, só na CPU.

Para cada música e variante (base = vocals.wav cru; as outras = vocals.wav
passado pelo afftdn num wav temporário em --tmp, apagado em seguida):
  - pitch: PitchExtractor() de produção (65-1050 Hz) na música inteira, mesma
    métrica do harness dentro das notas do gold (`pitch_key_sweep.score`:
    corr de contorno, ±2 st mod 12, cobertura);
  - voicing: fração dos quadros dentro das notas do gold que saem vozeados e
    fração dos quadros FORA das notas que saem vozeados (falso positivo);
  - fim das palavras: as palavras do CTC do align_app.json (app, já em cache)
    passam pelo mesmo `sustain_limit` + `extract_word_track` +
    `extend_end_while_voiced` do build_notes; erro do fim contra o gold igual
    ao `end` do harness (`timing_stats`). Só músicas com results-app/ medido.

    python eval/afftdn_sweep.py --run-dir <eval_runs/replay-seedset-2_6_1> \
        --manifest <eval_runs/library_manifest.json> --out <pasta> --tmp <pasta temporária>
"""
import argparse
import json
import os
import statistics
import subprocess
import sys
from pathlib import Path

os.environ.setdefault("CUDA_VISIBLE_DEVICES", "")

import numpy as np

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[0]))
sys.path.insert(0, str(_HERE))

import library_replay as lr  # noqa: E402
import usdx_parse  # noqa: E402
from pitch_key_sweep import _median, score  # noqa: E402

# Com tn=1 o nr quase não importa (nr=30 e nr=70 com nf=-80 dão o mesmo sinal:
# ~-10 dB nos 30% de quadros mais baixos, 0 dB nos altos). nr30f40 é o forte,
# sem rastreio: ~-45 dB nos quadros baixos, -0,05 dB nos altos (Aerosmith, 60 s).
VARIANTS = {
    "base": None,
    "nr12": "afftdn=nr=12:nf=-50:tn=1",   # padrão do afftdn + rastreio
    "nr70": "afftdn=nr=70:nf=-80:tn=1",   # o do backlog
    "nr30f40": "afftdn=nr=30:nf=-40",     # forte
}
# O afftdn atrasa a saída 25 ms (1102 amostras a 44,1 kHz, medido por
# correlação cruzada): sem compensar, todo quadro de pitch sai 25 ms atrasado.
DELAY_S = 0.025
CTC_SOURCES = ("ctc", "ctc_low", "confirmed")


def filtered(src: Path, af: str, dst: Path) -> int:
    """Grava `src` filtrado em `dst`, compensando o atraso; devolve o atraso
    que sobrou (amostras, correlação cruzada em 10 s do meio; 0 = alinhado)."""
    import soundfile as sf
    from scipy.signal import correlate
    from pipeline.proc_utils import ffmpeg_exe
    sr = sf.info(str(src)).samplerate
    n = round(DELAY_S * sr)
    subprocess.run([ffmpeg_exe(), "-v", "error", "-y", "-i", str(src), "-af",
                    f"{af},atrim=start_sample={n},apad=pad_len={n}", "-c:a", "pcm_s16le", str(dst)], check=True)
    a, _ = sf.read(str(src), always_2d=True)
    b, _ = sf.read(str(dst), always_2d=True)
    mid = a.shape[0] // 2
    x, y = a[mid:mid + 10 * sr].mean(1), b[mid - 2048:mid + 10 * sr + 2048].mean(1)
    return int(np.argmax(correlate(y, x, mode="valid", method="fft"))) - 2048


def end_errors(ex, wav: Path, words: list[dict], gwords: list[dict]) -> dict:
    from pipeline.build_song import extend_end_while_voiced, sustain_limit
    hyp, ext = [], []
    for i, w in enumerate(words):
        end = max(w["start"] + 0.01, w["end"])
        new = end
        if w.get("source") in CTC_SOURCES:
            nxt = words[i + 1]["start"] if i + 1 < len(words) else None
            limit = sustain_limit(end, nxt)
            if limit is not None:
                new = extend_end_while_voiced(ex.extract_word_track(str(wav), w["start"], limit), end, limit)
        ext.append(new - end)
        hyp.append({**w, "end": new})
    st = lr.timing_stats(gwords, hyp, lr.match_words(gwords, hyp))["end"] or {}
    return {"end_med_ms": st.get("median_ms"), "end_mae_ms": st.get("mae_ms"),
            "end_bias_ms": st.get("bias_ms"), "ext_words": sum(1 for x in ext if x > 0),
            "ext_s": round(sum(ext), 3)}


def measure(ex, wav: Path, notes, words, gwords) -> dict:
    import soundfile as sf
    tr = ex.extract_word_track(str(wav), 0.0, sf.info(str(wav)).duration)
    out = score(notes, tr.timestamps, tr.pitch_hz, tr.confidence, tr.voicing, _median)
    in_notes = np.zeros(tr.timestamps.size, bool)
    for a, b, _ in notes:
        in_notes |= (tr.timestamps >= a) & (tr.timestamps < b)
    out["voiced_in"] = float(tr.voicing[in_notes].mean()) if in_notes.any() else None
    out["voiced_out"] = float(tr.voicing[~in_notes].mean()) if (~in_notes).any() else None
    if words is not None:
        out.update(end_errors(ex, wav, words, gwords))
    return out


def _stats(vals):
    return f"{statistics.mean(vals):.3f}/{statistics.median(vals):.3f}" if vals else "-"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--run-dir", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True, help="pasta do JSON por música (retomável)")
    ap.add_argument("--tmp", type=Path, required=True, help="pasta dos wav filtrados temporários")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    args.tmp.mkdir(parents=True, exist_ok=True)

    from pipeline.pitch import PitchExtractor
    ex = PitchExtractor()
    man = {s["name"]: s for s in json.loads(args.manifest.read_text(encoding="utf-8"))["songs"]}
    rows = []
    for p in sorted((args.run_dir / "results").glob("*.json")):
        if p.name.endswith(".error.json"):
            continue
        s = man.get(json.loads(p.read_text(encoding="utf-8"))["song"])
        if not s:
            continue
        slug = lr.slugify(s["name"])
        rj = args.out / f"{slug}.json"
        if rj.exists():
            rows.append(json.loads(rj.read_text(encoding="utf-8")))
            continue
        cache = args.run_dir / "cache" / slug
        chart = usdx_parse.read_file(s["gold"])
        notes, gwords = lr.gold_notes(chart), lr.gold_words(chart)
        words = None
        if (args.run_dir / "results-app" / f"{slug}.json").exists() and (cache / "align_app.json").exists():
            words = json.loads((cache / "align_app.json").read_text(encoding="utf-8"))["words"]
        row = {"song": s["name"]}
        for var, af in VARIANTS.items():
            wav = cache / "vocals.wav"
            if af:
                wav = args.tmp / f"{slug}_{var}.wav"
                lag = filtered(cache / "vocals.wav", af, wav)
            try:
                row[var] = measure(ex, wav, notes, words, gwords)
                if af:
                    row[var]["lag"] = lag
            finally:
                if af:
                    wav.unlink(missing_ok=True)
        rj.write_text(json.dumps(row, ensure_ascii=False, indent=1), encoding="utf-8")
        rows.append(row)
        lr.log(f"[{len(rows)}] {s['name']}: " + " ".join(
            f"{v}=corr {row[v].get('corr', float('nan')):.3f}/end {row[v].get('end_med_ms')}" for v in VARIANTS))

    (args.out / "afftdn_sweep.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n{len(rows)} músicas")
    print("variante  corr méd/med  mod12 méd/med  cobert.  vozeado dentro/fora  corr +/-  mod12 +/-  "
          "end_med méd/med ms  end_mae méd ms  end +/- (>10 ms)  palavras esticadas  s esticados")
    for var in VARIANTS:
        ok = [r for r in rows if "corr" in r[var] and "corr" in r["base"]]
        c = [r[var]["corr"] for r in ok]
        m = [r[var]["mod12"] for r in ok]
        cu = sum(1 for r in ok if r[var]["corr"] - r["base"]["corr"] > 0.02)
        cd = sum(1 for r in ok if r["base"]["corr"] - r[var]["corr"] > 0.02)
        mu = sum(1 for r in ok if r[var]["mod12"] - r["base"]["mod12"] > 0.005)
        md = sum(1 for r in ok if r["base"]["mod12"] - r[var]["mod12"] > 0.005)
        cov = statistics.mean(r[var]["coverage"] for r in rows)
        vin = statistics.mean(r[var]["voiced_in"] for r in rows if r[var]["voiced_in"] is not None)
        vout = statistics.mean(r[var]["voiced_out"] for r in rows if r[var]["voiced_out"] is not None)
        en = [r for r in rows if r[var].get("end_med_ms") is not None]
        em = [r[var]["end_med_ms"] for r in en]
        ea = [r[var]["end_mae_ms"] for r in en]
        eu = sum(1 for r in en if r["base"]["end_mae_ms"] - r[var]["end_mae_ms"] > 10)
        ed = sum(1 for r in en if r[var]["end_mae_ms"] - r["base"]["end_mae_ms"] > 10)
        print(f"{var:8s}  {_stats(c)}  {_stats(m)}  {cov:.3f}    {vin:.3f}/{vout:.3f}          "
              f"{cu}/{cd}      {mu}/{md}      {statistics.mean(em):.1f}/{statistics.median(em):.1f}"
              f"          {statistics.mean(ea):.1f}           {eu}/{ed}             "
              f"{sum(r[var]['ext_words'] for r in en)}             {sum(r[var]['ext_s'] for r in en):.1f}"
              f"  (n pitch={len(ok)}, n end={len(en)})")


if __name__ == "__main__":
    main()
