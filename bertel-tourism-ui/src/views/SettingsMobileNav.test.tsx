import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsMobileNav } from './SettingsMobileNav';

function Harness({ refuse = false }: { refuse?: boolean }) {
  const [active, setActive] = useState('a');
  return (
    <SettingsMobileNav activeSection={active}>
      {[['a', 'Profil'], ['b', 'Équipe']].map(([id, label]) => (
        <button
          key={id}
          type="button"
          className={`settings-rail__item${active === id ? ' is-active' : ''}`}
          onClick={() => { if (!refuse) setActive(id); }}
        >
          <span className="settings-rail__item-label">{label}</span>
        </button>
      ))}
    </SettingsMobileNav>
  );
}

const nav = (container: HTMLElement) => container.querySelector('.settings-mobile-nav') as HTMLElement;
const back = () => screen.queryByRole('button', { name: 'Paramètres' });

describe('SettingsMobileNav', () => {
  beforeEach(() => window.history.replaceState(null, '', '/settings'));

  it('ouvre sur le menu, puis la rubrique choisie avec son retour', () => {
    const { container } = render(<Harness />);
    expect(nav(container)).toHaveClass('is-menu');
    expect(back()).toBeNull();

    screen.getByRole('button', { name: 'Équipe' }).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Équipe' }));

    expect(nav(container)).not.toHaveClass('is-menu');
    expect(back()).toHaveFocus();
  });

  it('revient au menu et remet le focus sur la rubrique courante', () => {
    window.history.replaceState(null, '', '/settings?section=a');
    const { container } = render(<Harness />);
    expect(nav(container)).not.toHaveClass('is-menu');

    fireEvent.click(back()!);

    expect(nav(container)).toHaveClass('is-menu');
    expect(screen.getByRole('button', { name: 'Profil' })).toHaveFocus();
    // Recharger depuis le sommaire doit rouvrir le sommaire, pas la rubrique.
    expect(window.location.search).toBe('');
  });

  it('rouvre la rubrique courante quand on la rechoisit', () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Profil' }));
    expect(nav(container)).not.toHaveClass('is-menu');
  });

  it('reste sur le menu tant que la rubrique ne change pas (abandon refusé)', () => {
    const { container } = render(<Harness refuse />);
    fireEvent.click(screen.getByRole('button', { name: 'Équipe' }));
    expect(nav(container)).toHaveClass('is-menu');
  });
});
