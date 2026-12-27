import { resolveActiveSectionNum } from './editor-scroll-spy';

function mockSection(num: string, top: number, height?: number): HTMLElement {
  return {
    getAttribute: (name: string) => (name === 'data-section' ? num : null),
    getBoundingClientRect: () => ({ top, height } as DOMRect),
  } as HTMLElement;
}

describe('resolveActiveSectionNum', () => {
  const rootTop = 100;
  const nodes = [
    mockSection('01', 80),
    mockSection('02', 400),
    mockSection('03', 900),
    mockSection('04', 1400),
  ];

  it('picks the last section whose top crossed the activation line', () => {
    expect(resolveActiveSectionNum(nodes, rootTop)).toBe('01');
    expect(resolveActiveSectionNum(
      [mockSection('01', 0), mockSection('02', 200), mockSection('03', 210), mockSection('04', 1500)],
      rootTop,
    )).toBe('03');
  });

  it('prefers descriptions over contacts when descriptions header is at the line', () => {
    const scrollingToDescriptions = [
      mockSection('01', 0),
      mockSection('02', -200),
      mockSection('03', 50),
      mockSection('04', 180),
    ];
    expect(resolveActiveSectionNum(scrollingToDescriptions, rootTop)).toBe('04');
  });

  it('garde la rubrique repliée dont l’en-tête est encore en haut, pas la suivante', () => {
    // En haut de la page : la première, repliée, puis la deuxième déjà sous la ligne.
    expect(resolveActiveSectionNum([mockSection('01', 116, 64), mockSection('02', 196, 500)], rootTop)).toBe('01');
    // Une fois l’en-tête replié passé au-dessus, la suivante l’emporte.
    expect(resolveActiveSectionNum([mockSection('01', 40, 64), mockSection('02', 120, 500)], rootTop)).toBe('02');
  });

  it('au bout du défilement, la dernière rubrique l’emporte : les suivantes ne montent plus jusqu’à la ligne', () => {
    const end = { scrollTop: 900, clientHeight: 600, scrollHeight: 1500 };
    expect(resolveActiveSectionNum(nodes, rootTop, undefined, end)).toBe('04');
    expect(resolveActiveSectionNum(nodes, rootTop, undefined, { ...end, scrollTop: 400 })).toBe('01');
    // Une page qui ne défile pas reste sur la première.
    expect(resolveActiveSectionNum(nodes, rootTop, undefined, { scrollTop: 0, clientHeight: 1500, scrollHeight: 1500 })).toBe('01');
  });
});
