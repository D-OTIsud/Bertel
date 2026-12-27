import { fireEvent, render, screen } from '@testing-library/react';
import { Chip } from './Chip';

it('disables adding an unavailable reference while allowing its selected value to be removed', () => {
  const onClick = jest.fn();
  const { rerender } = render(<Chip label="Historique" disabled onClick={onClick} />);
  const unavailable = screen.getByRole('button', { name: 'Historique — indisponible' });
  expect(unavailable).toBeDisabled();
  fireEvent.click(unavailable);
  expect(onClick).not.toHaveBeenCalled();
  rerender(<Chip label="Historique" disabled on onClick={onClick} />);
  const selected = screen.getByRole('button', { name: 'Historique — à remplacer' });
  expect(selected).toBeEnabled();
  expect(selected).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(selected);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it('marks a display-only tag so the disabled dimming skips it', () => {
  render(<Chip label="Obligatoire" />);
  expect(screen.getByRole('button', { name: 'Obligatoire' })).toHaveAttribute('data-static');
});
