/** Détail technique replié dans « Session & rôle » : jamais l’URL brute du projet. */
export function SettingsDiagnosticPane({ env, demoMode, logoSourceLabel }: { env: { supabaseUrl?: string }; demoMode: boolean; logoSourceLabel: string }) {
  return (
    <div className="diag__body">
      <div className="diag__line"><span className="muted">Base de données</span><span className="mono">{env.supabaseUrl ? 'configurée' : 'non configurée'}</span></div>
      <div className="diag__line"><span className="muted">Mode démonstration</span><span className="mono">{demoMode ? 'oui' : 'non'}</span></div>
      <div className="diag__line"><span className="muted">Source du logo</span><span className="mono">{logoSourceLabel}</span></div>
    </div>
  );
}
