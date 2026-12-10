interface SectionApplicabilitySwitchProps {
  label: string;
  applicable: boolean;
  onChange: (applicable: boolean) => void;
  disabled?: boolean;
}

export function SectionApplicabilitySwitch({
  label,
  applicable,
  onChange,
  disabled,
}: SectionApplicabilitySwitchProps) {
  return (
    <label className="section-applicability">
      <input
        type="checkbox"
        role="switch"
        checked={applicable}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span className="tog__sw" aria-hidden="true" />
      {label}
    </label>
  );
}
