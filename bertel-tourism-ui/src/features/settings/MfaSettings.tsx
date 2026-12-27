'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '../../lib/supabase';

/** Only the signed-in user can enroll/challenge; no Admin Auth or supplied user ID. */
export function MfaSettings({ disabled = false }: { disabled?: boolean }) {
  const [factors, setFactors] = useState<Array<{ id: string; friendly_name?: string }>>([]);
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState<{ id: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [level, setLevel] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const client = disabled ? null : getSupabaseClient();

  async function refresh() {
    if (!client) return;
    const listed = await client.auth.mfa.listFactors();
    if (listed.error) throw listed.error;
    const verified = listed.data.totp;
    setFactors(verified);
    setSelected((previous) => verified.some((factor) => factor.id === previous) ? previous : verified[0]?.id ?? '');
    const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    setLevel(assurance.data.currentLevel ?? 'aal1');
  }

  useEffect(() => {
    if (!client) return;
    let active = true;
    void refresh().catch(() => { if (active) setMessage('Impossible de lire les facteurs. Réessayez.'); });
    return () => { active = false; };
    // The Supabase browser client is a singleton.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  async function run(action: () => Promise<void>) {
    if (!client || busy) return;
    setBusy(true);
    setMessage('');
    try { await action(); } catch { setMessage('Opération refusée. Vérifiez le code, votre connexion et réessayez.'); }
    finally { setCode(''); setBusy(false); }
  }

  return <section aria-label="Second facteur" className="panel-card">
    <h3>Second facteur de connexion</h3>
    <p>Associez votre application d’authentification personnelle. Conservez un accès de secours avant l’activation obligatoire par le propriétaire.</p>
    {!client ? <p>Disponible pour un compte connecté hors démonstration.</p> : <>
      <p>Session : {level === 'aal2' ? 'second facteur validé' : 'second facteur à valider'}.</p>
      {!pending && <button type="button" className="primary-button" disabled={busy} onClick={() => void run(async () => {
        const result = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Bertel ${new Date().toISOString()}` });
        if (result.error) throw result.error;
        setPending({ id: result.data.id, secret: result.data.totp.secret });
      })}>Associer une application</button>}
      {pending && <div>
        <p>Ajoutez un compte TOTP « Bertel » dans votre application avec cette clé. Elle ne sera plus affichée après validation.</p>
        <code aria-label="Clé secrète TOTP">{pending.secret}</code>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void run(async () => {
          const result = await client.auth.mfa.unenroll({ factorId: pending.id });
          if (result.error) throw result.error;
          setPending(null);
        })}>Annuler l’association</button>
      </div>}
      {!pending && factors.length > 0 && <label>Application
        <select value={selected} disabled={busy} onChange={(event) => setSelected(event.target.value)}>
          {factors.map((factor, index) => <option key={factor.id} value={factor.id}>{factor.friendly_name ?? `Application ${index + 1}`}</option>)}
        </select>
      </label>}
      {(pending || selected) && <form onSubmit={(event) => {
        event.preventDefault();
        if (!/^\d{6}$/.test(code)) return;
        void run(async () => {
          const result = await client.auth.mfa.challengeAndVerify({ factorId: pending?.id ?? selected, code });
          if (result.error) throw result.error;
          setPending(null);
          await refresh();
          setMessage('Second facteur validé. Vous pouvez réessayer votre action.');
        });
      }}>
        <label>Code à six chiffres <input value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required disabled={busy} /></label>
        <button type="submit" className="primary-button" disabled={busy || code.length !== 6}>Valider le second facteur</button>
      </form>}
      <p>Accès perdu : contactez le responsable de la plateforme pour une vérification d’identité et une récupération supervisée. Une réinitialisation de mot de passe ne remplace pas le second facteur.</p>
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
