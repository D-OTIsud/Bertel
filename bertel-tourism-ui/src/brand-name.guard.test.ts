/**
 * @jest-environment node
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The office writes its name "OTi du Sud", lower-case i.
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.(ts|tsx|css)$/.test(entry.name) && !/\.test\.|test-utils|\.stories\./.test(entry.name) ? [file] : [];
  });
}

it('spells the office name "OTi du Sud" in everything the app shows', () => {
  const misspelled = sources(__dirname).filter((file) => /OTI du Sud|Oti du Sud/.test(readFileSync(file, 'utf8')));
  expect(misspelled.map((file) => path.relative(__dirname, file))).toEqual([]);
});
