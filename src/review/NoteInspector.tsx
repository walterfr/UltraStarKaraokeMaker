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

// Como o tempo da nota foi medido, com o score cru.
function SourceLabel({ note }: { note: USNote }) {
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
  if (note.source == null) return null;
  return (
    <span
      className="note-source"
      style={{ color: isLowConfidenceAnchor(note) ? LOW_CONFIDENCE_COLOR : SOURCE_COLORS[note.source] ?? "#9a9aa8" }}
    >
      {sourceLabels[note.source] ?? note.source}
      {/* score cru visível pra não fazer o revisor confiar cegamente num threshold arbitrário */}
      {typeof note.score === "number" && ` (${note.score.toFixed(2)})`}
    </span>
  );
}

// Campos do inspetor sem nota selecionada.
const NO_NOTE = { text: "", start_beat: "", duration_beats: "", pitch: "", note_type: "" };

// Inspetor da nota selecionada: sílaba, início, duração, pitch, tipo, quebra
// de frase e proveniência. Edita pela mesma função `mutate` da Revisão (undo).
// Sem nota selecionada continua na tela, vazio e desativado (issue #51).
export default function NoteInspector({
  song,
  sel,
  selected,
  mutate,
  onTogglePhraseBreak: togglePhraseBreak,
  onDelete: deleteNote,
}: {
  song: USSong;
  sel: USNote | null;
  selected: number | null;
  mutate: (fn: (draft: USSong) => void, snapshot?: boolean) => void;
  onTogglePhraseBreak: (idx: number) => void;
  onDelete: (idx: number) => void;
}) {
  const { t } = useI18n();
  const edit = (fn: (note: USNote) => void) => {
    if (selected !== null) mutate((d) => fn(d.notes[selected]));
  };
  const shown = sel ?? NO_NOTE;
  const singer = selected !== null ? effectiveSinger(song.notes, selected) : null;
  return (
    <fieldset className="note-inspector" disabled={sel === null}>
      <div className="field-group">
        <label>{t("revSyllable")}</label>
        <input
          type="text"
          value={shown.text}
          onChange={(e) => edit((n) => void (n.text = e.target.value))}
        />
      </div>
      <div className="field-group">
        <label>{t("revStartBeat")}</label>
        <input
          type="number"
          value={shown.start_beat}
          onChange={(e) => {
            const v = parseInt(e.target.value, 10);
            if (!isNaN(v)) edit((n) => void (n.start_beat = v));
          }}
        />
      </div>
      <div className="field-group">
        <label>{t("revDuration")}</label>
        <input
          type="number"
          min={1}
          value={shown.duration_beats}
          onChange={(e) => {
            const v = parseInt(e.target.value, 10);
            if (!isNaN(v) && v >= 1)
              edit((n) => void (n.duration_beats = v));
          }}
        />
      </div>
      <div className="field-group">
        <label>
          {t("revPitch")}
          {sel && ` (${midiName(sel.pitch + 60)})`}
        </label>
        <input
          type="number"
          value={shown.pitch}
          onChange={(e) => {
            const v = parseInt(e.target.value, 10);
            if (!isNaN(v)) edit((n) => void (n.pitch = v));
          }}
        />
      </div>
      <div className="field-group">
        <label>{t("revType")}</label>
        <select
          value={shown.note_type}
          onChange={(e) => edit((n) => void (n.note_type = e.target.value))}
        >
          {sel === null && <option value="">—</option>}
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
            value={singer ?? ""}
            style={singer !== null ? { borderColor: SINGER_COLORS[singer] } : undefined}
            onChange={(e) => {
              const v = Number(e.target.value);
              edit((n) => void (n.singer = v));
            }}
          >
            {sel === null && <option value="">—</option>}
            <SingerOptions />
          </select>
        </div>
      )}
      <div className="field-group inspector-side">
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={selected !== null && song.phrase_breaks_after_index.includes(selected)}
            onChange={() => selected !== null && togglePhraseBreak(selected)}
          />
          {t("revPhraseBreak")}
        </label>
        <span className="note-time">
          {sel &&
            t("revNoteTime", {
              start: beatToSec(song, sel.start_beat).toFixed(2),
              dur: (sel.duration_beats * beatDuration(song)).toFixed(2),
            })}
        </span>
      </div>
      <div className="field-group inspector-side">
        {sel && <SourceLabel note={sel} />}
        <button className="danger" onClick={() => selected !== null && deleteNote(selected)}>
          {t("revDeleteNote")}
        </button>
      </div>
    </fieldset>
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
