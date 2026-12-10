import { getApiClient } from '../lib/supabase';
import { useSessionStore } from '../store/session-store';
import {
  buildVisitorInformationChanges,
  EMPTY_VISITOR_INFORMATION,
  parseVisitorInformation,
  readVisitorInformationAnswers,
  saveObjectWorkspaceVisitorInformation,
} from './object-visitor-information';

jest.mock('../lib/supabase', () => ({ getApiClient: jest.fn() }));

const legacyPayload = {
  visit_no_offer: null,
  sustainability_not_applicable: null,
  pna_access: 'restricted',
  wheelchair_access: null,
  own_visit_conflict: false,
  linked_visit_warning: false,
  sustainability_conflict: false,
  wheelchair_conflict: false,
};

const declaredPayload = {
  ...legacyPayload,
  no_public_contact: true,
  public_contact_conflict: false,
  has_public_contact: false,
};

describe('visitor contact information', () => {
  it('keeps canonical evidence unknown on a legacy response', () => {
    const parsed = parseVisitorInformation(legacyPayload);
    expect(parsed).toMatchObject({
      pnaAccess: 'restricted',
      publicContactNotApplicable: null,
      publicContactConflict: false,
    });
    expect(parsed).not.toHaveProperty('hasPublicContact');
  });

  it('reads the declaration, canonical existence and conflict independently', () => {
    expect(parseVisitorInformation({
      ...declaredPayload,
      public_contact_conflict: true,
      has_public_contact: true,
    })).toMatchObject({
      publicContactNotApplicable: true,
      publicContactConflict: true,
      hasPublicContact: true,
    });
    expect(parseVisitorInformation({ ...declaredPayload, no_public_contact: null })).toMatchObject({
      publicContactNotApplicable: null,
      hasPublicContact: false,
    });
  });

  it.each([
    { ...declaredPayload, no_public_contact: false },
    { ...declaredPayload, has_public_contact: null },
    { ...declaredPayload, public_contact_conflict: 'false' },
    { ...legacyPayload, no_public_contact: true },
  ])('rejects malformed or partial contact evidence', (payload) => {
    expect(parseVisitorInformation(payload)).toBeNull();
  });

  it('restores only explicit answers and compares the declaration independently of live evidence', () => {
    expect(readVisitorInformationAnswers({
      publicContactNotApplicable: true,
      hasPublicContact: true,
      publicContactConflict: true,
    })).toEqual({ publicContactNotApplicable: true });
    expect(readVisitorInformationAnswers({ publicContactNotApplicable: false })).toEqual({});

    const answered = { ...EMPTY_VISITOR_INFORMATION, publicContactNotApplicable: true } as const;
    expect(buildVisitorInformationChanges(EMPTY_VISITOR_INFORMATION, answered)).toEqual({
      expected: { no_public_contact: null },
      patch: { no_public_contact: true },
    });
    expect(buildVisitorInformationChanges(answered, EMPTY_VISITOR_INFORMATION)).toEqual({
      expected: { no_public_contact: true },
      patch: { no_public_contact: null },
    });
    const evidence = { ...answered, publicContactConflict: true, hasPublicContact: true };
    expect(buildVisitorInformationChanges(answered, evidence)).toEqual({ expected: {}, patch: {} });
  });

  it('leaves a declaration unconfirmed until the server returns the saved answer', async () => {
    const demoMode = useSessionStore.getState().demoMode;
    useSessionStore.setState({ demoMode: false });
    const rpc = jest.fn()
      .mockResolvedValueOnce({ data: legacyPayload, error: null })
      .mockResolvedValueOnce({ data: { ...declaredPayload, no_public_contact: null }, error: null })
      .mockResolvedValueOnce({ data: declaredPayload, error: null });
    (getApiClient as jest.Mock).mockReturnValue({ schema: () => ({ rpc }) });
    const save = () => saveObjectWorkspaceVisitorInformation('PNARUN0000000001', {
      expected: { no_public_contact: null },
      patch: { no_public_contact: true },
    });
    try {
      await expect(save()).rejects.toThrow('n’a pas confirmé');
      await expect(save()).rejects.toThrow('n’a pas confirmé');
      await expect(save()).resolves.toMatchObject({ publicContactNotApplicable: true, hasPublicContact: false });
      expect(rpc).toHaveBeenLastCalledWith('save_object_visitor_information', {
        p_object_id: 'PNARUN0000000001',
        p_expected: { no_public_contact: null },
        p_patch: { no_public_contact: true },
      });
    } finally {
      useSessionStore.setState({ demoMode });
    }
  });
});
