export interface HistoryRailItem {
  who: string;
  what: string;
  when: string;
}

interface HistoryRailProps {
  items: HistoryRailItem[];
}

export function HistoryRail({ items }: HistoryRailProps) {
  return (
    <div className="card">
      {/* « Tout voir › » était inerte : retiré (l'historique complet reste dans Outils › Versions). */}
      <h3>Historique</h3>
      {items.length === 0 ? (
        <p className="rail-empty">Aucun historique détaillé exposé.</p>
      ) : (
        items.map((item, index) => (
          <div key={`${item.when}-${index}`} className="history-row">
            <div>
              <strong>{item.who}</strong>
              <small>
                {item.what} <span className="when">· {item.when}</span>
              </small>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
