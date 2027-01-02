"""
separate.py
Etapa 2 da pipeline: separar vocal e instrumental usando Demucs.

Com uma RTX 4060 (8GB), o modelo padrão "htdemucs" roda tranquilo em GPU.
Evite "htdemucs_ft" (fine-tuned, mais pesado/lento) a menos que a qualidade
do "htdemucs" não seja suficiente - ele é ~4x mais lento.

Uso isolado (teste manual):
    python -m pipeline.separate --input ./work/raw/musica.wav --out ./work/stems

ETAPA 2b - ISOLAMENTO DA VOZ PRINCIPAL (validado com teste real, "Ama De Mi
Sol", 13/07/2026): o Demucs só separa vocal-do-instrumental - vocal
principal e vocal de apoio/coro continuam misturados no mesmo stem. Quando
o coro sobrepõe o vocal principal, o Whisper às vezes "escuta" uma palavra
que não existe na letra (comparação real: com o coro sobreposto, "Que me
brinda luz" virou "En mi maros," na transcrição - um "En" fantasma que
depois casa ERRADO com a palavra real "en" em outro lugar da música,
envenenando a interpolação ao redor). `isolate_lead_vocal` roda um segundo
modelo de separação (MelBand Roformer treinado especificamente pra separar
voz principal de vozes de apoio - modelos "karaoke" da comunidade UVR) POR
CIMA do stem de vocais do Demucs, e o resultado é usado só na etapa de
alinhamento (align.py) - a extração de pitch continua usando o stem
combinado do Demucs, que não foi testado/validado nesta troca.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from .i18n import t
from .proc_utils import ffmpeg_exe, run_subprocess

# Modelo "karaoke" da comunidade UVR (MelBand Roformer, treinado
# especificamente pra separar voz PRINCIPAL de vozes de apoio/coro/harmonia
# - diferente do Demucs, que só separa vocal de instrumental). SDR 10.19dB,
# modelo estabelecido/bem avaliado na comunidade (aufr33 + viperx).
LEAD_VOCAL_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
STEM_FISSION_DEFAULT_MODEL = "v1-Small"
STEM_FISSION_INSTALL_HINT = (
    "stem-fission binary not found. Install it in an isolated environment (it requires torch>=2.11, "
    "which conflicts with whisperx's torch~=2.8 pin):\n"
    "  uv tool install --python 3.12 --torch-backend=auto git+https://github.com/facebookresearch/stem-fission\n"
    "Or set USKMAKER_STEM_FISSION_BIN to the full path of stem-fission.exe."
)


@dataclass
class Stems:
    vocals: Path
    instrumental: Path  # "no_vocals" - útil para oferecer versão instrumental


def _separate_with_roformer(
    input_wav: Path,
    out_dir: Path,
    model: str = LEAD_VOCAL_MODEL,
) -> Stems:
    from audio_separator.separator import Separator

    target_dir = out_dir / "roformer" / input_wav.stem
    target_dir.mkdir(parents=True, exist_ok=True)
    separator = Separator(output_dir=str(target_dir), output_format="WAV")
    separator.load_model(model_filename=model)
    output_files = separator.separate(
        str(input_wav),
        # "Other" = nome do stem de acompanhamento em modelos só-vocais
        # (ex.: vocals_mel_band_roformer.ckpt).
        custom_output_names={"Vocals": "vocals", "Instrumental": "no_vocals", "Other": "no_vocals"},
    )
    vocals = target_dir / "vocals.wav"
    instrumental = target_dir / "no_vocals.wav"
    if not vocals.exists() or not instrumental.exists():
        for f in output_files:
            fp = target_dir / f
            fl = f.lower()
            # Acompanhamento primeiro: "no_vocals" e "(other)_vocals_..." também contêm "vocals".
            if any(k in fl for k in ("instrumental", "no_vocals", "(other)")) and not instrumental.exists():
                fp.rename(instrumental)
            elif "vocals" in fl and not vocals.exists():
                fp.rename(vocals)
    if not vocals.exists() or not instrumental.exists():
        raise RuntimeError(t("separate.no_stems", path=target_dir))
    return Stems(vocals=vocals, instrumental=instrumental)


def _resolve_stem_fission_bin() -> str:
    override = os.environ.get("USKMAKER_STEM_FISSION_BIN", "").strip()
    if override:
        return override
    found = shutil.which("stem-fission")
    if found:
        return found
    raise RuntimeError(STEM_FISSION_INSTALL_HINT)


def _mix_instrumental_stems(result_dir: Path, out_wav: Path) -> None:
    import numpy as np
    import soundfile as sf

    mixed = None
    sample_rate = None
    for name in ("drums.wav", "bass.wav", "other.wav"):
        stem_path = result_dir / name
        if not stem_path.exists():
            continue
        data, sr = sf.read(str(stem_path), dtype="float32", always_2d=True)
        if mixed is None:
            mixed = data.copy()
            sample_rate = sr
        else:
            n = min(len(mixed), len(data))
            mixed[:n] += data[:n]
    if mixed is None or sample_rate is None:
        raise RuntimeError(t("separate.no_stems", path=result_dir))
    np.clip(mixed, -1.0, 1.0, out=mixed)
    sf.write(str(out_wav), mixed, sample_rate, subtype="FLOAT")


def _separate_with_stem_fission(
    input_wav: Path,
    out_dir: Path,
    model: str = STEM_FISSION_DEFAULT_MODEL,
    device: str = "cuda",
    quality: str | None = None,
) -> Stems:
    sf_bin = _resolve_stem_fission_bin()
    target_root = out_dir / "stem-fission" / model
    target_root.mkdir(parents=True, exist_ok=True)
    cmd = [
        sf_bin,
        str(input_wav),
        "--model", model,
        "--output-dir", str(target_root),
        "--device", device,
    ]
    q = (quality or os.environ.get("USKMAKER_STEM_FISSION_QUALITY", "")).strip()
    if q:
        cmd.extend(["--quality", q])
    print(t("separate.diag_before", cmd=cmd), flush=True)
    run_subprocess(cmd)
    print(t("separate.diag_after"), flush=True)

    result_dir = target_root / input_wav.stem
    vocals = result_dir / "vocals.wav"
    instrumental = result_dir / "no_vocals.wav"
    if not vocals.exists():
        raise RuntimeError(t("separate.no_stems", path=result_dir))
    _mix_instrumental_stems(result_dir, instrumental)
    if not instrumental.exists():
        raise RuntimeError(t("separate.no_stems", path=result_dir))
    return Stems(vocals=vocals, instrumental=instrumental)


def _mps_available() -> bool:
    if sys.platform != "darwin" or os.environ.get("USKMAKER_NO_MPS"):
        return False
    try:
        import torch

        return torch.backends.mps.is_available()
    except Exception:
        return False


def separate_vocals(
    input_wav: Path,
    out_dir: Path,
    model: str = "htdemucs",
    device: str = "cuda",
    backend: str = "demucs",
) -> Stems:
    if backend == "demucs" and os.environ.get("USKMAKER_SEPARATOR", "").strip().lower() == "stem-fission":
        backend = "stem-fission"

    if backend == "roformer":
        return _separate_with_roformer(
            input_wav,
            out_dir,
            model=model if model != "htdemucs" else LEAD_VOCAL_MODEL,
        )

    if backend == "stem-fission":
        sf_model = (
            model
            if model != "htdemucs"
            else (os.environ.get("USKMAKER_STEM_FISSION_MODEL", "").strip() or STEM_FISSION_DEFAULT_MODEL)
        )
        return _separate_with_stem_fission(
            input_wav,
            out_dir,
            model=sf_model,
            device=device,
        )

    out_dir.mkdir(parents=True, exist_ok=True)

    # macOS (Apple Silicon): the rest of the pipeline runs on CPU, but Demucs
    # can use the GPU through Metal. Any failure falls back to CPU below.
    # USKMAKER_NO_MPS=1 turns it off.
    if device == "cpu" and _mps_available():
        device = "mps"

    cmd = [
        sys.executable, "-m", "demucs",  # sys.executable garante o Python do venv atual,
        # não um "python" genérico resolvido pelo PATH do sistema (que pode
        # apontar pro Python global em vez do venv, mesmo com o venv ativado -
        # foi exatamente isso que quebrou na primeira tentativa deste projeto).
        "-n", model,
        "--two-stems", "vocals",  # só separa vocal vs. resto (mais rápido que 4 stems)
        "-d", device,
        "-o", str(out_dir),
        str(input_wav),
    ]

    # DIAGNÓSTICO (06/07/2026): prints com flush=True explícito, bem antes
    # e depois do subprocess.run, para descobrir se o travamento (bug de
    # sincronia investigado hoje, aparece só via Tauri) acontece no
    # LANÇAMENTO do subprocesso do Demucs ou durante a execução dele.
    # Complementam o log em disco (pipeline_debug.log) que o main.py
    # escreve nas fronteiras de cada etapa - esses aqui dão granularidade
    # fina dentro da própria etapa 2.
    print(t("separate.diag_before", cmd=cmd), flush=True)
    try:
        run_subprocess(cmd)
    except subprocess.CalledProcessError:
        if device != "mps":
            raise
        print("Demucs failed on the Apple GPU (MPS) - retrying on CPU.", flush=True)
        cmd[cmd.index("-d") + 1] = "cpu"
        run_subprocess(cmd)
    print(t("separate.diag_after"), flush=True)

    # Demucs organiza a saída como: <out_dir>/<model>/<nome_do_arquivo>/vocals.wav e no_vocals.wav
    song_name = input_wav.stem
    result_dir = out_dir / model / song_name

    vocals = result_dir / "vocals.wav"
    instrumental = result_dir / "no_vocals.wav"

    if not vocals.exists() or not instrumental.exists():
        raise RuntimeError(t("separate.no_stems", path=result_dir))

    return Stems(vocals=vocals, instrumental=instrumental)


def vocals_only_stems(input_wav: Path, out_dir: Path) -> Stems:
    """
    I4 (opt-in "a entrada já é voz isolada"): Stems sem rodar separação.

    vocals = cópia da entrada; instrumental = SILÊNCIO da mesma duração. Por
    que silêncio e não o próprio áudio: o instrumental é o que a entrada tem
    além da voz - nada. Com o áudio repetido ali, o song.ogg do YARG tocaria a
    voz junto com o vocals.ogg (voz dobrada) e um [INSTR] sairia com voz. O
    run_pipeline desliga backtrack/harmonias/stems nesse modo (dariam pacote
    mudo ou repetido) e mede BPM/tom na voz, porque silêncio não tem batida.

    Grava direto em out_dir/vocals.wav: é o 1º lugar onde a Revisão procura o
    stem vocal (main.rs), então ele vence stems do Demucs de uma geração
    anterior na mesma pasta.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    vocals = out_dir / "vocals.wav"
    instrumental = out_dir / "no_vocals.wav"
    shutil.copy(input_wav, vocals)
    run_subprocess([ffmpeg_exe(), "-y", "-i", str(input_wav), "-af", "volume=0", str(instrumental)])
    return Stems(vocals=vocals, instrumental=instrumental)


def isolate_lead_vocal(vocals_wav: Path, out_dir: Path, model: str = LEAD_VOCAL_MODEL) -> Path:
    """
    Etapa 2b: separa a voz PRINCIPAL das vozes de apoio/coro dentro do stem
    de vocais já isolado pelo Demucs - ver nota do módulo pra contexto
    completo do bug real que isso corrige. GPU é detectada e usada
    automaticamente pela lib (sem parâmetro de device aqui - ela mesma
    resolve via torch.cuda.is_available()).

    Retorna o caminho do .wav com só a voz principal, pronto pra usar como
    entrada de align.py (transcrição + forced alignment).
    """
    from audio_separator.separator import Separator

    out_dir.mkdir(parents=True, exist_ok=True)
    separator = Separator(output_dir=str(out_dir), output_format="WAV", output_single_stem="Vocals")
    separator.load_model(model_filename=model)
    output_files = separator.separate(str(vocals_wav), custom_output_names={"Vocals": "lead_vocals"})

    lead_vocals = out_dir / "lead_vocals.wav"
    if not lead_vocals.exists():
        # nome inesperado (versão diferente da lib) - usa o que ela realmente escreveu
        candidates = [out_dir / f for f in output_files]
        lead_vocals = next((c for c in candidates if c.exists()), lead_vocals)

    if not lead_vocals.exists():
        raise RuntimeError(t("separate.no_lead", path=out_dir, files=output_files))

    return lead_vocals


def isolate_backing_vocals(vocals_wav: Path, out_dir: Path, model: str = LEAD_VOCAL_MODEL) -> Path:
    """
    O AVESSO do isolate_lead_vocal: devolve as vozes de APOIO/coro/harmonia,
    separadas da voz principal pelo mesmo modelo "karaoke".

    PARA QUE SERVE: o Demucs tira TODA voz do instrumental - inclusive as
    harmonias, que em muita música (synth-pop dos anos 80, por exemplo) são
    metade do que faz a música soar como ela é. Somando este stem de volta ao
    instrumental, o karaokê perde só a voz principal e mantém o arranjo vocal.

    A entrada já é só voz (stem do Demucs), então "o que não é a voz
    principal" é exatamente o apoio - por isso o stem pedido aqui é o
    "Instrumental" do modelo, e não o "Vocals".

    Os dois stems são pedidos numa passada só (mesma configuração validada em
    teste real com o usuário, 08/09/2026): o nome do arquivo varia com a
    versão da lib, então a escolha é por nome, do mais específico ao mais
    genérico, em vez de confiar num formato só.
    """
    from audio_separator.separator import Separator

    out_dir.mkdir(parents=True, exist_ok=True)
    separator = Separator(output_dir=str(out_dir), output_format="WAV")
    separator.load_model(model_filename=model)
    separator.separate(
        str(vocals_wav),
        custom_output_names={"Vocals": "lead_only", "Instrumental": "backing_only"},
    )

    produced = sorted(out_dir.glob("*.wav"))
    for wanted in ("backing_only", "(instrumental)", "instrumental"):
        for path in produced:
            if wanted in path.name.lower():
                return path

    raise RuntimeError(t("separate.no_backing", path=out_dir,
                         files=[p.name for p in produced]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Etapa 2: separação vocal (Fase 0 - teste isolado)")
    parser.add_argument("--input", required=True, help="Arquivo .wav de entrada")
    parser.add_argument("--out", default="./work/stems", help="Pasta de saída")
    parser.add_argument("--model", default="htdemucs")
    parser.add_argument("--device", default="cuda", choices=["cuda", "cpu"])
    parser.add_argument("--backend", default="demucs", choices=["demucs", "roformer", "stem-fission"])
    args = parser.parse_args()

    stems = separate_vocals(Path(args.input), Path(args.out), args.model, args.device, backend=args.backend)
    print(f"[OK] Vocal isolado em: {stems.vocals}")
    print(f"[OK] Instrumental em:  {stems.instrumental}")
