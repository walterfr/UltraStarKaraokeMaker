// Length of a video compared with the song.
export const LENGTH_TOLERANCE_S = 5;

export const formatLength = (s: number): string => {
  const n = Math.round(s);
  return n < 60 ? `${n} s` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
};
/** Whole seconds: plus = the video is longer. */
export const lengthDifference = (video: number, song: number): number => Math.round(video) - Math.round(song);
export const lengthDiffers = (video: number, song: number): boolean =>
  video > 0 && song > 0 && Math.abs(video - song) > LENGTH_TOLERANCE_S;
