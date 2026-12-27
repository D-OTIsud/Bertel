/** Distance from the top of `.edit-main` used to pick the active nav section. */
export const EDITOR_SCROLL_SPY_OFFSET_PX = 120;

/**
 * Returns the last section (in DOM order) whose top edge has crossed the activation line.
 * This avoids flicker when a tall previous section (e.g. Contacts) still intersects the viewport.
 * At the very end of the scroll the last section wins: the short ones below (folded, audit 3.5)
 * can never reach the line.
 */
export function resolveActiveSectionNum(
  sectionNodes: readonly HTMLElement[],
  scrollRootTop: number,
  offsetPx = EDITOR_SCROLL_SPY_OFFSET_PX,
  scroll?: Pick<HTMLElement, 'scrollTop' | 'clientHeight' | 'scrollHeight'>,
): string | null {
  if (scroll && scroll.scrollTop > 0 && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1) {
    return sectionNodes.at(-1)?.getAttribute('data-section') ?? null;
  }
  const line = scrollRootTop + offsetPx;
  // A short (folded) section whose header is still at the top is the one in view, not the next.
  const topmost = sectionNodes.find((node) => node.getBoundingClientRect().top >= scrollRootTop - 1);
  const box = topmost?.getBoundingClientRect();
  if (topmost && box && box.top <= line && box.height <= offsetPx) return topmost.getAttribute('data-section');
  let active: string | null = null;

  for (const node of sectionNodes) {
    if (node.getBoundingClientRect().top <= line) {
      active = node.getAttribute('data-section');
    }
  }

  return active;
}
