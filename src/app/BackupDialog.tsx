import { useI18n } from "../i18n";
import { backupLabel } from "./backupLabel";

export interface BackupInfo {
  file: string;
  id: string;
}

// List of the song's dated copies, newest first; picking one restores it.
export default function BackupDialog({
  backups,
  busy,
  backupOn,
  onBackupOn,
  onRestore,
  onClose,
}: {
  backups: BackupInfo[];
  busy: boolean;
  backupOn: boolean;
  onBackupOn: (on: boolean) => void;
  onRestore: (b: BackupInfo) => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  return (
    <div className="about-overlay" onClick={onClose}>
      <div className="about-box backup-box" role="dialog" aria-modal="true" aria-label={t("bakTitle")} onClick={(e) => e.stopPropagation()}>
        <h2>{t("bakTitle")}</h2>
        <p>{backups.length > 0 ? t("bakHelp") : t("bakNone")}</p>
        <ul className="backup-list">
          {backups.map((b) => (
            <li key={b.file}>
              <span title={b.file}>{backupLabel(b.id, lang) ?? t("bakLegacy")}</span>
              <button className="mini-button" disabled={busy} onClick={() => onRestore(b)}>
                {t("bakRestore")}
              </button>
            </li>
          ))}
        </ul>
        <label className="checkbox-line" title={t("bakCheckboxHint")}>
          <input type="checkbox" checked={backupOn} onChange={(e) => onBackupOn(e.target.checked)} />
          {t("bakCheckbox")}
        </label>
        <button className="secondary" onClick={onClose}>
          {t("revClose")}
        </button>
      </div>
    </div>
  );
}
