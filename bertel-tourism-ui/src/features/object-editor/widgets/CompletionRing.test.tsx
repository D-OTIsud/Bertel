import { render, screen, within } from '@testing-library/react';
import { CompletionRing } from './CompletionRing';

describe('CompletionRing', () => {
  it('keeps quiet section labels without adding a score or an applicability badge', () => {
    render(
      <CompletionRing
        overall={78}
        sections={[
          { label: 'Accessibilité', pct: null, stat: 'quiet' },
          { label: 'Démarche durable', pct: null, stat: 'na' },
        ]}
      />,
    );
    const quietRow = screen.getByText('Accessibilité').parentElement as HTMLElement;
    expect(quietRow).toHaveTextContent(/^Accessibilité$/);
    const excludedRow = screen.getByText('Démarche durable').parentElement as HTMLElement;
    expect(within(excludedRow).getByText('Non applicable')).toBeInTheDocument();
  });

  it('renders the overall percentage and one row per scored section', () => {
    render(
      <CompletionRing
        overall={78}
        sections={[
          { label: 'Identité', pct: 100, stat: 'ok' },
          { label: 'Descriptions', pct: 50, stat: 'warn' },
        ]}
      />,
    );

    expect(screen.getByText('78')).toBeInTheDocument();
    expect(screen.getByText('Identité')).toBeInTheDocument();
    expect(screen.getByText('Descriptions')).toBeInTheDocument();
  });
});
