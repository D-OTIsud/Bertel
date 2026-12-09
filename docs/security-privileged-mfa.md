# Second facteur des administrateurs

Cette livraison ne modifie aucun projet Supabase distant et n’enrôle personne.
Le TOTP se configure par l’utilisateur connecté dans **Paramètres > Profil** :
association par clé manuelle, puis challenge avec un code à six chiffres. Après
une nouvelle connexion AAL1, le même panneau permet de valider un facteur existant.
Le mode IA fermé (`BERTEL_AI_MODE` absent/fermé) n’intervient pas dans ce parcours :
`/settings?section=profile` demande uniquement une session connectée du compte
back-office, sans appel aux routes administratives ni au fournisseur IA. Le
compte privilégié existant peut donc enrôler TOTP avant toute ouverture IA et avant
l’enforcement global ; aucune action sur un compte existant n’a été effectuée.
La clé TOTP reste uniquement dans l’état React de ce panneau, sans journal,
stockage local ni export. Un changement de compte remonte le panneau.

## Déploiement en deux temps

1. Appliquer `20261209020100_privileged_mfa.sql` avant de livrer l’application.
   La ligne privée démarre avec `enforced=false, recovery_ready=false`.
   Les gardes administratives continuent d’appliquer identité, rôle et périmètre,
   mais permettent provisoirement AAL1 pour préserver le compte privilégié existant.
   Une migration absente/une panne RPC provoque un refus applicatif.
2. Chaque administrateur associe et valide son propre TOTP. Le titulaire du
   compte privilégié configure un second facteur sur un support indépendant,
   ou dispose d’un autre administrateur déjà autorisé et enrôlé personnellement.
   Cette procédure ne demande ni nouveau compte ni promotion en owner.
   Répéter une connexion AAL1 puis validation AAL2 avec le secours ; vérifier
   également que l’opérateur conserve l’accès de récupération Supabase.
3. Après la répétition de secours, l’opérateur DB atteste sa disponibilité :
   `UPDATE private.privileged_mfa_policy SET recovery_ready=true WHERE singleton;`.
   Cette table n’est accessible ni à `anon` ni à `authenticated` (RLS sans policy).
4. Si un owner existe, il peut appeler, depuis sa session utilisateur AAL2,
   `supabase.schema('api').rpc('activate_privileged_mfa')`.
   La fonction refuse les non-owners et AAL1. Dans une installation sans owner
   (modèle observé au préflight : un super_admin), l’opérateur DB déjà souverain
   exécute directement :
   `SELECT private.activate_privileged_mfa_by_operator();`.
   Cette fonction privée `SECURITY INVOKER` n’accorde aucune autorité nouvelle :
   aucun droit d’exécution n’est accordé à `anon`, `authenticated` ou
   `service_role`, ni à un autre rôle applicatif. Elle ne s’appelle pas depuis
   le client navigateur ou une route Next ; seule l’autorité DB propriétaire
   existante l’exécute dans son outil SQL sécurisé. Aucune promotion n’est faite.
   Les deux chemins refusent l’activation tant que le secours n’est pas attesté
   et tant que chacun des profils owner/super_admin et des administrateurs ORG
   actifs de rang >= 20 n’a pas un facteur **TOTP vérifié** dans Auth. Les comptes
   ordinaires ne sont pas inclus ; les facteurs non vérifiés ne suffisent pas.
   La présence d’au moins un compte privilégié est requise. L’état d’enforcement
   et l’attestation sont conservés ; l’instant, le rôle DB opérateur (ou l’UUID
   de l’owner) et le chemin de la
   première activation sont enregistrés sans être réécrits lors d’un nouvel appel.
   L’application ne propose aucune désactivation. L’activation est globale :
   tous les administrateurs doivent être informés et disposer d’un facteur avant elle.
5. Vérifier les refus AAL1 et succès AAL2 sur invitation, rôles élevés et
   modification d’identité/e-mail par les routes administratives. Répéter les
   accès directs aux RPC/rôles pour vérifier les triggers SQL.

Les opérations IA d’administration et `upsert_ai_provider` emploient toujours
`privileged_mfa_allowed(true)` : la phase provisoire ne permet jamais d’ouvrir
leur accès à une vraie clé. La création client service_role ne vaut pas
autorisation : les routes contrôlent d’abord le JWT utilisateur puis le RBAC et
la garde MFA, avant le premier usage privilégié. La RPC MFA lit le claim `aal`
du JWT vérifié par PostgREST, jamais un champ fourni dans le corps HTTP.

## Récupération supervisée

Essayer d’abord le second facteur indépendant ou l’autre owner AAL2. Si tous les
facteurs du compte sont perdus, le responsable vérifie l’identité hors bande et
ouvre une intervention tracée à un opérateur Supabase autorisé. L’opérateur
utilise la gestion des facteurs Auth du compte précisément vérifié (console ou
Auth Admin API), révoque ses sessions et accompagne un nouvel enrôlement par la
personne elle-même. Ne jamais transmettre de seed ni enregistrer un TOTP pour
autrui. Une récupération par e-mail/mot de passe seule ne supprime pas le MFA.

L’application n’expose aucun endpoint de retrait admin de facteur, ni code
universel, ni bypass de récupération par variable d’environnement. Une
désactivation exceptionnelle de l’enforcement exige une intervention DB
opérateur documentée ; elle ne désactive pas la garde IA stricte. Après
récupération, répéter le secours avant de rétablir l’enforcement.

## Périmètre et limites

`authorizeAdminRoute` garde les appels administratifs partagés (invitation v2,
suppression, profil/e-mail/rôle, notification thesaurus). Les contrôles owner,
rang et organisation propres aux routes restent appliqués. La défense SQL sur
les écritures de membership, rôle admin et rôle plateforme couvre aussi les RPC
utilisateur SECURITY DEFINER et écritures directes, sans dépendre de l’UI.
Les migrations/opérations service_role sans JWT utilisateur restent des accès
opérateur de confiance ; elles doivent rester hors de l’accès utilisateur.
Les écritures de membership identifiées sont `rpc_upsert_membership` (rang 20
minimum, anti-self), désactivation administrative et rattachement d’invitation ;
elles attribuent ou retirent des droits et demandent donc MFA après activation.
L’acceptation d’une invitation et le bootstrap d’un profil `tourism_agent` ne
modifient pas ces memberships ; aucun auto-join utilisateur n’est introduit.
La relation prestataire via adresse e-mail ne constitue pas un membership ORG.

Le changement de son propre e-mail peut être appelé directement via Supabase
Auth, hors des routes Next et des policies PostgREST. Aucune UI Bertel de
changement d’e-mail personnel n’a été identifiée dans cette livraison. Le code
[Supabase Auth user.go](https://github.com/supabase/auth/blob/master/internal/api/user.go)
refuse le changement email/mot de passe depuis AAL1 lorsqu’un facteur MFA est
enrôlé (`insufficient_aal`). Cette garantie dépend de la version Auth déployée,
et doit être vérifiée sur l’environnement de recette avec un compte fictif ;
la migration SQL applicative ne gouverne pas GoTrue. Avant enrôlement, la phase
transitoire conserve les règles Auth existantes. Vérifier également la
configuration de confirmation du changement d’e-mail, sans la modifier ici.
Le flag SQL global ne rend pas à lui seul un facteur obligatoire dans GoTrue :
si un utilisateur supprime tous ses facteurs par l’API Auth (ce qui exige AAL2
pour les facteurs vérifiés), la garantie Auth conditionnelle à l’enrôlement
cesse. Ses actions administratives Bertel restent refusées sans AAL2 après
activation. Imposer la même contrainte à tous les changements d’e-mail Auth,
même sans facteur, demanderait une politique Auth dédiée et une recette de
la version serveur ; cette livraison ne prétend pas installer cette politique.
Le catalogue DB global doit être régénéré après application réelle de la
migration ; aucune capture de catalogue distant n’est simulée ici.
