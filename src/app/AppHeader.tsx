import type { Update as OtaUpdate } from "@tauri-apps/plugin-updater";
import { useI18n } from "../i18n";
import LogoMark from "./LogoMark";
import type { EnvCheck } from "./types";

// Cabeçalho: marca, chips do ambiente (IA, ffmpeg, GPU), atualização do app
// e do ambiente, revisar pacote existente, idioma e "Sobre".
export default function AppHeader({
  env,
  envProblems,
  cudaOk,
  availableUpdate,
  otaInstalling,
  otaProgress,
  isRunning,
  settingUp,
  onInstallOta,
  onUpdateEnv,
  onReviewExisting,
  onEncoding,
  onAbout,
}: {
  env: EnvCheck | null;
  envProblems: string[];
  cudaOk: boolean | null;
  availableUpdate: OtaUpdate | null;
  otaInstalling: boolean;
  otaProgress: number;
  isRunning: boolean;
  settingUp: boolean;
  onInstallOta: () => void;
  onUpdateEnv: () => void;
  onReviewExisting: () => void;
  onEncoding: () => void;
  onAbout: () => void;
}) {
  const { t, lang, setLang } = useI18n();
  return (
    <header className="app-header">
      <div className="header-left">
        <LogoMark size={22} />
        <h1>USKMaker</h1>
        {env && envProblems.length === 0 && (
          <div className="env-chips" title={t("subtitle")}>
            <span className="chip ok">✓ {t("envAI")}</span>
            <span className="chip ok">✓ ffmpeg{env.vorbisOk ? " · vorbis" : ""}</span>
            <span className={!env.gpuName ? "chip muted" : cudaOk === false ? "chip warn" : "chip gpu"}>
              {!env.gpuName
                ? t("envNoGpu")
                : cudaOk === false
                  ? t(env.gpuVendor === "amd" ? "envGpuNoRocm" : "envGpuNoCuda", { name: env.gpuName })
                  : t("envGpu", { name: env.gpuName })}
            </span>
          </div>
        )}
      </div>
      <div className="header-actions">
        {availableUpdate && (
          <button
            className="mini-button ota-button"
            onClick={onInstallOta}
            disabled={isRunning || settingUp || otaInstalling}
            title={t("otaUpdateTip", { version: availableUpdate.version })}
          >
            {otaInstalling ? (
              <>
                <span className="spinner" /> {t("otaInstalling", { pct: String(otaProgress) })}
              </>
            ) : (
              `⬆ ${t("otaUpdateBtn", { version: availableUpdate.version })}`
            )}
          </button>
        )}
        {env && envProblems.length === 0 && (
          <button
            className="mini-button"
            onClick={onUpdateEnv}
            disabled={isRunning || settingUp}
            title={t("updateHint")}
          >
            {t("updateButton")}
          </button>
        )}
        <button className="mini-button" onClick={onReviewExisting} disabled={isRunning}>
          {t("reviewExisting")}
        </button>
        <button className="mini-button" onClick={onEncoding} disabled={isRunning} title={t("encButtonHint")}>
          {t("encTitle")}
        </button>
        <div className="lang-toggle" role="group" aria-label="Idioma / Language">
          <button className={lang === "pt" ? "active" : ""} onClick={() => setLang("pt")}>
            PT
          </button>
          <button className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>
            EN
          </button>
          <button className={lang === "pl" ? "active" : ""} onClick={() => setLang("pl")}>
            PL
          </button>
        </div>
        <button className="info-button" title={t("infoButtonTitle")} onClick={onAbout}>
          i
        </button>
      </div>
    </header>
  );
}
