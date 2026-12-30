import { useEffect, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import FramePicker, { type FrameKind } from "./FramePicker";
import { loadSettings } from "./storage";

interface CoverItem {
  source: string;
  label: string;
  url: string;
  thumb: string;
}

export interface AppliedCover {
  cover: string | null;
  bg: string | null;
  cover_url: string | null;
}

// Cover picker for a finished package: candidates from YouTube, iTunes and
// Deezer, plus a pasted link (e.g. from Google Images) or a file on disk.
export default function CoverDialog({
  dir,
  artist,
  title,
  onApplied,
  onClose,
}: {
  dir: string;
  artist: string;
  title: string;
  onApplied?: (cover: AppliedCover) => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState(`${artist} ${title}`.trim());
  const [items, setItems] = useState<CoverItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const [kept, setKept] = useState<string[]>([]); // the pictures from before, renamed
  const savedHere = useRef(new Set<FrameKind>()); // trying one after another leaves no copies
  const [link, setLink] = useState("");
  const [video, setVideo] = useState<string | null>(null);
  const [pickingFrame, setPickingFrame] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // The review screen listens for shortcuts on window: while this dialog is
  // open no key may reach the notes behind it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Escape" || !boxRef.current?.contains(e.target as Node)) e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  async function search() {
    setSearching(true);
    setError(null);
    try {
      const r = await invoke<{ items: CoverItem[]; video: string | null }>("search_covers", {
        dir, query, lang, ytCookiesBrowser: loadSettings().ytCookiesBrowser || null,
      });
      setItems(r.items);
      setVideo(r.video);
    } catch (e) {
      setError(typeof e === "string" ? e : t("unknownError"));
    } finally {
      setSearching(false);
    }
  }

  const searchedRef = useRef(false);
  useEffect(() => {
    if (searchedRef.current) return;
    searchedRef.current = true;
    void search();
  }, []);

  const apply = (image: string) => save(image, "apply_cover", { image }, ["cover", "background"]);

  const applyFrame = (kind: FrameKind, time: number, crop: [number, number, number] | null) =>
    save("frame", "cover_from_video", { kind, time, crop }, [kind]);

  async function save(image: string, command: string, args: Record<string, unknown>, kinds: FrameKind[]) {
    if (applying || !image.trim()) return;
    setApplying(image);
    setApplied(null);
    setError(null);
    try {
      const r = await invoke<AppliedCover & { kept: string[]; error?: string }>(command, {
        dir, lang, again: [...savedHere.current], ...args,
      });
      if (r.error) {
        setError(t(r.error === "image" ? "coverBadImage" : "coverDownloadFailed"));
        return;
      }
      kinds.forEach((k) => savedHere.current.add(k));
      setKept((old) => [...old, ...r.kept]);
      setApplied(image);
      onApplied?.(r);
    } catch (e) {
      setError(typeof e === "string" ? e : t("unknownError"));
    } finally {
      setApplying(null);
    }
  }

  async function pickFile() {
    const path = await open({
      multiple: false,
      filters: [{ name: t("coverFileFilter"), extensions: ["jpg", "jpeg", "png", "webp", "bmp", "gif"] }],
    });
    if (typeof path === "string") await apply(path);
  }

  function searchGoogle() {
    invoke("open_image_search", { query, lang }).catch((e) => setError(String(e)));
  }

  return (
    <div className="about-overlay" onClick={onClose} onKeyDown={(e) => e.stopPropagation()}>
      <div
        ref={boxRef}
        className="cover-box"
        role="dialog"
        aria-modal="true"
        aria-label={t("coverTitle")}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{t("coverTitle")}</h2>
        {pickingFrame && video ? (
          <FramePicker video={video} saving={applying !== null} onSave={(...a) => void applyFrame(...a)} />
        ) : (
          <>
            <p className="field-hint">{t("coverHint")}</p>
            <form className="cover-row" onSubmit={(e) => { e.preventDefault(); void search(); }}>
              <input autoFocus value={query} aria-label={t("coverSearch")} onChange={(e) => setQuery(e.target.value)} />
              <button type="submit" className="secondary" disabled={searching || !query.trim()}>
                {searching ? t("coverSearching") : t("coverSearch")}
              </button>
            </form>
            <div className="cover-grid" aria-busy={searching}>
              {searching && <p className="field-hint">{t("coverSearching")}</p>}
              {!searching && items?.length === 0 && <p className="field-hint">{t("coverNone")}</p>}
              {!searching && items?.map((it) => {
                const source = it.source === "own" ? t("coverOwnVideo") : it.source;
                return (
                  <button
                    key={it.thumb}
                    className={`cover-item${applied === it.url ? " chosen" : ""}`}
                    title={it.label || source}
                    disabled={applying !== null}
                    onClick={() => void apply(it.url)}
                  >
                    <img src={convertFileSrc(it.thumb)} alt={it.label || source} />
                    <span>{applying === it.url ? t("coverApplying") : applied === it.url ? `✓ ${source}` : source}</span>
                  </button>
                );
              })}
            </div>
            <form className="cover-row" onSubmit={(e) => { e.preventDefault(); void apply(link); }}>
              <button type="button" className="secondary" onClick={searchGoogle} disabled={!query.trim()}>
                {t("coverGoogle")}
              </button>
              <input value={link} placeholder={t("coverLinkPlaceholder")} aria-label={t("coverLinkPlaceholder")}
                onChange={(e) => setLink(e.target.value)} />
              <button type="submit" className="secondary" disabled={applying !== null || !link.trim()}>
                {t("coverUseLink")}
              </button>
            </form>
            <p className="field-hint">{t("coverGoogleHint")}</p>
          </>
        )}
        <div className="cover-foot">
          <span role="status" className={error ? "cover-error" : "cover-ok"}>
            {error ?? (applying ? t("coverApplying") : applied ? [t(applied === "frame" ? "frameSaved" : "coverSaved"), kept.length > 0 && t("coverKept", { files: kept.join(", ") })].filter(Boolean).join(" ") : "")}
          </span>
          {video && (
            <button className="secondary" onClick={() => setPickingFrame((v) => !v)} disabled={applying !== null}>
              {t(pickingFrame ? "frameBack" : "frameButton")}
            </button>
          )}
          <button className="secondary" onClick={() => void pickFile()} disabled={applying !== null}>
            {t("coverFromFile")}
          </button>
          <button className="secondary" onClick={onClose}>{t("aboutClose")}</button>
        </div>
      </div>
    </div>
  );
}
