interface StatProps {
  label: string;
  value: string;
  hint?: string;
  alert?: boolean;
}

export function Stat({ label, value, hint, alert = false }: StatProps) {
  return (
    <div className={`stat${alert ? ' stat--alert' : ''}`}>
      <span className="stat__label">
        {label}
        {hint && <em>{hint}</em>}
      </span>
      <strong className="stat__value">{value}</strong>
    </div>
  );
}
