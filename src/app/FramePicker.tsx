import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import { moveSquare, resizeSquare, startSquare, type Square } from "./frameCrop";

export type FrameKind = "cover" | "background";
const STEP_S = 0.04; // one frame at 25 fps

// A still of the package's video as its cover (a square the user moves) or its
// background (the whole picture).
export default function FramePicker({
  video,
  saving,
  onSave,
}: {
  video: string;
  saving: boolean;
  onSave: (kind: FrameKind, time: number, crop: [number, number, number] | null) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLVideoElement>(null);
  const drag = useRef<{ x: number; y: number; from: Square; resize: boolean } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number; duration: number } | null>(null);
  const [square, setSquare] = useState<Square | null>(null);
  const [kind, setKind] = useState<FrameKind>("cover");
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);

  function seek(at: number) {
    if (!size || !ref.current) return;
    const next = Math.min(size.duration, Math.max(0, at));
    ref.current.currentTime = next;
    setTime(next);
  }

  function down(e: ReactPointerEvent<HTMLElement>, resize: boolean) {
    if (!square) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, from: square, resize };
  }
  function move(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    const shown = ref.current?.clientWidth;
    if (!d || !size || !shown) return;
    const scale = size.w / shown;
    setSquare((d.resize ? resizeSquare : moveSquare)(d.from, (e.clientX - d.x) * scale, (e.clientY - d.y) * scale, size.w, size.h));
  }
  const up = () => { drag.current = null; };

  if (failed) return <p className="field-hint">{t("frameUnplayable")}</p>;
  const pct = (v: number, of: number) => `${(100 * v) / of}%`;
  return (
    <div className="frame-picker">
      <div className="frame-picture">
        <video
          ref={ref}
          src={convertFileSrc(video)}
          muted
          preload="auto"
          onError={() => setFailed(true)}
          onLoadedMetadata={(e) => {
            const { videoWidth: w, videoHeight: h, duration } = e.currentTarget;
            if (!w || !h) return setFailed(true); // sound only: no decoder for the picture
            setSize({ w, h, duration });
            setSquare(startSquare(w, h));
            e.currentTarget.currentTime = duration / 3; // the first frame is often black
            setTime(duration / 3);
          }}
        />
        {size && square && kind === "cover" && (
          <div
            className="frame-square"
            style={{ left: pct(square.x, size.w), top: pct(square.y, size.h), width: pct(square.size, size.w), height: pct(square.size, size.h) }}
            onPointerDown={(e) => down(e, false)}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          >
            <span onPointerDown={(e) => down(e, true)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
          </div>
        )}
      </div>
      <div className="cover-row">
        <button className="secondary" aria-label={t("framePrev")} title={t("framePrev")} onClick={() => seek(time - STEP_S)}>◀</button>
        <input type="range" min={0} max={size?.duration ?? 0} step={STEP_S} value={time} aria-label={t("frameTime")}
          onChange={(e) => seek(Number(e.target.value))} />
        <button className="secondary" aria-label={t("frameNext")} title={t("frameNext")} onClick={() => seek(time + STEP_S)}>▶</button>
      </div>
      <div className="cover-row frame-kind" role="radiogroup" aria-label={t("frameUseAs")}>
        {(["cover", "background"] as const).map((k) => (
          <label key={k}>
            <input type="radio" name="frame-kind" checked={kind === k} onChange={() => setKind(k)} />
            {t(k === "cover" ? "assetCover" : "assetBg")}
          </label>
        ))}
        <span className="field-hint">{kind === "cover" ? t("frameSquareHint") : ""}</span>
        <button
          className="secondary"
          disabled={saving || !square}
          onClick={() => square && onSave(kind, ref.current?.currentTime ?? time,
            kind === "cover" ? [Math.round(square.x), Math.round(square.y), Math.round(square.size)] : null)}
        >
          {t("frameSave")}
        </button>
      </div>
    </div>
  );
}
