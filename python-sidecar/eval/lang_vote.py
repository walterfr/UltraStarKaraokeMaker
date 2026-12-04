"""
lang_vote.py
Mede o item D3 do AGENTS.md (idioma por votação, ideia do UltraSinger PR #332)
nos stems de voz cacheados de um run do harness, contra o #LANGUAGE do gold:

  first30  = o que o whisperx faz com language=None (primeiros 30 s do stem)
  voteK    = `align.voiced_windows` (sem silêncio, janelas de 30 s espaçadas,
             até K) + `align.vote_language` (soma das probabilidades)
  voteall  = todas as janelas

Só o encoder do Whisper roda, com o modelo do app (`main.resolve_whisper_model`).

    python eval/lang_vote.py --out <dir fora de eval_runs> [--device cuda]
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[0]))
sys.path.insert(0, str(_HERE))

import library_replay as lr  # noqa: E402
import usdx_parse  # noqa: E402

# #LANGUAGE do gold -> código do Whisper
GOLD_LANG = {
    "english": "en", "portuguese": "pt", "português": "pt", "spanish": "es",
    "español": "es", "german": "de", "deutsch": "de", "french": "fr",
    "italian": "it", "swedish": "sv", "dutch": "nl", "norwegian": "no",
    "finnish": "fi", "danish": "da", "polish": "pl", "japanese": "ja",
}


def main():
    root = _HERE.parents[0]
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", type=Path, default=root / "eval_runs" / "replay-seedset-2_6_1")
    ap.add_argument("--manifest", type=Path, default=root / "eval_runs" / "library_manifest.json")
    ap.add_argument("--seed-set", type=Path, default=root / "eval_runs" / "seed_jul59.json")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--device", default="cuda")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    import main as M
    import whisperx
    from pipeline import align as A
    from whisperx.audio import N_SAMPLES

    size = M.resolve_whisper_model("auto", args.device)
    ctype = "float16" if args.device == "cuda" else "int8"
    model = A._get_whisper_model(size, args.device, ctype).model
    print(f"modelo {size} em {args.device}")

    man = {s["name"]: s for s in json.loads(args.manifest.read_text(encoding="utf-8"))["songs"]}
    seeds = [s["folder"] for s in json.loads(args.seed_set.read_text(encoding="utf-8"))["songs"]]
    rows = []
    for name in seeds:
        s = man.get(name)
        cache = args.run_dir / "cache" / lr.slugify(name)
        if not s or not (cache / "vocals.wav").exists():
            print(f"pula {name}")
            continue
        raw = (usdx_parse.read_file(s["gold"]).language or "").strip()
        gold = GOLD_LANG.get(raw.lower(), raw.lower() if len(raw) == 2 else None)
        if not gold:
            print(f"sem idioma mapeado: {name} ({raw!r})")
            continue
        cached = args.out / f"{lr.slugify(name)}.json"
        if cached.exists():
            rows.append(json.loads(cached.read_text(encoding="utf-8")))
            continue
        audio = whisperx.load_audio(str(cache / "vocals.wav"))
        row = {
            "song": name, "gold": gold,
            "first30": A.window_language_probs(model, audio[:N_SAMPLES]),
            "windows": [A.window_language_probs(model, c)
                        for c in A.voiced_windows(audio, max_windows=None)],
        }
        cached.write_text(json.dumps(row), encoding="utf-8")
        rows.append(row)
        print(f"{name}: gold {gold}")

    def pick(row, variant):
        if variant == "first30":
            return A.vote_language([row["first30"]])
        w = row["windows"]
        k = None if variant == "voteall" else int(variant[4:])
        if k and len(w) > k:
            w = [w[i] for i in np.linspace(0, len(w) - 1, k).round().astype(int)]
        return A.vote_language(w)

    variants = ("first30", "vote3", "vote5", "voteall")
    res = {v: [pick(r, v) for r in rows] for v in variants}
    print(f"\nn = {len(rows)}; idiomas do gold: "
          f"{ {g: sum(r['gold'] == g for r in rows) for g in sorted({r['gold'] for r in rows})} }")
    for v in variants:
        ok = sum(1 for r, p in zip(rows, res[v]) if p and p[0] == r["gold"])
        none = sum(1 for p in res[v] if p is None)
        print(f"{v:8s} acerto {ok}/{len(rows)}  (None: {none})")
    print("\nerros / divergências (gold: first30 | vote3 | vote5 | voteall):")
    for i, r in enumerate(rows):
        cells = [res[v][i] for v in variants]
        if any(c is None or c[0] != r["gold"] for c in cells):
            fmt = " | ".join("None" if c is None else f"{c[0]} {c[1]:.2f}" for c in cells)
            print(f"  {r['song']} ({r['gold']}, {len(r['windows'])} jan.): {fmt}")
    print("\nconfiança do vote5 quando acerta × erra:")
    for good in (True, False):
        ps = sorted(p[1] for r, p in zip(rows, res["vote5"]) if p and (p[0] == r["gold"]) == good)
        if ps:
            print(f"  {'acerta' if good else 'erra  '} n={len(ps)} min {ps[0]:.2f} mediana {ps[len(ps)//2]:.2f} max {ps[-1]:.2f}")


if __name__ == "__main__":
    main()
