import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import type { PackageAnalysis } from "./types";
import CoverButton from "./CoverButton";
import type { AppliedCover } from "./CoverDialog";
import SoundDialog from "./SoundDialog";

// Painel de análise do pacote escolhido: sugere baixar capa/fundo/vídeo que
// faltam e abre o editor de notas, inclusive para charts importados do .txt.
export default function AssetPanel({
  analysis,
  assetMsg,
  fetchingAssets,
  isRunning,
  onDownloadMissing,
  onEditNotes,
  onCoverApplied,
  onClose,
}: {
  analysis: PackageAnalysis & { dir: string };
  assetMsg: string | null;
  fetchingAssets: boolean;
  isRunning: boolean;
  onDownloadMissing: () => void;
  onEditNotes: () => void;
  onCoverApplied: (cover: AppliedCover) => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const [soundOpen, setSoundOpen] = useState(false);
  const missing = [
    !analysis.hasCover && t("assetCover"),
    !analysis.hasBg && t("assetBg"),
    !analysis.hasVideo && t("assetVideo"),
  ].filter(Boolean) as string[];
  return (
    <div className="asset-panel">
      <h2>{analysis.artist || "—"} — {analysis.title || "—"}</h2>
      <p className="subtitle">
        {analysis.source === "txt" ? t("reviewThirdParty") : t("reviewOurs")}
      </p>
      <ul className="asset-list">
        <li className={analysis.hasCover ? "have" : "miss"}>{analysis.hasCover ? "✓" : "○"} {t("assetCover")}</li>
        <li className={analysis.hasBg ? "have" : "miss"}>{analysis.hasBg ? "✓" : "○"} {t("assetBg")}</li>
        <li className={analysis.hasVideo ? "have" : "miss"}>{analysis.hasVideo ? "✓" : "○"} {t("assetVideo")}</li>
      </ul>
      {assetMsg && <p className="field-hint">{assetMsg}</p>}
      <div className="asset-actions">
        {missing.length > 0 && (
          <button className="submit-button compact" onClick={onDownloadMissing} disabled={fetchingAssets}>
            {fetchingAssets ? t("assetDownloading") : t("assetDownloadMissing", { list: missing.join(", ") })}
          </button>
        )}
        <CoverButton dir={analysis.dir} artist={analysis.artist} title={analysis.title} onApplied={onCoverApplied} />
        {/* same models as the generation: one of them at a time */}
        <button className="secondary" onClick={() => setSoundOpen(true)} disabled={isRunning} title={t("soundHint")}>
          {t("soundButton")}
        </button>
        <button className="secondary" onClick={onEditNotes}>
          {t("assetEditNotes")}
        </button>
        <button className="secondary" onClick={() => invoke("open_folder", { path: analysis.dir, lang })}>
          {t("resultOpenFolder")}
        </button>
        <button className="secondary" onClick={onClose}>
          {t("aboutClose")}
        </button>
      </div>
      {soundOpen && <SoundDialog dir={analysis.dir} onClose={() => setSoundOpen(false)} />}
    </div>
  );
}
