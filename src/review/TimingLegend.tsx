import { useI18n } from "../i18n";
import { SINGER_COLORS } from "./duet";
import { LOW_CONFIDENCE_COLOR, SOURCE_COLORS } from "./noteFlags";
import type { USNote } from "./songTypes";

interface TimingLegendProps {
  notes: USNote[];
  showTiming?: boolean;
  duet?: boolean;
}

function renderLegendChips(prefix: string, items: ReadonlyArray<readonly [string, string]>) {
  return items.map(([color, label]) => (
    <span key={`${prefix}-${label}`} className="legend-item">
      <span className="legend-chip" style={{ background: color }} />
      {label}
    </span>
  ));
}

// Legenda das cores de proveniência do timing e/ou cantores de dueto.
export default function TimingLegend({
  notes,
  showTiming = true,
  duet = false,
}: TimingLegendProps) {
  const { t } = useI18n();
  if (!showTiming && !duet) return null;

  const timingItems = [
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
  ] as const;

  const singerItems = [
    [SINGER_COLORS[1], t("revSingerP1")],
    [SINGER_COLORS[2], t("revSingerP2")],
    [SINGER_COLORS[3], t("revSingerBoth")],
  ] as const;

  return (
    <div className="review-legend">
      {showTiming && (
        <>
          <span className="legend-title">{t("revLegendTiming")}</span>
          {renderLegendChips("timing", timingItems)}
        </>
      )}
      {duet && (
        <>
          {showTiming && <span aria-hidden="true">|</span>}
          <span className="legend-title">{t("revSinger")}:</span>
          {renderLegendChips("singer", singerItems)}
        </>
      )}
    </div>
  );
}
