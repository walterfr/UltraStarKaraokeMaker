import { useI18n } from "../i18n";

export interface ToolChange {
  name: string;
  from: string | null;
  to: string;
}
export type UpdateState =
  | { step: "checking" }
  | { step: "current" }
  | { step: "found"; changes: ToolChange[] }
  | { step: "unsupported" }
  | { step: "error" }
  | { step: "done"; updated: ToolChange[] | null; missed: ToolChange[] };

const list = (c: ToolChange[]) => c.map((x) => `${x.name} ${x.from ? `${x.from} → ` : ""}${x.to}`).join(", ");

// "Update AI tools": first what would change, then the update, then what
// really changed.
export default function ToolUpdates({ state, onInstall, onClose }: {
  state: UpdateState;
  onInstall: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  if (state.step === "checking") {
    return <div className="info-box tool-updates"><span className="spinner" /> {t("updateChecking")}</div>;
  }
  const failed = state.step === "error" || (state.step === "done" && state.missed.length > 0);
  // when the versions are not known the update can still be run, as before
  const canInstall = state.step === "found" || state.step === "unsupported" || state.step === "error";
  return (
    <div className={`${failed ? "error-box" : "info-box"} tool-updates`} role="status">
      <div>
        {state.step === "current" && (
          <>
            {t("updateCurrent")}
            <small>{t("updateRepairHint")}</small>
          </>
        )}
        {state.step === "unsupported" && t("updateUnsupported")}
        {state.step === "error" && t("updateCheckFailed")}
        {state.step === "found" && (
          <>
            <strong>{t("updateFound", { n: state.changes.length })}</strong>
            <ul>
              {state.changes.map((c) => (
                <li key={c.name}>{c.name}: {c.from ?? t("updateNewPackage")} → {c.to}</li>
              ))}
            </ul>
          </>
        )}
        {state.step === "done" && (
          <>
            {state.updated === null ? t("updateDoneUnknown")
              : state.updated.length > 0 ? t("updateDone", { list: list(state.updated) }) : null}
            {state.missed.length > 0 && <div>{t("updateNotAll", { list: list(state.missed) })}</div>}
          </>
        )}
      </div>
      <div className="tool-updates-actions">
        {/* the setup also repairs a broken environment, so it stays available */}
        {state.step === "current" && <button className="secondary" onClick={onInstall}>{t("updateReinstall")}</button>}
        {canInstall && (
          <button className="submit-button compact" onClick={onInstall}>{t("updateInstall")}</button>
        )}
        <button className="secondary" onClick={onClose}>{t(canInstall ? "updateLater" : "aboutClose")}</button>
      </div>
    </div>
  );
}
