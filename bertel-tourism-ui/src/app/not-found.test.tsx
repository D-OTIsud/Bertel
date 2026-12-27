import { render, screen } from '@testing-library/react';
import NotFound from './not-found';

describe('page 404', () => {
  it('dit ce qui manque, avec les accents, dans la mise en page de l’écran d’erreur', () => {
    const { container } = render(<NotFound />);

    expect(screen.getByRole('main')).toHaveClass('error-fallback');
    expect(screen.getByRole('heading', { level: 1, name: 'Page introuvable' })).toBeInTheDocument();
    expect(container).toHaveTextContent('La page demandée n’existe pas.');
    expect(screen.getByRole('link', { name: 'Retour à l’accueil' })).toHaveAttribute('href', '/');
  });
});
