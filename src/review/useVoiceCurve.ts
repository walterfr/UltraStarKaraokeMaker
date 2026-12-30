import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { beatToSec, type USSong } from "./songTypes";
import { octaveOffset, prepareCurve, type RawCurve } from "./voiceCurve";

const KEY = "uskmaker-voice-curve";

function savedShow(): boolean {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

/** The curve of the open package, read (or measured once) when it is shown. */
export function useVoiceCurve(outDir: string, song: USSong | null, vocalsPath: string | null, lang: string) {
  const [show, setShowState] = useState(savedShow);
  const [raw, setRaw] = useState<RawCurve | null>(null);
  const [state, setState] = useState<"busy" | "none" | "ready">("busy");
  const loaded = song !== null;

  useEffect(() => {
    if (!show || !loaded || raw) return;
    let stale = false;
    setState("busy");
    invoke<RawCurve | null>("voice_curve", { outDir, vocalsPath, lang })
      .then((r) => {
        if (stale) return;
        setRaw(r);
        setState(r ? "ready" : "none");
      })
      .catch(() => !stale && setState("none"));
    return () => { stale = true; };
  }, [show, loaded, raw, outDir, vocalsPath, lang]);

  const curve = useMemo(() => (raw ? prepareCurve(raw) : null), [raw]);
  // From the song as it was opened, so that moving notes never moves the curve.
  const offset = useMemo(() => {
    if (!curve || !song) return 0;
    return octaveOffset(curve, song.notes.filter((n) => n.note_type === ":" || n.note_type === "*").map((n) => ({
      t0: beatToSec(song, n.start_beat),
      t1: beatToSec(song, n.start_beat + n.duration_beats),
      pitch: n.pitch,
    })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curve, loaded]);

  function setShow(on: boolean) {
    setShowState(on);
    try {
      localStorage.setItem(KEY, on ? "1" : "0");
    } catch {
      // only for this time then
    }
  }
  return { show, setShow, state, shown: show && curve ? { curve, offset } : null };
}
