import { Suspense } from 'react';
import SetPasswordPage from '@/views/SetPasswordPage';

function SetPasswordFallback() {
  return (
    <main className="auth-page">
      <h1 className="sr-only">Définir votre mot de passe</h1>
      <p className="auth-fallback">Chargement…</p>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<SetPasswordFallback />}>
      <SetPasswordPage />
    </Suspense>
  );
}
