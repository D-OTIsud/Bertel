import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { OrgBrandingForm } from './OrgBrandingForm';

jest.mock('@/services/branding', () => ({ getOrgBranding: jest.fn(), saveOrgBranding: jest.fn() }));
const invalidate = jest.fn();
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
import { getOrgBranding, saveOrgBranding } from '@/services/branding';

const SNAP = { orgObjectId: 'ORG1', raw: { brandName: 'OTI A', logoStoragePath: null, logoPublicUrl: null, logoMimeType: null, primaryColor: null, accentColor: null, textColor: null, backgroundColor: null, surfaceColor: null }, resolved: { brandName: 'OTI A', primaryColor: '#0F6885' } };

beforeEach(() => {
  invalidate.mockClear();
  (getOrgBranding as jest.Mock).mockResolvedValue(SNAP);
  (saveOrgBranding as jest.Mock).mockResolvedValue(SNAP);
});

test('charge et pré-remplit le nom de marque, placeholder = résolu pour les champs hérités', async () => {
  render(<OrgBrandingForm orgId="ORG1" />);
  expect(await screen.findByDisplayValue('OTI A')).toBeInTheDocument();
  const primary = screen.getByRole('textbox', { name: 'Couleur principale' }) as HTMLInputElement;
  expect(primary.value).toBe(''); // hérité
  expect(primary.placeholder).toBe('#0F6885'); // résolu
});

test('enregistrer envoie saveOrgBranding et invalide la query branding', async () => {
  const onSaved = jest.fn();
  render(<OrgBrandingForm orgId="ORG1" onSaved={onSaved} />);
  await screen.findByDisplayValue('OTI A');
  fireEvent.click(screen.getByRole('button', { name: /^enregistrer$/i }));
  await waitFor(() => expect(saveOrgBranding).toHaveBeenCalledWith('ORG1', expect.objectContaining({ raw: expect.any(Object) })));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['branding', 'authenticated'] }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
});

test('« Revenir au thème plateforme » demande confirmation puis reset', async () => {
  render(<OrgBrandingForm orgId="ORG1" />);
  await screen.findByDisplayValue('OTI A');
  fireEvent.click(screen.getByRole('button', { name: /revenir au thème plateforme/i }));
  fireEvent.click(await screen.findByRole('button', { name: /réinitialiser/i }));
  await waitFor(() => expect(saveOrgBranding).toHaveBeenCalledWith('ORG1', expect.objectContaining({ reset: true })));
});

test('choisit les couleurs au sélecteur et les montre dans un aperçu', async () => {
  render(<OrgBrandingForm orgId="ORG1" />);
  await screen.findByDisplayValue('OTI A');
  const picker = screen.getByLabelText('Couleur principale : choisir');
  expect(picker).toHaveAttribute('type', 'color');
  expect(picker).toHaveValue('#0f6885');
  fireEvent.change(picker, { target: { value: '#aa2200' } });
  expect(screen.getByRole('textbox', { name: 'Couleur principale' })).toHaveValue('#aa2200');
  const preview = screen.getByRole('group', { name: 'Aperçu du thème' });
  expect(within(preview).getByText('Bouton principal')).toHaveStyle({ backgroundColor: '#aa2200', color: '#FFFFFF' });
});

test('prévient quand une couleur rend le texte peu lisible, sans bloquer l’enregistrement', async () => {
  render(<OrgBrandingForm orgId="ORG1" />);
  await screen.findByDisplayValue('OTI A');
  expect(screen.queryByText(/peu lisible/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Couleur du texte' }), { target: { value: '#dddddd' } });
  expect(screen.getByText(/Le texte sera peu lisible sur les panneaux \(contraste 1,3:1, il faut 4,5:1\)\./)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^enregistrer$/i })).toBeEnabled();
});
