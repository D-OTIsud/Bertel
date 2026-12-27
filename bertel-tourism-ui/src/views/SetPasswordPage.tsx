"use client";

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useRouter, useSearchParams } from 'next/navigation';
import { getSupabaseClient } from '../lib/supabase';
import { useThemeStore } from '../store/theme-store';
import { toFriendlyAuthError } from '../services/auth';
import { AuthShell } from '@/components/auth/AuthShell';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { Button } from '@/components/ui/button';

const MIN_PASSWORD_LENGTH = 8;

// Page d'atterrissage des liens authentifiants Supabase : invitation (redirectTo de
// inviteUserByEmail) et réinitialisation (redirectTo de resetPasswordForEmail).
// Le lien authentifie l'utilisateur (tokens dans le hash, consommés par supabase-js via
// detectSessionInUrl) ; on attend cette session puis on lui fait choisir son mot de passe.
export default function SetPasswordPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // `?espace=1` est posé par le lien d'invitation d'un partenaire : la page lui parle
  // alors de SA fiche, pas d'une arrivée dans l'équipe de l'office. Le signal ne survit
  // pas au flux « mot de passe oublié » (voir `isWelcome` plus bas) : quelqu'un qui
  // refait son mot de passe n'est pas en train d'être accueilli.
  const isPartner = searchParams?.get('espace') === '1';

  // 'waiting' = session pas encore détectée ; 'ready' = formulaire ; 'no-session' = lien non vérifié (pas forcément expiré).
  const [phase, setPhase] = useState<'waiting' | 'ready' | 'no-session'>('waiting');
  // PASSWORD_RECOVERY (flux « mot de passe oublié ») adapte la copie ; défaut = invitation.
  const [isRecovery, setIsRecovery] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<{ field: 'password' | 'confirm'; message: string } | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      setPhase('no-session');
      return undefined;
    }

    let cancelled = false;

    // Les tokens du hash sont consommés de façon asynchrone : on tente tout de suite,
    // on écoute SIGNED_IN, et on tranche « lien non vérifié » après un court délai.
    void client.auth.getSession().then(({ data }) => {
      if (!cancelled && data.session) setPhase('ready');
    });
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      if (event === 'PASSWORD_RECOVERY') setIsRecovery(true);
      if (session) setPhase('ready');
    });
    const timer = setTimeout(() => {
      if (!cancelled) setPhase((current) => (current === 'waiting' ? 'no-session' : current));
    }, 4000);

    return () => {
      cancelled = true;
      subscription.unsubscribe();
      clearTimeout(timer);
    };
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setFieldError(null);
    setServerError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setFieldError({ field: 'password', message: `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.` });
      passwordRef.current?.focus();
      return;
    }
    if (password !== confirm) {
      setFieldError({ field: 'confirm', message: 'Les deux mots de passe ne correspondent pas.' });
      confirmRef.current?.focus();
      return;
    }
    const client = getSupabaseClient();
    if (!client) return;
    setSubmitting(true);
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      toast.success(isRecovery ? 'Mot de passe mis à jour.' : 'Mot de passe enregistré — bienvenue !');
      router.replace('/');
    } catch (error) {
      setServerError(toFriendlyAuthError(error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const isPartnerWelcome = isPartner && !isRecovery;
  const logoUrl = useThemeStore((state) => state.theme.logoUrl);

  return (
    <AuthShell>
      {/* Conteneur stable (display: contents) ; la classe --no-session active la variante mobile. */}
      <div className={phase === 'no-session' ? 'setpw setpw--no-session' : 'setpw'}>
        {/* Visible sur mobile seulement ; le nom de marque reste porté par le h1 de la coquille. */}
        {phase === 'no-session' && (
          <div className="setpw-brand">
            {logoUrl ? <img src={logoUrl} alt="" /> : null}
            <span>{isPartner ? 'Espace partenaire' : 'Compte d’équipe'}</span>
          </div>
        )}
        {/* Zone de statut persistante : l'attente puis l'échec sont annoncés. Aucun appel
            à choisir un mot de passe tant que le formulaire n'est pas affiché. */}
        <div className="auth-panel__head" role="status">
          <h2>
            {phase === 'waiting'
              ? 'Vérification de votre lien…'
              : phase === 'no-session'
                ? 'Nous n’avons pas pu vérifier ce lien'
                : isRecovery
                  ? 'Réinitialisez votre mot de passe'
                  : isPartnerWelcome
                    ? 'Bienvenue'
                    : 'Bienvenue dans l’équipe'}
          </h2>
          {phase === 'no-session' && (
            <p>
              {isPartner
                ? 'Si vous avez déjà un mot de passe, connectez-vous à votre espace partenaire.'
                : 'Si vous avez déjà un mot de passe, connectez-vous à votre compte. En cas d’oubli, utilisez « Mot de passe oublié ? » sur la page de connexion.'}
            </p>
          )}
          {phase === 'ready' && (
            <p>
              {isRecovery
                ? 'Choisissez un nouveau mot de passe pour votre compte.'
                : isPartnerWelcome
                  ? 'Choisissez un mot de passe pour accéder à votre fiche.'
                  : 'Choisissez votre mot de passe pour activer votre compte.'}
            </p>
          )}
        </div>

        {phase === 'no-session' && (
          <>
            {/* Le signal est reconduit : sans lui, /login rebasculerait en copie interne. */}
            <Button
              type="button"
              className="w-full"
              onClick={() => router.replace(isPartner ? '/login?espace=1' : '/login')}
            >
              {/* Un seul bloc de texte : l'espace insécable garde la flèche avec « connexion ». */}
              <span>
                Aller à la connexion
                <span aria-hidden="true" className="ml-1">&nbsp;→</span>
              </span>
            </Button>
            <div className="notice auth-help">
              <h3>Première connexion ?</h3>
              <p>
                {isPartner
                  ? 'Demandez une nouvelle invitation à votre office de tourisme.'
                  : 'Demandez une nouvelle invitation à votre administrateur.'}
              </p>
            </div>
          </>
        )}

        {phase === 'ready' && serverError ? (
          <p id="set-password-server-error" role="alert" className="inline-alert inline-alert--danger auth-alert">
            {serverError}
          </p>
        ) : null}

        {phase === 'ready' && (
          <form onSubmit={(e) => void submit(e)} className="auth-form" noValidate>
            <div className="auth-field">
              <label htmlFor="set-password">Nouveau mot de passe</label>
              <PasswordInput
                ref={passwordRef}
                id="set-password"
                subject="le nouveau mot de passe"
                placeholder="••••••••"
                autoComplete="new-password"
                disabled={submitting}
                aria-invalid={fieldError?.field === 'password' ? true : undefined}
                aria-describedby={fieldError?.field === 'password' ? 'set-password-hint set-password-error' : 'set-password-hint'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <p id="set-password-hint" className="auth-field__hint">Au moins {MIN_PASSWORD_LENGTH} caractères.</p>
              {fieldError?.field === 'password' && (
                <p id="set-password-error" role="alert" className="text-sm text-destructive">{fieldError.message}</p>
              )}
            </div>
            <div className="auth-field">
              <label htmlFor="set-password-confirm">Confirmer le mot de passe</label>
              <PasswordInput
                ref={confirmRef}
                id="set-password-confirm"
                subject="la confirmation"
                placeholder="••••••••"
                autoComplete="new-password"
                disabled={submitting}
                aria-invalid={fieldError?.field === 'confirm' ? true : undefined}
                aria-describedby={fieldError?.field === 'confirm' ? 'set-password-confirm-error' : undefined}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
              {fieldError?.field === 'confirm' && (
                <p id="set-password-confirm-error" role="alert" className="text-sm text-destructive">{fieldError.message}</p>
              )}
            </div>
            {/* Jamais inactif sans raison : un envoi incomplet dit ce qui manque. */}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting
                ? 'Enregistrement…'
                : isPartnerWelcome
                  ? 'C’est parti'
                  : 'Enregistrer et accéder à la plateforme'}
            </Button>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
