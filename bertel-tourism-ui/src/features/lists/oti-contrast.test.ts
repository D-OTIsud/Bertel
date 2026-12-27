/** @jest-environment node */
// Audit 3.11 (P3) : le gris secondaire des listes partagées et des courriels reste lisible.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrastRatio } from '@/lib/theme';

const read = (file: string) => readFileSync(join(__dirname, '../..', file), 'utf8');

it('garde au moins 4,5:1 entre le gris secondaire et le fond, papier ou blanc', () => {
  const css = read('features/lists/oti-template.css');
  const token = (name: string) => css.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1] ?? '';
  for (const background of [token('--oti-paper'), '#ffffff', '#f5f1e8']) {
    expect(contrastRatio(token('--oti-ink-3'), background)).toBeGreaterThanOrEqual(4.5);
  }
});

it.each([
  'features/lists/oti-template.css',
  'emails/ListEmail.tsx',
  'emails/PendingChangeSubmittedEmail.ts',
  'emails/SubmissionReviewedEmail.ts',
  'emails/TaskAssignedEmail.ts',
])('%s n’écrit plus le gris à 3,48:1', (file) => {
  expect(read(file)).not.toContain('#8a857f');
});
