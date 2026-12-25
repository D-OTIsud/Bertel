import { waitFor } from '@testing-library/react';
import { EDITOR_WAIT_MS, focusCorrection } from './correction-focus';

function setup() {
  const main = document.createElement('div');
  main.innerHTML = '<section id="section-04"><h2 data-section-title tabindex="-1">Descriptions</h2></section>';
  document.body.replaceChildren(main);
  return { main, section: main.firstElementChild as HTMLElement };
}

function mountEditor(section: HTMLElement, field: string) {
  const wrapper = document.createElement('div');
  wrapper.dataset.correctionField = field;
  wrapper.innerHTML = '<div contenteditable="true" tabindex="0"></div>';
  section.append(wrapper);
  return wrapper.firstElementChild as HTMLElement;
}

it('waits for the lazy editor and focuses the requested field', async () => {
  const { main, section } = setup();
  focusCorrection(main, '04', 'description');
  mountEditor(section, 'chapo');
  const target = mountEditor(section, 'description');
  await waitFor(() => expect(target).toHaveFocus());
});

it('gives up once the user acts', async () => {
  const { main, section } = setup();
  focusCorrection(main, '04', 'chapo');
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  const target = mountEditor(section, 'chapo');
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(target).not.toHaveFocus();
});

it('stops waiting and falls back to the title when the editor never arrives', async () => {
  jest.useFakeTimers();
  try {
    const { main, section } = setup();
    focusCorrection(main, '04', 'description');
    jest.advanceTimersByTime(EDITOR_WAIT_MS);
    expect(section.querySelector('h2')).toHaveFocus();
    const target = mountEditor(section, 'description');
    await Promise.resolve();
    jest.advanceTimersByTime(100);
    expect(target).not.toHaveFocus();
  } finally {
    jest.useRealTimers();
  }
});

it('falls back to the section title without editing rights', () => {
  const { main, section } = setup();
  mountEditor(section, 'chapo');
  focusCorrection(main, '04', 'chapo', false);
  expect(section.querySelector('h2')).toHaveFocus();
});
