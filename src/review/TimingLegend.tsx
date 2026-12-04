import { useI18n } from "../i18n";
import { LOW_CONFIDENCE_COLOR, SOURCE_COLORS } from "./noteFlags";
import type { USNote } from "./songTypes";

// Legenda das cores de proveniência do timing (só para pacotes com `source`).
export default function TimingLegend({ notes }: { notes: USNote[] }) {
  const { t } = useI18n();
  return (
    <div className="review-legend">
      <span className="legend-title">{t("revLegendTiming")}</span>
      {(
        [
          [
            SOURCE_COLORS.anchor,
            notes.some((n) => n.source === "ctc" || n.source === "ctc_low")
              ? t("revLegendCtc")
              : t("revLegendAnchor"),
          ],
          [SOURCE_COLORS.fuzzy, t("revLegendFuzzy")],
          [SOURCE_COLORS.realign, t("revLegendRealign")],
          [SOURCE_COLORS.lrc, t("revLegendLrc")],
          [SOURCE_COLORS.interpolated, t("revLegendInterp")],
          [LOW_CONFIDENCE_COLOR, t("revLegendLowScore")],
          [SOURCE_COLORS.confirmed, t("revLegendConfirmed")],
          ["#c9a227", t("revLegendGolden")],
          ["#4a4a58", t("revLegendFreestyle")],
        ] as const
      ).map(([color, label]) => (
        <span key={label} className="legend-item">
          <span className="legend-chip" style={{ background: color }} />
          {label}
        </span>
      ))}
    </div>
  );
}
