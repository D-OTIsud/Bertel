import { render, screen } from '@testing-library/react';
import { StatusChip, publicationReadinessLabel } from './StatusChip';

describe('StatusChip', () => {
  it('renders the published status label', () => {
    render(<StatusChip status="published" />);
    expect(screen.getByText('Publié — en ligne')).toBeInTheDocument();
  });

  it('renders the draft status label', () => {
    render(<StatusChip status="draft" />);
    expect(screen.getByText('Brouillon')).toBeInTheDocument();
  });

  it('falls back to the raw status code for an unknown status', () => {
    render(<StatusChip status="weird" />);
    expect(screen.getByText('weird')).toBeInTheDocument();
  });

  it('indique les blocages avant publication à côté du statut réel', () => {
    render(<StatusChip status="draft" blockerCount={3} />);
    expect(screen.getByText('Publication')).toBeInTheDocument();
    expect(screen.getByText('Brouillon')).toBeInTheDocument();
    expect(screen.getByText('3 blocages avant publication')).toBeInTheDocument();
  });

  it('indique « Publiable » sans blocage', () => {
    render(<StatusChip status="draft" blockerCount={0} />);
    expect(screen.getByText('Publiable')).toBeInTheDocument();
  });
});

describe('publicationReadinessLabel', () => {
  it('accorde le pluriel et garde le même compteur', () => {
    expect(publicationReadinessLabel(0)).toBe('Publiable');
    expect(publicationReadinessLabel(1)).toBe('1 blocage avant publication');
    expect(publicationReadinessLabel(4)).toBe('4 blocages avant publication');
  });
});
