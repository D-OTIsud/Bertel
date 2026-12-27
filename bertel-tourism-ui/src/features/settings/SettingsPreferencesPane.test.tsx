import { render, screen } from '@testing-library/react';
import { SettingsPreferencesPane } from './SettingsPreferencesPane';

it('dit que les langues choisies sont celles des contenus', () => {
  render(<SettingsPreferencesPane langPrefs={['fr']} toggleLanguage={jest.fn()} />);
  expect(screen.getByRole('group', { name: 'Langues des contenus' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Français' })).toHaveAttribute('aria-pressed', 'true');
});
