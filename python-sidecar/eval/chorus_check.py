"""
chorus_check.py
Item C5 do AGENTS.md: a letra colada da web costuma omitir repetições do
refrão ("[Refrão x2]" ou escrito uma vez só). Mede, sem GPU, o aviso de
produção ctc_align.unwritten_repeats: quanto acusa letra incompleta e quanto
acusa letra completa (falso positivo).

A letra do harness é a do próprio gold (completa), então a omissão é
simulada: blocos de 2+ linhas que repetem um bloco anterior são apagados
("omit_all") ou só o maior deles ("omit_one"). O CTC global (curinga grátis,
sem .lrc, sem resgates) roda de novo sobre as emissões em cache
(cache/<música>/emissions_ctc.pt, geradas pelo star_sweep) - tudo na CPU.

    python eval/chorus_check.py --run-dir eval_runs/replay-seedset-2_6_1 --out <arquivo.json>
"""
import argparse
import json
import re
import sys
import tempfile
from pathlib import Path

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[0]))
sys.path.insert(0, str(_HERE))

import library_replay as lr  # noqa: E402
import usdx_parse  # noqa: E402


def _norm(line: str) -> str:
    return re.sub(r"[^\w]+", " ", line.lower()).strip()


def repeated_block_spans(lines: list[str], min_lines: int = 2) -> list[tuple[int, int]]:
    """(i0, i1) de cada bloco de `min_lines`+ linhas que repete, na mesma
    ordem, um trecho ANTERIOR da letra (sem sobreposição) - o que a letra da
    web costuma omitir. Guloso da esquerda para a direita, maior bloco."""
    norm = [_norm(x) for x in lines]
    n, spans, i = len(norm), [], 0
    while i < n:
        best = 0
        if norm[i]:
            for j in range(i):
                k = 0
                while i + k < n and j + k < i and norm[i + k] and norm[j + k] == norm[i + k]:
                    k += 1
                best = max(best, k)
        if best >= min_lines:
            spans.append((i, i + best))
            i += best
        else:
            i += 1
    return spans


def main() -> None:
    root = _HERE.parents[0]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--run-dir", type=Path, default=root / "eval_runs" / "replay-seedset-2_6_1")
    ap.add_argument("--manifest", type=Path, default=root / "eval_runs" / "library_manifest.json")
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()

    import torch
    import whisperx
    from pipeline import align as A
    from pipeline.ctc_align import (
        SEP_KEY, STAR_LOGP, align_blocks, ctc_model_for, fill_missing,
        to_word_timings, tokenize_words, unwritten_repeats,
    )

    man = {s["name"]: s for s in json.loads(args.manifest.read_text(encoding="utf-8"))["songs"]}
    rows = []
    for p in sorted((args.run_dir / "results").glob("*.json")):
        if p.name.endswith(".error.json"):
            continue
        s = man.get(json.loads(p.read_text(encoding="utf-8"))["song"])
        cache = args.run_dir / "cache" / lr.slugify(s["name"]) if s else None
        if not cache or not (cache / "emissions_ctc.pt").exists():
            continue
        chart = usdx_parse.read_file(s["gold"])
        gwords = lr.gold_words(chart)
        language = lr.normalize_language(chart.language)
        lines = (cache / "lyrics.txt").read_text(encoding="utf-8").splitlines()
        spans = repeated_block_spans(lines)
        variants = {"full": set()}
        if spans:
            a, b = max(spans, key=lambda ab: ab[1] - ab[0])
            variants["omit_one"] = set(range(a, b))
            variants["omit_all"] = {i for a, b in spans for i in range(a, b)}

        _, dictionary = ctc_model_for(language, "cpu")
        em, frame_s = torch.load(cache / "emissions_ctc.pt")
        star_id = dictionary["*"]
        em[:, star_id] = STAR_LOGP
        audio = whisperx.load_audio(str(cache / "vocals.wav"))
        dur = em.shape[0] * frame_s
        row = {"song": s["name"], "n_lines": len(lines), "spans": spans, "variants": {}}
        for name, drop in variants.items():
            kept = [x for i, x in enumerate(lines) if i not in drop]
            with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
                f.write("\n".join(kept) + "\n")
            words, line_ends, singers = A._load_lyrics_words_with_line_ends(Path(f.name), language)
            Path(f.name).unlink()
            word_tokens, _ = tokenize_words(words, dictionary, language)
            times = align_blocks(em, frame_s, [(0, len(words), 0.0, dur)], word_tokens, line_ends,
                                 star_id, dictionary["-"], sep_id=dictionary.get(SEP_KEY))
            if all(t is None for t in times):
                continue
            timings = to_word_timings(words, line_ends, singers, fill_missing(times))
            hyp = lr._timings_to_dicts(timings)
            st = lr.timing_stats(gwords, hyp, lr.match_words(gwords, hyp))
            line_tokens, cur = [], []
            for tk, end in zip(word_tokens, line_ends):
                cur += tk
                if end:
                    line_tokens.append(cur)
                    cur = []
            hits = unwritten_repeats(timings, audio, em, frame_s, line_tokens, star_id, dictionary["-"])
            row["variants"][name] = {"n_lines": len(kept), "w_1s": st["within_1s"],
                                     "hits": [(round(a, 1), round(b, 1), i, round(sc, 3))
                                              for a, b, i, sc in hits]}
        rows.append(row)
        lr.log(f"[{len(rows)}] {s['name']}: spans={len(spans)} " + " ".join(
            f"{k}={v['w_1s']:.3f}/{len(v['hits'])}" for k, v in row["variants"].items()))
    args.out.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")

    for name in ("full", "omit_one", "omit_all"):
        vs = [r["variants"][name] for r in rows if name in r["variants"]]
        lr.log(f"{name}: avisa em {sum(bool(v['hits']) for v in vs)}/{len(vs)}")
    lr.log(f"-> {args.out}")


if __name__ == "__main__":
    main()
