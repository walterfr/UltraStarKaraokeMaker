import { useRef } from "react";

/**
 * Controle de volume da barra: ícone (clique = mudo / volta ao volume
 * anterior), nome e slider. 0 = desligado. Solta o foco ao largar o slider,
 * senão Espaço e os atalhos ficariam presos nele (o teclado ignora INPUT).
 */
export default function VolumeControl(props: {
  label: string;
  icon: string;
  title: string;
  muteTitle: string;
  value: number;
  onChange: (v: number) => void;
  onToggle?: () => void;
  accent: string;
}) {
  const { label, icon, title, muteTitle, value, onChange, onToggle, accent } = props;
  const lastRef = useRef(value > 0 ? value : 70);
  if (value > 0) lastRef.current = value;
  const on = value > 0;
  return (
    <span
      className={`vol-control${on ? " on" : ""}`}
      title={title}
      style={{ "--vol-accent": accent } as React.CSSProperties}
    >
      <button
        type="button"
        className="vol-mute"
        title={muteTitle}
        aria-pressed={on}
        onClick={() => (onToggle ? onToggle() : onChange(on ? 0 : lastRef.current))}
      >
        {on ? icon : "🔇"}
      </button>
      <span className="vol-label">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
      <span className="vol-value">{value}</span>
    </span>
  );
}
