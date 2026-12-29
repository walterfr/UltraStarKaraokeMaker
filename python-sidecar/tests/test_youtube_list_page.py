"""A search or playlist link must fail at once, never download the whole list."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import download  # noqa: E402


@pytest.mark.parametrize("fn", [download.download_from_youtube, download.download_from_youtube_with_video])
def test_list_page_is_refused_before_downloading(fn, tmp_path, monkeypatch):
    monkeypatch.setattr(download, "run_yt_dlp", lambda *a: pytest.fail("downloaded"))
    with pytest.raises(RuntimeError):
        fn("https://www.youtube.com/results?search_query=a+b", tmp_path)


def test_single_videos_and_other_sites_pass():
    for url in ("https://www.youtube.com/watch?v=lP2dnpRbEmE&list=RD1", "https://youtu.be/lP2dnpRbEmE",
                "youtube.com/shorts/lP2dnpRbEmE", "https://soundcloud.com/a/b"):
        download.ensure_single_video(url)
