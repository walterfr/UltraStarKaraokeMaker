import { test } from "node:test";
import assert from "node:assert/strict";
import { isYoutubeListPage } from "../src/app/youtubeLink.ts";

test("search results, playlists and channels are not a video", () => {
  for (const u of ["https://www.youtube.com/results?search_query=a+b", "youtube.com/playlist?list=PL1", "https://www.youtube.com/@kanal/videos", "https://m.youtube.com/"])
    assert.equal(isYoutubeListPage(u), true, u);
});

test("single videos and other sites pass", () => {
  for (const u of ["https://www.youtube.com/watch?v=lP2dnpRbEmE&list=RD1", "https://youtu.be/lP2dnpRbEmE", "https://www.youtube.com/shorts/lP2dnpRbEmE", "https://soundcloud.com/a/b", "music.youtube.com/watch?v=lP2dnpRbEmE"])
    assert.equal(isYoutubeListPage(u), false, u);
});
