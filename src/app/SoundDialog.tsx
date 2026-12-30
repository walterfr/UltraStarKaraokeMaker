import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { ask, open as openDialog } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import { SOUND_LABEL, SOUND_MODES, canRebuildFrom, type SongAudioFile, type SoundMode } from "./sound";
import { loadSettings } from "./storage";

const LINK = "\0link";
const OTHER = "\0other";
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Rebuilds only the sound of a finished song: from the original kept in the
// folder, another file or a link. Notes, lyrics and timing are not touched.
export default function SoundDialog({ dir, onClose }: { dir: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [files, setFiles] = useState<SongAudioFile[] | null>(null);
  const [source, setSource] = useState("");
  const [otherPath, setOtherPath] = useState("");
  const [link, setLink] = useState("");
  const [mode, setMode] = useState<SoundMode>("instrumental");
  const [format, setFormat] = useState<"mp3" | "ogg">("ogg");
  const [stems, setStems] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const player = useRef<HTMLAudioElement>(null);
  const [listening, setListening] = useState<string | null>(null); // path in the player
  const [playing, setPlaying] = useState(false);

  function listen(path: string) {
    const a = player.current;
    if (!a) return;
    if (listening === path && !a.paused) return a.pause();
    if (listening !== path) {
      // a rebuilt file keeps its name: the number makes the window read it again
      a.src = `${convertFileSrc(path)}?v=${Date.now()}`;
      setListening(path);
    }
    setError(null);
    a.play().catch((e: unknown) => {
      if (!(e instanceof DOMException && e.name === "AbortError")) setError(t("soundNoPlay"));
    });
  }

  /** Lets go of the file, which is about to be replaced. */
  function stopListening() {
    player.current?.pause();
    player.current?.removeAttribute("src");
    player.current?.load();
    setListening(null);
  }

  const load = useCallback(async (first: boolean) => {
    try {
      const r = await invoke<{ files: SongAudioFile[]; hasStems: boolean }>("list_song_audio", { dir, lang });
      setFiles(r.files);
      // the first recording that can be used: the [ORG] copy, or else the game file
      setSource(r.files.find((f) => (f.org || f.inGame) && canRebuildFrom(f))?.path ?? "");
      if (first) {
        setStems(r.hasStems);
        if (r.files.find((f) => f.inGame)?.file.toLowerCase().endsWith(".mp3")) setFormat("mp3");
      }
    } catch (e) {
      setFiles([]);
      setError(String(e));
    }
  }, [dir, lang]);

  useEffect(() => { void load(true); }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation(); // not the window below
      if (!working) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, working]);

  async function pickOther() {
    const picked = await openDialog({
      multiple: false,
      filters: [{ name: t("fileFilterName"), extensions: ["mp3", "wav", "ogg", "flac", "m4a", "mp4", "mkv", "webm", "mov"] }],
    });
    if (typeof picked !== "string") return;
    setOtherPath(picked);
    setSource(OTHER);
  }

  const from = source === LINK ? link.trim() : source === OTHER ? otherPath : source;
  const ready = from !== "" && (source !== LINK || /^https?:\/\//i.test(from));

  async function rebuild() {
    stopListening();
    setMessage(null);
    setError(null);
    setWorking(true);
    try {
      const run = (allowLength: boolean) =>
        invoke<{ file: string; org: string | null; previous: string | null; lengthMismatch?: [number, number] }>(
          "rebuild_song_audio",
          { dir, source: from, mode, format, stems, allowLength, ytCookiesBrowser: loadSettings().ytCookiesBrowser || null, lang },
        );
      let r = await run(false);
      if (r.lengthMismatch) {
        const [now, next] = r.lengthMismatch.map(mmss);
        if (!(await ask(t("soundLengthConfirm", { now, next }), { title: "USKMaker", kind: "warning" }))) return;
        r = await run(true);
      }
      setMessage([
        t("soundDone", { file: r.file, kind: t(SOUND_LABEL[mode]) }),
        r.org && t("soundDoneOrg", { file: r.org }),
        r.previous && t("soundDonePrevious", { file: r.previous }),
      ].filter(Boolean).join("\n"));
      setLink("");
      setOtherPath("");
      await load(false);
    } catch (e) {
      setError(typeof e === "string" ? e : t("unknownError"));
    } finally {
      setWorking(false);
    }
  }

  const describe = (f: SongAudioFile) => [
    f.duration ? mmss(f.duration) : "",
    f.kind === "vocals" ? t("soundVocalsOnly") : f.kind === "unknown" ? "" : t(SOUND_LABEL[f.kind]),
    f.inGame ? t("soundInGame") : "",
  ].filter(Boolean).join(" · ");

  return (
    <div className="about-overlay" onClick={working ? undefined : onClose}>
      <div className="about-box sound-box" role="dialog" aria-modal="true" aria-label={t("soundTitle")} onClick={(e) => e.stopPropagation()}>
        <h2>{t("soundTitle")}</h2>
        <p className="field-hint">{t("soundHint")}</p>
        <fieldset disabled={working}>
          <legend>{t("soundSource")}</legend>
          {files === null && <p className="field-hint">{t("soundLoading")}</p>}
          {files?.map((f) => (
            <label key={f.path} title={canRebuildFrom(f) ? f.path : t("soundNoVoice")}>
              <input type="radio" name="sound-source" checked={source === f.path} disabled={!canRebuildFrom(f)}
                onChange={() => setSource(f.path)} />
              <span>{f.file} <small>{describe(f)}</small></span>
              <button type="button" className="mini-button sound-play" onClick={() => listen(f.path)}
                aria-label={t(playing && listening === f.path ? "soundPause" : "soundPlay", { file: f.file })}
                title={t(playing && listening === f.path ? "soundPause" : "soundPlay", { file: f.file })}>
                {playing && listening === f.path ? "⏸" : "▶"}
              </button>
            </label>
          ))}
          <audio ref={player} controls hidden={!listening} controlsList="nodownload noplaybackrate"
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
          <label>
            <input type="radio" name="sound-source" checked={source === OTHER}
              onChange={() => (otherPath ? setSource(OTHER) : void pickOther())} />
            <span>{t("soundOther")} {otherPath && <small>{otherPath}</small>}</span>
            <button type="button" className="mini-button" onClick={() => void pickOther()}>{t("browse")}</button>
          </label>
          <label>
            <input type="radio" name="sound-source" checked={source === LINK} onChange={() => setSource(LINK)} />
            <span>{t("youtubeLabel")}</span>
            <input type="text" value={link} placeholder="https://www.youtube.com/watch?v=..." aria-label={t("youtubeLabel")}
              onFocus={() => setSource(LINK)} onChange={(e) => setLink(e.target.value)} />
          </label>
          {(source === LINK || source === OTHER) && <p className="field-hint">{t("soundOtherHint")}</p>}
        </fieldset>
        <fieldset className="sound-new" disabled={working}>
          <legend>{t("soundNew")}</legend>
          <select value={mode} aria-label={t("soundNew")} onChange={(e) => setMode(e.target.value as SoundMode)}>
            {SOUND_MODES.map((m) => <option key={m} value={m}>{t(SOUND_LABEL[m])}</option>)}
          </select>
          <select value={format} aria-label={t("audioFormatLabel")} onChange={(e) => setFormat(e.target.value as "mp3" | "ogg")}>
            <option value="ogg">OGG (Vorbis)</option>
            <option value="mp3">MP3</option>
          </select>
          <label title={t("withStemsHint")}>
            <input type="checkbox" checked={stems} onChange={(e) => setStems(e.target.checked)} />
            {t("withStemsLabel")}
          </label>
        </fieldset>
        {working && <p className="field-hint" role="status"><span className="spinner" /> {t("soundWorkingHint")}</p>}
        {message && <p className="sound-message" role="status">{message}</p>}
        {error && <div className="error-box" role="alert"><strong>{t("errorPrefix")}</strong> {error}</div>}
        <div className="cover-foot">
          <span />
          <button className="secondary" onClick={onClose} disabled={working}>{t("aboutClose")}</button>
          <button className="submit-button compact" onClick={() => void rebuild()} disabled={!ready || working}>
            {t(working ? "soundWorking" : "soundRebuild")}
          </button>
        </div>
      </div>
    </div>
  );
}
