import { act, renderHook } from '@testing-library/react';
import { useSectionDisclosure } from './section-disclosure';

describe('rubriques terminées repliées (audit 3.5)', () => {
  it('se décide à la lecture de la fiche : une rubrique terminée ensuite reste ouverte', () => {
    let finished = ['01'];
    const { result, rerender } = renderHook(({ record }: { record: string | null }) => {
      const disclosure = useSectionDisclosure();
      if (record) disclosure.decide(record, () => finished);
      return disclosure;
    }, { initialProps: { record: null as string | null } });
    const isClosed = (num: string) => result.current.context.isClosed(num);
    expect(isClosed('01')).toBe(false);

    rerender({ record: 'fiche-a' });
    expect(isClosed('01')).toBe(true);

    finished = ['01', '04'];
    rerender({ record: 'fiche-a' });
    expect(isClosed('04')).toBe(false);

    act(() => result.current.context.open('01'));
    rerender({ record: 'fiche-a' });
    expect(isClosed('01')).toBe(false);
    act(() => result.current.context.toggle('01'));
    expect(isClosed('01')).toBe(true);

    rerender({ record: 'fiche-b' });
    expect(isClosed('04')).toBe(true);
  });
});
