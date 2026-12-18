jest.mock('../../lib/supabase', () => ({ getApiClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('../../store/session-store', () => ({
  useSessionStore: {
    getState: () => ({ demoMode: false }),
    subscribe: jest.fn(() => () => {}),
  },
}));

import { act, fireEvent, render, screen } from '@testing-library/react';
import { getSupabaseClient } from '../../lib/supabase';
import { saveObjectWorkspaceActivity } from '../../services/object-workspace';
import { allowAll, fullModulesFixture } from './sections/section-fixture.test-utils';
import { BlockASC } from './sections/blocks/BlockASC';
import { useObjectEditorState, type ObjectEditorState } from './useObjectEditorState';

const label = "Détail de l'équipement fourni";
const storedText = '  Casque et baudrier  ';

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
});

describe.each(['ASC', 'ACT'] as const)('détail récupéré de %s', (type) => {
  function mount(text: string, unavailableReason: string | null = null) {
    const objectId = type + 'TST0000000001';
    const baseline = fullModulesFixture();
    baseline.activity.equipmentProvided = false;
    baseline.activity.equipmentProvidedDetails = '';
    baseline.activity.unavailableReason = unavailableReason;
    const draft = { ...baseline, activity: { ...baseline.activity }, generalInfo: { ...baseline.generalInfo } };
    draft.activity.equipmentProvidedDetails = text;
    draft.activity.durationMin = '90';
    draft.generalInfo.name = 'Autre modification';
    localStorage.setItem('object-editor-draft:u:' + objectId, JSON.stringify({
      schemaVersion: 1, objectId, baseline, draft,
    }));
    let current: ObjectEditorState;
    function Editor() {
      current = useObjectEditorState(objectId, baseline, 'u', []);
      return <BlockASC editor={current} typeCode={type} permissions={allowAll} />;
    }
    render(<Editor />);
    return { state: () => current, objectId };
  }

  it('refuse la sauvegarde avant tout accès au client, même avec la case décochée', async () => {
    const { state, objectId } = mount(storedText);
    const input = state().draft.activity;
    expect(input.equipmentProvided).toBe(false);
    expect(input.equipmentProvidedDetails).toBe(storedText);
    await expect(saveObjectWorkspaceActivity(objectId, input)).rejects.toThrow(/ne peut pas être enregistré/);
    expect(getSupabaseClient).not.toHaveBeenCalled();
    expect(state().draft.activity).toEqual(input);
  });

  it('permet de copier puis vider le champ sans toucher au bouton ou lancer une écriture', async () => {
    const { state, objectId } = mount(storedText);
    const before = state().draft;
    const field = screen.getByRole('textbox', { name: label }) as HTMLInputElement;
    expect(field).toHaveValue(storedText);
    act(() => { field.focus(); field.select(); });
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(storedText.length);
    fireEvent.change(field, { target: { value: '' } });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('');
    expect(state().draft).toEqual({ ...before, activity: { ...before.activity, equipmentProvidedDetails: '' } });
    expect(state().dirtySections['general-info']).toBe(true);
    expect(state().dirtySections.activity).toBe(true);
    act(() => { field.blur(); });
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(getSupabaseClient).not.toHaveBeenCalled();

    const upsert = jest.fn().mockResolvedValue({ error: null });
    const from = jest.fn().mockReturnValue({ upsert });
    jest.mocked(getSupabaseClient).mockReturnValue({ from } as never);
    await saveObjectWorkspaceActivity(objectId, state().draft.activity);
    expect(from).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith('object_act');
    expect(upsert.mock.calls).toEqual([[{
      object_id: objectId, duration_min: 90, min_participants: 2, max_participants: 12,
      difficulty_level: 3, min_age: 8, guide_required: true, equipment_provided: false,
    }, { onConflict: 'object_id' }]]);
  });

  it.each(['', '   '])('masque encore le détail vide %j', (text) => {
    const { state } = mount(text);
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(state().draft.activity.equipmentProvidedDetails).toBe(text);
  });

  it('respecte le refus du module activité', () => {
    mount(storedText, 'Module refusé');
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(screen.queryByLabelText('Équipement fourni')).toBeNull();
    expect(screen.getByText('Module refusé')).toBeInTheDocument();
  });
});
