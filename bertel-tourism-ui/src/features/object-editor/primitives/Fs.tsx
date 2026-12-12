import type { ReactNode } from 'react';

interface FsProps {
  num: string;
  title: string;
  sub?: string;
  pill?: { tone?: 'ok' | 'warn' | 'req' | 'neutral'; label: string };
  headerAction?: ReactNode;
  /** Mode rapide: render compact header-only row (design: fs--rapide-folded). */
  folded?: boolean;
  children: ReactNode;
}

/**
 * A numbered section card. `id="section-NN"` is the scroll-spy anchor the editor nav targets.
 * When `folded` is true (mode rapide), only the header is shown — no collapsible body.
 */
export function Fs({ num, title, sub, pill, headerAction, folded = false, children }: FsProps) {
  return (
    <section
      className={folded ? 'fs fs--rapide-folded' : 'fs'}
      id={`section-${num}`}
      data-section={num}
      role={folded ? 'region' : undefined}
      aria-label={folded ? title : undefined}
    >
      <div className="fs__head">
        <span className="fs__num" aria-hidden="true">{num}</span>
        <div>
          <h2 data-section-title tabIndex={-1}>{title}</h2>
          {sub && !folded && <p className="fs__subtitle">{sub}</p>}
        </div>
        <div className="meta">
          {headerAction}
          {pill && <span className={`fs-pill ${pill.tone ?? 'ok'}`}>{pill.label}</span>}
        </div>
      </div>
      {!folded && children !== null && children !== false && <div className="fs__body">{children}</div>}
    </section>
  );
}
