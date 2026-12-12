import { useI18n } from "../i18n";
import { LOW_CONFIDENCE_COLOR, SOURCE_COLORS, isLowConfidenceAnchor } from "./noteFlags";
import { beatDuration, beatToSec, type USNote, type USSong } from "./songTypes";
import { midiName } from "./pianoLayout";
import { SINGER_COLORS, effectiveSinger } from "./duet";

function SingerOptions() {
  const { t } = useI18n();
  return (
    <>
      <option value="1">{t("revSingerP1")}</option>
      <option value="2">{t("revSingerP2")}</option>
      <option value="3">{t("revSingerBoth")}</option>
    </>
  );
}

// Inspetor da nota selecionada: sílaba, início, duração, pitch, tipo, quebra
// de frase e proveniência. Edita pela mesma função `mutate` da Revisão (undo).
export default function NoteInspector({
  song,
  sel,
  selected,
  mutate,
  onTogglePhraseBreak: togglePhraseBreak,
  onDelete: deleteNote,
}: {
  song: USSong;
  sel: USNote;
  selected: number;
  mutate: (fn: (draft: USSong) => void, snapshot?: boolean) => void;
  onTogglePhraseBreak: (idx: number) => void;
  onDelete: (idx: number) => void;
}) {
  const { t } = useI18n();
  const sourceLabels: Record<string, string> = {
    anchor: t("revSourceAnchor"),
    fuzzy: t("revSourceFuzzy"),
    realign: t("revSourceRealign"),
    lrc: t("revSourceLrc"),
    interpolated: t("revSourceInterp"),
    ctc: t("revSourceCtc"),
    ctc_low: t("revSourceCtcLow"),
    confirmed: t("revSourceConfirmed"),
  };

  return (
    <div className="note-inspector">
      <div className="field-group">
        <label>{t("revSyllable")}</label>
        <input
          type="text"
          value={sel.text}
          onChange={(e) => mutate((d) => void (d.notes[selected].text = e.target.value))}
        />
      </div>
      <div className="field-group">
        <label>{t("revStartBeat")}</label>
        <input
          type="number"
          value={sel.start_beat}
          onChange={(e) => {
            const v = parseInt(e.target.value, 10);
            if (!isNaN(v)) mutate((d) => void (d.notes[selected].start_beat = v));
          }}
        />
      </div>
      <div className="field-group">
        <label>{t("revDuration")}</label>
        <input
          type="number"
          min={1}
          value={sel.duration_beats}
          onChange={(e) => {
            const v = parseInt(e.target.value, 10);
            if (!isNaN(v) && v >= 1)
              mutate((d) => void (d.notes[selected].duration_beats = v));
          }}
        />
      </div>
      <div className="field-group">
        <label>
          {t("revPitch")} ({midiName(sel.pitch + 60)})
        </label>
        <input
          type="number"
          value={sel.pitch}
          onChange={(e) => {
            const v = parseInt(e.target.value, 10);
            if (!isNaN(v)) mutate((d) => void (d.notes[selected].pitch = v));
          }}
        />
      </div>
      <div className="field-group">
        <label>{t("revType")}</label>
        <select
          value={sel.note_type}
          onChange={(e) => mutate((d) => void (d.notes[selected].note_type = e.target.value))}
        >
          <option value=":">{t("revTypeNormal")}</option>
          <option value="*">{t("revTypeGolden")}</option>
          <option value="F">{t("revTypeFreestyle")}</option>
          <option value="R">{t("revTypeRap")}</option>
          <option value="G">{t("revTypeGoldenRap")}</option>
        </select>
      </div>
      {song.duet && (
        <div className="field-group">
          <label>{t("revSinger")}</label>
          <select
            value={effectiveSinger(song.notes, selected)}
            style={{ borderColor: SINGER_COLORS[effectiveSinger(song.notes, selected)] }}
            onChange={(e) => {
              const v = Number(e.target.value);
              mutate((d) => void (d.notes[selected].singer = v));
            }}
          >
            <SingerOptions />
          </select>
        </div>
      )}
      <div className="field-group inspector-side">
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={song.phrase_breaks_after_index.includes(selected)}
            onChange={() => togglePhraseBreak(selected)}
          />
          {t("revPhraseBreak")}
        </label>
        <span className="note-time">
          {t("revNoteTime", {
            start: beatToSec(song, sel.start_beat).toFixed(2),
            dur: (sel.duration_beats * beatDuration(song)).toFixed(2),
          })}
        </span>
        {sel.source != null && (
          <span
            className="note-source"
            style={{ color: isLowConfidenceAnchor(sel) ? LOW_CONFIDENCE_COLOR : SOURCE_COLORS[sel.source] ?? "#9a9aa8" }}
          >
            {sourceLabels[sel.source] ?? sel.source}
            {/* score cru visível pra não fazer o revisor confiar cegamente num threshold arbitrário */}
            {typeof sel.score === "number" && ` (${sel.score.toFixed(2)})`}
          </span>
        )}
        <button className="danger" onClick={() => deleteNote(selected)}>
          {t("revDeleteNote")}
        </button>
      </div>
    </div>
  );
}

// Inspetor de várias notas selecionadas: muda o tipo ou apaga o grupo.
export function GroupInspector({
  count,
  onSetType,
  onDelete,
  duet,
  onSetSinger,
}: {
  count: number;
  onSetType: (value: string) => void;
  onDelete: () => void;
  duet: boolean;
  onSetSinger: (singer: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="note-inspector">
      <div className="field-group inspector-side">
        <span className="note-time">
          {t("revGroupSelected", { n: count })}
        </span>

        <label>{t("revType")}</label>
        <select
          value=""
          onChange={(e) => {
            const value = e.target.value;
            if (!value) return;
            onSetType(value);
            e.target.value = "";
          }}
        >
          <option value="">—</option>
          <option value=":">{t("revTypeNormal")}</option>
          <option value="*">{t("revTypeGolden")}</option>
          <option value="F">{t("revTypeFreestyle")}</option>
          <option value="R">{t("revTypeRap")}</option>
          <option value="G">{t("revTypeGoldenRap")}</option>
        </select>

        {duet && (
          <>
            <label>{t("revSinger")}</label>
            <select
              value=""
              onChange={(e) => {
                if (!e.target.value) return;
                onSetSinger(Number(e.target.value));
                e.target.value = "";
              }}
            >
              <option value="">—</option>
              <SingerOptions />
            </select>
          </>
        )}

        <button
          className="danger"
          onClick={onDelete}
        >
          {t("revDeleteGroup")}
        </button>
      </div>
    </div>
  );
}
