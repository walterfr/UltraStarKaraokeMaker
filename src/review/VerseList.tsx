import { useI18n } from "../i18n";
import type { Verse } from "./songTypes";

// Painel lateral de versos: clicar num verso pula a viewport para ele; mostra
// a âncora manual (C6) quando a linha tem uma.
export default function VerseList({
  verses,
  activeVerse,
  anchors,
  onJump,
}: {
  verses: Verse[];
  activeVerse: number;
  anchors: Record<number, number>;
  onJump: (i: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="verse-list">
      {verses.map((v, i) => (
        <div key={i}>
          {v.singer !== undefined && (i === 0 || v.singer !== verses[i - 1].singer) && <div className="verse-singer">P{v.singer}</div>}
          <button
            id={`verse-item-${i}`}
            className={`verse-item ${i === activeVerse ? "active" : ""}`}
            onClick={() => onJump(i)}
          >
            <span className="verse-time">
              {Math.floor(v.time / 60)}:{String(Math.floor(v.time % 60)).padStart(2, "0")}
            </span>
            <span className="verse-text">{v.text}</span>
            {anchors[v.lineIndex] !== undefined && (
              <span className="verse-time" title={t("revAnchorTitle")}>
                ⚓ {Math.floor(anchors[v.lineIndex] / 60)}:{(anchors[v.lineIndex] % 60).toFixed(1).padStart(4, "0")}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
