"""
metadata.py
Etapa de enriquecimento de metadados (Fase 3): descobre capa, ano e gênero
da música para incluir no pacote UltraStar.

FILOSOFIA DE DESIGN (decisão sênior): metadados são ENRIQUECIMENTO, nunca
REQUISITO. Nenhuma falha aqui (rede fora, música não encontrada, imagem
corrompida) pode derrubar o pipeline - na pior das hipóteses, o pacote sai
sem capa/ano/gênero, o que é perfeitamente válido no formato UltraStar.
Toda função aqui trata suas próprias exceções e degrada graciosamente.

ESTRATÉGIA EM CASCATA (da fonte mais confiável/barata para a mais custosa):
  1. Tags EMBUTIDAS no arquivo de áudio (via mutagen) - offline,
     instantâneo, e frequentemente a melhor fonte (o FLAC de teste do
     Raimundos, por exemplo, já trazia capa 1280x1280, ano e gênero
     embutidos). Sempre tentada primeiro.
  2. MusicBrainz + Cover Art Archive - APIs abertas, sem chave, usadas só
     para preencher o que faltou na etapa 1. Requer rede.
  3. iTunes Search API - sem chave/cadastro; além da capa (pedida em
     600x600), a MESMA resposta traz ano e gênero - preenche o que ainda
     faltar.
  4. Deezer API - sem chave/cadastro; capa cover_xl (1000px). Catálogo
     forte de música brasileira.
  5. Last.fm (OPCIONAL) - capa e gênero (tags mais votadas, filtrando
     folksonomia que não é gênero). Exige chave de API gratuita/imediata;
     só é consultada se LASTFM_API_KEY estiver definida.
  6. Discogs (OPCIONAL) - a API de busca exige token pessoal (gratuito,
     mas requer conta). Só é consultada se a variável de ambiente
     DISCOGS_TOKEN estiver definida; sem token, é pulada em silêncio.

Cada fonte só é consultada para os campos que AINDA faltam, e qualquer
falha degrada para a próxima fonte - a filosofia de "enriquecimento,
nunca requisito" continua valendo para todas.

REGRAS DO MUSICBRAINZ (respeitadas aqui, senão eles bloqueiam o IP):
  - User-Agent identificável e honesto é OBRIGATÓRIO.
  - Rate limit de ~1 requisição por segundo. Serializamos e espaçamos as
    chamadas para nunca exceder isso.
  - O Cover Art Archive (coverartarchive.org) não tem rate limit próprio,
    mas responde com redirect 307 para a imagem real (no Internet Archive) -
    o `requests` segue o redirect automaticamente.
"""

from __future__ import annotations

import difflib
import io
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path

import requests
from mutagen import File as MutagenFile
from PIL import Image

from .align import _fold_accents, _normalize_line
from .i18n import t
from .syllable_tables import LANG_NAMES

# User-Agent honesto e identificável, como o MusicBrainz exige. Inclui uma
# forma de contato (o repositório) - é assim que projetos sérios se
# identificam para a API deles.
_USER_AGENT = "USKMaker/0.1 (https://github.com/prof-walterfr/USKMaker)"
_MB_BASE = "https://musicbrainz.org/ws/2"
_CAA_BASE = "https://coverartarchive.org"
_MB_MIN_INTERVAL = 1.1  # segundos entre chamadas ao MusicBrainz (margem sobre o limite de 1/s)
# Timeout curto (06/07/2026): metadados são enriquecimento opcional, não
# vale travar a pipeline muitos segundos esperando um servidor que pode não
# ter o dado. 6s é suficiente para respostas normais do MusicBrainz/CAA e
# faz a busca "desistir" rápido quando a música não está catalogada
# (antes eram 15s por request, somando ~16s de espera visível em músicas
# sem metadados - ver teste "Paulinho Moska").
_HTTP_TIMEOUT = 6  # segundos

_last_mb_call = 0.0


@dataclass
class SongMetadata:
    year: int | None = None
    genre: str | None = None
    cover_path: Path | None = None  # caminho local da capa já salva, se houver
    cover_url: str | None = None  # URL remota da capa (se baixada da web)
    background_path: Path | None = None  # imagem de fundo 16:9 (fanart.tv), se houver
    source: str = "nenhuma"  # fontes usadas, unidas por "+" (ex.:
    # "arquivo+itunes"); "nenhuma" quando nada foi encontrado


def _respect_mb_rate_limit() -> None:
    """Garante o intervalo mínimo entre chamadas ao MusicBrainz."""
    global _last_mb_call
    elapsed = time.monotonic() - _last_mb_call
    if elapsed < _MB_MIN_INTERVAL:
        time.sleep(_MB_MIN_INTERVAL - elapsed)
    _last_mb_call = time.monotonic()


# ---------------------------------------------------------------------------
# Fonte 1: tags embutidas no arquivo (mutagen)
# ---------------------------------------------------------------------------

def _extract_embedded(audio_path: Path, out_cover_path: Path) -> SongMetadata:
    """
    Lê ano, gênero e capa embutidos no arquivo de áudio. Retorna o que
    conseguir; campos ausentes ficam None. Nunca lança exceção pra cima.
    """
    meta = SongMetadata()
    try:
        f = MutagenFile(str(audio_path))
        if f is None:
            return meta

        tags = f.tags or {}

        # Ano e gênero: os nomes de tag variam por formato (Vorbis comment
        # no FLAC/OGG usa 'date'/'genre'; ID3 no MP3 usa 'TDRC'/'TCON').
        # mutagen.File(...).tags expõe de formas diferentes - tentamos as
        # chaves mais comuns de forma tolerante.
        def _first_tag(*keys) -> str | None:
            for key in keys:
                try:
                    val = tags.get(key)
                except Exception:
                    val = None
                if val:
                    # pode vir como lista ou objeto - normaliza para string
                    s = str(val[0]) if isinstance(val, list) else str(val)
                    if s.strip():
                        return s.strip()
            return None

        year_raw = _first_tag("date", "DATE", "year", "TDRC", "originaldate")
        if year_raw:
            # extrai só os 4 dígitos do ano de algo como "2000-01-01"
            import re
            m = re.search(r"\d{4}", year_raw)
            if m:
                meta.year = int(m.group())

        meta.genre = _first_tag("genre", "GENRE", "TCON")

        # Capa embutida: também varia por formato.
        cover_bytes = _extract_embedded_cover_bytes(f)
        if cover_bytes:
            saved = _save_cover_image(cover_bytes, out_cover_path)
            if saved:
                meta.cover_path = out_cover_path

        if meta.year or meta.genre or meta.cover_path:
            meta.source = "arquivo"
    except Exception as e:
        print(t("metadata.tags_failed", err=e))

    return meta


def _extract_embedded_cover_bytes(mutagen_file) -> bytes | None:
    """Extrai os bytes da capa embutida, lidando com os formatos comuns."""
    try:
        # FLAC / OGG: objeto tem .pictures
        pictures = getattr(mutagen_file, "pictures", None)
        if pictures:
            return pictures[0].data

        tags = mutagen_file.tags
        if tags is None:
            return None

        # MP3 (ID3): frames APIC:
        for key in tags.keys():
            if str(key).startswith("APIC"):
                return tags[key].data

        # OGG / Vorbis comments (METADATA_BLOCK_PICTURE ou COVERART em base64):
        for key in ("metadata_block_picture", "METADATA_BLOCK_PICTURE"):
            if key in tags:
                import base64
                from mutagen.flac import Picture
                for b64 in tags[key]:
                    try:
                        return Picture(base64.b64decode(b64)).data
                    except Exception:
                        pass
        for key in ("coverart", "COVERART"):
            if key in tags:
                import base64
                for b64 in tags[key]:
                    try:
                        return base64.b64decode(b64)
                    except Exception:
                        pass

        # MP4/M4A: capa fica em 'covr'
        if "covr" in tags:
            covr = tags["covr"]
            if covr:
                return bytes(covr[0])
    except Exception:
        pass
    return None


# ---------------------------------------------------------------------------
# Conferência do resultado (D2): a busca devolve o mais parecido que achou,
# não necessariamente a música pedida - sem conferir, capa/ano/fundo de outra
# música ou artista entrava no pacote. Limiares e bônus de contenção vêm do
# Karaokiza (vicsaizo/Karaokiza, MIT).
# ---------------------------------------------------------------------------

# separa colaborações: "A feat. B", "A ft B", "A & B", "A and B", "A, B"
_COLLAB_RE = re.compile(r"\s+(?:feat\.?|ft\.?|featuring|&|and)\s+|\s*,\s*", re.IGNORECASE)


def _norm(s: str | None) -> str:
    """Minúsculas, sem acento, sem pontuação, espaços colapsados, sem "the " inicial."""
    s = _normalize_line(_fold_accents(s or ""))
    return s[4:] if s.startswith("the ") else s


def _similar(a: str | None, b: str | None) -> float:
    a, b = _norm(a), _norm(b)
    return difflib.SequenceMatcher(None, a, b).ratio() if a and b else 0.0


def _title_similar(a: str | None, b: str | None) -> float:
    """_similar com bônus: um título contém o outro (palavras inteiras, >= 4
    letras) vale >= 0.9 - cobre "Cancao (Ao Vivo)", "Cancao - Remastered"."""
    r = _similar(a, b)
    short, long_ = sorted((_norm(a), _norm(b)), key=len)
    if len(short) >= 4 and f" {short} " in f" {long_} ":
        r = max(r, 0.9)
    return r


def _artist_names(s: str | None) -> list[str]:
    """O nome inteiro e o 1º creditado ("A feat. B" -> ["A feat. B", "A"])."""
    return [s or "", _COLLAB_RE.split(s or "")[0]]


def _matches(artist_found, title_found, artist, title, min_artist=0.85, min_title=0.6) -> bool:
    """O resultado é a música pedida? Artista casa pelo nome inteiro ou pelo
    1º creditado (dos dois lados); title=None confere só o artista."""
    if not any(_similar(f, a) >= min_artist
               for f in _artist_names(artist_found) for a in _artist_names(artist)):
        return False
    return title is None or _title_similar(title_found, title) >= min_title


# ---------------------------------------------------------------------------
# Fonte 2: MusicBrainz + Cover Art Archive
# ---------------------------------------------------------------------------

def _mb_find_release_mbid(artist: str, title: str) -> str | None:
    """
    Procura no MusicBrainz o release mais provável para (artista, título)
    e retorna o MBID do release. Retorna None se nada plausível for achado.

    SELEÇÃO INTELIGENTE (melhoria 06/07/2026): a versão anterior pegava
    simplesmente o PRIMEIRO release da primeira gravação retornada. Isso
    trazia problemas de qualidade - num teste real ("20 e poucos anos" -
    Raimundos), o primeiro match era um relançamento/coletânea de 2003 em
    vez do álbum original ("MTV ao Vivo", 2000). Agora, entre todos os
    releases candidatos das gravações retornadas, preferimos:
      1. Os que têm data de lançamento conhecida (descartar sem data).
      2. Entre esses, o MAIS ANTIGO - que quase sempre é o lançamento
         original, não um relançamento/coletânea posterior. O ano do
         lançamento original é o que um usuário espera ver na tag #YEAR.
    Isso não afeta o caso em que o arquivo já traz o ano correto embutido
    (a cascata sempre prioriza o arquivo), mas melhora o resultado quando
    o MusicBrainz é a única fonte de ano disponível.

    COLETÂNEAS (bug real, 01/10/2026): "Oskar Linnros - Från och med Du"
    saiu com a capa de "Absolute Summer Hits 2010". Das 13 releases da
    gravação, 9 eram coletâneas de "Various Artists", e "o mais antigo" não
    as separava - pior, a data só com ano ("2010") ordenava como texto antes
    de "2010-05-10", então a coletânea ganhou do single e do álbum do próprio
    artista. A escolha agora é por _release_rank (ver lá), entre as
    releases de até 100 gravações: com 10, o álbum original de "Eye of the
    Tiger" e de "Dancing Queen" nem estava entre as candidatas (as primeiras
    gravações eram ao vivo e de coletânea).
    """
    _respect_mb_rate_limit()
    query = f'recording:"{title}" AND artist:"{artist}"'
    try:
        resp = requests.get(
            f"{_MB_BASE}/recording",
            params={"query": query, "fmt": "json", "limit": 100},
            headers={"User-Agent": _USER_AGENT},
            timeout=_HTTP_TIMEOUT,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        print(t("metadata.mb_search_failed", err=e))
        return None

    # a busca é por texto: só ranqueia gravações que são mesmo a pedida (D2)
    recordings = [
        rec for rec in data.get("recordings", [])
        if _matches("".join((c.get("name") or "") + (c.get("joinphrase") or "")
                            for c in rec.get("artist-credit") or []),
                    rec.get("title"), artist, title)
    ]
    return _pick_release_mbid(recordings)


# Tipos secundários de release-group que não são lançamento do artista: a
# capa seria a da coletânea, não a do álbum/single.
_MB_COMPILATION_TYPES = {"compilation", "dj-mix", "mixtape/street"}
_MB_PRIMARY_RANK = {"album": 0, "single": 1, "ep": 2}


def _release_rank(release: dict) -> tuple:
    """
    Chave de ordenação de um release (menor = melhor):
      1. do próprio artista antes de coletânea (tipo secundário Compilation
         etc., ou creditado a "Various Artists");
      2. oficial antes de não oficial (Withdrawn, Bootleg...);
      3. de estúdio antes de ao vivo: "Nothing Else Matters" tem centenas de
         gravações ao vivo, e a de 1993 ganhava do álbum de 1991 pela data.
         Quando a gravação só existe ao vivo (Raimundos, "MTV ao Vivo"), o
         ao vivo continua sendo escolhido - só não passa na frente;
      4. álbum, depois single, depois EP, depois o resto - a capa do álbum é
         a que o karaokê costuma usar;
      5. o mais antigo (a regra de antes: o lançamento original, não o
         relançamento). Data só com ano/mês vale como o FIM do período, para
         "2010" não passar na frente de "2010-05-10"; sem data, por último.
    """
    rg = release.get("release-group") or {}
    secondary = {x.lower() for x in rg.get("secondary-types") or []}
    credit = "".join((c.get("name") or "") + (c.get("joinphrase") or "")
                     for c in release.get("artist-credit") or [])
    compilation = bool(secondary & _MB_COMPILATION_TYPES) or credit.strip().lower() == "various artists"
    official = (release.get("status") or "official").lower() == "official"
    live = "live" in secondary
    primary = _MB_PRIMARY_RANK.get((rg.get("primary-type") or "").lower(), len(_MB_PRIMARY_RANK))
    date = release.get("date") or ""
    date_key = (date + "-99-99")[:10] if date else "9999-99-99"
    return (compilation, not official, live, primary, date_key)


def _pick_release_mbid(recordings: list[dict]) -> str | None:
    """MBID do melhor release (_release_rank) entre os das gravações."""
    releases = [rel for rec in recordings for rel in rec.get("releases") or [] if rel.get("id")]
    if not releases:
        return None
    return min(releases, key=_release_rank)["id"]


def _mb_fetch_year_genre(release_mbid: str) -> tuple[int | None, str | None]:
    """
    Busca ano e gênero de um release específico no MusicBrainz. O ano é o
    do PRIMEIRO lançamento do release-group, não o do release: a release
    escolhida pode ser uma reedição ("Metallica", reedição de 2021 - o
    álbum é de 1991).
    """
    _respect_mb_rate_limit()
    try:
        resp = requests.get(
            f"{_MB_BASE}/release/{release_mbid}",
            params={"fmt": "json", "inc": "genres+release-groups"},
            headers={"User-Agent": _USER_AGENT},
            timeout=_HTTP_TIMEOUT,
        )
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        print(t("metadata.mb_release_failed", err=e))
        return None, None

    year = None
    date = (data.get("release-group") or {}).get("first-release-date") or data.get("date") or ""
    m = re.search(r"\d{4}", date)
    if m:
        year = int(m.group())

    genre = None
    genres = data.get("genres") or []
    if genres:
        # pega o gênero com maior "count" (mais votado pela comunidade)
        best = max(genres, key=lambda g: g.get("count", 0))
        genre = best.get("name")
        if genre:
            genre = genre.title()

    return year, genre


def _caa_download_cover(release_mbid: str, out_cover_path: Path) -> tuple[Path, str] | None:
    """
    Baixa a capa frontal do Cover Art Archive para o release dado.
    O endpoint /front redireciona (307) para a imagem real - requests
    segue automaticamente. Retorna o caminho salvo e a URL, ou None.
    """
    url = f"{_CAA_BASE}/release/{release_mbid}/front-500"
    try:
        resp = requests.get(
            url,
            headers={"User-Agent": _USER_AGENT},
            timeout=_HTTP_TIMEOUT,
            allow_redirects=True,
        )
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        if _save_cover_image(resp.content, out_cover_path):
            return out_cover_path, url
    except Exception as e:
        print(t("metadata.caa_failed", err=e))
    return None


# ---------------------------------------------------------------------------
# Fonte 3: iTunes Search API (sem chave; capa + ano + gênero numa resposta)
# ---------------------------------------------------------------------------

# Song language -> iTunes store with the local catalogue. Languages spoken in
# many countries point to one large market. The default (US) store is always
# asked too, so English and unknown languages need no entry.
_ITUNES_COUNTRY = {
    "pt": "BR", "es": "ES", "fr": "FR", "de": "DE", "it": "IT", "pl": "PL", "nl": "NL",
    "sv": "SE", "no": "NO", "nn": "NO", "da": "DK", "fi": "FI", "cs": "CZ", "sk": "SK",
    "hu": "HU", "ro": "RO", "el": "GR", "tr": "TR", "ru": "RU", "uk": "UA", "he": "IL",
    "ja": "JP", "ko": "KR", "zh": "TW", "hi": "IN", "id": "ID", "vi": "VN", "th": "TH",
}
_LANG_CODES = {name: code for code, name in LANG_NAMES.items() if code != "nn"}


def itunes_country(language: str | None) -> str | None:
    """Store for a language ("pl", "pt-BR", "Polish"), or None for the default one."""
    lang = re.split(r"[-_]", (language or "").strip().lower())[0]
    return _ITUNES_COUNTRY.get(_LANG_CODES.get(lang, lang))


def _itunes_search(artist: str, title: str, language: str | None = None) -> dict | None:
    """
    Busca a faixa no iTunes e retorna o primeiro resultado plausível (dict
    cru da API), ou None. Sem autenticação; rate limit oficial é ~20 req/min,
    irrelevante para 1 chamada por música.
    """
    # Default (US) store first, then the one of the song language: many local
    # releases are only listed there. It also accepts a shared credited artist.
    country = itunes_country(language)
    stores = [({}, _pick_itunes_result)]
    if country:
        stores.append(({"country": country, "limit": 15}, _pick_shared_artist))
    for extra, pick in stores:
        try:
            resp = requests.get(
                "https://itunes.apple.com/search",
                params={"term": f"{artist} {title}", "media": "music", "entity": "song", "limit": 5, **extra},
                headers={"User-Agent": _USER_AGENT},
                timeout=_HTTP_TIMEOUT,
            )
            resp.raise_for_status()
            found = pick(resp.json().get("results") or [], artist, title)
            if found:
                return found
        except Exception as e:
            print(t("metadata.itunes_failed", err=e))
    return None


def _credited(s: str | None) -> list[str]:
    return [n for n in (_norm(p) for p in re.split(r"[(),&]|\bx\b|\bfeat\b\.?|\bft\b\.?", s or "", flags=re.IGNORECASE)) if len(n) >= 4]


def _pick_shared_artist(results: list[dict], artist: str, title: str) -> dict | None:
    """Strict match first. Then the same title with at least one credited artist
    in common ("Meskie Granie" ~ "Meskie Granie Orkiestra, Zalia & ...")."""
    strict = _pick_itunes_result(results, artist, title)
    if strict:
        return strict
    wanted = _credited(f"{artist}, {title}")
    for r in results:
        if _title_similar(r.get("trackName"), title) < 0.85:
            continue
        found = _credited(f"{r.get('artistName')}, {r.get('trackName')}")
        names = [n for n in found if n != _norm(title)]
        if any(f" {w} " in f" {f} " or f" {f} " in f" {w} " for w in wanted for f in names
               if w != _norm(r.get("trackName"))):
            return r
    return None


def _youtube_thumbnail(source_url: str | None) -> tuple[bytes, str] | None:
    """Thumbnail of the source video: the last resort, so no song stays black."""
    m = re.search(r"(?:v=|youtu\.be/|/shorts/|/embed/|/live/)([\w-]{11})", source_url or "")
    if not m:
        return None
    for name in ("maxresdefault", "hq720", "hqdefault"):
        url = f"https://i.ytimg.com/vi/{m.group(1)}/{name}.jpg"
        try:
            resp = requests.get(url, headers={"User-Agent": _USER_AGENT}, timeout=_HTTP_TIMEOUT)
            if resp.status_code == 200 and resp.content:
                return resp.content, url
        except requests.RequestException as e:
            print(f"[metadata] {name}: {e}")
    return None


def _pick_itunes_result(results: list[dict], artist: str, title: str) -> dict | None:
    """O primeiro resultado que é a música pedida (_matches) e não é de
    coletânea (o iTunes marca a faixa de coletânea com collectionArtistName
    "Various Artists"); se ela só aparece em coletânea, a 1ª coletânea - a
    capa da coletânea ainda é melhor que nenhuma. Nada casa: None (antes vinha
    o 1º resultado, mesmo sendo outra música)."""
    matching = [r for r in results
                if _matches(r.get("artistName"), r.get("trackName"), artist, title)]
    for r in matching:
        if (r.get("collectionArtistName") or "").strip().lower() != "various artists":
            return r
    return matching[0] if matching else None


def _itunes_fill(meta: SongMetadata, artist: str, title: str, out_cover_path: Path,
                 language: str | None = None) -> bool:
    """
    Preenche capa/ano/gênero que ainda faltem em `meta` a partir do iTunes.
    Retorna True se usou algo da fonte.
    """
    result = _itunes_search(artist, title, language)
    if not result:
        return False

    used = False

    if meta.cover_path is None:
        art_url = result.get("artworkUrl100")
        if art_url:
            # truque documentado pela comunidade: a URL do thumbnail aceita
            # outras resoluções trocando o sufixo "100x100" (600x600 existe
            # para praticamente todo o catálogo)
            art_url = art_url.replace("100x100", "600x600")
            try:
                img = requests.get(art_url, headers={"User-Agent": _USER_AGENT}, timeout=_HTTP_TIMEOUT)
                img.raise_for_status()
                if _save_cover_image(img.content, out_cover_path):
                    meta.cover_path = out_cover_path
                    meta.cover_url = art_url
                    used = True
            except Exception as e:
                print(t("metadata.itunes_cover_failed", err=e))

    if meta.year is None:
        m = re.search(r"\d{4}", result.get("releaseDate") or "")
        if m:
            meta.year = int(m.group())
            used = True

    if meta.genre is None:
        genre = (result.get("primaryGenreName") or "").strip()
        if genre and genre.lower() != "music":  # "Music" é o gênero-lixo genérico
            meta.genre = genre
            used = True

    return used


# ---------------------------------------------------------------------------
# Fonte 4: Deezer API (sem chave; capa cover_xl de 1000px)
# ---------------------------------------------------------------------------

def _deezer_fetch_cover(artist: str, title: str, out_cover_path: Path) -> tuple[Path, str] | None:
    """Busca a faixa no Deezer e baixa a capa do álbum. Retorna (caminho, url) ou None."""
    try:
        resp = requests.get(
            "https://api.deezer.com/search",
            params={"q": f'artist:"{artist}" track:"{title}"', "limit": 5},
            headers={"User-Agent": _USER_AGENT},
            timeout=_HTTP_TIMEOUT,
        )
        resp.raise_for_status()
        results = resp.json().get("data") or []
        # a 1ª faixa que é a pedida (D2), não simplesmente a 1ª
        hit = next((r for r in results
                    if _matches((r.get("artist") or {}).get("name"), r.get("title"), artist, title)), None)
        if not hit:
            return None
        album = hit.get("album") or {}
        cover_url = album.get("cover_xl") or album.get("cover_big")
        if not cover_url:
            return None
        img = requests.get(cover_url, headers={"User-Agent": _USER_AGENT}, timeout=_HTTP_TIMEOUT)
        img.raise_for_status()
        if _save_cover_image(img.content, out_cover_path):
            return out_cover_path, cover_url
    except Exception as e:
        print(t("metadata.deezer_failed", err=e))
    return None


# ---------------------------------------------------------------------------
# Background 16:9 (opcional): fanart.tv - exige chave em FANARTTV_API_KEY
# ---------------------------------------------------------------------------
_FANARTTV_BASE = "https://webservice.fanart.tv/v3"


def _mb_find_artist_mbid(artist: str) -> str | None:
    """
    Procura o MBID do ARTISTA no MusicBrainz. O fanart.tv indexa a arte de
    fundo (background 16:9) por artista, então precisamos do MBID do artista,
    não do release. Retorna None se nada plausível for achado.
    """
    _respect_mb_rate_limit()
    try:
        resp = requests.get(
            f"{_MB_BASE}/artist",
            params={"query": f'artist:"{artist}"', "fmt": "json", "limit": 5},
            headers={"User-Agent": _USER_AGENT},
            timeout=_HTTP_TIMEOUT,
        )
        resp.raise_for_status()
        artists = resp.json().get("artists") or []
    except Exception as e:
        print(t("metadata.mb_artist_failed", err=e))
        return None
    # o 1º é o de maior score, mas nem sempre é o artista pedido (D2): vale o
    # 1º cujo nome (ou um alias - grafia transliterada) casa
    return next((a.get("id") for a in artists
                 if any(_matches(n, None, artist, None)
                        for n in [a.get("name"), *(al.get("name") for al in a.get("aliases") or [])])),
                None)


def _fanarttv_fetch_background(artist_mbid: str, out_bg_path: Path) -> Path | None:
    """
    Baixa um 'artist background' (16:9) do fanart.tv para o MBID do artista e
    salva em out_bg_path. Só participa se a variável de ambiente
    FANARTTV_API_KEY estiver definida (chave pessoal gratuita em
    https://fanart.tv/get-an-api-key/). Sem a chave, é pulada em silêncio.
    Best-effort: nunca lança exceção pra cima.
    """
    api_key = (os.environ.get("FANARTTV_API_KEY") or "").strip()
    if not api_key:
        print(t("metadata.fanart_no_key"))
        return None
    try:
        resp = requests.get(
            f"{_FANARTTV_BASE}/music/{artist_mbid}",
            params={"api_key": api_key},
            headers={"User-Agent": _USER_AGENT},
            timeout=_HTTP_TIMEOUT,
        )
        if resp.status_code == 404:
            return None  # artista sem arte no fanart.tv
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        print(t("metadata.fanart_failed", err=e))
        return None

    backgrounds = data.get("artistbackground") or []
    if not backgrounds:
        return None
    # o fanart.tv ordena por likes; o 1º é o mais votado
    url = backgrounds[0].get("url")
    if not url:
        return None
    try:
        img = requests.get(url, headers={"User-Agent": _USER_AGENT}, timeout=_HTTP_TIMEOUT)
        img.raise_for_status()
        # background ocupa a tela inteira - permite mais resolução que a capa
        if _save_cover_image(img.content, out_bg_path, max_side=1920):
            return out_bg_path
    except Exception as e:
        print(t("metadata.fanart_bg_failed", err=e))
    return None


# ---------------------------------------------------------------------------
# Fonte 5 (opcional): Last.fm - exige chave de API em LASTFM_API_KEY
# ---------------------------------------------------------------------------

# tags do Last.fm são folksonomia (usuários escrevem qualquer coisa) - as
# mais comuns que NÃO são gênero e devem ser ignoradas ao preencher #GENRE
_LASTFM_JUNK_TAGS = {
    "seen live", "favorites", "favourites", "favorite songs", "beautiful",
    "awesome", "love", "loved", "brazil", "brasil", "female vocalists",
    "male vocalists", "under 2000 listeners",
}


def _lastfm_fill(meta: SongMetadata, artist: str, title: str, out_cover_path: Path) -> bool:
    """
    Preenche capa e gênero (via tags mais votadas) que ainda faltem, usando
    track.getInfo do Last.fm. Fonte opcional: só participa quando a variável
    de ambiente LASTFM_API_KEY está definida (chave gratuita e imediata em
    https://www.last.fm/api/account/create). Retorna True se usou algo.
    """
    api_key = (os.environ.get("LASTFM_API_KEY") or "").strip()
    if not api_key:
        print(t("metadata.lastfm_no_key"))
        return False

    try:
        resp = requests.get(
            "https://ws.audioscrobbler.com/2.0/",
            params={
                "method": "track.getInfo",
                "artist": artist,
                "track": title,
                "api_key": api_key,
                "format": "json",
                "autocorrect": 1,
            },
            headers={"User-Agent": _USER_AGENT},
            timeout=_HTTP_TIMEOUT,
        )
        resp.raise_for_status()
        track = resp.json().get("track") or {}
    except Exception as e:
        print(t("metadata.lastfm_failed", err=e))
        return False

    used = False

    if meta.cover_path is None:
        images = (track.get("album") or {}).get("image") or []
        # a lista vem ordenada do menor para o maior; pega a maior com URL
        cover_url = next(
            (img.get("#text") for img in reversed(images) if (img.get("#text") or "").strip()),
            None,
        )
        if cover_url:
            try:
                img = requests.get(cover_url, headers={"User-Agent": _USER_AGENT}, timeout=_HTTP_TIMEOUT)
                img.raise_for_status()
                if _save_cover_image(img.content, out_cover_path):
                    meta.cover_path = out_cover_path
                    meta.cover_url = cover_url
                    used = True
            except Exception as e:
                print(t("metadata.lastfm_cover_failed", err=e))

    if meta.genre is None:
        tags = ((track.get("toptags") or {}).get("tag") or [])
        for tag in tags:
            name = (tag.get("name") or "").strip()
            if name and name.lower() not in _LASTFM_JUNK_TAGS and name.lower() != artist.lower():
                meta.genre = name.title()
                used = True
                break

    return used


# ---------------------------------------------------------------------------
# Fonte 6 (opcional): Discogs - exige token pessoal em DISCOGS_TOKEN
# ---------------------------------------------------------------------------

def _discogs_fetch_cover(artist: str, title: str, out_cover_path: Path) -> tuple[Path, str] | None:
    """
    Busca a capa no Discogs. A API de busca exige autenticação, então esta
    fonte só participa da cascata quando a variável de ambiente
    DISCOGS_TOKEN está definida (token pessoal gratuito, gerado em
    https://www.discogs.com/settings/developers). Sem token: retorna None
    em silêncio (não é erro - a fonte é opcional por design).
    """
    token = (os.environ.get("DISCOGS_TOKEN") or "").strip()
    if not token:
        # fonte opcional: sem token não é erro, mas dizemos o porquê para o
        # "None" não virar mistério em diagnóstico (setx não vale para
        # terminais já abertos - causa clássica de token "sumido")
        print(t("metadata.discogs_no_key"))
        return None

    headers = {"User-Agent": _USER_AGENT, "Authorization": f"Discogs token={token}"}

    # duas tentativas de busca: por campos estruturados (artist+track) e,
    # se nada vier, texto livre - a indexação de faixas do Discogs é
    # irregular e o texto livre costuma achar o single/álbum mesmo assim
    param_sets = [
        {"artist": artist, "track": title, "type": "release", "per_page": 5},
        {"q": f"{artist} {title}", "type": "release", "per_page": 5},
    ]
    try:
        found_any = False
        for params in param_sets:
            resp = requests.get(
                "https://api.discogs.com/database/search",
                params=params,
                headers=headers,
                timeout=_HTTP_TIMEOUT,
            )
            resp.raise_for_status()
            results = resp.json().get("results") or []
            if not results:
                continue
            found_any = True
            for result in results:
                # o título vem "Artista - Release" (release = disco, não a
                # faixa): só o artista dá para conferir (D2); " (2)" é a
                # desambiguação de homônimos do Discogs
                found_artist = re.sub(r"\s*\(\d+\)", "", (result.get("title") or "").split(" - ")[0])
                if not _matches(found_artist, None, artist, None):
                    continue
                cover_url = result.get("cover_image")
                # o Discogs devolve um placeholder "spacer.gif" quando não há imagem
                if not cover_url or cover_url.endswith(".gif"):
                    continue
                img = requests.get(cover_url, headers=headers, timeout=_HTTP_TIMEOUT)
                img.raise_for_status()
                if _save_cover_image(img.content, out_cover_path):
                    return out_cover_path, cover_url
        if found_any:
            print(t("metadata.discogs_no_image"))
        else:
            print(t("metadata.discogs_no_result", artist=artist, title=title))
    except Exception as e:
        print(t("metadata.discogs_failed", err=e))
    return None


# ---------------------------------------------------------------------------
# Utilitário de imagem
# ---------------------------------------------------------------------------

def _save_cover_image(image_bytes: bytes, out_path: Path, max_side: int = 600) -> bool:
    """
    Valida os bytes como imagem (via Pillow), converte para JPEG e salva.
    Padroniza tudo para JPEG - formato universalmente aceito pelo UltraStar
    e evita surpresas com PNG/WEBP em engines mais antigos.
    Retorna True se salvou com sucesso.

    max_side limita o lado maior (preservando a proporção): 600 para capas
    (padrão); um valor maior, ex. 1920, para imagens de fundo (background),
    que ocupam a tela inteira e se beneficiam de mais resolução.
    """
    try:
        img = Image.open(io.BytesIO(image_bytes))
        img = img.convert("RGB")
        # imagens muito grandes só pesam o pacote sem ganho visível - limita
        # o lado maior a `max_side` (proporção preservada).
        if max(img.size) > max_side:
            ratio = max_side / max(img.size)
            new_size = (int(img.size[0] * ratio), int(img.size[1] * ratio))
            img = img.resize(new_size, Image.LANCZOS)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        img.save(str(out_path), "JPEG", quality=88)
        return True
    except Exception as e:
        print(t("metadata.bad_cover", err=e))
        return False


# ---------------------------------------------------------------------------
# Orquestração pública
# ---------------------------------------------------------------------------

def fetch_metadata(
    audio_path: Path,
    artist: str,
    title: str,
    out_cover_path: Path,
    use_network: bool = True,
    out_bg_path: Path | None = None,
    source_url: str | None = None,
    language: str | None = None,
) -> SongMetadata:
    """
    Descobre metadados em cascata: primeiro tags embutidas, depois
    MusicBrainz/CAA para o que faltar. Nunca lança exceção - sempre retorna
    um SongMetadata (possivelmente todo vazio, se nada for encontrado).

    audio_path: arquivo de áudio ORIGINAL (não o stem separado) - é ele que
                carrega as tags embutidas.
    out_cover_path: onde salvar a capa (ex.: "Artista - Título [CO].jpg").
    out_bg_path: onde salvar a imagem de fundo 16:9 (ex.: "... [BG].jpg"),
                buscada no fanart.tv apenas se FANARTTV_API_KEY estiver
                definida. Sem chave ou sem arte, fica None (o main.py cai no
                fallback de reaproveitar a capa como background).
    use_network: se False, usa só as tags embutidas (modo offline).
    language: idioma da música; escolhe a loja do iTunes consultada.
    """
    meta = _extract_embedded(audio_path, out_cover_path)
    sources_used: list[str] = ["arquivo"] if meta.source == "arquivo" else []

    def _missing_something() -> bool:
        return meta.year is None or meta.genre is None or meta.cover_path is None

    if use_network and _missing_something():
        # --- MusicBrainz + Cover Art Archive ---
        release_mbid = _mb_find_release_mbid(artist, title)
        if release_mbid:
            used_mb = False
            if meta.year is None or meta.genre is None:
                mb_year, mb_genre = _mb_fetch_year_genre(release_mbid)
                if meta.year is None and mb_year:
                    meta.year = mb_year
                    used_mb = True
                if meta.genre is None and mb_genre:
                    meta.genre = mb_genre
                    used_mb = True
            if meta.cover_path is None:
                caa_cover = _caa_download_cover(release_mbid, out_cover_path)
                if caa_cover:
                    meta.cover_path, meta.cover_url = caa_cover
                    used_mb = True
            if used_mb:
                sources_used.append("musicbrainz")

        # --- iTunes (capa 600x600 + ano + gênero, sem chave) ---
        if _missing_something():
            if _itunes_fill(meta, artist, title, out_cover_path, language):
                sources_used.append("itunes")

        # --- Deezer (capa 1000px, sem chave) ---
        if meta.cover_path is None:
            dz = _deezer_fetch_cover(artist, title, out_cover_path)
            if dz:
                meta.cover_path, meta.cover_url = dz
                sources_used.append("deezer")

        # --- Last.fm (capa + gênero via tags; só com LASTFM_API_KEY) ---
        if meta.cover_path is None or meta.genre is None:
            if _lastfm_fill(meta, artist, title, out_cover_path):
                sources_used.append("lastfm")

        # --- Discogs (capa; só participa com DISCOGS_TOKEN definido) ---
        if meta.cover_path is None:
            discogs = _discogs_fetch_cover(artist, title, out_cover_path)
            if discogs:
                meta.cover_path, meta.cover_url = discogs
                sources_used.append("discogs")

        # --- fanart.tv (background 16:9; só participa com FANARTTV_API_KEY) ---
        # Independente da capa: é uma imagem de fundo diferente, não uma capa.
        if out_bg_path is not None and (os.environ.get("FANARTTV_API_KEY") or "").strip():
            artist_mbid = _mb_find_artist_mbid(artist)
            if artist_mbid and _fanarttv_fetch_background(artist_mbid, out_bg_path):
                meta.background_path = out_bg_path
                sources_used.append("fanart.tv")

        # --- YouTube thumbnail: only when no source had a cover ---
        if meta.cover_path is None:
            thumb = _youtube_thumbnail(source_url)
            if thumb and _save_cover_image(thumb[0], out_cover_path):
                meta.cover_path, meta.cover_url = out_cover_path, thumb[1]
                if (out_bg_path is not None and meta.background_path is None
                        and _save_cover_image(thumb[0], out_bg_path, max_side=1280)):
                    meta.background_path = out_bg_path
                sources_used.append("youtube")

    meta.source = "+".join(sources_used) if sources_used else "nenhuma"
    return meta


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Fase 3: teste isolado de busca de metadados")
    parser.add_argument("--file", required=True, help="Arquivo de áudio original")
    parser.add_argument("--artist", required=True)
    parser.add_argument("--title", required=True)
    parser.add_argument("--out-cover", default="./work/cover_test.jpg")
    parser.add_argument("--no-network", action="store_true", help="Usar só tags embutidas")
    args = parser.parse_args()

    result = fetch_metadata(
        Path(args.file), args.artist, args.title, Path(args.out_cover),
        use_network=not args.no_network,
    )
    print("=" * 50)
    print(f"Fonte:  {result.source}")
    print(f"Ano:    {result.year}")
    print(f"Gênero: {result.genre}")
    print(f"Capa:   {result.cover_path}")
