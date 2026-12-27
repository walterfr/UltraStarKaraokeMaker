import { useI18n, StrKey } from "../i18n";

export const STEP_KEYS: { label: StrKey; hint: StrKey; cpuHint?: StrKey }[] = [
  { label: "step1", hint: "step1Hint" },
  { label: "step2", hint: "step2Hint", cpuHint: "step2HintCpu" },
  { label: "step3", hint: "step3Hint" },
  { label: "step4", hint: "step4Hint", cpuHint: "step4HintCpu" },
  { label: "step5", hint: "step5Hint" },
  { label: "step6", hint: "step6Hint" },
];

// Etapas da geração com estado (feita / em andamento / pendente) e cronômetro.
export default function StepsCard({
  currentStep,
  isRunning,
  time,
  noGpu,
}: {
  currentStep: number;
  isRunning: boolean;
  time: string;
  noGpu: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="card steps-card">
      <h3 className="card-title">{t("generating", { time: time })}</h3>
      <ol className="steps-list">
        {STEP_KEYS.map((step, i) => {
          const n = i + 1;
          const state = n < currentStep ? "done" : n === currentStep && isRunning ? "running" : "pending";
          return (
            <li key={n} className={`step ${state}`}>
              <span className="step-icon">
                {state === "done" ? "✓" : state === "running" ? <span className="spinner" /> : "○"}
              </span>
              <span className="step-label">{t(step.label)}</span>
              <span className="step-hint">{state === "running" ? t((noGpu && step.cpuHint) || step.hint) : ""}</span>
            </li>
          );
        })}
      </ol>
      {isRunning && (currentStep === 2 || currentStep === 4) && (
        <p className="field-hint">{t("stepFirstDownload")}</p>
      )}
    </div>
  );
}
