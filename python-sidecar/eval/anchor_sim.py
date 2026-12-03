"""
anchor_sim.py - simula a âncora manual da revisão (C6, pipeline/realign.py)
nos caches de um run do seed-set. Só CPU: usa as emissões guardadas
(cache/<música>/emissions_ctc.pt), sem modelo nem GPU.

Para cada música: a 1ª linha com início do CTC a mais de 1 s do gold.lrc; o
"usuário" ancora essa linha e a próxima linha boa (< 0,3 s) até 8 linhas
depois, nos tempos do gold. Mede o erro de início das linhas ENTRE as âncoras,
antes (align_ctc.json) e depois (realign.align_region no mesmo trecho).
Ressalvas: âncora exata (o gold; o usuário marca de ouvido), letra tratada
como "en" (só afeta número por extenso) e emissões fatiadas no quadro (o app
recalcula as emissões só do trecho).

Uso:
    python eval/anchor_sim.py python-sidecar/eval_runs/replay-seedset-2_6_1/cache
"""
import json
import os
import sys
from pathlib import Path

os.environ["CUDA_VISIBLE_DEVICES"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np  # noqa: E402
import torch  # noqa: E402
from torchaudio.pipelines import MMS_FA  # noqa: E402

from pipeline import align as A  # noqa: E402
from pipeline import realign as R  # noqa: E402
from pipeline.ctc_align import STAR_LOGP  # noqa: E402

cache = Path(sys.argv[1])
D = MMS_FA.get_dict(star="*")
before, after, n_songs = [], [], 0
for d in sorted(cache.iterdir()):
    need = ["emissions_ctc.pt", "gold.lrc", "lyrics.txt", "align_ctc.json"]
    if not all((d / f).exists() for f in need):
        continue
    words, line_ends, singers = A._load_lyrics_words_with_line_ends(d / "lyrics.txt", "en")
    ctc = json.loads((d / "align_ctc.json").read_text(encoding="utf-8"))["words"]
    if len(ctc) != len(words):
        continue
    lyric_lines = A._lyric_lines_with_start_index(d / "lyrics.txt", "en")
    gold = A.match_lrc_to_lines([t for t, _ in lyric_lines],
                                A.parse_lrc((d / "gold.lrc").read_text(encoding="utf-8")))
    starts = [s for _, s in lyric_lines]
    err = {li: ctc[starts[li]]["start"] - g for li, g in gold.items()}
    bad = next((li for li in sorted(err) if abs(err[li]) > 1.0 and li > 0), None)
    if bad is None:
        continue
    good = next((li for li in range(bad + 2, min(bad + 9, len(starts)))
                 if li in err and abs(err[li]) < 0.3), None)
    if good is None or good + 1 >= len(starts):
        continue
    em, frame_s = torch.load(d / "emissions_ctc.pt")
    em = em.clone()
    em[:, D["*"]] = STAR_LOGP
    t0, t_end = gold[bad], ctc[starts[good + 1]]["start"]
    w0, w1 = starts[bad], starts[good + 1]
    region = {"words": words[w0:w1], "line_ends": line_ends[w0:w1], "singers": singers[w0:w1],
              "starts": [(0, 0.0), (starts[good] - w0, gold[good] - t0)], "t0": t0, "t_end": t_end}
    f0, f1 = int(t0 / frame_s), int(np.ceil(t_end / frame_s))
    tim = R.align_region(em[f0:f1], frame_s, D, region, "en")
    if tim is None:
        continue
    # obs.: fatiar no quadro arredonda t0 para baixo em até 1 quadro (20 ms)
    n_songs += 1
    for li in range(bad + 1, good):
        if li in gold:
            before.append(abs(err[li]))
            after.append(abs(tim[starts[li] - w0].start - gold[li]))
    print(f"{d.name}: linhas {bad}..{good}, erro antes "
          f"{np.median([abs(err[li]) for li in range(bad + 1, good) if li in gold] or [0]):.2f} s")
b, a = np.array(before), np.array(after)
print(f"\n{n_songs} músicas, {len(b)} linhas entre âncoras")
print(f"erro de início mediano: {np.median(b):.3f} s -> {np.median(a):.3f} s")
print(f"linhas a > 1 s do gold: {np.mean(b > 1):.2f} -> {np.mean(a > 1):.2f}")
print(f"linhas a < 0,3 s do gold: {np.mean(b < 0.3):.2f} -> {np.mean(a < 0.3):.2f}")
print(f"pioram > 0,3 s: {int(np.sum(a > b + 0.3))}; melhoram > 0,3 s: {int(np.sum(b > a + 0.3))}")
print("pioradas (antes, depois):", [(round(x, 2), round(y, 2)) for x, y in zip(b, a) if y > x + 0.3])
