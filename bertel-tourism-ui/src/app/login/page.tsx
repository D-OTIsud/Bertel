import { Suspense } from 'react';
import LoginPage from '@/views/LoginPage';

function LoginFallback() {
  return (
    <main className="auth-page">
      <h1 className="sr-only">Connexion</h1>
      <p className="auth-fallback">Chargement de la connexion…</p>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginPage />
    </Suspense>
  );
}
