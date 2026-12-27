import { useContext, useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { SectionDisclosureContext } from '../section-disclosure';
import { SECTION_STATE_LABEL, SectionStateContext } from '../section-state';

interface FsProps {
  num: string;
  title: string;
  sub?: string;
  pill?: { tone?: 'ok' | 'warn' | 'req' | 'neutral'; label: string };
  headerAction?: ReactNode;
  /** Mode rapide: render compact header-only row (design: fs--rapide-folded). */
  folded?: boolean;
  /** Team-only follow-up: shown on screen, left out of the printed export. */
  internal?: boolean;
  children: ReactNode;
}

/**
 * A section card. `id="section-NN"` is the scroll-spy anchor the editor nav targets.
 * When `folded` is true (mode rapide), only the header is shown — no collapsible body.
 * A folded-away body stays mounted (typed values, map stills) and is hidden on screen only,
 * so printing shows it and the screen comes back as it was.
 */
export function Fs({ num, title, sub, pill, headerAction, folded = false, internal = false, children }: FsProps) {
  const status = useContext(SectionStateContext)?.[num]?.status;
  const disclosure = useContext(SectionDisclosureContext);
  const bodyId = useId();
  const hasBody = !folded && children !== null && children !== false;
  const closed = hasBody && !!disclosure?.isClosed(num);
  const stateLabel = status ? SECTION_STATE_LABEL[status] : null;
  // Le détail de la section reste affiché, sans alerte à côté de « Complet » ou « Facultatif ».
  const alert = pill?.tone === 'warn' || pill?.tone === 'req';
  const detail = !pill || pill.label === stateLabel ? null
    : !status ? pill
      : alert && (status === 'ok' || status === 'quiet') ? null
        : { tone: alert ? 'warn' as const : 'neutral' as const, label: pill.label };
  return (
    <section
      className={folded ? 'fs fs--rapide-folded' : 'fs'}
      id={`section-${num}`}
      data-section={num}
      data-internal={internal || undefined}
      role={folded ? 'region' : undefined}
      aria-label={folded ? title : undefined}
    >
      <div className="fs__head">
        <div className="fs__title">
          {/* Before the title, so Tab goes from a reached title straight into its fields. */}
          {disclosure && hasBody && (
            <button
              type="button"
              className="fs__toggle"
              data-section-toggle
              data-print-hide
              aria-label={`Rubrique ${title}`}
              aria-expanded={!closed}
              aria-controls={bodyId}
              onClick={() => disclosure.toggle(num)}
            >
              <ChevronDown size={18} aria-hidden="true" />
            </button>
          )}
          <div>
            <h2 data-section-title tabIndex={-1}>{title}</h2>
            {sub && !folded && <p className="fs__subtitle">{sub}</p>}
          </div>
        </div>
        <div className="meta">
          {headerAction}
          {status && <span className={`fs-pill ${status === 'na' || status === 'quiet' ? 'neutral' : status}`} data-print-hide>{stateLabel}</span>}
          {detail && <span className={`fs-pill ${detail.tone ?? 'ok'}`}>{detail.label}</span>}
        </div>
      </div>
      {hasBody && (
        <div className="fs__body" id={bodyId} data-closed={closed || undefined} inert={closed}>{children}</div>
      )}
    </section>
  );
}
