import type { CorrectionField } from './editor-validation';

/** Asks §04 to display its « Par défaut » layer (its scope is local UI state). */
export const SHOW_DEFAULT_DESCRIPTIONS = 'bertel:show-default-descriptions';

const SELECTORS: Record<CorrectionField, string[]> = {
  name: ['#section-01 [data-identity-name] input[aria-required="true"][aria-invalid="true"]:enabled'],
  commune: ['[role="combobox"]', 'select', 'input:not([type="hidden"])', 'button']
    .map((control) => `#section-02 [data-correction-field="commune"] ${control}:not(:disabled)`),
  // The marker only exists on the default layer: the personalised one can never match.
  chapo: ['#section-04 [data-correction-field="chapo"] [contenteditable="true"]'],
  description: ['#section-04 [data-correction-field="description"] [contenteditable="true"]'],
};

/** A lazy editor that has not arrived by then is given up on. */
export const EDITOR_WAIT_MS = 5000;

/**
 * Focuses the field behind a publication blocker and places it near the top of
 * `.edit-main`. Falls back to the section title when it cannot be edited.
 * Returns a cancel function for a still pending (lazy editor) focus.
 */
export function focusCorrection(
  main: HTMLElement,
  section: string,
  field: CorrectionField,
  editable = true,
): () => void {
  const doc = main.ownerDocument;
  const markdown = field === 'chapo' || field === 'description';
  const find = () => (editable ? main.querySelector<HTMLElement>(SELECTORS[field].join(', ')) : null);
  const reveal = (target: HTMLElement) => {
    const anchor = target.closest<HTMLElement>('[data-correction-field]') ?? target;
    target.focus({ preventScroll: true });
    // An instant assignment also interrupts the smooth section scroll.
    main.scrollTop += anchor.getBoundingClientRect().top - main.getBoundingClientRect().top
      - Math.min(72, main.clientHeight / 4);
  };

  if (markdown) doc.dispatchEvent(new CustomEvent(SHOW_DEFAULT_DESCRIPTIONS));
  const ready = find();
  if (ready) {
    reveal(ready);
    return () => {};
  }
  const fallback = () => {
    main.querySelector<HTMLElement>(`#section-${section} [data-section-title]`)?.focus({ preventScroll: true });
  };
  if (!markdown || !editable) {
    fallback();
    return () => {};
  }

  // Any user gesture or focus move abandons the request: never steal focus late.
  const interruptions = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'focusin'];
  let frame = 0;
  let timeout = 0;
  const stop = () => {
    clearTimeout(timeout);
    observer.disconnect();
    cancelAnimationFrame(frame);
    interruptions.forEach((type) => doc.removeEventListener(type, stop, true));
  };
  const observer = new MutationObserver(() => {
    if (frame || !find()) return;
    // One frame lets the editor apply the newly displayed layer's content.
    frame = requestAnimationFrame(() => {
      frame = 0;
      const target = find();
      if (!target) return;
      stop();
      reveal(target);
    });
  });
  observer.observe(main, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['data-correction-field', 'contenteditable'],
  });
  interruptions.forEach((type) => doc.addEventListener(type, stop, true));
  timeout = window.setTimeout(() => {
    stop();
    fallback();
  }, EDITOR_WAIT_MS);
  return stop;
}
