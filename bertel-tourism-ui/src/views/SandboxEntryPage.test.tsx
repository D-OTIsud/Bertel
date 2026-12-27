import { render, screen } from '@testing-library/react';
import SandboxEntryPage from './SandboxEntryPage';

jest.mock('@/services/sandbox', () => ({ enterSandbox: () => new Promise(() => {}), leaveSandbox: jest.fn() }));
jest.mock('@/components/auth/AuthShell', () => ({ AuthShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

it('montre que l’espace de test s’ouvre', () => {
  render(<SandboxEntryPage />);
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('Ouverture de l’espace de test…');
  expect(status.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
});
