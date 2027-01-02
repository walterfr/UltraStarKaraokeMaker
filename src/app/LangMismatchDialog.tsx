import { useEffect } from "react";
import { useI18n } from "../i18n";

export default function LangMismatchDialog({
  detected,
  selected,
  onSwitch,
  onKeep,
  onCancel,
}: {
  detected: string;
  selected: string;
  onSwitch: () => void;
  onKeep: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="about-overlay" onClick={onCancel}>
      <div
        className="about-box lang-mismatch-box"
        role="dialog"
        aria-modal="true"
        aria-label="USKMaker"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="mini-button lang-mismatch-close"
          aria-label={t("cancel")}
          onClick={onCancel}
        >
          ✕
        </button>
        <h2>USKMaker</h2>
        <p className="lang-mismatch-msg">{t("langMismatchConfirm", { detected, selected })}</p>
        <div className="lang-mismatch-actions">
          <button type="button" className="clear-button" onClick={onCancel}>
            {t("cancel")}
          </button>
          <button type="button" className="secondary" onClick={onKeep}>
            {t("langKeep", { lang: selected })}
          </button>
          <button type="button" className="submit-button compact" onClick={onSwitch}>
            {t("langSwitchTo", { lang: detected })}
          </button>
        </div>
      </div>
    </div>
  );
}
