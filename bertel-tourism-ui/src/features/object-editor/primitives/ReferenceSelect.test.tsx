import { render, screen, fireEvent } from '@testing-library/react';
import { ReferenceSelect } from './ReferenceSelect';

const options = [
  { id: 'k1', code: 'phone', label: 'Téléphone' },
  { id: 'k2', code: 'email', label: 'E-mail' },
];

describe('ReferenceSelect', () => {
  it('renders options and reports the picked code', () => {
    const onChange = jest.fn();
    render(<ReferenceSelect value="phone" options={options} onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'email' } });
    expect(onChange).toHaveBeenCalledWith('email', options[1]);
  });

  it('shows a stale value that is not in the options instead of rendering blank', () => {
    render(<ReferenceSelect value="legacy_code" options={options} onChange={() => {}} />);
    expect(screen.getByRole('combobox')).toHaveValue('legacy_code');
    expect(screen.getByRole('option', { name: 'legacy_code — à remplacer' })).toBeDisabled();
  });

  it('does not call a value outdated when the catalog itself is missing', () => {
    render(<ReferenceSelect value="3" options={[]} onChange={() => {}} />);
    expect(screen.getByRole('combobox')).toHaveValue('3');
    expect(screen.getByRole('option', { name: '3 — liste indisponible' })).toBeDisabled();
    expect(screen.queryByRole('option', { name: /à remplacer/ })).not.toBeInTheDocument();
  });

  it('prepends an empty entry when allowEmpty is set', () => {
    render(<ReferenceSelect value="" options={options} onChange={() => {}} allowEmpty emptyLabel="— Aucun —" />);
    expect(screen.getByRole('option', { name: '— Aucun —' })).toBeInTheDocument();
  });

  it('keeps historical values selected, refuses a new disabled choice and allows explicit clearing', () => {
    const onChange = jest.fn();
    const historical = options.map((option) => ({ ...option, disabled: true }));
    render(<ReferenceSelect value="phone" options={historical} onChange={onChange} allowEmpty />);
    expect(screen.getByRole('combobox')).toHaveValue('phone');
    expect(screen.getByRole('option', { name: 'Téléphone — à remplacer' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'E-mail — indisponible' })).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'email' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith('', null);
  });
});
