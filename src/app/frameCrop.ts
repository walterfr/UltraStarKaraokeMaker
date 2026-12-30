// The square of a video frame that becomes the cover, in pixels of the video.
export interface Square {
  x: number;
  y: number;
  size: number;
}

/** Smallest cover; a smaller picture is used whole. */
export const MIN_COVER = 300;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The biggest square, in the middle. */
export function startSquare(width: number, height: number): Square {
  const size = Math.min(width, height);
  return { x: Math.round((width - size) / 2), y: Math.round((height - size) / 2), size };
}

export function moveSquare(s: Square, dx: number, dy: number, width: number, height: number): Square {
  return { ...s, x: clamp(s.x + dx, 0, width - s.size), y: clamp(s.y + dy, 0, height - s.size) };
}

/** Pulls the bottom right corner; the top left one stays. */
export function resizeSquare(s: Square, dx: number, dy: number, width: number, height: number): Square {
  const most = Math.min(width - s.x, height - s.y);
  return { ...s, size: clamp(s.size + (dx + dy) / 2, Math.min(MIN_COVER, most), most) };
}
