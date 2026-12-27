import { notFound } from 'next/navigation';
import AuditsPage from './page';
import PublicationsPage from '../publications/page';

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

// Des modules sans service derrière : l'adresse répond « page introuvable », pas une maquette.
describe('Audits et Publications ne sont pas encore des pages', () => {
  it.each([
    ['/audits', AuditsPage],
    ['/publications', PublicationsPage],
  ])('%s répond par la page introuvable', (_path, Page) => {
    expect(() => Page()).toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalled();
  });
});
