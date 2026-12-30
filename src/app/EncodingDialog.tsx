import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../i18n";
import { ENCODINGS, USELESS, compareWords, type CheckResult, type EncodingRow, type Piece } from "./encoding";

const songName = (r: EncodingRow) => [r.artist, r.title].filter(Boolean).join(" – ");

const KEY = "uskmaker-encoding";
function loadFields(): string[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}").fields ?? [];
  } catch {
    return [];
  }
}

const Marked = ({ pieces }: { pieces: Piece[] }) => (
  <>{pieces.map((p, i) => (p.differs ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>
);

// "Text encoding": finds the songs of a folder that the game shows with wrong
// characters and rewrites the chosen ones as UTF-8.
export default function EncodingDialog({ outDir, onClose }: { outDir: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [dir, setDir] = useState(outDir);
  const [fields, setFields] = useState(loadFields);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    const un = listen<number>("encoding-progress", (e) => setProgress(e.payload));
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);

  /** One job at a time; its errors go to the line at the top. */
  async function work(label: string, job: () => Promise<void>) {
    setProgress(0);
    setBusy(label);
    try {
      await job();
    } catch (e) {
      setNote({ text: typeof e === "string" ? e : t("unknownError"), error: true });
    } finally {
      setBusy(null);
    }
  }
  const call = <R,>(action: string, plan: object) => invoke<R>("song_encoding", { action, plan, lang });

  async function read(folder: string, unwanted: string[]) {
    const r = await call<CheckResult>("check", { dir: folder, fields: unwanted });
    setResult(r);
    setPicked(new Set(r.files.filter((f) => f.status === "convert").map((f) => f.file)));
  }
  const check = (folder: string, unwanted = fields) => work(t("encChecking"), async () => {
    setNote(null);
    await read(folder, unwanted);
  });

  function toggleField(name: string) {
    const next = fields.includes(name) ? fields.filter((f) => f !== name) : [...fields, name];
    setFields(next);
    try {
      localStorage.setItem(KEY, JSON.stringify({ fields: next }));
    } catch { /* only for this time then */ }
    if (result) void check(dir, next);
  }

  async function pickDir() {
    const chosen = await open({ directory: true, multiple: false, defaultPath: dir || undefined });
    if (typeof chosen !== "string") return;
    setDir(chosen);
    setResult(null);
    await check(chosen);
  }

  function toggle(file: string, on: boolean) {
    setPicked((old) => {
      const next = new Set(old);
      if (on) next.add(file);
      else next.delete(file);
      return next;
    });
  }

  const tryEncoding = (r: EncodingRow, encoding: string) => work(t("encChecking"), async () => {
    const next = await call<EncodingRow>("preview", { file: r.file, encoding, fields });
    setResult((all) => all && { ...all, files: all.files.map((f) => (f.file === r.file ? next : f)) });
    toggle(r.file, next.status === "convert");
  });

  const convert = () => work(t("encConverting"), async () => {
    const files = (result?.files ?? []).filter((f) => picked.has(f.file)).map(({ file, encoding, md5 }) => ({ file, encoding, md5 }));
    const r = await call<{ done: number; changed: number; failed: string[] }>("convert", { files, fields });
    await read(dir, fields);
    const parts = [
      t("encDone", { n: r.done }),
      r.changed > 0 && t("encSkipped", { n: r.changed }),
      r.failed.length > 0 && t("encFailed", { list: r.failed.join(", ") }),
    ];
    setNote({ text: parts.filter(Boolean).join(" "), error: r.failed.length > 0 });
  });

  const files = result?.files ?? [];
  const correctable = files.filter((f) => f.status !== "unreadable");
  const count = files.filter((f) => picked.has(f.file)).length;
  const summary = result && [
    t("encSummary", { n: result.checked }),
    correctable.length ? t("encToCorrect", { n: correctable.length }) : t("encAllFine"),
    result.unreadable > 0 && t("encUnreadable", { n: result.unreadable }),
  ].filter(Boolean).join(" ");
  const remarks = (f: EncodingRow) => [
    f.status === "uncertain" && t("encRowUncertain"),
    f.status === "unreadable" && t("encRowUnreadable"),
    f.bom && f.encoding === "UTF-8" && t("encRowBom"),
    f.wrongTag && t("encRowTag", { tag: f.wrongTag }),
    f.fields.length > 0 && t("encRowFields", { list: f.fields.join(", ") }),
  ].filter(Boolean) as string[];

  return (
    <div className="about-overlay">
      <div className="about-box enc-box" role="dialog" aria-modal="true" aria-label={t("encTitle")}>
        <h2>{t("encTitle")}</h2>
        <div className="enc-place">
          <span title={dir}>{dir || "—"}</span>
          <button className="secondary" onClick={() => void pickDir()} disabled={!!busy}>{t("outDirPick")}</button>
          <button className="submit-button compact" onClick={() => void check(dir)} disabled={!!busy || !dir}>{t("encCheck")}</button>
        </div>
        <p className={note?.error && !busy ? "error-box" : "field-hint"} role="status">
          {busy ? <><span className="spinner" /> {busy} {progress > 0 && progress}</> : note?.text ?? summary ?? t("encIntro")}
        </p>
        {files.length > 0 && (
          <div className="enc-table">
            <div className="enc-row enc-top">
              <input
                type="checkbox"
                aria-label={t("encAll")}
                title={t("encAll")}
                disabled={!!busy}
                checked={count > 0 && count === correctable.length}
                onChange={(e) => setPicked(new Set(e.target.checked ? correctable.map((f) => f.file) : []))}
              />
              <span>{t("encColSong")}</span><span>{t("encColNow")}</span><span>{t("encColThen")}</span><span>{t("encColFound")}</span>
            </div>
            {files.map((f) => {
              const words = compareWords(f.now, f.then);
              return (
                <div className={`enc-row ${f.status}`} key={f.file}>
                  <input
                    type="checkbox"
                    aria-label={songName(f)}
                    checked={picked.has(f.file)}
                    disabled={!!busy || f.status === "unreadable"}
                    onChange={(e) => toggle(f.file, e.target.checked)}
                  />
                  <span title={f.file}>{songName(f)}{remarks(f).map((r) => <small key={r}>{r}</small>)}</span>
                  <span className="enc-now"><Marked pieces={words.now} /></span>
                  <span className="enc-then"><Marked pieces={words.then} /></span>
                  <select value={f.encoding} disabled={!!busy} aria-label={t("encColFound")} onChange={(e) => void tryEncoding(f, e.target.value)}>
                    {!f.encoding && <option value="">—</option>}
                    {ENCODINGS.map((e) => <option key={e} value={e}>{e}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        )}
        <details className="enc-fields">
          <summary title={t("encFieldsHint")}>{t("encFields", { n: fields.length })}</summary>
          <p className="field-hint">{t("encFieldsHint")}</p>
          {USELESS.map((f) => (
            <label key={f}>
              <input type="checkbox" checked={fields.includes(f)} disabled={!!busy} onChange={() => toggleField(f)} />
              {f || t("encFieldsEmpty")}
            </label>
          ))}
        </details>
        {files.length > 0 && <p className="field-hint">{t("encHint")}</p>}
        <div className="cover-foot">
          {files.length > 0 && (
            <button className="submit-button compact" onClick={() => void convert()} disabled={!!busy || !count}>{t("encConvert", { n: count })}</button>
          )}
          <button className="secondary" onClick={onClose} disabled={!!busy}>{t("aboutClose")}</button>
        </div>
      </div>
    </div>
  );
}
