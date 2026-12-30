"""
syllabify.py
Quebra cada palavra alinhada em sílabas, já que o UltraStar espera
(idealmente) uma sílaba cantável por nota, não a palavra inteira.

Usa pyphen (hifenização) com dicionário pt_BR como base. Isso NÃO é
perfeito para canto (hifenização ortográfica != divisão silábica cantada
- ex.: elisões, contrações regionais), mas é um ponto de partida sólido.
Casos que vão exigir ajuste manual futuro (Fase 4 - tela de revisão):
  - Elisão cantada ("de + eu" -> "d'eu")
  - Palavras estendidas por vários beats (ex.: "amoooor")
  - Ad-libs e vocalizações sem "palavra" real
"""

from __future__ import annotations

from . import syllable_tables

_dic: pyphen.Pyphen | None = None

# Dicionário por idioma da música (código do Whisper). Antes TODO idioma usava
# o pt_BR, e em inglês ele parte palavra demais ("lo-ve"): cada sílaba a mais é
# uma nota a mais. MEDIDO (01/10/2026) contra a divisão dos charts feitos à mão
# de uma biblioteca de ~500 músicas (144 mil palavras em inglês, 8,4 mil em
# sueco) - mesma contagem de sílabas que o chart / divisão idêntica:
#   inglês  pt_BR 0,807 / 0,781 (13,6% com sílaba A MAIS) -> en_US 0,935 / 0,854 (0,5%)
#   sueco   pt_BR 0,934 / 0,887                          -> sv    0,962 / 0,906
# left/right = menor pedaço permitido na borda da palavra. Em inglês, 1 letra
# ("a-way") parte palavra demais no resto (same count 0,833); em sueco 1 na
# esquerda foi o melhor. Idioma sem entrada aqui segue no pt_BR, como antes.
# O inglês hoje vai pelas TABLE_LANGS (abaixo); a entrada "en" fica só como
# linha de base do `eval/syllable_sweep.py`. As exceções `_EN_SPLITS` e o
# g-dropping ("Lookin'" -> "Look-in'") saíram junto: nos charts as palavras
# de `_EN_SPLITS` empatam (6001/6698) e as "-in'" acertam 850/3109 -> 2667/3109.
_LANG_DICTS = {
    "en": ("en_US", 2, 2),
    "sv": ("sv", 1, 2),
    # Polish: pt_BR splits it badly ("dzi-si-aj"). On 75 hand-split words:
    # identical split pt_BR 24, pl_PL 71. Left 1 is needed for "o-czy", "u-li-ca".
    "pl": ("pl_PL", 1, 2),
}
_dic_cache: dict[str, pyphen.Pyphen] = {}

# Idiomas que usam a divisão aprendida de charts humanos do USDB (tabelas MIT do
# byzeni/tunestudio, `syllable_tables.py`) no lugar do pyphen. MEDIDO (26/12/2026,
# `eval/syllable_sweep.py`, gold `K:\Ultrastar Songs`) em palavras de 2+ sílabas
# FORA da tabela de palavras deles (a tabela pode ter vindo dos mesmos charts):
# divisão idêntica ao chart, pyphen -> tunestudio (n palavras):
#   inglês   0,425 -> 0,701 (66293)    português 0,805 -> 0,900 (2588)
#   espanhol 0,701 -> 0,943 (1764)     alemão    0,586 -> 0,938 (307)
#   italiano 0,643 -> 0,832 (291)      francês   0,481 -> 0,658 (158)
#   japonês (romaji) 0,282 -> 0,776 (277)
# Palavras de 1 sílaba que ficam inteiras: iguais ou melhores, exceto pt
# 0,961 -> 0,953 (3353) e ja 0,984 -> 0,936 (125). Só entram idiomas medidos
# (os outros das tabelas têm < 20 palavras na gold: seguem no pyphen).
TABLE_LANGS: frozenset[str] = frozenset({"en", "pt", "es", "de", "it", "fr", "ja"})

_SMALL_KANA = frozenset("ぁぃぅぇぉゃゅょゎァィゥェォャュョヮヵヶっッー")


def is_cjk_char(c: str) -> bool:
    """True se o caractere for Hiragana, Katakana ou ideograma CJK (Kanji/Hanzi)."""
    cp = ord(c)
    return (
        (0x3040 <= cp <= 0x309F)
        or (0x30A0 <= cp <= 0x30FF)
        or (0x4E00 <= cp <= 0x9FFF)
        or (0x3400 <= cp <= 0x4DBF)
        or (0xF900 <= cp <= 0xFAFF)
    )

def _dictionary(language: str | None) -> pyphen.Pyphen:
    import pyphen

    entry = _LANG_DICTS.get((language or "").lower())
    if entry is None:
        global _dic
        if _dic is None:
            _dic = pyphen.Pyphen(lang="pt_BR")
        return _dic
    key = entry[0]
    if key not in _dic_cache:
        _dic_cache[key] = pyphen.Pyphen(lang=entry[0], left=entry[1], right=entry[2])
    return _dic_cache[key]


def split_word_syllables(word: str, language: str | None = None) -> list[str]:
    """
    Retorna a lista de sílabas de uma palavra, preservando pontuação simples
    (mantida na última sílaba para não quebrar a leitura da letra na tela).
    `language` = código do idioma da música ("en", "sv", ...); sem ele (ou
    idioma sem dicionário próprio) usa o pt_BR de sempre.
    """
    if not word:
        return []

    if (language or "").lower() == "pl" and " " in word.strip():
        # "w domu", joined by join_polish_prepositions: the preposition shares
        # the first syllable of the word ("w do", "mu").
        head, _, tail = word.strip().rpartition(" ")
        syllables = split_word_syllables(tail, language)
        return [f"{head} {syllables[0]}", *syllables[1:]] if syllables else [head]

    # separa pontuação de borda (vírgula, ponto, reticências etc.) para não
    # atrapalhar a hifenização, e devolve depois
    core = word.strip()
    leading_punct = ""
    trailing_punct = ""

    while core and not core[0].isalnum():
        leading_punct += core[0]
        core = core[1:]
    while core and not core[-1].isalnum():
        trailing_punct = core[-1] + trailing_punct
        core = core[:-1]

    if not core:
        # token era só pontuação (ex.: um "'" isolado por espaço na letra) -
        # não tem conteúdo cantável, não deve virar sílaba/nota própria.
        return []

    lang_low = (language or "").lower()
    if lang_low in TABLE_LANGS and not any(is_cjk_char(c) for c in core):
        # a palavra inteira: a tabela tem chave com apóstrofo ("lookin'") e a
        # divisão já devolve a pontuação nas sílabas das pontas
        return syllable_tables.syllabify(word.strip(), syllable_tables.LANG_NAMES[lang_low])

    if any(not c.isalnum() for c in core):
        # pontuação NO MEIO da palavra (ex.: contração "It's") - a
        # hifenização do pyphen (dicionário pt_BR) não sabe lidar com isso e
        # tende a isolar o caractere de pontuação como se fosse uma sílaba
        # própria. Mais seguro manter a palavra inteira como uma sílaba só
        # do que arriscar uma hifenização sem sentido.
        return [leading_punct + core + trailing_punct]

    if any(is_cjk_char(c) for c in core):
        # Escrita CJK: divide em moras (kana japonês com pequenos kana/sokuon/chōonpu
        # acoplados) ou ideogramas individuais (kanji/hanzi).
        syls = []
        for c in core:
            if c in _SMALL_KANA and syls:
                syls[-1] += c
            else:
                syls.append(c)
        if syls:
            syls[0] = leading_punct + syls[0]
            syls[-1] = syls[-1] + trailing_punct
            return syls

    hyphenated = _dictionary(language).inserted(core)  # ex.: "ca-ro-lin-da"
    syllables = hyphenated.split("-")

    syllables[0] = leading_punct + syllables[0]
    syllables[-1] = syllables[-1] + trailing_punct

    return syllables


if __name__ == "__main__":
    # teste manual rápido
    for w in ["coração", "saudade,", "impossível...", "é"]:
        print(w, "->", split_word_syllables(w))
