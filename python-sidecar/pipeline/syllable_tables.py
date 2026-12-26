"""
syllable_tables.py
Divisão silábica aprendida de charts feitos à mão (porte para Python do
`apps/studio/electron/charting/syllables.ts` do byzeni/tunestudio, MIT,
Copyright (c) 2026 Nina Franke; tabelas em `data/tunestudio/`, licença em
`data/tunestudio/LICENSE`).

Ordem: divisão aprendida da palavra (`syllables-<idioma>.json`), senão regras
de grupo vocálico do idioma (`syllable-rules.json`) corrigidas pelos padrões
Liang aprendidos (`syllable-patterns.json`).
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

_DATA = Path(__file__).parent / "data" / "tunestudio"

# Código do Whisper -> nome do idioma nas tabelas.
LANG_NAMES = {
    "en": "english", "de": "german", "es": "spanish", "pt": "portuguese",
    "it": "italian", "fr": "french", "ro": "romanian", "nl": "dutch",
    "sv": "swedish", "no": "norwegian", "nn": "norwegian", "da": "danish",
    "fi": "finnish", "pl": "polish", "cs": "czech", "hu": "hungarian",
    "tr": "turkish", "id": "indonesian", "ms": "malay", "el": "greek",
    "ru": "russian", "uk": "ukrainian", "ja": "japanese", "ko": "korean",
    "zh": "chinese", "yue": "cantonese", "hr": "croatian",
}

_RISING = {"ia", "ie", "io", "ua", "ue", "uo"}
_MARKED = set("áàâãéêíóôõú")
_SYLLABIC = re.compile(r"[㐀-䶿一-鿿豈-﫿가-힣ぁ-ゖァ-ヺ]")
_SMALL_KANA = set("ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶー")
_NOT_WORD = re.compile(r"[^\w']+")


@lru_cache(maxsize=None)
def _json(name: str):
    return json.loads((_DATA / name).read_text(encoding="utf-8"))


def _rules(lang: str) -> dict:
    r = _json("syllable-rules.json")
    return r["languages"].get(lang, r["default"])


def _table(lang: str) -> dict:
    path = _DATA / f"syllables-{lang}.json"
    return _json(path.name) if path.exists() else {}


def normalize(word: str) -> str:
    return _NOT_WORD.sub("", word.lower().replace("’", "'"))


def _syllabic_split(word: str) -> list[str] | None:
    if not _SYLLABIC.search(word):
        return None
    parts: list[str] = []
    prefix = ""
    for ch in word:
        if _SYLLABIC.match(ch) and ch not in _SMALL_KANA:
            parts.append(prefix + ch)
            prefix = ""
        elif parts:
            parts[-1] += ch
        else:
            prefix += ch
    if prefix:
        parts.append(prefix)
    return parts


def _nuclei(w: str, lang: str) -> list[list[int]]:
    rules = _rules(lang)
    vowels = rules["vowels"]
    n = len(w)

    def vowel_at(k: int) -> bool:
        return k < n and w[k] in vowels

    out: list[list[int]] = []
    i = 0
    while i < n:
        ch = w[i]
        if ch in vowels and not (ch == "y" and (i == 0 or (rules["yGlide"] and vowel_at(i + 1)))):
            dg = next(
                (d for d in rules["digraphs"]
                 if w.startswith(d, i) and not (rules["yGlide"] and d.endswith("y") and vowel_at(i + len(d)))),
                None,
            )
            if dg:
                out.append([i, i + len(dg)])
                i += len(dg)
            elif ch == "u" and i > 0 and w[i - 1] == "q":
                i += 1
            else:
                out.append([i, i + 1])
                i += 1
        elif (rules["moraicN"] and ch == "n" and out and out[-1][1] == i
              and not vowel_at(i + 1) and (i + 1 >= n or w[i + 1] != "y")):
            out.append([i, i + 1])
            i += 1
        else:
            i += 1
    if rules["finalE"] == "english" and len(out) > 1:
        s, e = out[-1]
        nucleus = w[s:e]
        third = w[-3] if n >= 3 else ""
        if nucleus == "e" and e == n and not w.endswith("le"):
            out.pop()
        elif w.endswith("es") and nucleus == "e" and e == n - 1 and n > 3 and third not in "scxz":
            out.pop()
        elif w.endswith("ed") and nucleus == "e" and e == n - 1 and third not in "td":
            out.pop()
    if rules["finalHiatus"] and out and not any(c in _MARKED for c in w):
        s, e = out[-1]
        if w[s:e] in _RISING and w[e:] in ("", "s", "m") and not (s > 0 and w[s - 1] in "qg"):
            out[-1:] = [[s, s + 1], [s + 1, e]]
    if rules["finalE"] == "french" and len(out) > 1:
        s, e = out[-1]
        if w[s:e] == "e" and w[e:] in ("", "s"):
            out.pop()
    return out


def rule_split(word: str, lang: str) -> list[str]:
    syl = _syllabic_split(word)
    if syl:
        return syl
    low = word.lower()
    if len(low) != len(word):  # lower() mudou o tamanho (ex.: "İ"): não arrisca
        return [word]
    found = _nuclei(low, lang)
    if len(found) < 2:
        return [word]
    onsets = _rules(lang)["onsets"]
    cuts = []
    for k in range(1, len(found)):
        prev_end, start = found[k - 1][1], found[k][0]
        cluster = low[prev_end:start]
        onset = next((o for o in onsets if cluster.endswith(o)), None)
        if not cluster:
            cuts.append(start)
        elif onset:
            cuts.append(start - len(onset))
        else:
            cuts.append(start - 1)
    parts, last = [], 0
    for cut in cuts:
        if cut > last:
            parts.append(word[last:cut])
            last = cut
    parts.append(word[last:])
    return [p for p in parts if p]


def _pattern_split(key: str, lang: str, patterns: dict) -> list[str]:
    dotted = "." + key + "."
    values = [0] * (len(key) + 3)
    pos = 0
    for part in rule_split(key, lang)[:-1]:
        pos += len(part)
        values[pos + 1] = 1
    longest = _longest(lang)
    for a in range(len(dotted)):
        for b in range(a + 1, min(len(dotted), a + longest) + 1):
            found = patterns.get(dotted[a:b])
            if found:
                for t, x in enumerate(found):
                    if x > values[a + t]:
                        values[a + t] = x
    parts, last = [], 0
    for gap in range(2, len(key) + 1):
        if values[gap] % 2 == 1:
            parts.append(key[last:gap - 1])
            last = gap - 1
    parts.append(key[last:])
    vowels = set(_rules(lang)["vowels"]) | {"y"}

    def voiced(p: str) -> bool:
        return any(c in vowels for c in p)

    out: list[str] = []
    for part in parts:
        if out and (not voiced(part) or not voiced(out[-1])):
            out[-1] += part
        else:
            out.append(part)
    return out


@lru_cache(maxsize=None)
def _longest(lang: str) -> int:
    return max((len(k) for k in _json("syllable-patterns.json").get(lang, {})), default=0)


def syllabify(word: str, lang: str, use_table: bool = True) -> list[str]:
    """Sílabas cantadas de `word` (caixa e pontuação preservadas); `lang` = nome ("portuguese")."""
    key = normalize(word)
    pattern = None
    if use_table:
        pattern = _table(lang).get(key)
        if not pattern and _rules(lang).get("loanwords"):
            pattern = _table(_rules(lang)["loanwords"]).get(key)
    patterns = _json("syllable-patterns.json").get(lang)
    if not pattern and patterns and key and not _syllabic_split(key):
        pattern = _pattern_split(key, lang, patterns)
    if not pattern:
        return rule_split(word, lang)
    bounds, acc = set(), 0
    for part in pattern[:-1]:
        acc += len(part)
        bounds.add(acc)
    out, position, letters = [], 0, 0
    for i, ch in enumerate(word):
        if not normalize(ch):
            continue
        if letters in bounds and i > position:
            out.append(word[position:i])
            position = i
        letters += 1
    out.append(word[position:])
    return out
