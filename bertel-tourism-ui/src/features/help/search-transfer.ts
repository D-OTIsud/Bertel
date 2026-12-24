// Le bandeau et l'aide sont deux branches distinctes de la page. Seule une
// action explicite transfère le texte, sans stocker ni partager le brouillon.
type Destination = 'fiches' | 'aide';

export function transferSearch(destination: Destination, term: string) {
  window.dispatchEvent(new CustomEvent('bertel:search-' + destination, { detail: term }));
}

export function receiveSearch(destination: Destination, receive: (term: string) => void) {
  const name = 'bertel:search-' + destination;
  function onTransfer(event: Event) {
    if (event instanceof CustomEvent && typeof event.detail === 'string') receive(event.detail);
  }
  window.addEventListener(name, onTransfer);
  return () => window.removeEventListener(name, onTransfer);
}
