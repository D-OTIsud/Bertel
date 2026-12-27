import type { ReactNode } from 'react';

interface ChipProps {
  label: string;
  on?: boolean;
  sm?: boolean;
  /** Historical choices may be removed, but cannot be newly selected. */
  disabled?: boolean;
  /** Native tooltip — used for ref action descriptions from the database. */
  title?: string;
  onClick?: () => void;
}

/** A chip is a toggle when `onClick` is given, otherwise a static display tag. */
export function Chip({ label, on, sm, title, onClick, disabled }: ChipProps) {
  return (
    <button
      type="button"
      className={`chip${on ? ' is-on' : ''}${sm ? ' size-sm' : ''}`}
      aria-pressed={onClick ? Boolean(on) : undefined}
      title={title}
      onClick={onClick}
      disabled={!onClick || (disabled && !on)}
      // A display tag is a disabled button for semantics only: it keeps full contrast.
      data-static={onClick ? undefined : true}
    >
      {label}{disabled ? on ? ' — à remplacer' : ' — indisponible' : ''}
    </button>
  );
}

interface ChipSetProps {
  children: ReactNode;
}

export function ChipSet({ children }: ChipSetProps) {
  return <div className="chip-set">{children}</div>;
}
