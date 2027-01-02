import { useEffect, useMemo, useState, type ReactNode } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask, open as openDialog } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import { formatLength, lengthDifference, lengthDiffers } from "./length";
import type { PackageAnalysis } from "./types";

type Kind = "cover" | "background" | "video";
const LABEL = { cover: "assetCover", background: "assetBg", video: "assetVideo" } as const;
const DELETE_ASK = { cover: "deleteCoverAsk", background: "deleteBgAsk", video: "deleteVideoAsk" } as const;
// codes of song_media.py
const ERRORS = {
  image: "mediaErrImage", video: "mediaErrVideo", locked: "mediaErrLocked",
  no_chart: "mediaErrChart", convert: "mediaErrConvert", failed: "mediaErrFailed",
} as const;
const IMAGE_EXTS = ["jpg", "jpeg", "png"];
const VIDEO_EXTS = ["mp4", "m4v", "mkv", "webm", "avi", "mov", "mpg", "mpeg", "wmv", "flv", "divx"];
const CANCELLED_MSG = "__CANCELADO__"; // main.rs
const LAST_STEP = 97; // from here on the files are being swapped: no cancelling
const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

interface Answer {
  error?: keyof typeof ERRORS;
  file: string;
  previous?: string | null;
  needsConfirm?: string;
  needsPermanent?: boolean;
  org?: string;
  lossless?: boolean;
  sizeBefore?: number;
  sizeAfter?: number;
}

// Cover, background and video of a finished song: preview (enlarged on click),
// the user's own file, and the conversion of a video the window cannot play.
export default function MediaTiles({
  analysis,
  disabled,
  busy,
  onBusy,
  onChanged,
}: {
  analysis: PackageAnalysis & { dir: string };
  disabled: boolean;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onChanged: () => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const { dir } = analysis;
  // A replaced file may keep its name: the number makes the window reload it.
  const version = useMemo(() => Date.now(), [analysis]);
  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);
  const [unplayable, setUnplayable] = useState<string[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ error?: boolean; text: string } | null>(null);
  const [videoLength, setVideoLength] = useState<{ src: string; seconds: number } | null>(null);
  const [songLength, setSongLength] = useState(0); // seconds; 0 = not known
  const locked = disabled || busy;

  useEffect(() => {
    setSongLength(0);
    if (!analysis.audioPath) return;
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => setSongLength(Number.isFinite(audio.duration) ? audio.duration : 0);
    audio.src = convertFileSrc(analysis.audioPath);
    return () => {
      audio.onloadedmetadata = null;
      audio.removeAttribute("src");
      audio.load(); // lets go of the file
    };
  }, [analysis.audioPath]);

  useEffect(() => {
    if (!zoom) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setZoom(null);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [zoom]);

  useEffect(() => {
    const un = listen<number>("convert-progress", (e) => setProgress(e.payload));
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);

  const srcOf = (path: string) => `${convertFileSrc(path)}?v=${version}`;
  const cannotShow = (src: string) => setUnplayable((list) => [...list, src]);

  /** One call of song_media.py; null = refused, and the reason is on screen. */
  async function call(command: string, args: Record<string, unknown>): Promise<Answer | null> {
    onBusy(true);
    try {
      const r = await invoke<Answer>(command, { dir, lang, ...args });
      if (r.error) {
        setNotice({ error: true, text: t(ERRORS[r.error] ?? ERRORS.failed, { file: r.file }) });
        return null;
      }
      return r;
    } catch (e) {
      if (e === CANCELLED_MSG) setNotice({ text: t("videoCancelled") });
      else setNotice({ error: true, text: typeof e === "string" ? e : t("unknownError") });
      return null;
    } finally {
      onBusy(false);
      setProgress(null);
    }
  }

  async function pick(kind: Kind, present: boolean) {
    const what = t(LABEL[kind]);
    const picked = await openDialog({
      multiple: false,
      filters: [{ name: what, extensions: kind === "video" ? VIDEO_EXTS : IMAGE_EXTS }],
    });
    if (typeof picked !== "string") return;
    if (present && !(await ask(t("mediaReplaceAsk", { what }), { title: "USKMaker" }))) return;
    setNotice({ text: t("mediaSaving") });
    const r = await call("set_song_media", { kind, source: picked });
    if (!r) return;
    await onChanged();
    setNotice({ text: t("mediaSet", { file: r.file }) + (r.previous ? ` ${t("mediaKept", { file: r.previous })}` : "") });
  }

  async function remove(kind: Kind, path: string) {
    const file = path.split(/[\\/]/).pop() ?? path;
    const options = { title: "USKMaker", kind: "warning", okLabel: t("mediaDelete"), cancelLabel: t("cancel") } as const;
    if (!(await ask(t(DELETE_ASK[kind]), options))) return;
    let r = await call("delete_song_media", { kind, permanent: false });
    const permanent = !!r?.needsPermanent;
    if (permanent) {
      if (!(await ask(t("deletePermanentAsk", { file }), { ...options, okLabel: t("deletePermanent") }))) return;
      r = await call("delete_song_media", { kind, permanent });
    }
    if (!r) return;
    await onChanged();
    setNotice({ text: t(permanent ? "mediaDeletedForGood" : "mediaDeleted", { file }) });
  }

  async function convert(allowLoss = false): Promise<void> {
    setNotice(null);
    setProgress(0);
    const r = await call("convert_song_video", { allowLoss });
    if (!r) return;
    if (r.needsConfirm) {
      const ok = await ask(t("videoConvertLossAsk", { codec: r.needsConfirm }), { title: "USKMaker", kind: "warning" });
      return ok ? convert(true) : undefined;
    }
    await onChanged();
    const files = { file: r.file, org: r.org ?? "" };
    setNotice({
      text: r.lossless
        ? t("videoRepacked", files)
        : t("videoConverted", { ...files, before: mb(r.sizeBefore ?? 0), after: mb(r.sizeAfter ?? 0) }),
    });
  }

  const videoSeconds = analysis.videoPath && videoLength?.src === srcOf(analysis.videoPath) ? videoLength.seconds : 0;
  const difference = lengthDifference(videoSeconds, songLength);

  const tile = (kind: Kind, path: string | null, content: (src: string) => ReactNode) => (
    <figure className="media-tile">
      <figcaption>
        <span className={path ? "have" : "miss"}>{path ? "✓" : "○"} {t(LABEL[kind])}</span>
        <button className="mini-button" disabled={locked} onClick={() => void pick(kind, !!path)}>
          {t("mediaPick")}
        </button>
        {path && (
          <button className="mini-button" disabled={locked} onClick={() => void remove(kind, path)}>
            {t("mediaDelete")}
          </button>
        )}
        {kind === "video" && lengthDiffers(videoSeconds, songLength) && (
          <span className="length-warning" title={t("lengthHint", { video: formatLength(videoSeconds), song: formatLength(songLength) })}>
            ⚠ {t(difference > 0 ? "lengthLonger" : "lengthShorter", { n: formatLength(Math.abs(difference)) })}
          </span>
        )}
      </figcaption>
      <div className={path ? "media-box" : "media-box empty"}>
        {path ? content(srcOf(path)) : <span>{t("mediaMissing")}</span>}
      </div>
    </figure>
  );

  const picture = (label: string) => (src: string) =>
    unplayable.includes(src) ? (
      <p className="media-note">{t("mediaBadImage")}</p>
    ) : (
      <button className="media-zoom" title={t("mediaZoom")} aria-label={`${t("mediaZoom")}: ${label}`} onClick={() => setZoom({ src, label })}>
        <img src={src} alt={label} onError={() => cannotShow(src)} />
      </button>
    );

  const video = (src: string) => {
    if (progress !== null) {
      return (
        <div className="media-note" role="status">
          <p>{t("videoConverting", { pct: progress })}</p>
          <progress max={100} value={progress} />
          {progress < LAST_STEP && (
            <button className="mini-button" onClick={() => void invoke("cancel_video_conversion", { lang }).catch(() => {})}>
              {t("cancel")}
            </button>
          )}
        </div>
      );
    }
    if (unplayable.includes(src)) {
      return (
        <div className="media-note">
          <p>{t("videoNoPreview")}</p>
          <button className="mini-button" onClick={() => void invoke("open_song_video", { dir, lang }).catch((e) => setNotice({ error: true, text: String(e) }))}>
            {t("videoOpenExternal")}
          </button>
          <button className="mini-button" disabled={locked} title={t("videoConvertHint")} onClick={() => void convert()}>
            {t("videoConvert")}
          </button>
        </div>
      );
    }
    return (
      <video
        key={src}
        src={src}
        controls
        preload="metadata"
        onError={() => cannotShow(src)}
        // sound without a picture: the window has no decoder for this video
        onLoadedMetadata={(e) => {
          if (e.currentTarget.videoWidth === 0) cannotShow(src);
          else if (Number.isFinite(e.currentTarget.duration)) setVideoLength({ src, seconds: e.currentTarget.duration });
        }}
      />
    );
  };

  return (
    <>
      <div className="media-tiles">
        {tile("cover", analysis.coverPath, picture(t("assetCover")))}
        {tile("background", analysis.bgPath, picture(t("assetBg")))}
        {tile("video", analysis.videoPath, video)}
      </div>
      {notice && <p className={notice.error ? "error-box" : "field-hint"} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
      {zoom && (
        <div className="media-lightbox" role="dialog" aria-modal="true" aria-label={zoom.label} title={t("mediaZoomHint")} onClick={() => setZoom(null)}>
          <img src={zoom.src} alt={zoom.label} />
          <button className="secondary" autoFocus onClick={() => setZoom(null)}>{t("aboutClose")}</button>
        </div>
      )}
    </>
  );
}
