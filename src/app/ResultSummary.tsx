import { convertFileSrc } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import { languageName } from "./languages";
import type { PipelineResult } from "./types";

// Quantas linhas suspeitas o resumo do fim da geração lista (o resto fica na Revisão).
const SUSPECT_INDEX_MAX = 8;

const fileName = (path: string) => path.split(/[\\/]/).pop();

// Resumo do pacote gerado: capa, notas medidas/estimadas, avisos de
// sincronia e índice das linhas suspeitas.
export default function ResultSummary({
  result,
  onOpenLine,
}: {
  result: PipelineResult;
  onOpenLine: (startS: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="result-box rich">
      {result.coverPath && (
        <img className="result-cover" src={convertFileSrc(result.coverPath)} alt="" />
      )}
      <div className="result-body">
        <h3>{t("resultSuccess")}</h3>
        <p className="metadata-summary">
          {result.year ? `${result.year} · ` : ""}
          {result.genre ? `${result.genre} · ` : ""}
          {t("resultNotesMeasured", { n: result.notesTotal - result.notesEstimated })}
          {result.notesEstimated > 0 && (
            <strong className="estimated-badge">
              {t("resultNotesEstimated", { n: result.notesEstimated })}
            </strong>
          )}
        </p>
        {/* Quando a MAIORIA das notas é estimada, o app não conseguiu
            reconhecer o canto e o pacote provavelmente está fora de
            sincronia - dizer isso é mais honesto que entregar calado com
            um badge igual ao de 5%. Ver issue #6. */}
        {result.notesTotal > 0 &&
          result.notesEstimated / result.notesTotal > 0.5 && (
            <div className="result-warning-banner">
              ⚠ {t("resultAlignFailed", {
                pct: Math.round((100 * result.notesEstimated) / result.notesTotal),
              })}
            </div>
          )}
        {/* Aviso "ancorado mas ERRADO" (achado no lote n=60): quando o
            Whisper reconheceu POUCO da letra, ele pode ter ancorado nas
            palavras erradas. É um buraco diferente do de cima (que é
            excesso de estimativa) — este pega o pacote "quase todo
            ancorado, mas fora de sincronia". Só mostra se o aviso forte
            acima NÃO disparou (senão seria redundante). Ver
            WHISPER_RECALL_FLOOR no main.py. */}
        {/* Com o alinhamento CTC não existe âncora do Whisper - o aviso
            de word-recall não se aplica; o equivalente é a fração de notas
            em linha de confiança baixa (CTC_WARN_PCT no main.py). */}
        {result.notesTotal > 0 &&
          !result.notesCtc &&
          result.notesEstimated / result.notesTotal <= 0.5 &&
          result.notesWhisperAnchored / result.notesTotal < 0.6 && (
            <div className="result-warning-banner">
              ⚠ {t("resultLowRecall", {
                pct: Math.round((100 * result.notesWhisperAnchored) / result.notesTotal),
              })}
            </div>
          )}
        {result.notesTotal > 0 &&
          !!result.notesCtc &&
          (result.notesCtcLow ?? 0) / result.notesTotal > 0.1 && (
            <div className="result-warning-banner">
              ⚠ {t("resultCtcLow", {
                pct: Math.round((100 * (result.notesCtcLow ?? 0)) / result.notesTotal),
              })}
            </div>
          )}
        {result.langWarning && (
          <div className="result-warning-banner">
            ⚠ {t("resultLangMismatch", {
              chosen: languageName(result.langWarning.chosen),
              detected: languageName(result.langWarning.detected),
              pct: Math.round(result.langWarning.pct),
            })}
          </div>
        )}
        {!!result.suspectLines?.length && (
          <div className="field-hint warn">
            {t("resultSuspectLines", { n: result.suspectLines.length, m: result.linesTotal ?? 0 })}
            <ul className="suspect-index">
              {result.suspectLines.slice(0, SUSPECT_INDEX_MAX).map((l) => (
                <li key={l.startS}>
                  <button type="button" className="link-button" onClick={() => onOpenLine(l.startS)} title={t("resultOpenLine")}>
                    {Math.floor(l.startS / 60)}:{String(Math.floor(l.startS % 60)).padStart(2, "0")} — {l.text}
                  </button>
                </li>
              ))}
            </ul>
            {result.suspectLines.length > SUSPECT_INDEX_MAX &&
              t("resultSuspectMore", { n: result.suspectLines.length - SUSPECT_INDEX_MAX })}
          </div>
        )}
        <p className="result-paths">
          <span className="path-line" title={result.txtPath}>{t("resultPathChart")}: {fileName(result.txtPath)}</span>
          <span className="path-line" title={result.audioPath}>{t("resultPathAudio")}: {fileName(result.audioPath)}</span>
        </p>
      </div>
    </div>
  );
}
