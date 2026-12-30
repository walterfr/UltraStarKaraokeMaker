import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import {
  ENCODINGS, USELESS, backupTime, canRestore, compareWords,
  type BackupEntry, type CheckResult, type DoneResult, type EncodingRow, type Piece, type RestoreRow,
} from "./encoding";
import { loadGame } from "./storage";

type Place = "out" | "game" | "other";
interface Places { ok: boolean; userDir: string; songDirs: string[]; running: boolean }
interface Saved { place: Place; other: string; backup: boolean; scores: boolean; fields: string[] }
const KEY = "uskmaker-encoding";
const songName = (r: { artist: string; title: string }) => [r.artist, r.title].filter(Boolean).join(" – ");

function load(): Saved {
  const def: Saved = { place: "out", other: "", backup: true, scores: true, fields: [] };
  try {
    return { ...def, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return def;
  }
}

const Marked = ({ pieces }: { pieces: Piece[] }) => (
  <>{pieces.map((p, i) => (p.differs ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>
);

/** "Text encoding": finds and corrects song files with wrong characters. */
export default function EncodingDialog({ outDir, onClose }: { outDir: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [set, setSet] = useState(load);
  const [game, setGame] = useState<Places | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState<{ text: string; error?: boolean; folder?: string } | null>(null);
  const [backups, setBackups] = useState<BackupEntry[] | null>(null);
  const [opened, setOpened] = useState<{ entry: BackupEntry; files: RestoreRow[] } | null>(null);
  const [toRestore, setToRestore] = useState<Set<number>>(new Set());
  const working = useRef(false);

  const change = (part: Partial<Saved>) => setSet((s) => ({ ...s, ...part }));
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(set));
    } catch { /* only for this time then */ }
  }, [set]);
  useEffect(() => {
    void invoke<Places>("ultrastar_places", { exe: loadGame() }).then(setGame).catch(() => setGame(null));
    const un = listen<number>("encoding-progress", (e) => setProgress(e.payload));
    return () => { void un.then((f) => f()); };
  }, []);

  const place: Place = (set.place === "out" && !outDir) || (set.place === "game" && game && !game.songDirs.length) || (set.place === "other" && !set.other)
    ? (outDir ? "out" : "other") : set.place;
  const dirs = place === "out" ? [outDir] : place === "game" ? game?.songDirs ?? [] : set.other ? [set.other] : [];
  const where = {
    dirs,
    backupBase: place === "game" ? game?.userDir ?? "" : dirs[0] ?? "",
    game: place === "game" && set.scores ? game?.userDir : undefined,
  };

  /** One job at a time; errors go to the line at the top. */
  const work = useCallback(async (label: string, job: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setProgress(0);
    setBusy(label);
    try {
      await job();
    } catch (e) {
      setNote({ text: typeof e === "string" ? e : t("unknownError"), error: true });
    } finally {
      working.current = false;
      setBusy(null);
    }
  }, [t]);
  const call = <R,>(action: string, plan: object) => invoke<R>("song_encoding", { action, plan, lang });

  async function readAll(fields: string[]) {
    const r = await call<CheckResult>("check", { ...where, fields });
    setResult(r);
    setPicked(new Set(r.files.filter((f) => f.status === "convert").map((f) => f.file)));
  }
  const check = (fields = set.fields) => work(t("encChecking"), async () => {
    setNote(null);
    await readAll(fields);
  });

  async function pickOther() {
    const dir = await open({ directory: true, multiple: false, title: t("encPickTitle"), defaultPath: set.other || undefined });
    if (typeof dir !== "string") return;
    change({ place: "other", other: dir });
    setResult(null);
    setNote(null);
  }

  function toggleField(name: string) {
    const fields = [...toggle(new Set(set.fields), name)];
    change({ fields });
    if (result) void check(fields);
  }

  const encodingOf = (r: EncodingRow, encoding: string) => work(t("encChecking"), async () => {
    const next = await call<EncodingRow>("preview", { file: r.file, encoding, fields: set.fields });
    setResult((all) => all && { ...all, files: all.files.map((f) => (f.file === r.file ? next : f)) });
    setPicked((p) => {
      const n = new Set(p);
      if (next.status === "convert") n.add(r.file);
      else n.delete(r.file);
      return n;
    });
  });

  /** Scores may only be changed while the game is closed. */
  async function gameClosed(): Promise<boolean> {
    if (!where.game) return true;
    const now = await invoke<Places>("ultrastar_places", { exe: loadGame() });
    if (now.running) setNote({ text: t("encCloseGame"), error: true });
    return !now.running;
  }

  const finished = (r: DoneResult, done: "encDone" | "encRestored" | "encCopied") => setNote({
    text: [t(done, { n: r.done }), r.changed > 0 && t("encSkipped", { n: r.changed }), r.failed > 0 && t("encFailed", { n: r.failed })].filter(Boolean).join(" "),
    error: r.failed > 0,
    folder: r.backup ?? r.log.replace(/[\\/][^\\/]*$/, ""),
  });

  const convert = () => work(t("encConverting"), async () => {
    const files = result?.files.filter((f) => picked.has(f.file)) ?? [];
    if (!files.length || !(await gameClosed())) return;
    if (!set.backup && !(await ask(t("encNoBackupAsk", { n: files.length }), { title: "USKMaker", kind: "warning" }))) return;
    const r = await call<DoneResult>("convert", {
      ...where, fields: set.fields, backup: set.backup,
      files: files.map(({ file, encoding, md5 }) => ({ file, encoding, md5 })),
    });
    await readAll(set.fields);
    finished(r, "encDone");
  });

  const copyAll = () => work(t("encCopying"), async () => finished(await call<DoneResult>("copy", where), "encCopied"));

  const showBackups = () => work(t("encReading"), async () => {
    const r = await call<{ backups: BackupEntry[] }>("backups", where);
    setNote(null);
    setOpened(null);
    setBackups(r.backups);
  });
  async function readBackup(entry: BackupEntry) {
    const r = await call<{ files: RestoreRow[] }>("open", { dir: entry.dir });
    setOpened({ entry, files: r.files });
    setToRestore(new Set(r.files.filter((f) => f.selected).map((f) => f.id)));
  }
  const openBackup = (entry: BackupEntry) => work(t("encReading"), async () => {
    setNote(null);
    await readBackup(entry);
  });
  const restore = () => work(t("encRestoring"), async () => {
    if (!opened) return;
    const files = opened.files.filter((f) => toRestore.has(f.id));
    const later = files.filter((f) => f.state === "changed").length;
    if (!files.length || !(await gameClosed())) return;
    if (later && !(await ask(t("encLaterAsk", { n: later }), { title: "USKMaker", kind: "warning" }))) return;
    const r = await call<DoneResult>("restore", { dir: opened.entry.dir, files: files.map(({ id, current }) => ({ id, current })), game: where.game });
    await readBackup(opened.entry);
    if (result) await readAll(set.fields);
    finished(r, "encRestored");
  });

  const files = result?.files ?? [];
  const correctable = files.filter((f) => f.status !== "unreadable");
  const uncertain = files.filter((f) => f.status === "uncertain").length;
  const count = files.filter((f) => picked.has(f.file)).length;
  const restorable = opened?.files.filter(canRestore) ?? [];
  const summary = result && [
    t("encSummary", { n: result.checked }), t(correctable.length ? "encToCorrect" : "encAllFine", { n: correctable.length }),
    uncertain > 0 && t("encUncertainCount", { n: uncertain }), result.unreadable > 0 && t("encUnreadableCount", { n: result.unreadable }),
  ].filter(Boolean).join(" ");

  function toggle<T>(old: Set<T>, x: T): Set<T> {
    const n = new Set(old);
    if (!n.delete(x)) n.add(x);
    return n;
  }
  const notesOf = (f: EncodingRow) => [
    f.status === "uncertain" && t("encRowUncertain"), f.status === "unreadable" && t("encRowUnreadable"),
    f.bom && f.encoding === "UTF-8" && t("encRowBom"), f.wrongTag && t("encRowTag", { tag: f.wrongTag }),
    f.fields.length > 0 && t("encRowFields", { list: f.fields.join(", ") }),
  ].filter(Boolean) as string[];

  return (
    <div className="about-overlay">
      <div className="about-box enc-box" role="dialog" aria-modal="true" aria-label={t("encTitle")}>
        <header className="enc-head">
          <h2>{backups ? t("encRestoreTitle") : t("encTitle")}</h2>
          <button className="secondary" onClick={backups ? () => { setBackups(null); setOpened(null); setNote(null); } : onClose} disabled={!!busy}>
            {backups ? t("encBack") : t("aboutClose")}
          </button>
        </header>

        {!backups && (
          <div className="enc-place">
            <label htmlFor="enc-place">{t("encWhere")}</label>
            <select
              id="enc-place" value={place} disabled={!!busy}
              onChange={(e) => {
                const p = e.target.value as Place;
                if (p === "other" && !set.other) return void pickOther();
                change({ place: p });
                setResult(null);
                setNote(null);
              }}
            >
              {outDir && <option value="out">{t("encPlaceOut", { path: outDir })}</option>}
              {game && game.songDirs.length > 0 && <option value="game">{t("encPlaceGame", { path: game.songDirs.join("; ") })}</option>}
              <option value="other">{set.other ? t("encPlaceOther", { path: set.other }) : t("encPlacePick")}</option>
            </select>
            <button className="secondary" onClick={() => void pickOther()} disabled={!!busy}>{t("outDirPick")}</button>
            <button className="submit-button compact" onClick={() => void check()} disabled={!!busy || !dirs.length}>{t("encCheck")}</button>
          </div>
        )}

        <p className={note?.error && !busy ? "error-box" : "field-hint"} role="status">
          {busy ? <><span className="spinner" /> {busy} {progress > 0 && progress}</>
            : note ? <>{note.text} {note.folder && (
              <button className="mini-button" onClick={() => void invoke("open_folder", { path: note.folder, lang })}>{t("resultOpenFolder")}</button>
            )}</>
            : opened ? t("encBackupHint", { n: restorable.length }) : backups ? t(backups.length ? "encChooseBackup" : "encNoBackups")
            : summary ?? t("encIntro")}
        </p>

        {!backups && result && files.length > 0 && (
          <div className="enc-table" role="table">
            <div className="enc-row enc-top" role="row">
              <input
                type="checkbox" aria-label={t("encAll")} title={t("encAll")} disabled={!!busy}
                checked={count > 0 && count === correctable.length}
                ref={(e) => { if (e) e.indeterminate = count > 0 && count < correctable.length; }}
                onChange={(e) => setPicked(new Set(e.target.checked ? correctable.map((f) => f.file) : []))}
              />
              <span>{t("encColSong")}</span><span>{t("encColNow")}</span><span>{t("encColThen")}</span><span>{t("encColFound")}</span>
            </div>
            {files.map((f) => {
              const words = compareWords(f.now, f.then);
              return (
                <div className={`enc-row ${f.status}`} role="row" key={f.file}>
                  <input
                    type="checkbox" aria-label={songName(f)} checked={picked.has(f.file)} disabled={!!busy || f.status === "unreadable"}
                    onChange={() => setPicked((p) => toggle(p, f.file))}
                  />
                  <span title={f.file}>{songName(f)}{notesOf(f).map((n) => <small key={n}>{n}</small>)}</span>
                  <span className="enc-now"><Marked pieces={words.now} /></span>
                  <span className="enc-then"><Marked pieces={words.then} /></span>
                  <select value={f.encoding} disabled={!!busy} aria-label={t("encColFound")} onChange={(e) => void encodingOf(f, e.target.value)}>
                    {!f.encoding && <option value="">—</option>}
                    {ENCODINGS.map((e) => <option key={e} value={e}>{e}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        )}

        {backups && !opened && (
          <div className="enc-table enc-backups">
            {backups.map((b) => (
              <button key={b.dir} onClick={() => void openBackup(b)} disabled={!!busy} title={b.dir}>
                {backupTime(b.name)}<small>{t(b.full ? "encBackupFull" : "encBackupPart", { n: b.count })}</small>
              </button>
            ))}
          </div>
        )}
        {opened && (
          <div className="enc-table" role="table">
            <div className="enc-row enc-top restore" role="row">
              <input
                type="checkbox" aria-label={t("encAll")} title={t("encAll")} disabled={!!busy || !restorable.length}
                checked={toRestore.size > 0 && toRestore.size === restorable.length}
                ref={(e) => { if (e) e.indeterminate = toRestore.size > 0 && toRestore.size < restorable.length; }}
                onChange={(e) => setToRestore(new Set(e.target.checked ? restorable.map((f) => f.id) : []))}
              />
              <span>{t("encColSong")}</span><span>{t("encColChanged")}</span><span>{t("encColState")}</span>
            </div>
            {opened.files.map((f) => (
              <div className={`enc-row restore ${f.state === "changed" ? "uncertain" : ""}`} role="row" key={f.id}>
                <input
                  type="checkbox" aria-label={songName(f)} checked={toRestore.has(f.id)} disabled={!!busy || !canRestore(f)}
                  onChange={() => setToRestore((p) => toggle(p, f.id))}
                />
                <span title={f.file}>{songName(f)}</span>
                <span>
                  {f.what.map((w) => (w === "encoding" ? t("encWhatEncoding", { from: f.from }) : w === "fields" ? t("encWhatFields", { list: f.fields }) : t("encWhatText"))).join(", ") || "—"}
                </span>
                <span>{t(STATE[f.state])}</span>
              </div>
            ))}
          </div>
        )}

        {!backups && (
          <details className="enc-fields">
            <summary title={t("encFieldsHint")}>{t("encFields", { n: set.fields.length })}</summary>
            <p className="field-hint">{t("encFieldsHint")}</p>
            {USELESS.map((f) => (
              <label key={f}>
                <input type="checkbox" checked={set.fields.includes(f)} disabled={!!busy} onChange={() => toggleField(f)} />
                {f || t("encFieldsEmpty")}
              </label>
            ))}
          </details>
        )}

        <footer className="enc-foot">
          {backups ? (
            <>
              {opened && <button className="secondary" onClick={() => { setOpened(null); setNote(null); }} disabled={!!busy}>{t("encOtherBackup")}</button>}
              {opened && (
                <button className="submit-button compact" onClick={() => void restore()} disabled={!!busy || !toRestore.size}>
                  {t("encRestore", { n: toRestore.size })}
                </button>
              )}
            </>
          ) : (
            <>
              <label><input type="checkbox" checked={set.backup} onChange={(e) => change({ backup: e.target.checked })} disabled={!!busy} /> {t("encBackup")}</label>
              {place === "game" && (
                <label title={t("encScoresHint")}>
                  <input type="checkbox" checked={set.scores} onChange={(e) => change({ scores: e.target.checked })} disabled={!!busy} /> {t("encScores")}
                </label>
              )}
              <button className="secondary" onClick={() => void copyAll()} disabled={!!busy || !dirs.length} title={t("encCopyAllHint")}>{t("encCopyAll")}</button>
              <button className="secondary" onClick={() => void showBackups()} disabled={!!busy || !dirs.length}>{t("encFromBackup")}</button>
              <button className="submit-button compact" onClick={() => void convert()} disabled={!!busy || !count}>{t("encConvert", { n: count })}</button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

const STATE = {
  ready: "encStateReady", tool: "encStateTool", changed: "encStateChanged", missing: "encStateMissing",
  original: "encStateOriginal", noFolder: "encStateNoFolder", damaged: "encStateDamaged",
} as const;
