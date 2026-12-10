jest.mock('./notification-delivery', () => ({ pingNotifyDrain: jest.fn() }));
jest.mock('../lib/supabase', () => ({ getApiClient: jest.fn(), getSupabaseClient: jest.fn() }));
jest.mock('../store/session-store', () => ({ useSessionStore: { getState: () => ({ demoMode: false }) } }));

import { getSupabaseClient } from '../lib/supabase';
import { saveObjectWorkspaceLocation } from './object-workspace';
import { parseMainLocation } from './object-workspace-parser';

const RAW = 'Prenez la **D3** puis suivez les *panneaux*';

describe('§110 direction Markdown round-trip', () => {
  it('loads RAW Markdown from direction_md, not the stripped flat key', () => {
    const raw = { address: { direction: 'Prenez la D3 puis suivez les panneaux', direction_md: RAW, is_main_location: true } };
    const main = parseMainLocation(raw as Record<string, unknown>);
    expect(main.direction).toBe(RAW);
  });

  it('falls back to direction when no _md sibling is present (legacy/plain rows)', () => {
    const main = parseMainLocation({ address: { direction: 'Plain text only', is_main_location: true } } as Record<string, unknown>);
    expect(main.direction).toBe('Plain text only');
  });
});

it('saves the no-street-address declaration with the untouched postcode and validated GPS pair', async () => {
  const update = jest.fn(() => ({ eq: jest.fn().mockResolvedValue({ error: null }) }));
  const from = jest.fn(() => ({ update }));
  (getSupabaseClient as jest.Mock).mockReturnValue({ from });

  const main = parseMainLocation({ object_location: {
    id: 'existing-location',
    is_main_location: true,
    postcode: '97414',
    city: 'Entre-Deux',
    code_insee: '97403',
    latitude: '-21,2',
    longitude: '55.4',
  } });
  await saveObjectWorkspaceLocation('object-1', {
    main: { ...main, noStreetAddress: true },
    places: [],
    zoneCodes: [],
    zoneOptions: [],
    zonesUnavailableReason: 'Test does not write secondary zones.',
  });

  expect(from).toHaveBeenCalledWith('object_location');
  expect(update).toHaveBeenCalledWith(expect.objectContaining({
    object_id: 'object-1',
    is_main_location: true,
    no_street_address: true,
    postcode: '97414',
    code_insee: '97403',
    latitude: -21.2,
    longitude: 55.4,
  }));
});
