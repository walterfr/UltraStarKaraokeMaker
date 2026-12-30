import { useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";

export interface FoundVideo {
  id: string;
  url: string;
  title: string;
  channel: string;
  duration: number | null;
  preview: string | null;
}

const mmss = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;

// Videos found for a song whose recording has no known link: the user picks.
export default function VideoChoice({
  videos,
  songLength,
  onPick,
  onClose,
}: {
  videos: FoundVideo[];
  songLength: number | null;
  onPick: (url: string) => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function length(v: FoundVideo): string {
    if (!v.duration) return "";
    const diff = songLength ? Math.round(v.duration - songLength) : null;
    if (diff === null) return mmss(v.duration);
    const note = diff === 0 ? t("videoSameLength") : t(diff > 0 ? "videoLonger" : "videoShorter", { n: mmss(Math.abs(diff)) });
    return `${mmss(v.duration)} (${note})`;
  }

  return (
    <div className="about-overlay" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="about-box video-choice" role="dialog" aria-modal="true" aria-label={t("videoChoiceTitle")}>
        <h2>{t("videoChoiceTitle")}</h2>
        <p className="field-hint">{t("videoChoiceHint")}</p>
        <div className="video-choice-list">
          {videos.map((v, i) => (
            <div key={v.id} className={picked === v.url ? "chosen" : ""}>
              <label>
                <input type="radio" name="video-choice" autoFocus={i === 0} checked={picked === v.url} onChange={() => setPicked(v.url)} />
                {v.preview ? <img src={convertFileSrc(v.preview)} alt="" /> : <span className="video-choice-blank" />}
                <strong>{v.title}</strong>
                <small>{v.channel}</small>
                <small>{length(v)}</small>
              </label>
              <button className="mini-button" onClick={() => void invoke("open_youtube_video", { id: v.id, lang }).catch((e) => setError(String(e)))}>
                {t("videoChoiceWatch")}
              </button>
            </div>
          ))}
        </div>
        {error && <p className="error-box" role="alert">{error}</p>}
        <div className="cover-foot">
          <button className="submit-button compact" disabled={!picked} onClick={() => picked && onPick(picked)}>{t("videoChoiceDownload")}</button>
          <button className="secondary" onClick={onClose}>{t("videoChoiceNone")}</button>
        </div>
      </div>
    </div>
  );
}
