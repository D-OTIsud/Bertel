import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useObjectEditorState } from '../../useObjectEditorState';
import { BlockVIS } from './BlockVIS';
import { allowAll, fullModulesFixture } from '../section-fixture.test-utils';

/**
 * T1a "honest controls" sweep — the §05 VIS block rendered a "Public &
 * accessibilité" set of audience TriStates with no-op onChange handlers
 * (silently discarded). Removed. The visit-mode toggles / equipment chips /
 * tariff rows / schedule stay editable and persisting.
 */
describe('BlockVIS — honest controls (T1a)', () => {
  it('renders no inert "Public & accessibilité" audience TriState controls', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', fullModulesFixture()));
    render(<BlockVIS editor={result.current} permissions={allowAll} />);

    expect(screen.queryByText('Public & accessibilité')).not.toBeInTheDocument();
    expect(screen.queryByText('Scolaires')).not.toBeInTheDocument();
    expect(screen.queryByText('Malentendants')).not.toBeInTheDocument();
  });

  it('keeps the visit-mode toggle editable and persisting', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', fullModulesFixture()));
    const view = render(<BlockVIS editor={result.current} permissions={allowAll} />);

    act(() => { fireEvent.click(screen.getByLabelText('Visite libre')); });
    view.rerender(<BlockVIS editor={result.current} permissions={allowAll} />);

    expect(result.current.dirtySections.characteristics).toBe(true);
  });
});

describe('BlockVIS — single-owner surfaces (§48)', () => {
  it('no longer edits tariffs in §05 (owned by §13)', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', fullModulesFixture()));
    render(<BlockVIS editor={result.current} permissions={allowAll} />);

    expect(screen.queryByText(/Ajouter une ligne tarifaire/)).not.toBeInTheDocument();
    expect(screen.getByText(/Géré dans la rubrique Tarifs & extras\./)).toBeInTheDocument();
  });

  it('no longer edits opening hours in §05 (owned by §14)', () => {
    const { result } = renderHook(() => useObjectEditorState('o1', fullModulesFixture()));
    render(<BlockVIS editor={result.current} permissions={allowAll} />);

    expect(screen.queryByText('Copier')).not.toBeInTheDocument(); // ScheduleEditor header gone
    expect(screen.getByText(/Géré dans la rubrique Périodes d'ouverture\./)).toBeInTheDocument();
  });
});

it('keeps site access and equipment while switching off the optional visit controls', () => {
  const draft = fullModulesFixture();
  const { result } = renderHook(() => useObjectEditorState('pna1', draft));
  const view = render(<BlockVIS editor={result.current} permissions={allowAll} typeCode="PNA" />);
  const label = 'Visite et médiation applicables';

  fireEvent.change(screen.getByLabelText('Accès au site'), { target: { value: 'restricted' } });
  view.rerender(<BlockVIS editor={result.current} permissions={allowAll} typeCode="PNA" />);
  fireEvent.click(screen.getByRole('switch', { name: label }));
  view.rerender(<BlockVIS editor={result.current} permissions={allowAll} typeCode="PNA" />);

  expect(result.current.draft.visitorInformation.pnaAccess).toBe('restricted');
  expect(result.current.draft.visitorInformation.visitNoOffer).toBe(true);
  expect(result.current.draft.characteristics.selectedAmenityCodes).toContain('wifi');
  expect(screen.queryByLabelText('Visite guidée')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Accès au site')).toHaveValue('restricted');

  fireEvent.click(screen.getByRole('switch', { name: label }));
  view.rerender(<BlockVIS editor={result.current} permissions={allowAll} typeCode="PNA" />);
  expect(screen.getByLabelText('Visite guidée')).toBeInTheDocument();
  expect(result.current.draft.visitorInformation.visitNoOffer).toBeNull();
});
