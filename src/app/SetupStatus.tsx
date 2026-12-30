import { useI18n } from "../i18n";
import type { EnvCheck } from "./types";

// Avisos do ambiente de IA: o que falta e o botão de instalar, o progresso
// do setup/atualização (log) e o resultado.
export default function SetupStatus({
  env,
  envProblems,
  settingUp,
  setupMode,
  setupLog,
  setupError,
  setupDone,
  onSetup,
}: {
  env: EnvCheck | null;
  envProblems: string[];
  settingUp: boolean;
  setupMode: "setup" | "update";
  setupLog: string[];
  setupError: string | null;
  setupDone: boolean;
  onSetup: () => void;
}) {
  const { t } = useI18n();
  return (
    <>
      {envProblems.length > 0 && (
        <div className="error-box env-problems">
          <strong>{t("envIncomplete")}</strong>
          <ul>
            {envProblems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
          {!settingUp ? (
            <>
              <button className="submit-button compact" onClick={onSetup}>
                {t("setupButton")}
              </button>
              <p className="field-hint">{t("setupHint")}</p>
            </>
          ) : (
            <div className="setup-progress">
              <p>
                <span className="spinner" /> {t("setupRunning")}
              </p>
              <div className="setup-log">
                {setupLog.slice(-14).map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            </div>
          )}
          {setupError && (
            <p className="lyrics-warning">
              ⚠ {t("setupErrorPrefix")} {setupError}
            </p>
          )}
        </div>
      )}
      {settingUp && setupMode === "update" && (
        <div className="info-box setup-progress">
          <p>
            <span className="spinner" /> {t("updateRunning")}
          </p>
          <div className="setup-log">
            {setupLog.slice(-14).map((l, i) => (
              <div key={i}>{l}</div>
            ))}
          </div>
        </div>
      )}
      {setupError && setupMode === "update" && !settingUp && (
        <div className="error-box">
          {t("updateErrorPrefix")} {setupError}
        </div>
      )}
      {/* the result of an update is shown by ToolUpdates */}
      {setupDone && env?.sidecarOk && setupMode === "setup" && (
        <div className="info-box">{t("setupDone")}</div>
      )}
    </>
  );
}
