import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import type { PackageAnalysis } from "./types";
import MediaTiles from "./MediaTiles";
import CoverButton from "./CoverButton";
import type { AppliedCover } from "./CoverDialog";

// Painel de análise do pacote escolhido: sugere baixar capa/fundo/vídeo que
// faltam e abre o editor de notas, inclusive para charts importados do .txt.
export default function AssetPanel({
  analysis,
  assetMsg,
  fetchingAssets,
  onDownloadMissing,
  onEditNotes,
  onCoverApplied,
  onMediaChanged,
  onClose,
}: {
  analysis: PackageAnalysis & { dir: string };
  assetMsg: string | null;
  fetchingAssets: boolean;
  onDownloadMissing: () => void;
  onEditNotes: () => void;
  onCoverApplied: (cover: AppliedCover) => void;
  onMediaChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const missing = [
    !analysis.hasCover && t("assetCover"),
    !analysis.hasBg && t("assetBg"),
    !analysis.hasVideo && t("assetVideo"),
  ].filter(Boolean) as string[];
  const [mediaBusy, setMediaBusy] = useState(false);
  return (
    <div className="asset-panel">
      <h2>{analysis.artist || "—"} — {analysis.title || "—"}</h2>
      <p className="subtitle">
        {analysis.source === "txt" ? t("reviewThirdParty") : t("reviewOurs")}
      </p>
      <MediaTiles analysis={analysis} disabled={fetchingAssets} busy={mediaBusy} onBusy={setMediaBusy} onChanged={onMediaChanged} />
      {assetMsg && <p className="field-hint">{assetMsg}</p>}
      <div className="asset-actions" inert={mediaBusy}>
        {missing.length > 0 && (
          <button className="submit-button compact" onClick={onDownloadMissing} disabled={fetchingAssets}>
            {fetchingAssets ? t("assetDownloading") : t("assetDownloadMissing", { list: missing.join(", ") })}
          </button>
        )}
        <CoverButton dir={analysis.dir} artist={analysis.artist} title={analysis.title} onApplied={onCoverApplied} />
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
    </div>
  );
}
