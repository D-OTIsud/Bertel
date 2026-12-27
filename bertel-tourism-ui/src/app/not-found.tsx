import { Home, SearchX } from 'lucide-react';

/** Même mise en page que l'écran d'erreur ; l'accueil ramène dans le cadre de l'application. */
export default function NotFound() {
  return (
    <main className="error-fallback" aria-labelledby="not-found-title">
      <div className="error-fallback__card">
        <SearchX size={28} className="error-fallback__icon" aria-hidden />
        <h1 id="not-found-title" className="error-fallback__title">
          Page introuvable
        </h1>
        <p className="error-fallback__text">La page demandée n’existe pas.</p>
        <div className="error-fallback__actions">
          <a href="/" className="primary-button">
            <Home size={14} aria-hidden />
            Retour à l’accueil
          </a>
        </div>
      </div>
    </main>
  );
}
