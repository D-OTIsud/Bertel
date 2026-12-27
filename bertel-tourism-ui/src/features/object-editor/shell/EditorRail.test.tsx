import { render, screen } from '@testing-library/react';
import { EditorRail } from './EditorRail';

jest.mock('../widgets/PresenceRail', () => ({ PresenceRail: () => null }));

describe('EditorRail', () => {
  // Audit 3.5: the header already says the publication state; the rail lists what to fix.
  it('does not repeat the publication status shown in the header', () => {
    render(
      <EditorRail
        objectId="o1"
        status="draft"
        overallCompletion={50}
        sections={[]}
        issues={[{ tone: 'req', section: '01', message: 'Nom commercial manquant' }]}
        historyItems={[]}
        onGoToSection={() => undefined}
      />,
    );
    expect(screen.queryByText('Brouillon')).not.toBeInTheDocument();
    expect(screen.queryByText('Publication')).not.toBeInTheDocument();
    expect(screen.getByText('Nom commercial manquant')).toBeInTheDocument();
  });
});
