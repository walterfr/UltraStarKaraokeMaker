/// True for YouTube pages that are not one video (search results, playlist,
/// channel, home page): yt-dlp would download everything listed there.
export function isYoutubeListPage(link: string): boolean {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`);
  } catch {
    return false;
  }
  if (!/(^|\.)youtube\.com$/i.test(url.hostname)) return false;
  if (/^\/(shorts|embed|live|v|clip)\/[^/]+/.test(url.pathname)) return false;
  return !url.searchParams.get("v");
}
