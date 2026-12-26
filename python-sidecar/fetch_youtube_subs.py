#!/usr/bin/env python3
"""
fetch_youtube_subs.py
Baixa SÓ a legenda de um vídeo do YouTube (nada de áudio/vídeo) e devolve
como .lrc, para a tela principal usar como letra quando o LRCLIB não tem.

Ordem: legenda manual no idioma pedido; senão a automática no idioma ORIGINAL
do vídeo (chave "<idioma>-orig"), senão a automática no idioma pedido. As
automáticas também vêm traduzidas por máquina para dezenas de idiomas: pegar
"pt" de um vídeo em inglês daria tradução, não letra.

A automática rola: cada cue repete a linha anterior e acrescenta a nova, com
tempo por palavra em tags <00:00:01.500><c>. `vtt_to_lrc` tira as tags, as
marcações ([Music], ♪) e as repetições. Letra vinda daqui NÃO é aprovada: o
pipeline a trata como a do LRCLIB (desconfiança ligada).

Uso:   python fetch_youtube_subs.py <url> <idioma>
Saída: JSON {"lrc","kind":"manual"|"auto","lang"} ou {"error","detail"};
       {} quando o vídeo não tem legenda que sirva.
"""
from __future__ import annotations

import html
import json
import re
import sys

_TIME = r"(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})"
_CUE_RE = re.compile(rf"^\s*{_TIME}\s*-->\s*{_TIME}")
_TAG_RE = re.compile(r"<[^>]*>")
# [Music], [Música], (Applause), ♪ ... ♪: marcação, não letra
_MARK_RE = re.compile(r"\[[^\]]*\]|\([^)]*\b(?:music|música|musica|applause|aplausos)\b[^)]*\)|[♪♫♬]",
                      re.IGNORECASE)


def _seconds(h: str | None, m: str, s: str, ms: str) -> float:
    return int(h or 0) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000


def _clean(line: str) -> str:
    text = html.unescape(_TAG_RE.sub("", line))
    text = _MARK_RE.sub(" ", text)
    return re.sub(r"\s+", " ", text).strip(" -")


def parse_vtt(vtt: str) -> list[tuple[float, list[str]]]:
    """Cues do WebVTT: (início em s, linhas de texto limpas e não vazias)."""
    cues: list[tuple[float, list[str]]] = []
    current: list[str] | None = None
    for raw in vtt.splitlines():
        m = _CUE_RE.match(raw)
        if m:
            current = []
            cues.append((_seconds(*m.groups()[:4]), current))
        elif not raw.rstrip("\r"):
            # só linha vazia fecha o cue: a automática abre cada um com uma
            # linha de um espaço no lugar da linha anterior
            current = None
        elif current is not None:
            text = _clean(raw)
            if text:
                current.append(text)
    return [(t, lines) for t, lines in cues if lines]


def vtt_to_lrc(vtt: str, rolling: bool = False) -> str:
    """
    WebVTT -> .lrc, uma linha por linha de texto, no início do cue em que ela
    aparece pela primeira vez. Com `rolling` (legenda automática), linha que
    já estava no cue anterior ou que repete a última escrita não sai de novo;
    na manual a repetição é da letra ("yeah / yeah") e fica.
    """
    out: list[str] = []
    prev: list[str] = []
    last = None
    for start, lines in parse_vtt(vtt):
        for line in lines:
            if rolling and (line in prev or line == last):
                continue
            mm, ss = divmod(start, 60)
            out.append(f"[{int(mm):02d}:{ss:05.2f}]{line}")
            last = line
        prev = lines
    return "\n".join(out)


def pick_track(subs: dict, auto: dict, lang: str) -> tuple[str, str, list] | None:
    """(tipo, idioma, formatos) da legenda a usar; None sem nenhuma que sirva."""
    def match(tracks: dict, want: str) -> str | None:
        for key in tracks:
            if key == want or key.split("-")[0] == want:
                return key
        return None

    key = match(subs or {}, lang)
    if key and subs[key]:
        return "manual", key, subs[key]
    auto = auto or {}
    key = next((k for k in auto if k.endswith("-orig")), None) or match(auto, lang)
    if key and auto[key]:
        return "auto", key.removesuffix("-orig"), auto[key]
    return None


def fetch_youtube_subs(url: str, lang: str) -> dict:
    from yt_dlp import YoutubeDL

    from pipeline.proc_utils import ensure_ffmpeg_on_path, yt_cookies_browser

    ensure_ffmpeg_on_path()
    opts = {"quiet": True, "no_warnings": True, "skip_download": True, "noplaylist": True}
    browser = yt_cookies_browser()
    if browser:
        opts["cookiesfrombrowser"] = (browser,)
    with YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False) or {}
        picked = pick_track(info.get("subtitles"), info.get("automatic_captions"), lang)
        if not picked:
            return {}
        kind, track_lang, formats = picked
        vtt = next((f for f in formats if f.get("ext") == "vtt"), None)
        if not vtt or not vtt.get("url"):
            return {}
        text = ydl.urlopen(vtt["url"]).read().decode("utf-8", errors="replace")
    lrc = vtt_to_lrc(text, rolling=kind == "auto")
    return {"lrc": lrc, "kind": kind, "lang": track_lang} if lrc else {}


if __name__ == "__main__":
    result: dict = {}
    try:
        if len(sys.argv) >= 3:
            result = fetch_youtube_subs(sys.argv[1], sys.argv[2])
    except Exception as e:
        from read_video_info import classify_error

        msg = str(e).replace("ERROR: ", "").strip()
        result = {"error": classify_error(msg), "detail": msg[:300]}
    sys.stdout.write(json.dumps(result))
