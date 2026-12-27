import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

/* Audit 3.5: every editor field has a name for screen readers. A control is named when it carries
   aria-label / aria-labelledby / id / title, forwards spread props (from <Field>), or sits inside a
   <Field> or a <label>. */
const ROOT = join(__dirname);
const CONTROLS = new Set(['Input', 'Select', 'Textarea', 'input', 'select', 'textarea', 'LocationFormattedInput']);
const NAMING = new Set(['aria-label', 'aria-labelledby', 'id', 'title']);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

function unnamedControls(path: string): string[] {
  // The primitives render the native control with the name their callers give them.
  if (/primitives[\\/](Input|Select|Textarea)\.tsx$/.test(path)) return [];
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node, wrapped: boolean): void => {
    const wraps = ts.isJsxElement(node) && ['Field', 'label'].includes(node.openingElement.tagName.getText(file));
    const element = ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node) ? node : null;
    if (element && !wrapped && CONTROLS.has(element.tagName.getText(file))) {
      const attributes = element.attributes.properties;
      const named = attributes.some((a) => ts.isJsxSpreadAttribute(a) || NAMING.has(a.name.getText(file)));
      const hidden = attributes.some((a) => !ts.isJsxSpreadAttribute(a) && a.name.getText(file) === 'type' && /hidden/.test(a.getText(file)));
      if (!named && !hidden) {
        const { line } = file.getLineAndCharacterOfPosition(element.getStart(file));
        found.push(`${relative(ROOT, path).replace(/\\/g, '/')}:${line + 1}`);
      }
    }
    ts.forEachChild(node, (child) => visit(child, wrapped || wraps));
  };
  visit(file, false);
  return found;
}

describe('editor controls', () => {
  it('all have an accessible name', () => {
    expect(sources(ROOT).flatMap(unnamedControls)).toEqual([]);
  });
});
