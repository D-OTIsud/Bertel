import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { dispatchHistoryGuard } from '@/lib/navigation-guard';
import { EditorLeaveDialog, useEditorReturn } from './EditorReturn';
import { rememberEditorOrigin } from './editor-origin';

const mockRouter = { replace: jest.fn(), back: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));

const objectId = 'HOTRUN0000000001';
const editorUrl = '/objects/' + objectId + '/edit';

beforeEach(() => {
  jest.clearAllMocks();
  history.replaceState(null, '', editorUrl);
});

afterEach(() => {
  jest.restoreAllMocks();
  history.replaceState(null, '', '/');
});

it('does not navigate to an unknown predecessor on a direct visit', () => {
  const { result } = renderHook(() => useEditorReturn(objectId, false));
  act(() => result.current.back());
  expect(mockRouter.replace).toHaveBeenCalledWith('/explorer');
  expect(mockRouter.back).not.toHaveBeenCalled();
});

it('returns to the scoped moderation suggestion after confirmation, without following a supplied redirect', () => {
  history.replaceState(null, '', editorUrl + '?fromModeration=s1&scope=object&returnTo=https://invalid.example');
  const { result } = renderHook(() => useEditorReturn(objectId, true));
  expect(result.current.label).toBe('Retour à la modération');
  act(() => result.current.back());
  expect(mockRouter.replace).not.toHaveBeenCalled();
  act(() => result.current.confirm());
  const target = new URL(mockRouter.replace.mock.calls[0][0], window.location.origin);
  expect(target.origin).toBe(window.location.origin);
  expect(target.pathname).toBe('/moderation');
  expect(Object.fromEntries(target.searchParams)).toEqual({ object: objectId, suggestion: 's1' });
});

it('restores the same editor without an extra history entry before asking to leave', () => {
  history.replaceState({ existing: 1 }, '', '/explorer?search=Basalte');
  rememberEditorOrigin(objectId);
  const from = history.state;
  expect(from.existing).toBe(1);
  history.replaceState({ existing: 2 }, '', editorUrl);
  const go = jest.spyOn(history, 'go').mockImplementation(() => {});
  const push = jest.spyOn(history, 'pushState');
  const { result, unmount } = renderHook(() => useEditorReturn(objectId, true));
  const editor = history.state;
  expect(editor.existing).toBe(2);

  const traverse = () => {
    const event = new PopStateEvent('popstate', { state: history.state });
    const blocked = jest.spyOn(event, 'stopImmediatePropagation');
    act(() => dispatchHistoryGuard(event));
    return blocked;
  };
  history.replaceState(from, '', '/explorer?search=Basalte');
  expect(traverse()).toHaveBeenCalled();
  expect(go).toHaveBeenCalledWith(1);
  history.replaceState(editor, '', editorUrl);
  expect(traverse()).toHaveBeenCalled();
  expect(result.current.open).toBe(true);
  act(() => result.current.confirm());
  expect(go).toHaveBeenLastCalledWith(-1);
  expect(push).not.toHaveBeenCalled();
  expect(traverse()).not.toHaveBeenCalled();
  unmount();
  expect(traverse()).not.toHaveBeenCalled();
});

it.each([-1, 1])('does not promise a moderation destination for unrelated history traversal %i', (delta) => {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'navigation');
  const currentEntry = { index: 1 };
  Object.defineProperty(window, 'navigation', { value: { currentEntry }, configurable: true });
  try {
    if (delta === 1) {
      history.replaceState(null, '', '/moderation?suggestion=s1');
      rememberEditorOrigin(objectId);
    }
    const href = editorUrl + '?fromModeration=s1';
    history.replaceState(null, '', href);
    const go = jest.spyOn(history, 'go').mockImplementation(() => {});
    const { result } = renderHook(() => useEditorReturn(objectId, true));
    expect(result.current.label).toBe('Retour à la modération');
    currentEntry.index += delta;
    history.replaceState(null, '', '/dashboard');
    act(() => dispatchHistoryGuard(new PopStateEvent('popstate')));
    expect(go).toHaveBeenLastCalledWith(-delta);
    currentEntry.index -= delta;
    history.replaceState(null, '', href);
    act(() => dispatchHistoryGuard(new PopStateEvent('popstate')));
    expect(result.current.destination.action).toBe('Quitter l’éditeur');
    act(() => result.current.confirm());
    expect(go).toHaveBeenLastCalledWith(delta);
  } finally {
    if (descriptor) Object.defineProperty(window, 'navigation', descriptor);
    else Reflect.deleteProperty(window, 'navigation');
  }
});

it('warns when local recovery is unavailable, prioritizes staying and leaves a cancelled edit intact', () => {
  function Example() {
    const navigation = useEditorReturn(objectId, true);
    return <>
      <button onClick={navigation.back}>Retour</button>
      <EditorLeaveDialog navigation={navigation} name="Nom saisi" local={false} contributor />
    </>;
  }
  render(<Example />);
  fireEvent.click(screen.getByText('Retour'));
  expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/modération.*Nom saisi.*risquez de perdre/);
  const stay = screen.getByRole('button', { name: 'Rester dans l’éditeur' });
  expect(stay).toHaveFocus();
  fireEvent.click(stay);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(mockRouter.replace).not.toHaveBeenCalled();
  expect(mockRouter.back).not.toHaveBeenCalled();
});
