import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsMobileNav } from './SettingsMobileNav';

function Harness({ refuse = false }: { refuse?: boolean }) {
  const [active, setActive] = useState('a');
  return (
    <SettingsMobileNav activeSection={active}>
      <div className="settings-rail__group">
        <div className="settings-rail__group-label">Organisation<span className="settings-rail__scope">OTi du Sud</span></div>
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
      </div>
    </SettingsMobileNav>
  );
}

const toggle = () => screen.getByRole('button', { name: /OTi du Sud/ });

describe('SettingsMobileNav', () => {
  it('shows the scope and section, then folds and returns focus after a selection', () => {
    render(<Harness />);
    expect(toggle()).toHaveTextContent('Organisation · OTi du Sud');
    expect(toggle()).toHaveTextContent('Profil');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Équipe' }));
    expect(toggle()).toHaveTextContent('Équipe');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).toHaveFocus();
  });

  it('folds on Escape and on the current section', () => {
    render(<Harness />);
    fireEvent.click(toggle());
    fireEvent.keyDown(screen.getByRole('button', { name: 'Équipe' }), { key: 'Escape' });
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).toHaveFocus();
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole('button', { name: 'Profil' }));
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  it('stays open while the section has not actually changed', () => {
    render(<Harness refuse />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole('button', { name: 'Équipe' }));
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  });
});
