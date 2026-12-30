import { invoke } from "@tauri-apps/api/core";
import { useI18n, StrKey } from "../i18n";
import type { QueueItem } from "./types";
import CoverButton from "./CoverButton";
import UltraStarButton from "./UltraStarButton";

// Fila de músicas: estado de cada item e as ações da fila (o processamento
// em série continua em App.tsx).
export default function QueuePanel({
  queue,
  isRunning,
  onRetryFailed,
  onClearDone,
  onSaveFile,
  onLoadFile,
  onClearAll,
  onReview,
  onRetry,
  onEdit,
  onRemove,
  onError,
}: {
  queue: QueueItem[];
  isRunning: boolean;
  onRetryFailed: () => void;
  onClearDone: () => void;
  onSaveFile: () => void;
  onLoadFile: () => void;
  onClearAll: () => void;
  onReview: (dir: string) => void;
  onRetry: (id: number) => void;
  onEdit: (it: QueueItem) => void;
  onRemove: (id: number) => void;
  onError: (msg: string | null) => void;
}) {
  const { t, lang } = useI18n();
  return (
    <div className="queue-panel">
      <div className="queue-head">
        <strong>{t("queueHeader", { n: queue.length })}</strong>
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
          {!isRunning &&
            queue.some(
              (it) => it.status === "error" || it.status === "cancelled" || it.status === "skipped"
            ) && (
              <button className="mini-button" onClick={onRetryFailed}>
                {t("queueRetryFailed")}
              </button>
            )}
          {!isRunning && queue.some((it) => it.status === "done") && (
            <button className="mini-button" onClick={onClearDone}>
              {t("queueClearDone")}
            </button>
          )}
          <button className="mini-button" onClick={onSaveFile}>
            {t("queueSaveFile")}
          </button>
          {!isRunning && (
            <>
              <button className="mini-button" onClick={onLoadFile}>
                {t("queueLoadFile")}
              </button>
              <button className="mini-button" onClick={onClearAll}>
                {t("queueClearAll")}
              </button>
            </>
          )}
        </div>
      </div>
      <ul className="queue-list">
        {queue.map((it) => (
          <li key={it.id} className={`queue-item ${it.status}`}>
            <span className="queue-icon">
              {it.status === "done"
                ? "✓"
                : it.status === "running"
                ? <span className="spinner" />
                : it.status === "error"
                ? "✗"
                : it.status === "cancelled"
                ? "⊘"
                : it.status === "skipped"
                ? "⏭"
                : "○"}
            </span>
            <span className="queue-name">
              {it.artist} - {it.title}
            </span>
            <span className={`queue-status ${it.status}`}>{t(`queueStatus${it.status.charAt(0).toUpperCase()}${it.status.slice(1)}` as StrKey)}</span>
            <span className="queue-actions">
              {it.status === "done" && it.result && (
                <>
                  <button
                    className="link-button"
                    onClick={() => onReview(it.result!.outDir)}
                    title={it.cleaned ? t("reviewCleanedHint") : undefined}
                  >
                    {t("queueReview")}
                  </button>
                  <CoverButton className="link-button" dir={it.result.outDir} artist={it.artist} title={it.title} />
                  <UltraStarButton className="link-button" dir={it.result.outDir} onError={onError} />
                  <button className="link-button" onClick={() => invoke("open_folder", { path: it.result!.outDir, lang })}>
                    {t("queueOpen")}
                  </button>
                </>
              )}
              {(it.status === "error" || it.status === "cancelled" || it.status === "skipped") && !isRunning && (
                <button className="link-button" onClick={() => onRetry(it.id)}>
                  {t("queueRetry")}
                </button>
              )}
              {it.status !== "running" && it.status !== "done" && !isRunning && (
                <button
                  className="link-button"
                  onClick={() => onEdit(it)}
                  title={t("queueEditHint")}
                >
                  {t("queueEdit")}
                </button>
              )}
              {it.status !== "running" && !isRunning && (
                <button className="link-button danger" onClick={() => onRemove(it.id)}>
                  {t("queueRemove")}
                </button>
              )}
              {it.status === "error" && it.error && <span className="queue-error-msg">{it.error}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
