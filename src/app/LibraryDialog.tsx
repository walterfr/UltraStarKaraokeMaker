import { useI18n } from "../i18n";
import type { LibrarySongItem } from "./types";

// Lista de pacotes achados numa pasta de biblioteca (comando Rust scan_library),
// com busca por artista/título e atalho para abrir cada um na Revisão.
export default function LibraryDialog({
  songs,
  filter,
  onFilterChange,
  onOpen,
  onClose,
}: {
  songs: LibrarySongItem[];
  filter: string;
  onFilterChange: (value: string) => void;
  onOpen: (dir: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="about-overlay" onClick={onClose}>
      <div
        className="about-box"
        style={{
          maxWidth: "680px",
          width: "90%",
          maxHeight: "80vh",
          display: "flex",
          flexDirection: "column",
          textAlign: "left",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "8px",
          }}
        >
          <h3 style={{ margin: 0, fontSize: "1.2em" }}>🎵 {t("libTitle")}</h3>
          <button
            className="secondary"
            style={{ padding: "2px 8px" }}
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        <p style={{ margin: "0 0 10px 0", fontSize: "0.9em", color: "#aaa" }}>
          {t("libFound", { n: songs.length })}
        </p>
        <input
          type="text"
          placeholder={t("libSearch")}
          value={filter}
          onChange={(e) => onFilterChange(e.target.value)}
          style={{
            width: "100%",
            boxSizing: "border-box",
            marginBottom: "12px",
            padding: "8px 10px",
            borderRadius: "4px",
            border: "1px solid #444",
            background: "#1a1a1a",
            color: "#fff",
          }}
          autoFocus
        />
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            border: "1px solid #333",
            borderRadius: "4px",
            padding: "4px",
            minHeight: "150px",
          }}
        >
          {songs
            .filter(
              (s) =>
                !filter ||
                s.artist.toLowerCase().includes(filter.toLowerCase()) ||
                s.title.toLowerCase().includes(filter.toLowerCase())
            )
            .map((s, i) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "8px 10px",
                  borderBottom: "1px solid #282828",
                  gap: "12px",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {s.artist} — {s.title}
                  </div>
                  <div
                    style={{
                      fontSize: "0.78em",
                      color: "#888",
                      marginTop: "3px",
                      display: "flex",
                      gap: "10px",
                    }}
                  >
                    <span style={{ color: s.hasCover ? "#4caf50" : "#666" }}>
                      ● {t("libHasCover")}
                    </span>
                    <span style={{ color: s.hasBg ? "#4caf50" : "#666" }}>
                      ● {t("libHasBg")}
                    </span>
                    <span style={{ color: s.hasVideo ? "#4caf50" : "#666" }}>
                      ● {t("libHasVideo")}
                    </span>
                  </div>
                </div>
                <button
                  className="primary mini-button"
                  style={{ flexShrink: 0 }}
                  onClick={() => onOpen(s.dir)}
                >
                  {t("libOpenReview")}
                </button>
              </div>
            ))}
        </div>
        <div style={{ marginTop: "12px", textAlign: "right" }}>
          <button className="secondary" onClick={onClose}>
            {t("libClose")}
          </button>
        </div>
      </div>
    </div>
  );
}
