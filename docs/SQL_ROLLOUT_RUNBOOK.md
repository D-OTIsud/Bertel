# SQL Rollout Runbook (Bertel3.0)

## Règle générale : modifier la version courante, restaurer sur demande explicite

Cette règle s'applique à **toutes les fonctions et procédures SQL, dans tous les
schémas**, et à tous les transports de déploiement. Une version complète ancienne
ne doit être réinstallée que si l'utilisateur demande précisément cette
restauration. Une demande de correction, de mise à jour ou de déploiement ne vaut
pas autorisation de restaurer un ancien corps. Les recettes et comptes rendus
historiques plus bas ne dérogent pas à cette règle.

Les [mises à jour de bases existantes](#incremental-update-order) exigent la vérification du garde installé sur la cible. Les interfaces décrites ici documentent les sources du dépôt. Les vérifier avant toute utilisation. Les séquences, commandes et résultats historiques ne constituent pas une autorisation de déploiement.

Pour une correction normale, partir de la définition complète **actuellement
installée sur la cible**, relever ses attributs et permissions, puis y intégrer le
changement voulu. Une ancienne révision peut expliquer une différence ; elle ne
remplace pas la version courante. Si celle-ci évolue pendant le travail, rebaser
la correction sur cette nouvelle version et refaire la vérification. Préserver
les autres filtres, autorisations, contrats et optimisations, même s'ils ne vivent
pas dans le fichier historique consulté.

Le manifeste `ci_fresh_apply.sql` construit une **base vierge jetable**. Ses étapes
intermédiaires et les gros fichiers de bootstrap ne sont pas des mises à jour pour
une base existante. Il en va de même de chaque ancien fichier de migration : une
présence dans Git ne prouve ni son adéquation à la cible ni sa place en dernière
version d'une routine.

### Préparer puis appliquer un changement courant

1. Identifier la cible réelle et les signatures exactes concernées. Capturer
   `pg_get_functiondef`, propriétaire, ACL, chemin de recherche, mode de sécurité
   et autres attributs avant tout remplacement. Conserver cette préimage et les
   empreintes de version dans le dossier opérateur de la livraison, sans secrets.
   Comparer le catalogue avec Git, les migrations et le dernier état complet du
   manifeste ; une divergence doit être comprise avant de produire le SQL.
2. Préparer une nouvelle migration à partir de cette version courante. Pour un
   patch textuel, exiger des ancres uniques et vérifier le résultat complet. Pour
   un remplacement complet, relire la différence complète avec la préimage ; ne
   pas extraire un ancien corps pour en faire un paquet de déploiement.
3. Répéter sur une base isolée au catalogue compatible. Tester le comportement
   touché avec des témoins non vides et les rôles concernés, puis les consommateurs
   directs. Les tests de contrat doivent aussi passer **après la dernière étape**
   du manifeste : un test vert avant un remplacement ultérieur ne protège pas
   l'état final. Calculer les empreintes exactes de départ et de résultat avec
   l'outillage du garde de versions, pas avec un hash de fichier approché.
   Les inscrire comme **valeurs littérales du plan revu** à partir de la
   préimage capturée et du candidat répété. Il est interdit de calculer la
   précondition attendue en relisant la cible dans le script de déploiement :
   cela autoriserait automatiquement toute dérive au lieu de la détecter.
4. Relire le paquet final, sa préimage de retour et ses empreintes. Dans **une même
   transaction**, déclarer au garde la signature, la version de départ et la
   version cible attendues, puis exécuter le DDL revu. Une dérive de préimage ou
   une cible historique non déclarée doit arrêter la livraison. Reprendre la
   comparaison et le rebasage ; ne pas neutraliser le garde.
5. Après succès, vérifier la version et les attributs installés, les droits et le
   comportement réel concerné, puis le registre de migrations. Garder la preuve
   opérateur et mettre à jour les sources, le manifeste neuf et la documentation.
   Préparer une préimage de retour est permis ; son exécution reste une
   restauration ancienne et exige la demande explicite correspondante.

Un changement neuf construit sur la version courante reste une modification
normale, même si son raisonnement s'appuie sur Git. Un retour à un ancien corps
complet est une restauration : le plan doit alors identifier la demande, la
signature et l'empreinte historique exacte. Ne pas déclarer une correction
normale comme « rollback » pour passer outre une divergence.

### Empreintes et déclaration exactes du garde

La migration `20261210071932_routine_definition_guard.sql` installe le garde privé.
Le rôle opérateur autorisé obtient les empreintes avec
`routine_guard.current_fingerprint(p_identity text)`, qui renvoie `identity`,
`definition_sha256` et `body_sha256`. La définition est celle de
`pg_get_functiondef` calculée sous `search_path = pg_catalog` ; le corps est
`pg_proc.prosrc` pour les corps `AS`. Les routines SQL standard à corps analysé
(`prosqlbody`, `prosrc` vide) utilisent leur partie `BEGIN ATOMIC`/`RETURN` rendue ;
les agrégats utilisent un document résolu de `pg_aggregate` dont l'empreinte de
définition comprend identité et parallélisme. Les SHA-256 portent sur l'UTF-8 après suppression des CR.
Ne pas substituer le hash du fichier de migration, un MD5 ou une définition
rendue sous un autre chemin de recherche. **Le propriétaire et les ACL ne font
pas partie de ces empreintes** : les capturer et les contrôler séparément.

L'interface de déclaration est :

```sql
routine_guard.declare_change(
  p_identity text,
  p_expected_sha256 text,
  p_target_sha256 text,
  p_operation text DEFAULT 'replace',
  p_target_identity text DEFAULT NULL,
  p_rollback_request text DEFAULT NULL
)
```

Le plan courant emploie `replace`, avec l'identité exacte de la fonction et les
empreintes complètes de départ et de résultat. L'identité cible vaut celle de
départ si elle est omise ; une suppression déclarée utilise `drop` et une cible
nulle. Le contrôle final différé permet de vérifier le résultat d'un
`DROP`/recréation dans la même transaction. Les opérations précises, y compris les
changements de signature, doivent être déclarées dans le plan revu ; une erreur
`55000` impose de reprendre ce plan, jamais de désactiver le trigger.
Un plan validé est fermé : un DDL ultérieur sur la même routine dans cette
transaction est refusé. La déclaration rétablit le contrôle final différé même si
la session avait précédemment demandé `SET CONSTRAINTS ALL IMMEDIATE`.

Si le corps cible correspond à une ancienne version connue, la déclaration doit
être une restauration `rollback`, liée à l'identité et au hash exacts. Son
`p_rollback_request` doit référencer la **véritable demande spécifique de
l'utilisateur**. Un texte inventé pour satisfaire le champ ne constitue pas une
autorisation. Le garde vérifie des versions ; il ne lit pas les conversations et
ne peut pas établir cette autorisation à la place de l'opérateur.

Le dossier opérateur conserve la définition complète avant modification, ses
attributs et droits, les empreintes avant/après, le SQL revu et la preuve de
recette. Le fichier de retour doit être associé à **la version après changement
comme précondition**, et à la préimage comme cible ; il ne s'exécute pas librement
si une autre livraison est passée entre-temps. Aucun chemin ou secret propre à la
production ne doit être ajouté au dépôt.

Le registre conserve les versions observées après installation et l'histoire
expressément importée. Il ne peut pas reconnaître comme ancienne une définition
antérieure absente de ce registre. Amorcer l'histoire des sources Git pertinentes
et des préimages opérateur permet de réduire cette limite ; cet import doit
conserver provenance et hash, sans installer ces anciennes définitions. La règle
de demande explicite reste valable même si un ancien corps n'est pas encore connu
du garde.

Les schémas applicatifs explicitement inscrits sont couverts dès l'installation.
Les nouveaux schémas appartenant à `postgres`, hors schémas plateforme et
extensions, sont enrôlés automatiquement. Les pouvoirs de maintenance privilégiés
de la plateforme et les écritures directes du catalogue restent hors garantie :
le garde ne doit pas être présenté comme une protection contre un administrateur
qui décide de le retirer.

### Installation fraîche et recettes historiques de CI

Le manifeste ordinaire termine par
`Base de donnée DLL et API/install_routine_definition_guard.sql` : installation
du garde, import des empreintes historiques, tests du garde, puis vérification du
contrat Exploreur avec le garde actif. La migration ultérieure
`explorer_zero_attached_photos` et `tests/test_explorer_zero_photos.sql` suivent
cette vérification chronologique : le filtre « Photos » signifie alors zéro
photo réellement attachée. Une installation fraîche réussie possède
les trois event triggers activés, un registre de routines et les empreintes
historiques ; elle ne se termine pas dans un mode de contournement.

Le workflow `sql-fresh-apply` possède aussi des fixtures historiques qui rejouent
ou remplacent des routines après le manifeste. Sur **sa pile vierge jetable dont
la propriété a déjà été vérifiée**, il fournit
`ci_defer_routine_guard_install=true` à psql : cela diffère la **première
installation** du garde jusqu'après ces fixtures. Il exécute ensuite le même
fichier de finalisation comme dernière étape SQL de la base vierge principale.
La répétition IA qui suit utilise une autre base jetable dans la même pile. Ce
paramètre n'est ni un réglage PostgreSQL ni un droit de déploiement : aucun
trigger existant n'est désactivé ou supprimé. Le manifeste refuse dès son entrée
une base où `routine_guard` existe déjà, y compris si ce paramètre est fourni.
Ne pas utiliser ce séquencement de CI pour une base existante.

### Même contrat avec MCP, psql et les scripts

Le garde est dans PostgreSQL ; choisir un autre client ne dispense pas de
déclaration. Avec MCP `execute_sql` ou `apply_migration`, envoyer le paquet revu et
sa déclaration dans la même transaction, sans les séparer en appels qui pourraient
utiliser des sessions différentes. Un plafond de taille ne justifie pas de couper
une transaction ni de sauter un contrôle : utiliser un transport adapté au fichier
complet. La réussite de l'appel ne remplace pas le postcontrôle du catalogue et du
registre de migrations.

Pour un déploiement autorisé avec psql, utiliser `-X -v ON_ERROR_STOP=1 -f <migration-courante.sql>` et une cible explicitement configurée. Réserver les manifestes avec inclusions au parcours sur base vierge jetable. Le lanceur `tools/sql/apply.cjs` accepte seulement un fichier `.sql` pour une exécution réelle et retire les méta-commandes psql. Il refuse les options. L'exclure des répétitions et de toute livraison de routine. Suivre la [procédure de répétition isolée](#rehearsal).
Une transaction annulée ne prouve aucune livraison. Sur une instance jetable autorisée, vérifier les contrôles différés par `SET CONSTRAINTS ALL IMMEDIATE` avant le `ROLLBACK` de recette.

L'accès technique d'un outil MCP ou d'un script ne constitue ni une demande de
restauration ni un droit applicatif supplémentaire. Utiliser uniquement le rôle
opérateur autorisé à déclarer le changement dans le schéma privé ; ne pas exposer
ces helpers comme des RPC ni en accorder l'usage aux rôles clients pour faciliter
une livraison. Le garde s'applique aux chemins d'exécution couverts par PostgreSQL
indépendamment du transport ; il ne remplace ni les autorisations de l'opérateur,
ni la règle qui interdit de le désactiver avec des privilèges administratifs.

`tools/sql/extract_functions.cjs` est désormais **un outil de comparaison**. Pour
toutes les fonctions et toutes les sources, il produit un document JSON
`bertel.sql-function-reference.v1` avec `deploymentAllowed: false`, provenance,
empreintes des extraits et texte historique sous forme de chaînes. Il ne propose
aucun mode SQL exécutable. Exemple de consultation :

```powershell
node tools/sql/extract_functions.cjs "Base de donnée DLL et API/api_views_functions.sql" api.list_object_markers > function-reference.json
```

Cet artefact permet d'inspecter l'histoire ; ni son hash d'extrait ni le hash du
fichier source n'est l'empreinte de version du garde. La voie de déploiement reste
la migration construite à partir de la cible actuelle, y compris lorsqu'une
restauration ancienne a été expressément demandée.

## Sécurité administrative et IA : ordre de livraison

Ce lot se prépare IA fermée. Les identifiants ci-dessous sont les versions exactes
des fichiers du dépôt ; leur présence ne prouve pas une application sur une cible.
Sur base existante, contrôler le registre et les versions installées selon la
[procédure de mise à jour](#incremental-update-order). Préparer les seuls écarts
revus avant l’image compatible. L’ordre du manifeste neuf est explicite et ne se
déduit pas des seules dates des fichiers.

1. `20261209194228_privileged_mfa.sql`
2. `20261209090200_ai_provider_boundary.sql`
3. `20261209184326_advisor_function_contract_hardening.sql`
4. `20261209190000_global_ai_budget.sql`

Une application fournisseur interrompue sans enregistrement confirmé reste à
reprendre et à vérifier ; le budget attend cette confirmation. Ne pas attribuer de
nouvelle version effective à ces deux fichiers préparés par anticipation, ni
rejouer le manifeste d’installation fraîche sur une base existante.

Si le garde est déjà installé avant ces deux migrations IA, appliquer dans cet
ordre la mise à niveau `20261210082700_routine_guard_release_provenance.sql`,
la qualification `20261210082800_ai_source_provenance.sql`, puis la migration
`20261210082900_guarded_ai_closed_prerequisites.sql`. Ce parcours valide les
deux migrations IA manquantes et conserve les versions MFA et advisor déjà
installées. Enregistrer les deux versions antérieures dans le registre des
migrations seulement après avoir attesté leur résultat effectif avec la
migration gardée. Les empreintes importées restent enregistrées. Une source
inédite exige la signature et les empreintes exactes du passage validé. Tout
corps observé dans l’historique conserve sa protection de restauration.
Sur l’installation fraîche, les migrations d’origine précèdent le garde et
leurs versions sont déjà observées.

Avant la fenêtre, relever en contexte opérateur les versions, corps/attributs et
droits effectifs, la politique MFA, les compteurs et les références Vault, sans
afficher les secrets ni publier d’inventaire propre à une cible. Vérifier la
compatibilité avec la cible réelle et l’image précédente.

Une installation sans fournisseur configuré et sans clé fournisseur réelle peut
être livrée et rester IA fermée. Cet état n’exige pas de répétition de restauration
physique pour autoriser la livraison fermée. Ne pas créer une première clé réelle
pour faire passer un contrôle. Avant de confier une première clé fournisseur réelle,
exiger une sauvegarde cohérente, l’accès aux matériaux nécessaires à sa restauration,
et une répétition réussie de la récupération et des droits dans une cible isolée.
L’absence de cette preuve bloque cette prise en charge de clé et l’ouverture payante.

Le [témoin de restauration Vault](../tools/security/VAULT_RESTORE.md) utilise la vraie
extension avec un secret synthétique : sauvegarde logique des lignes chiffrées et de
leur liaison fournisseur, suppression confirmée, restauration et contrôle des droits
sur la même instance et la même clé racine. Il ne qualifie ni une restauration
physique Supabase, ni la récupération de la clé racine, ni son transfert vers un autre
projet. Conserver les preuves opérateur et les définitions de retour hors du dépôt
public.

Livrer l’image avec `BERTEL_AI_MODE=closed` explicite, sans clé fournisseur dans
l’environnement. Une variable absente ferme le nouveau code, mais ne prouve pas la
fermeture d’une ancienne image qui l’ignore. En postcontrôle, vérifier registre et
signatures, ACL effectives et héritées, chemins de recherche, RLS/triggers et
conservation des états MFA et budget. Sans fournisseur, vérifier que les contrôles
n’en créent aucun et n’ajoutent aucune clé réelle. Avec des secrets préexistants,
vérifier réellement leur préservation et leurs droits sans exporter leur contenu ;
distinguer conservation du secret et liaison fournisseur, volontairement non reprise
automatiquement pour les anciennes clés. Aucun test payant ni ouverture implicite
ne fait partie de ce postcontrôle.

L’enrôlement personnel TOTP reste accessible IA fermée. Organiser si nécessaire une
formation sur l’authentificateur, le secours, les invitations et les refus MFA.
Activer l’enforcement après préparation de tous les comptes privilégiés et secours
attesté ; ouvrir l’IA séparément après validation des destinations, coûts bornés et
alertes. Les détails restent dans [MFA](security-privileged-mfa.md),
[frontière fournisseur](security/ai-provider-boundary.md) et
[budget global](AI_GLOBAL_BUDGET.md).

En repli, fermer d’abord le trafic et les accès privilégiés concernés, désactiver
l’IA/configuration active par le circuit opérateur autorisé puis vérifier l’absence
effective d’appel fournisseur avant de démarrer une ancienne image. Ne pas propager
les paramètres financiers ou destinations approuvées aux images qui ignorent ces
gardes. Après enforcement, **une image qui ignore MFA ne peut plus servir de repli
en service**, même si l’IA y est fermée : conserver une image compatible ou maintenir
le service concerné fermé. La restauration de données réelles conserve les exigences
de preuve et de contrôle ci-dessus ; préserver secrets, audit et comptabilité sans
remettre à zéro les compteurs ni désactiver MFA pour contourner ces prérequis.

## Création avec commune et code postal obligatoires — 2026-11-27

Le parcours validé est implémenté dans `CreateObjectDialog` : Code postal et Commune sont obligatoires sous le nom, avant la catégorie. Le code postal propose une commune unique ; un code partagé exige un choix explicite. Les options proviennent du référentiel publié et assignable, croisé avec `ref_commune_postcode`, sans référentiel postal dupliqué dans l'interface. Les erreurs apparaissent après interaction ou soumission, près du champ, avec focus sur la première erreur. Un chargement échoué peut être relancé sans perdre la saisie.

La migration [20261127061143_create_object_required_location.sql](../supabase/migrations/20261127061143_create_object_required_location.sql) et l'interface doivent être livrées ensemble. **Cette nouvelle migration est testée localement et n'a pas été appliquée en production dans cette étape** : bloquer l'ancien RPC avant de livrer l'écran compatible interromprait la création actuellement déployée. Le premier correctif INSEE reste installé en production, comme documenté ci-dessous.

Le RPC `api.rpc_create_object(p_object_type,p_name,p_region_code,p_city,p_postcode)` possède cinq arguments requis. Il conserve les contrôles actuels d'authentification et d'autorisation, exige une commune et un code postal reconnu de cinq chiffres, puis crée la fiche et sa localisation principale dans une seule transaction. Le client ne fournit pas le code INSEE : la base le calcule. Une erreur d'adresse ou d'affectation gouvernée annule aussi fiche, liens et historique. L'ancienne signature à trois arguments garde sa région facultative, mais refuse les appels sans localisation après les contrôles de droits. Les arguments nommés des deux signatures sont distincts pour PostgREST.

Quatre contraintes différées protègent aussi les écritures directes : nouvelle fiche non-ORG, retypage vers un type non-ORG et retrait, déplacement ou désélection de l'adresse principale. L'objet doit posséder une localisation principale avec INSEE à la validation de la transaction. Import complet, remplacement atomique d'adresse et suppression en cascade restent possibles. Le helper privé est `SECURITY DEFINER`, borné à l'ID concerné, avec chemin de recherche fixe et exécution client révoquée pour rendre cette seule décision d'intégrité indépendante de la visibilité RLS au COMMIT. Son verrou `FOR NO KEY UPDATE` évite le conflit avec le `KEY SHARE` des FK d'adresses ; le deadlock de la variante `FOR UPDATE` a été reproduit puis corrigé en deux connexions concurrentes.

Les ORG institutionnelles conservent leur parcours séparé ; les quatre objets historiques sans localisation ne sont ni rétro-validés ni artificiellement localisés. Le test de bac à sable est déplacé après ce nouvel overlay dans le manifeste frais. Les fixtures qui COMMIT disposent d'adresses principales explicites.

Recette PostgreSQL 17.10 dans la copie isolée `bertel_create_location_test_20261127` : migration rejouable, nouveaux tests `test_create_object_required_location.sql` et `test_object_main_location_required.sql`, anciens tests de publication initiale, d'isolation du bac à sable, d'INSEE et de droits après COMMIT réussis. La concurrence retypage/remplacement d'adresse passe et aucun objet ou utilisateur témoin ne subsiste. Les 42 tests client ciblés couvrent champs requis, code postal partagé, échec du référentiel, reprise, annulation, communes gouvernées et appel RPC unique. Les deux tests navigateur vérifient le parcours au clavier, l'auto-proposition, le choix pour un code partagé, l'annulation et l'affichage sur ordinateur et mobile ; le texte du sélecteur et l'accès aux boutons du footer sont contrôlés géométriquement. Le mode démonstration vérifie la demande de navigation vers le nouvel éditeur, sans prétendre persister une fiche fictive dans le backend.

Limite de la recette élargie : l'essai supplémentaire du contrat public d'album s'arrête avant comparaison car la copie locale ne possède que 11 des 13 lecteurs attendus. Le même compte de 11 est confirmé sur la base témoin INSEE non migrée ; aucune définition de ces lecteurs n'est changée ici. Cet essai n'est pas déclaré réussi et ne remplace pas une exécution complète de la CI sur base fraîche.

Livrer la migration puis l'écran compatible dans la même fenêtre de déploiement, une fois le paquet applicatif prêt. Le retour arrière exige de retirer les quatre nouvelles contraintes et le helper privé et de rétablir le RPC précédent avec l'interface correspondante. Conserver les codes INSEE et les adresses déjà correctement enregistrés.

## Codes INSEE automatiques des localisations — 2026-11-27

La migration [20261127054746_location_insee.sql](../supabase/migrations/20261127054746_location_insee.sql) est installée dans Bertelv3 sous la version `20261127054746`. Elle se place après les migrations du thésaurus et du cycle de vie ; le manifeste frais et le [test transactionnel](<../Base de donnée DLL et API/tests/test_location_insee.sql>) la reprennent en fin d'installation. La correspondance officielle de l'[API géographique](https://geo.api.gouv.fr/departements/974/communes?fields=nom,code,codesPostaux&format=json), vérifiée le 27 novembre, fournit 37 couples code postal/code INSEE pour les 24 communes de La Réunion. Aucun appel réseau n'est nécessaire lors d'une sauvegarde.

Le trigger `a_set_location_insee` calcule le code avant toute insertion ou modification de commune, code postal ou code INSEE dans `public.object_location`. Il couvre donc la localisation principale, les lieux secondaires et la promotion des imports depuis le staging. La résolution tolère accents, ponctuation, articles et abréviations St/Ste ; une localité peut être résolue par son code postal unique. Deux indications reconnues mais contradictoires provoquent une erreur `23514`. Un code postal partagé exige une commune ou un code INSEE appartenant aux candidats ; aucun premier résultat arbitraire n'est retenu. Lors d'un changement d'adresse, l'ancien code est recalculé, y compris si le client le renvoie tel quel. Un code INSEE connu fourni seul reste accepté. Une adresse entièrement indéterminée est refusée.

La colonne `object_location.code_insee` est `NOT NULL`, avec FK validée vers `ref_commune` et index. Les helpers internes restent `SECURITY INVOKER`, avec droits explicites pour les auteurs ; le référentiel postal est en lecture seule pour les clients, sous RLS. Le trigger `thesaurus_assignment_guard` protège aussi cette nouvelle affectation de commune et conserve les affectations historiques inchangées. Le remplissage initial passe par les protections et l'audit existants, sans les désactiver ni réécrire l'historique.

Vérification de production à `2026-11-27 05:48:10 UTC` : 1 189 localisations, zéro code INSEE manquant, inconnu ou incohérent avec les indications résolues. Les deux localisations manquantes au Tampon ont reçu `97422`. Les empreintes des trois fonctions sont identiques à celles testées sur PostgreSQL 17.10 dans `bertel_location_insee_test_20261127`, copie isolée de la base locale de recette du cycle de vie. Les tests couvrent aussi les codes postaux partagés, une véritable écriture `authenticated`, la non-assignabilité gouvernée et la conservation historique. Les avis de sécurité n'ajoutent aucun constat sur les objets créés.

La suite locale élargie de 24 tests donne 18 réussites, cinq échecs reproduits sur la base témoin non migrée (`global_search`, `object_realm_seed_replay`, `remplissage_filter`, `surface_base_front_fix`, `tourinsoft_reunion_export_v1`) et une expiration de `test_test_org_seed` à 120 secondes, également reproduite sans migration INSEE. Ce n'est donc pas une attestation de réussite de toute la CI. Les quatre fixtures de listes/emails/lecture qui employaient une commune fictive ou uniquement des coordonnées portent désormais un code INSEE connu explicite, sans modification de leurs filtres ni assertions ; leurs tests passent. Aucun objet, utilisateur ou couple postal synthétique ne reste après les transactions annulées.

**Limite de cette première étape déployée :** cette contrainte protège les lignes de localisation, pas l'existence d'une localisation sur chaque fiche. Les quatre fiches déjà sans localisation principale (deux ORG réelles, une ORG de test et une fiche FMA de test) restent à renseigner ; aucune commune n'a été inventée. L'écran actuellement déployé accepte encore type et nom seuls. L'ajout des champs obligatoires a depuis été validé et implémenté avec une création atomique et des contraintes différées ; cette seconde étape, décrite ci-dessus, reste à livrer avec l'interface compatible. Le staging brut conserve ses valeurs originales et sa validation intervient à la promotion.

Retour arrière technique : retirer `a_set_location_insee`, la nouvelle affectation `thesaurus_assignment_guard` sur `object_location`, la FK `object_location_code_insee_fkey` et le `NOT NULL`, puis les trois helpers et le référentiel postal si aucun consommateur ne les utilise. Conserver les codes correctement remplis et l'audit. Ne pas rejouer le manifeste frais sur une base existante.

## Recherche par nom partiel et statuts des suggestions — 2026-11-27

Les migrations `20261127031632_explorer_partial_name_search.sql` et `20261127031641_search_objects_by_name_status_filter.sql` corrigent deux chemins de recherche distincts. La première ajoute la concordance littérale du nom dès deux caractères, même si le dernier mot est incomplet, au filtre de résultats, à sa sonde de repli et à son classement. Elle modifie uniquement cinq fragments reconnus du corps installé de `api.get_filtered_object_ids`, conserve les clauses récentes cuisine/thésaurus/prestataire/droits/realm et refuse une dérive des fragments ou attributs attendus. Les classements historiques connus, avec ou sans bonus de nom, sont reconnus ; le score nominal reste prioritaire sur les concordances de contenu.

La seconde ajoute `api.search_objects_by_name(text, integer, public.object_status[])` sans valeur par défaut pour éviter une ambiguïté PostgREST. Les statuts sont appliqués avant la limite de suggestions. `NULL` ou un tableau vide inclut tous les statuts accessibles ; un lecteur reste limité aux publiés, et les fiches non publiées d'un éditeur restent dans son périmètre étendu et son environnement réel/test. L'entrée historique à deux arguments garde son défaut de limite et délègue à cette lecture sans filtre de statut. Aucun objet métier, index ni règle RLS n'est modifié.

Appliquer ces migrations avant de déployer le client qui transmet `p_status`, puis vérifier la présence de la surcharge dans le cache PostgREST. Conserver la définition précédente des deux fonctions avant application pour un éventuel retour arrière ; la nouvelle surcharge peut rester installée pendant un retour applicatif, car les anciens clients utilisent toujours l'entrée historique. Ne pas réinstaller les anciens fichiers complets de moteur pour annuler le patch : ils ne contiennent pas toutes les évolutions actuellement installées.

Les tests transactionnels `test_explorer_partial_name_search.sql` et `test_search_objects_by_name_status_filter.sql` couvrent fragments courts et multi-mots, accents/casse, espaces répétés, métacaractères littéraux, classement, limites, sélection des statuts, clients historiques et séparation des rôles/périmètres/environnements. Le manifeste frais les exécute après les deux migrations. Les deux migrations ont été installées et vérifiées dans Bertelv3 le 27 novembre 2026, sous les versions indiquées ci-dessus. Les preuves locales et de production sont consignées dans le [complément ciblé du catalogue de recherche](../db-graph-out/NAME_SEARCH.md) ; cette section ne remplace pas une extraction complète du catalogue.

## Sélections partenaires — 2026-11-09

Migration additive [20261109055511_partner_selection_objects.sql](../supabase/migrations/20261109055511_partner_selection_objects.sql), après les trois migrations du thésaurus. Elle ajoute `api.list_partner_selection_objects_with_vocabulary` pour le registre serveur de sélections et conserve la signature du lecteur historique. Exécution limitée à `service_role`, avec définition, partenaire, représentation et communes liés au curseur. Les branches sont réunies et dédupliquées avant pagination, sans plafond des listes personnelles. Seules les fiches publiées réelles sortent. Le filtre INSEE porte sur la localisation principale canonique et le repli ITI peut exclure les fiches qui déclarent déjà une pratique.

Le [test transactionnel](<../Base de donnée DLL et API/tests/test_partner_selection_objects.sql>) couvre une union de 203 fiches, les doublons, deux pages, les exclusions brouillon/bac à sable, les communes, les pratiques explicites et leur repli taxonomique, le sérialiseur complet, les pivots et les droits. Il est inclus dans le manifeste frais. Sur une cible existante, appliquer uniquement la migration additive et exécuter le test dans sa transaction annulée. Ne pas rejouer les anciennes définitions de moteur.

Recette locale du 9 novembre 2026 sur PostgreSQL 17.10, dans la base dédiée `bertel_partner_selection_test_20261109`, copiée de la répétition locale du déploiement thésaurus. La migration est rejouable et le test final passe sous `service_role`, avec `view=full`, pivot JSON-LD, pagination sur deux pages et cinq itinéraires qui distinguent pratique déclarée et repli taxonomique. Après `ROLLBACK`, aucun objet témoin ne subsiste. Cette recette ne constitue pas un déploiement de production ni un rejeu du manifeste frais complet.

La fonction SQL a ensuite été installée dans Bertelv3 le 9 novembre 2026 à 05:55 UTC, sous la version d'historique `20261109055511`. Son empreinte normalisée `md5(prosrc)` est `b39369e86bff568b267e832da825dfe9`, identique au fichier livré. L'empreinte du lecteur historique reste `ddcb1112ad9cdb9b7fcba9bfd4a881e6`. Les droits refusent `anon` et `authenticated`, et autorisent `service_role`. Une recette en lecture seule sous ce rôle a parcouru les 35 fiches de Terroir en quatre pages `full`, sans doublon ni champ éditeur. Les 15 définitions ont été évaluées, y compris les sélections vides. Les 107 tests TypeScript ciblés, le contrôle des types et la construction Next ont réussi. La route HTTP reste à publier par le déploiement applicatif ; aucune recette HTTP authentifiée de production n'est revendiquée.

Dans cette première étape, le registre est versionné dans le code applicatif. Le lecteur recalcule l'appartenance à chaque page et ne promet pas d'instantané entre plusieurs appels. La migration de lecture ne crée aucune table, interface, vue matérialisée ou tâche planifiée. Un retour applicatif peut conserver cette signature additive installée ; les routes historiques restent disponibles.

### Gestion par organisation et cuisines — SQL installé le 9 novembre 2026

Le lot suivant raccorde la maquette validée à **Paramètres → Sélections partenaires**. Les administrateurs gèrent l'organisation courante dont ils sont effectivement administrateurs ; les super-administrateurs peuvent choisir une organisation. La table privée `internal.partner_selection` a RLS activée et aucun accès direct `anon` ou `authenticated`. Les RPC de gestion contrôlent l'identité et l'autorité courante, verrouillent la sélection à l'édition et exigent la révision attendue. Les auteurs suivent la convention `auth.users` avec `ON DELETE SET NULL`. La suspension conserve l'identifiant.

L'upgrade ciblé [20261109080851_partner_selection_registry.sql](../supabase/migrations/20261109080851_partner_selection_registry.sql) crée ce registre et importe exactement les définitions `1001..1015` pour l'ORG OTI du Sud vérifiée (`ORGRUN000000000B`, type ORG, hors corpus de test). Sur une base fraîche sans cette ORG, il n'invente pas de propriétaire. Il s'agit d'une migration transactionnelle à appliquer une seule fois par l'historique ; un rejeu SQL direct n'est pas une procédure de mise à niveau. Le loader HTTP lit uniquement les définitions actives : absence/suspension → 404 ; panne → 503, sans repli vers le registre initial. Les appels sans `selection_id` gardent leur chemin précédent.

Les critères sont des branches en OU, dédupliquées avant pagination, auxquelles les critères communs sont appliqués. L'état de formulaire est versionné pour la réédition ; la définition enregistrée reste l'autorité exécutée. Un aller-retour non représentable verrouille l'édition des critères et conserve le payload, plutôt que de l'élargir. Les replis `only_without_practices` et le périmètre INSEE initial sont conservés. Changer les communes dans l'éditeur remplace explicitement ce périmètre initial. L'aperçu valide le brouillon avec le JWT de l'appelant avant d'utiliser le même lecteur public sous le rôle serveur, avec les exclusions publié/hors test imposées en base.

Le filtre `cuisine_types_any` est ajouté par [20261109080813_restaurant_cuisine_filter.sql](../supabase/migrations/20261109080813_restaurant_cuisine_filter.sql), avec la source fraîche [restaurant_cuisine_filter.sql](<../Base de donnée DLL et API/restaurant_cuisine_filter.sql>). Il utilise `object_cuisine_type`, indépendamment des menus, et uniquement les restaurants. Les codes actifs se combinent en OU, les autres critères en ET. Une liste vide n'ajoute pas de contrainte ; une valeur malformée ou inconnue est refusée. Le moteur partagé conserve sa signature, son propriétaire, ses droits et ses gardes de lecture. Le patch accepte uniquement les prédécesseurs normalisés `c4c23634e4b4e6f6608814a90710b829` et `9096646958ca9b9d31dd026dfb1d090c`, avec ancres uniques et postconditions. Le chemin vivant est utilisé pour ce critère ; aucune MV n'est modifiée.

Pour la recette et l'application ciblée, installer le lecteur de sélection déjà livré, puis le filtre cuisine, puis le registre. Le manifeste frais exécute dans cet ordre leurs tests transactionnels. Les fixtures et permissions de recette sont locales et annulées ; ne pas exécuter le manifeste frais sur la production. Le préflight de production du 9 novembre à 07:19 UTC retrouve le prédécesseur cuisine `c4c23634e4b4e6f6608814a90710b829`, les lecteurs historique `ddcb1112ad9cdb9b7fcba9bfd4a881e6` et sélection `b39369e86bff568b267e832da825dfe9` inchangés.

Les deux upgrades ont été appliqués par le transport MCP sous leurs vraies versions d'historique `20261109080813` puis `20261109080851` ; les fichiers et le manifeste portent ces versions. Le postflight confirme le moteur `d4905c8d789de044d82fe65dba4633c1`, le helper cuisine `690a1fa64f9ec225f9b10188598d055b` et les deux lecteurs inchangés. Les quinze lignes `1001..1015` appartiennent à l'OTI, sont actives en révision 1, avec RLS activée, aucun SELECT direct client et le lecteur actif réservé au rôle serveur. Une transaction de lecture sous `service_role` a relu 1006 en format complet : total 35 et deux fiches sur la première page, avec curseur. Une sélection inconnue rend NULL ; la cuisine créole déclarée donne un restaurant publié. L'interface et la nouvelle route HTTP ne sont pas encore attestées à cette étape SQL.

Sur le code applicatif `38cc534a2051128fc97bcc650afd091c1fa203f9`, les cinq gates GitHub sont verts : frontend (Jest, build et E2E Chromium), SQL fresh-apply, Storybook Security, Publication safety et DB reference privacy. Les tests locaux du registre utilisent le vrai sérialiseur Explorer et les rôles réels ; les fixtures inactives utilisent le rôle de publication prévu, avec permissions et données annulées. Les avis de base après installation retrouvent les six RPC DEFINER intentionnellement accordées aux utilisateurs authentifiés et gardées par identité/ORG, la table privée RLS sans policy client et deux FK d'auteurs non indexées sur ce petit registre. Aucun chemin mutable supplémentaire ni accès anonyme n'est apparu.

La livraison applicative suit le [Compose préconstruit existant](releases/2026-11-06-prebuilt-compose.md) : CI sur le SHA final, archive candidate de ce SHA, réception/import/smoke de l'image exacte, puis bascule manuelle et contrôles HTTP. Le contrôle Coolify du 9 novembre confirme `Manual deployments only`, `/bertel-tourism-ui/docker-compose.prebuilt.yml` et le pin existant `2a7902ed3aa878d2e09841a3b6a9b85146f59de9`, sans tâche récente en attente. Aucun changement de secrets, de service ni de stratégie de déploiement n'est requis par ce lot. Le postflight doit relever le SHA réellement servi et la recette authentifiée ; une CI verte ne vaut pas déploiement.

## Thésaurus gouverné — 2026-11-06 (production activée)

Le dossier de recette est [l'audit d'implémentation](audits/2026-11-06-thesaurus-implementation.md), associé à la [PR 95](https://github.com/D-OTIsud/Bertel/pull/95). Les neuf migrations nécessaires ont été appliquées en production (historique 182 → 191), puis l'application livrée à 18:00:06 UTC. Le bootstrap explicite a produit R1 (15 concepts HLO), R2 (26 concepts cumulés), puis R3 à 18:20:33 UTC : **66 domaines gouvernés/publics et 1 319 concepts**. Les trois tâches d'outbox sont terminées. Les 35 contrôles HTTP réels passent, avec catalogue historique inchangé et clé de recette révoquée. Les étapes suivantes documentent cette opération. Pour une autre cible, suivre la [procédure de mise à jour](#incremental-update-order) avec des témoins synthétiques en environnement isolé.

1. Lors de la répétition isolée, capturer la réponse de `/api/public/catalog`, ses domaines autorisés et une empreinte de `api.list_reference_bundle()` pour la langue/date témoin. Sauvegarder la cible avec son schéma privé `thesaurus`, ses sources `public.ref_*`, affectations, révisions, publications, instantanés, pointeur de génération et outbox. Conserver les rôles/propriétaires/ACL nécessaires à la restauration, les versions de migrations et la configuration applicative. Répéter la restauration dans une base isolée avant activation, puis vérifier nombres de publications, empreintes des exports historiques et affectations. Une sauvegarde des seules tables `public` est insuffisante.
2. Faire passer le manifeste frais et les tests sur la source SQL exacte de release. Sur une cible existante, rapprocher les signatures/privilèges des fonctions remplacées et son historique Supabase. Le portail livré exige aussi les six prérequis d'autorisation et de documents ci-dessous : examiner les écarts et dépendances de ces six prérequis, puis ceux des trois migrations du thésaurus. Seul un changement revu sur le prédécesseur actuel est admissible. Ne pas déduire cet ordre du seul tri des timestamps. Le manifeste [ci_fresh_apply.sql](<../Base de donnée DLL et API/ci_fresh_apply.sql>) ordonne l'installation vierge ; ne jamais le rejouer sur une cible existante. La migration seule n'active aucune publication.

   | Ordre | Migration |
   |---|---|
   | 1 | `20261106083901_object_realm_derived_write_guard.sql` |
   | 2 | `20261106092254_object_initial_publication_guard.sql` |
   | 3 | `20261106100603_object_current_authorization.sql` |
   | 4 | `20261106101044_sandbox_external_effects_policy.sql` |
   | 5 | `20261106105258_private_object_document_access.sql` |
   | 6 | `20261106115711_object_canonical_write_source_hardening.sql` |
   | 7 | [20261106112948_thesaurus_publication.sql](../supabase/migrations/20261106112948_thesaurus_publication.sql) |
   | 8 | [20261106113509_thesaurus_consumers.sql](../supabase/migrations/20261106113509_thesaurus_consumers.sql) |
   | 9 | [20261106160017_thesaurus_prepared_publication.sql](../supabase/migrations/20261106160017_thesaurus_prepared_publication.sql) |

   Le connecteur Supabase attribue son propre timestamp à `apply_migration`. Après succès prouvé, utiliser la commande officielle `supabase migration repair --status applied VERSION_CANONIQUE`, puis `--status reverted VERSION_CONNECTEUR` pour aligner l'historique sans réexécuter le SQL. Vérifier les versions/noms avant et après ; une erreur de télémétrie après réparation ne justifie pas un second passage aveugle. Les neuf versions canoniques sont présentes en production. Les migrations de documents définissent les lecteurs et protections ; aucun transfert des fichiers Storage n'est revendiqué.
3. Déployer les consommateurs et l'interface compatibles avant de gouverner un domaine. Dans **Réglages → Référentiels → Thésaurus → Configuration**, avec une session de superuser plateforme existante, définir **avant la première publication** `base_uri = https://bertel.otisud.re/api/public/thesaurus/concepts/`, `license = Licence Ouverte / Etalab 2.0`, `attribution = OTI du Sud`. L'URI devient immuable après publication. Cette licence concerne les données du vocabulaire Bertel ; elle ne remplace ni MIT pour le logiciel, ni les licences des sources externes. Il est recommandé de définir au runtime un secret aléatoire dédié `THESAURUS_CURSOR_SECRET`, conservé entre les déploiements : le repli compatible utilise la clé serveur Supabase, dont la rotation invalide alors les curseurs de pagination en cours. Ne jamais publier ces secrets dans le dépôt ou les journaux.
4. Depuis Configuration, sélectionner **explicitement** les domaines du pilote hébergement retenus après inventaire des consommateurs, examiner le compte de concepts et confirmer le bootstrap. Aucune activation globale implicite. Refaire les lectures historiques et les comparer au relevé avant migration, à langue/date identiques : le bootstrap sans modification éditoriale doit préserver le contenu et le périmètre du catalogue.
5. Avec une clé partenaire existante autorisée, vérifier `/api/public/thesaurus` et une publication numérotée : URI, licence/attribution, génération, détail d'un concept actif et d'un concept historique, pagination épinglée à cette publication et export JSON/JSON-LD. Un vocabulaire interne doit être refusé. Refaire une requête avec ETag après admission : clé révoquée refusée, quota dépassé `429`. Tester renommage d'ancêtre, conservation d'une ancienne affectation et aperçu du nombre de fiches à resynchroniser sur la copie/pilote, puis seulement ouvrir les nouvelles routes au périmètre validé.
6. Surveiller l'outbox dans Publications. Le drain authentifié `POST /api/admin/thesaurus/notify-drain`, réservé au superuser plateforme, prend un bail puis livre la notification de génération et termine la tâche atomiquement. Reprendre une tâche échouée par **Reprendre**, puis relancer le drain ; une tâche déjà livrée ne produit pas de second effet. Un bail abandonné est récupérable après dix minutes. Ne pas marquer manuellement une éviction réussie sans livraison. Le signal `pg_notify` est éphémère : `completed` ne prouve pas sa réception par un abonné absent. Le polling de génération et les lectures atomiques protègent les consommateurs même si le drain doit être rejoué.

**Incident.** Suspendre les publications et placer l'administration en lecture seule au niveau du déploiement ; conserver les gardes SQL. Désactiver temporairement les nouvelles routes à l'entrée HTTP si nécessaire, sans modifier le contrat historique `/catalog` ni présenter cette mesure comme un bouton déjà implémenté. Corriger un contenu publié par une **nouvelle publication validée**, sans réécrire/supprimer l'historique ni reculer arbitrairement son pointeur. Une reprise technique s'effectue d'abord sur la copie restaurée : comparer instantanés/empreintes, ACL et affectations, puis appliquer la procédure de restauration approuvée de la cible et reprendre l'outbox. Ne pas restaurer uniquement une ancienne source en laissant une génération ou des représentations plus récentes.

**Préservation des sources du thésaurus.** Après installation du thésaurus, `schema_unified.sql`, `api_views_functions.sql` et les anciennes migrations de filtres peuvent remplacer les quatre gardes de triggers de `object` ou la lecture des équivalences. Suivre la [procédure de mise à jour](#incremental-update-order) et vérifier les tests de publication, préparation et consommateurs avant remise en service. Sur une installation vierge jetable, utiliser le manifeste complet ordonné. Vérifier les clauses `WHEN` des quatre triggers, le contrat `thesaurus.assert_preparation_contract()`, les droits du rôle de publication et les index uniques des deux vues matérialisées requises avant toute activation ou généralisation aux adaptateurs autonomes.

**Publication préparée et conflits.** La publication exige `READ COMMITTED`. Elle prend d'abord le verrou transactionnel exclusif de sources `(741126,2)` et calcule les neuf caches sans verrouiller les fiches. Les mutations des propriétaires sont journalisées avec le XID de transaction principal ; les tags polymorphes et les transferts de propriétaire sont inclus. Le verrou exclusif d'écriture `(741126,1)` est acquis ensuite par essais bornés, sans mise en file d'un verrou exclusif qui bloquerait de nouveaux éditeurs. Sous ce verrou, l'autorité de l'opérateur, le contrat SQL, les propriétaires actuels et le journal sont vérifiés à nouveau. Un conflit `PT409` annule toute la publication et préserve les brouillons ; recharger l'aperçu et reprendre avec une nouvelle clé d'idempotence. Aucune publication partielle ni tâche asynchrone de reconstruction n'est engagée. Les écritures de sources dans une transaction qui détient déjà le verrou d'éditeur refusent immédiatement une inversion de verrous. `TRUNCATE` est refusé après activation ; avant activation, le rejeu des seeds est protégé par les mêmes verrous. La désactivation privilégiée de triggers ou `session_replication_role=replica` relève uniquement de la maintenance exceptionnelle fermée décrite ci-dessous.

**Entretien du journal.** Avec `pg_cron` installé, la troisième migration programme `bertel-thesaurus-journal-prune` toutes les quinze minutes : `SELECT thesaurus.prune_mutation_journal(10000)`. Cette fonction privée prend S2 partagé par essai immédiat, renvoie zéro si une publication détient X2, et supprime au maximum le nombre demandé de lignes déjà visibles dans son snapshot. Elle reste compatible avec les écritures de sources, ne prend jamais K1 et ne supprime pas les transactions encore en cours. Vérifier le job actif et ses exécutions sur la cible ; l'absence de `pg_cron` locale exige un worker de maintenance exécutant cette même commande. La publication purge également les lignes visibles de son snapshot avant de demander K1. Les écritures d'historique `object_version` et ses vraies partitions restent clôturées mais ne créent pas de faux signal de modification des entrées de cache. Ce choix est lié au contrat SQL qui refuse une nouvelle dépendance de projection non revue.

**Réconciliation après maintenance exceptionnelle.** Les instantanés incrémentaux supposent que les sources gouvernées restent protégées par leurs triggers. Si une maintenance autorisée a suspendu ces gardes, conserver la fermeture des lectures publiques et des écritures pendant la reprise. Restaurer et contrôler toutes les gardes avant de rouvrir le service ; synchroniser les identités natives depuis l'administration avec un opérateur plateforme autorisé, puis comparer le rendu complet à la publication courante avec cette lecture privilégiée :

```sql
WITH expected AS MATERIALIZED (
  SELECT * FROM thesaurus.publication_documents()
), actual AS (
  SELECT concept_id, domain, is_public, document
  FROM thesaurus.release_concept
  WHERE release_id = api.thesaurus_generation()
)
SELECT COALESCE(e.concept_id, a.concept_id) AS concept_id,
       a.document AS published_document, e.document AS canonical_document
FROM expected e FULL JOIN actual a USING (concept_id)
WHERE e.concept_id IS NULL OR a.concept_id IS NULL
   OR (e.domain, e.is_public, e.document)
      IS DISTINCT FROM (a.domain, a.is_public, a.document);
```

Tout écart impose une réconciliation avant réouverture. Pour **chaque concept différent**, y compris les anciens et nouveaux parents ou voisins, préparer une révision à partir de son document canonique courant, la valider et publier l'ensemble après aperçu ; ne jamais écraser une révision locale existante. Cette publication reconstruit les représentations affectées et conserve l'historique. Rejouer ensuite la comparaison complète, les contrôles de projections et les tests SQL : aucun écart résiduel n'est accepté. Il n'existe pas de drapeau public `force_full` ni de bouton de réparation automatique. Une URI modifiée, une source publiée supprimée ou une rupture de FK exige une réparation/restauration de l'identité avant cette procédure ; ne pas recréer arbitrairement un identifiant publié. La reprise d'une maintenance importante se répète d'abord sur la copie restaurée, avec son temps d'exécution mesuré.

La sauvegarde complète réelle avant installation (77 092 642 octets) a été restaurée sur une base isolée : 1 187 fiches, 911 affectations taxonomiques et 182 migrations concordent. Les adaptations d'extensions managées sous Windows et les tentatives ultérieures de rafraîchissement échouées sont détaillées dans l'audit ; les archives partielles ne sont pas des sauvegardes valides. La copie a ensuite reçu les six prérequis et les trois migrations, avec contrôle des invariants avant application sur la cible. Conserver cette archive et ses métadonnées privées hors Git. Le graphe DB a été régénéré depuis le catalogue réel après installation et publication R3 ; l'extraction documentaire ne conserve que `ref_document.access_scope = 'public'`.

## Audit remediation — regional export read grants (2026-09-06)

Apply `supabase/migrations/20260905200731_tourinsoft_service_read_grants.sql` after I4f and before its regional assertions. The fresh manifest includes it at that exact position; existing installations may apply it after their I4f migration. It grants only SELECT on 19 explicitly listed source relations to `service_role`, which the INVOKER serializer requires. These missing privileges were measured after a complete isolated Auth/Storage bootstrap, across all 49 direct relations. The migration verifies the serializer stays INVOKER and cannot be executed by anon/authenticated. No data is rewritten. To reverse, restore those tables' previously captured service-role SELECT privileges; do not revoke pre-existing grants blindly.

## Scope

This runbook covers two paths:
- **Fresh install** — build a new database from scratch. Follow the *complete ordered manifest* below; it is the authoritative apply order.
- **Incremental update** — push SQL changes to an already-deployed database (perf/policy/function refresh). Follow *Incremental Update Order* further down.

Top-level SQL file inventory (in `Base de donnée DLL et API/`):
- **Fresh-install core:** `schema_unified.sql`; `migration_sustainability_v5.sql`, `migration_room_type_ref.sql`, `migration_tag_link_position.sql`; `api_views_functions.sql`; `rls_policies.sql`; `object_workspace_safe_write_rpcs.sql`; `object_workspace_gap_rpcs.sql`; `ui_whitelabel_branding.sql`; `media_bucket.sql`; `seeds_data.sql`.
- **Post-seed / post-import fixups:** `migration_legal_siret_canonical.sql`, `migration_object_location_address1_dedupe.sql`.
- **Maintenance and benchmarks:** `maintenance.sql`, `test_performance.sql`.
- **Upgrade-only legacy patch:** `branding_admin_profile_role_patch.sql` for databases that ran an older branding migration; not part of a fresh install. Its helper stays aligned with the canonical guard; the standalone branding authorization upgrade is `supabase/migrations/20261106075113_branding_admin_authorization.sql` (step 9a), aligned with its applied production history version.
- **Local / pilot-only inserts:** `lot1_pilot_inserts.sql` is marked `LOCAL ONLY`; use only for the Lot 1 pilot data path after prerequisites are applied.

## Pre-Deployment Checklist

1. Confirm backup/restore path is valid for the target Supabase project.
2. Confirm migration window and rollback owner.
3. Confirm expected API compatibility (no signature or JSON shape breaks).
4. Confirm required extensions are enabled (`postgis`, `pgcrypto`, `uuid-ossp`, `pg_trgm`, `btree_gist`, `unaccent`, `pg_cron` if used).

## Fresh Database — Complete Ordered Manifest (authoritative)

**Blank disposable database only.** Check [the existing-target workflow](#incremental-update-order) for every upgrade. Historical ordering notes and any earlier advice for existing databases in this manifest apply only to the initial bootstrap.
A fresh database MUST be built in this exact order; each step depends on the previous. Verified 2026-06-02 against live PROD (every object below exists there) — see `bertel-tourism-ui/claude_brief/lot1_mapping_decisions.md` §24 (P0.1). Skipping the migrations/RPCs/bucket (as the old order did) leaves a fresh DB that **cannot save tags or room-types and errors on the V5 sustainability seeds**.

0. **Extensions:** `uuid-ossp`, `postgis`, `unaccent` (schema `extensions`), `pg_trgm`, `btree_gist`, `pgcrypto`; `pg_cron` optional.
1. `schema_unified.sql`
2. `migration_sustainability_v5.sql` — DDL; **prerequisite for the V5 sections of `seeds_data.sql`** (creates `ref_sustainability_action_group` + equivalence tables/views). **R3 (audit 2026-06-30):** its 2 coverage views (`v_object_classification_coverage`, `v_object_classification_or_equivalent_scheme`) carry `WITH (security_invoker = true)` — a fresh apply gets it from this file. For an **already-deployed** DB, also run `migration_coverage_views_security_invoker.sql` (the 2 `ALTER VIEW … SET (security_invoker=true)`; idempotent) — without it those views run SECURITY DEFINER and leak `draft` object ids to `anon`. The fresh-apply gate does NOT catch this (confidentiality, not correctness).
3. `migration_room_type_ref.sql` — DDL; adds `object_room_type.room_type_id`.
4. `migration_tag_link_position.sql` — DDL; adds `tag_link.position` (required at runtime by `api.save_object_workspace_tags`).
4b. `migration_iti_duration_elevation.sql` — DDL; greenfield ITI retype `object_iti.duration_hours` → `duration_min INTEGER` + adds `elevation_loss INTEGER`. **Before** `api_views_functions.sql` (its `get_object_resource` / `get_filtered_object_ids` / `get_itinerary_track_geojson` reference `duration_min`). Idempotent (`schema_unified.sql` already ships the new shape, so this is a no-op on a fresh DB). ⚠️ BREAKING for live — apply in lockstep with the frontend build that reads `duration_min`/`elevation_loss`.
4c. `migration_open_status_timezone_perf.sql` — **`refresh_open_status` perf fix (§37)**: rewrites `api.get_local_now_for_timezone` to validate the timezone via a cheap `AT TIME ZONE` try/catch (catches `22023`, falls back to `Indian/Reunion`) instead of `EXISTS (SELECT 1 FROM pg_timezone_names …)`, which enumerated ~1200 zones (~253 ms) on every call. That function is `CROSS JOIN LATERAL`'d once per published object by the every-15-min `api.refresh_open_status()` cron, so the scan was **92.4% of all DB exec time** (`pg_stat_statements`); measured live **21.9 s → 56 ms** with the open-state byte-identical (`mismatches = 0` vs a direct inline computation). Behaviour preserved (valid→that zone; empty/blank/NULL→`Indian/Reunion`; invalid→fallback). Folded into `schema_unified.sql` ⇒ idempotent no-op on a fresh build. No PostgREST reload (signature unchanged; internal callers only).
4d. `migration_open_status_tristate.sql` — **Explorer open/closed pill → TRI-STATE (§133)**: `CREATE OR REPLACE api.refresh_open_status` wraps its open verdict in a `CASE` so `object.cached_is_open_now` becomes genuinely tri-state — **`NULL` when the object has no `opening_period`** (no opening data ⇒ the Explorer renders NO pill), `TRUE` when open (incl. the §93 "open day without hours" arm), `FALSE` when it has hours but is currently closed. Fixes 277/362 published objects that had **no** opening data yet showed "Fermé" (a bare boolean `FALSE` was indistinguishable from "currently closed"), and the pill was gated to HEB/RES only. The column is already `BOOLEAN NULLABLE` ⇒ no schema change; every `open_now` exposure (`get_object_cards_batch`, `list_object_markers`) reads `cached_is_open_now` directly ⇒ they inherit the tri-state; the "Ouvert maintenant" filter (`= TRUE`) already excludes `NULL`. Frontend renders the pill iff `open_now !== null`, for **all** types (the HEB/RES `showOpenStatus` gate removed). **After application: `SELECT api.refresh_open_status();`** to flip existing no-data rows `FALSE → NULL` (else the next 15-min cron tick does it; MV refresh not required — card data reads base `object`, and the filter's `= TRUE` excludes `NULL`/`FALSE` identically). Folded into `schema_unified.sql` ⇒ idempotent no-op on a fresh build. No PostgREST reload (signature unchanged; internal cron caller only). Live-applied 2026-07-01 (verified: 277 NULL / 62 FALSE / 23 TRUE). Covered by `tests/test_open_status_tristate.sql`. Frontend (`ResultCardView` tri-state pill + `explorer-card-display` gate removal) hors manifest. Decision log §133.
5. `api_views_functions.sql`
6. `rls_policies.sql` — defines `api.is_object_owner` (needed by step 7).
7. `object_workspace_safe_write_rpcs.sql` — creates schema `internal` + the write gate `internal.workspace_assert_can_write_object`.
8. `object_workspace_gap_rpcs.sql` — depends on step 7 and on the columns from steps 2 & 4.
8b. `migration_permission_write_paths.sql` — **SP-1 canonical-write authorization**: additive `api.user_can_write_object_canonical` substituted into the workspace gate + 23 write policies, plus the `object.status` guard trigger. After the workspace RPCs (depends on `rls_policies.sql` helpers + the gate); before branding.
8c. `migration_permission_write_paths_b.sql` — **SP-1b**: additive companion `canonical_write_*` policies completing canonical coverage for ~25 more editor-write tables (incl. `object_taxonomy`/`object_classification`, which had no write policy at all). After 8b.
8d. `migration_rls_read_gate_p03.sql` — **P0.3 RLS read gate**: replaces the `USING(true)` SELECT policy on 40 object-child tables with `api.can_read_object(...)` (= parent object `published` OR `api.can_read_extended`), closing the anon draft-read leak; adds 2 missing FK indexes (`object_price_period.price_id`, `object_place_description.place_id`). After 8c (only needs `api.can_read_extended` from `rls_policies.sql`).
8e. `migration_sp4_list_org_members.sql` — **SP-4 — roster read RPC `api.rpc_list_org_members`** (member identities for the Team admin page): `SECURITY DEFINER` function bridging `auth.users.email` (not client-readable) to an ORG admin's team view; gated to platform superuser or an active admin of the requested ORG. After 8d (needs `api.is_platform_superuser` from `rls_policies.sql`). **§202 (2026-07-29):** returns `last_seen_at` = `GREATEST(last_sign_in_at, max(auth.sessions.updated_at))` — the file now `DROP`s the function before `CREATE` (adding a RETURNS TABLE column changes the return type) and re-issues its `REVOKE`/`GRANT`; still idempotent, same manifest position.
8f. `migration_object_status_lifecycle.sql` — **Object status state-machine RPC `api.rpc_set_object_status`** (publish / unpublish / archive / restore) + `api.rpc_publish_object` rewritten as a thin wrapper over it. Gated by `api.user_can_publish_object`; the transition is re-checked by `trg_guard_object_status_change`. After 8b (needs `api.user_can_publish_object` from `rls_policies.sql` + the status guard trigger from `migration_permission_write_paths.sql`).
8g. `migration_object_act_rls.sql` — **object_act RLS security fix**: `object_act` (the ACT type-extension) shipped with RLS off + 0 policies while anon/authenticated held full table grants, so it was directly readable/writable via PostgREST, bypassing the publication gate. Enables RLS + `read_object_act` (`api.can_read_object`) + `canonical_write_object_act` (`api.user_can_write_object_canonical`), and re-asserts anon/authenticated EXECUTE on the write predicate (P0.3 gotcha). After 8d (needs `api.can_read_object`).
8h. `migration_rls_ref_and_bak_cleanup.sql` — housekeeping from the 2026-06-04 audit: enables RLS (pub-read / admin-write) on 3 `ref_*` tables that shipped RLS-off (`ref_classification_equivalent_action`, `ref_classification_equivalent_group`, `ref_sustainability_action_group`) and drops 5 leftover `*_bak_20260519_082607z` backup tables (no-op on a fresh DB). After step 6 (needs `api.is_platform_superuser`) and step 2 (the 3 ref tables).
8i. `migration_explorer_rls_setbased.sql` — **Explorer `statement_timeout` fix**: replaces the per-row `api.can_read_extended(id)` in the `object` SELECT policy `extended_objects_org_actor` with a hashed-set membership test (`id IN (SELECT api.current_user_extended_object_ids())`), so the read predicate is hoisted to a single InitPlan instead of being evaluated once per draft row (the editor Explorer requests `['published','draft']`, bypasses the published-only MV, and scans the full `object` table). Adds the SECURITY DEFINER set fn (`anon`/`authenticated`/`service_role` EXECUTE; the object policy — role `public` — references it) and re-points `api.can_read_extended` to delegate to it. Visibility unchanged (byte-equivalent to the 4 paths; live equivalence-verified). After 8d (needs `api.can_read_extended`). Folded into `rls_policies.sql` ⇒ idempotent no-op on a fresh build.
8j. `migration_cards_batch_authorize_definer.sql` — **Explorer cards-batch perf fix (§36)**: the residual after 8i. `api.get_object_cards_batch` was `SECURITY INVOKER`, so its child-table reads ran under the caller's RLS — and those tables' SELECT is the per-row OR of three `SECURITY DEFINER` predicates (read policy + the two `FOR ALL` write policies that also apply to SELECT), with `is_object_owner` short-circuiting first for the editor (a platform superuser), so a set-based read-policy rewrite would not help. This makes cards_batch `SECURITY DEFINER` and **authorize-once**: it filters `p_ids` to the caller's readable set (`published ∪ api.current_user_extended_object_ids()` = the `object` table's own SELECT visibility, via the new `api.current_user_readable_object_ids()` set fn — one InitPlan) and reads child data RLS-free for only those ids. Self-authorization is mandatory because the function is PUBLIC-executable. Measured live: 1290 ms → 74 ms (cards_batch); the editor list RPC `list_object_resources_filtered_page` 1.37 s → 168 ms. Visible set byte-identical per persona (live equivalence-verified: editor hash unchanged; anon = published only). Also re-applies the `object_description.visibility` field-level gate the DEFINER body bypasses. Advisors flag it under `0028/0029_*_security_definer_function_executable` — **intentional** (a public read RPC that self-authorizes, like the existing `can_read_*` family). After 8i (needs `api.current_user_extended_object_ids`). NOT folded into `api_views_functions.sql` (step 5 cannot forward-reference the step-8i helper); that file keeps the `SECURITY INVOKER` baseline, overridden here. **§38 (2026-06-04):** the `distinct_ids` authorize-once gate gained a PUBLISHED-ONLY FAST-PATH — split into `EXISTS(published) OR id IN (extended)` so the per-user extended-scope scan is skipped entirely for all-published pages (read-only / public card-deck + map); set-equivalent ⇒ the §36 no-leak guarantee is unchanged (re-verified per persona).
8k. `migration_rls_initplan_sweep.sql` — **RLS auth-initplan sweep (§39)**: wraps the raw `auth.role()`/`auth.uid()` calls as `(select auth.x())` in 18 object-family RLS policies (object + object_external_id / object_membership / object_origin / object_place_description / object_private_description / object_relation / object_review / object_room_type[+_amenity,+_media] / object_sustainability_action[+_label]) so the planner hoists them to a single InitPlan instead of re-evaluating per scanned row (Supabase `auth_rls_initplan` lint; these `FOR ALL` write policies also gate SELECT and the tables grow with object count). Semantics-identical — a scalar subquery returns the same value; live-verified byte-equivalent modulo the wrap, with owner/stranger UPDATE gating intact. `ALTER POLICY` ⇒ runs after `rls_policies.sql` (step 6) + the SP write-auth fns; NOT folded into `rls_policies.sql` (its bare-auth `CREATE POLICY` is overridden here, per the 8j precedent). Deferred (documented, low value): object_version audit partitions, media_tag, and the ~120 ref_*/RBAC/audit tiny-table policies (bounded rows, admin-only, off the hot path).
8l. `migration_ref_commune.sql` — **§41 (T1b zones)**: seeds `ref_commune` (the 24 communes of La Réunion, INSEE 97401–97424) with the standard `ref_*` pub-read / admin-write RLS pair, and adds the FK `object_zone.insee_commune → ref_commune.insee_code` (greenfield-safe — `object_zone` was empty on live 2026-06-05). Backs the §16 "communes desservies" multi-select. After step 6 (needs `api.is_platform_superuser`) and step 1 (`object_zone`). Idempotent; listed in the manifest (not folded into `schema_unified.sql`).
8m. `migration_facet_applicability.sql` — **§46 type→facet applicability registry**: creates `ref_facet_registry` + `ref_facet_applicability` (single machine-readable source of truth for which object_type may carry which type-specific facet table), attaches `trg_assert_facet_applicable` to the 13 enrolled tables (object_iti family ×7, object_fma ×2, object_act, object_room_type, object_meeting_room, object_menu), guards `object.object_type` changes (`trg_guard_object_type_change`), adds the ops report `api.facet_applicability_violations()`, and side-fixes `rpc_create_object`'s hardcoded (pre-ACT) valid-type message. The editor consumes the same registry (module gating); legacy violating rows are reported, never auto-deleted. After step 6 (needs `api.is_platform_superuser`) and step 1 (facet tables). Idempotent; listed in the manifest (not folded into `schema_unified.sql`).
8n. `migration_object_fma_write_policy.sql` — **§47 object_fma write-policy gap fix**: `object_fma` shipped with RLS enabled but ONLY SELECT policies (`pub_fma_published`/`ext_fma_org_actor`), so the editor's direct PostgREST upsert was denied for every non-service role (mirror of the `object_act` gap fixed by 8g). Adds the per-command canonical write triple (`canonical_ins/upd/del_object_fma`, predicate `api.user_can_write_object_canonical(object_id)`) — per-command (§47) so write predicates never apply to SELECT (no P0.3 EXECUTE grant needed). After 8b (`api.user_can_write_object_canonical`) and 8m. Idempotent.
8o. `migration_write_policy_percommand.sql` — **§47 write-path convergence**: collapses the 4 overlapping `FOR ALL` write-policy families (`owner_*` SP-1, `workspace_*`, `canonical_write_*` SP-1b, legacy admin) into ONE per-command triple per table (`canonical_ins/upd/del_<table>`; admin-only tables use `admin_ins/upd/del_<table>`; predicate `api.user_can_write_object_canonical` + documented carve-outs: §20 description, membership/tag_link admin arms, media/location object-XOR-place dual path, +CREATEDBY legacy legs on the room-type trio and media_tag) across 57 object-child tables. Per-command policies no longer apply to SELECT ⇒ ends the P0.3 write-predicate-pollutes-read gotcha class and unblocks set-based read gates (8p). Also closes the SP-1b holes (`opening_time_period`/`_weekday` had only `is_object_owner` workspace policies — permission-based canonical writers failed mid-RPC). Effective permissions unchanged (canonical ⊇ owner; admin arms preserved); live before/after persona-probe + snapshot verified (93 FOR ALL → 0, 174 per-command). After 8b/8c/8g/8n. Idempotent; NOT folded (supersedes policy blocks across 5 source files — see header). ⚠ See the Incremental Update caveat below.
8p. `migration_child_read_gate_setbased.sql` — **§47/§38 set-based child read gates**: rewrites the 25 FLAT child read policies (`read_<t> USING api.can_read_object(<col>)` — the 24 from 8d + `read_object_act` from 8g) to the §38 split form `EXISTS(published) OR <col> IN (SELECT api.current_user_extended_object_ids())`. Set-equivalent to `can_read_object` (= published OR extended) but hoists the per-user extended scope to one InitPlan instead of a per-row `SECURITY DEFINER` scalar over the full child scan (§35). EXPLAIN-verified on live: the per-row `can_read_object` filter becomes two hashed SubPlans (published index set + extended set), no per-row function call; anon byte-equivalent (published-only, no leak). Scope is flat-keyed policies only — NOT `object_iti` (separate pub/ext pair) nor the nested-EXISTS policies (menu items, opening sub-tree, media_tag, place_description, tag_link, location), logged as deferred remainder. After 8d/8g + 8o (write policies out of SELECT). Idempotent.
8q. `migration_object_act_asc_applicability.sql` — **§48 object_act↔ASC**: adds ('object_act','ASC') to `ref_facet_applicability`. The §46 baseline (ACT-only) had orphaned the activity editor — ASC rendered the UI but could not save; ACT could save but had no UI. Paired with the frontend ACT→ASC archetype remap. After 8m. Idempotent; covered by `test_facet_applicability.sql`.
8r. `migration_actor_links_editor.sql` — **§48 actor-link write path**: converges `actor_object_role` writes to the §47 per-command canonical triple (`canonical_ins/upd/del_actor_object_role`, predicate `api.user_can_write_object_canonical`) and retires the legacy admin `FOR ALL` (canonical subsumes admin/superuser via `is_object_owner` — see 8o's predicate note); rewrites the read policy `ext_actor_object_role_read` in the §38/§39 form (set-based extended scope, `(select auth.x())` wraps, actor-self arm preserved — NO published-read arm added, the "read under-exposure" item stays deferred); gives `api.save_object_relations` a real `actors` branch (delete-all + re-insert of `actor_object_role`; role by id or `ref_actor_role.code`; visibility mirror of the table CHECK; ≤1 primary per role via `uq_actor_object_role_primary`; `actor_channel`/`actor_consent` stay OUT of the contract — same body folded into `object_workspace_safe_write_rpcs.sql`, fresh == live); and adds the gated picker `api.search_actors(p_query)` (`SECURITY DEFINER`, gated on `COALESCE(api.current_user_can_edit_objects(), FALSE)` — le `COALESCE` est **obligatoire**, la sonde étant à trois valeurs, sinon la garde est fail-OPEN (§204, corrigé par §213) — so read-only members cannot enumerate actor PII, with LIKE-wildcard escaping; the picker offers the FULL actor directory to any editor **by design** (§95, arbitrage PO : le rattachement d'un prestataire en dépend — la mention « scoped to the caller-readable actor set (ext_actor_read mirror) » qui figurait ici était périmée depuis §95 et a été retirée par §213). **Garde e-mail par acteur (§213)** : la colonne `email` est rendue `NULL` sauf si l'appelant est superuser plateforme (`app_user_profile.role IN ('owner','super_admin')`, la lecture même que `api.can_read_actor_contacts` — jamais `api.is_platform_superuser()`, dont un bras dirait TRUE à une clé de service) OU si l'acteur est rattaché à au moins une fiche de `api.current_user_crm_object_ids()` ; la LIGNE, elle, n'est jamais retirée — sans quoi le rattachement casserait. Quatrième formulation du périmètre « qui voit les coordonnées d'un acteur » : voir le `COMMENT` de `api.can_read_actor_contacts`. The advisor's DEFINER flag is expected, §36 precedent). After steps 6/7 + 8b — **et désormais après 8z** (`migration_crm_module.sql`), qui crée `api.current_user_crm_object_ids()` : sur une base fraîche le `CREATE` réussirait quand même (résolution plpgsql différée, cf. caveat de rejeu n°2), mais le sélecteur lèverait `42883` au premier appel. Idempotent; covered by `test_actor_links_editor.sql`. ⚠ See the Incremental Update caveat below.
8s. `migration_contact_channel_read_gate.sql` — **§49 contact_channel read gate**: `contact_channel` predated the 8p sweep and kept its pre-§38 SELECT pair — `pub_contacts_public USING (is_public IS TRUE)` (no publication gate ⇒ anon could direct-PostgREST read the PUBLIC contact rows of draft/hidden/archived objects) + per-row `ext_contacts_org_actor` (`api.can_read_extended`). Replaces both with the single §38 split form `read_contact_channel`: `(EXISTS(published parent) AND is_public IS TRUE) OR object_id IN (SELECT api.current_user_extended_object_ids())` — the public arm keeps the field-level `is_public` gate, the extended arm folds `ext_contacts_org_actor` in set-based (semantics-preserving: `can_read_extended` delegates to the same set fn; one InitPlan per §35, EXPLAIN-verified live). Consumers unaffected: the detail/drawer RPCs are `SECURITY DEFINER` and re-apply `is_public`/`published` internally; the two INVOKER deep-data fns join through `object` whose RLS already hides non-published rows from anon; the editor §03 loader reads under the extended arm. Folded into `rls_policies.sql` (8i precedent) ⇒ idempotent no-op on a fresh build and NO incremental caveat (re-applying `rls_policies.sql` recreates the new form, not the leaky pair). After step 6 (`api.current_user_extended_object_ids`) + 8o. Idempotent; covered by `test_contact_channel_read_gate.sql`.
8t. `migration_media_description_read_gate.sql` — **§51 media + object_description read gates** (the §49 deferred siblings): both tables kept pre-§38 SELECT pairs whose public arm is a bare FIELD-LEVEL flag — `pub_media_published USING (is_published IS TRUE)` and `pub_descriptions_public USING (visibility='public')` — with **no parent-publication gate**, so anon direct PostgREST could read the flagged rows of draft/hidden/archived objects (same class as 8s). Replaces each pair with one §38 split-form policy (`read_media` / `read_object_description`): published arm keeps the field-level gate, extended arm folds the per-row `ext_*_org_actor` (`api.can_read_extended`) in set-based (one InitPlan, §35). `media` is object-XOR-place keyed (`chk_media_target_present`), so BOTH its arms carry a place leg probed through `object_place` (rides 8p's `read_object_place`); the old ext arm was NULL-dead on place rows, so this also FIXES an under-exposure — org members now read their own unpublished place-keyed media (the §16 sub-place media loader). `media.visibility` is deliberately NOT folded into the gate (unchanged semantics; deferred — see decision log §51). Consumers verified: DEFINER RPCs bypass+re-gate; `get_media_for_web` (INVOKER, no parent check) stops leaking draft media through RLS; the other INVOKER readers join through `object`. After step 6 (`api.current_user_extended_object_ids`) + 8o + 8p. Folded into `rls_policies.sql` (8i/8s precedent) ⇒ idempotent no-op on fresh, NO incremental caveat. Covered by `test_media_description_read_gate.sql`.
8u. `migration_object_type_spu.sql` — **§53 new object type SPU « Service public »**: standalone public-service POIs (toilettes publiques, point d'eau potable, borne de recharge) get their own type — PSV stays « Prestataire de services » (the 18 live transport/rental providers deliberately retyped ORG→PSV on 2026-05-14; the contrary `PSV = Service public` legend in `docs/index.html` §1.7 was a stale 2025-10-04 doc error, fixed in the same pass). Adds the enum value (DO/ADD VALUE IF NOT EXISTS — **two transactions on live**: a value added to an enum cannot be USED in the same transaction; psql autocommit applies the single file safely) + `taxonomy_spu` registry row (position 85) + technical root + 3 assignable sub-categories (`public_toilets`/`drinking_water`/`electric_charging` — codes deliberately mirror the `ref_amenity` codes: an amenity describes equipment OF an object, an SPU object IS the facility). NO `ref_facet_applicability` rows (generic modules only, same class as PCU/PNA/VIL) and no capacity rows; `rpc_create_object` validates types dynamically (§46) and `api.generate_object_id` is generic — no function change. Frontend paired in the same pass: `ObjectType` union, `TYPE_LABEL`/`TYPE_ARCHETYPES` (SRV archetype), drawer labels, explorer SRV family, dashboard filter. After step 1 (enum) + the `ref_code_domain_registry`/`ref_code` DDL; live-applied as MCP migrations `object_type_spu_enum` + `object_type_spu_taxonomy`. Idempotent; covered by `test_object_type_spu.sql`.
8v. `migration_room_type_read_gate.sql` — **§55 object_room_type trio read gates + 8o link-write repair**: the trio kept the ORIGINAL `rls_policies.sql` SELECT policies — public arm = the row's OWN `is_published` flag (which **defaults TRUE**) with **no parent-publication gate** (anon could direct-PostgREST read room types, incl. `base_price`, of draft/hidden/archived objects — same class as 8s/8t), and the two link tables had NO extended arm at all (org members could not read links of their own `is_published=FALSE` rooms — the §05 editor loader reads them directly). Replaces each with ONE §38 split-form policy (`read_object_room_type[_amenity|_media]`); the link tables follow through the parent room (anon arm: `EXISTS(rt is_published + parent published)`; ext arm: `room_type_id IN (rooms of the extended set)` — the rt probes also ride `read_object_room_type` itself, RLS applies inside policy subqueries). **ALSO repairs a deny-all write bug found in this pass**: 8o §§43–44 wrote the link-table predicates with an UNQUALIFIED `room_type_id` inside `EXISTS (SELECT 1 FROM object_room_type rt …)`; `object_room_type` already had its own `room_type_id` column (step 3, `migration_room_type_ref.sql`), so the reference bound to the INNER table (`rt.id = rt.room_type_id` — never true) ⇒ INSERT/UPDATE/DELETE on `object_room_type_amenity`/`_media` denied for every PostgREST role (latent only because the trio had 0 rows; the §05 room saver would have hard-failed on first authoring). Re-created with the SAME §47 semantics (canonical OR +CREATEDBY), outer column qualified; **8o's source is fixed in place too**, so the incremental-caveat "re-run 8o" no longer re-breaks them. Consumers: `get_object_room_types` (INVOKER) stops leaking draft rooms; `get_object_resource` authorizes-once + field-gates its (§54-pending-deploy) `room_types` emission — consistent by construction. After step 3 + step 6 + 8o. Reads folded into `rls_policies.sql` (8s/8t precedent) ⇒ idempotent no-op on fresh, NO incremental caveat. Live-applied as MCP migration `room_type_read_gate_and_link_write_fix`. Covered by `tests/test_room_type_read_gate.sql`.
8w. `migration_object_review_read_gate.sql` — **§56 object_review read gate** (the LAST member of the 8s/8t/8v bare-flag class): `object_review` kept the ORIGINAL `rls_policies.sql` SELECT policy `"Lecture publique des avis" USING (is_published = true)` — the row's OWN flag (**defaults TRUE**) with **no parent-publication gate** (anon could direct-PostgREST read flagged reviews of draft/hidden/archived objects) and NO extended arm (org members could not read the unpublished/moderated-out reviews of their own objects). Replaced with ONE §38 split-form policy `read_object_review`: `(is_published IS TRUE AND EXISTS(parent published)) OR object_id IN (SELECT api.current_user_extended_object_ids())`. 0 rows live (review import deferred, decision log §43) ⇒ forward-looking, closed BEFORE the import lands. The per-command `admin_ins/upd/del_object_review` write family (8o) is untouched. Consumers: `api.get_object_reviews` (INVOKER, already filters `is_published`) stops returning draft-object reviews to anon — the fn itself was repaired in the same pass (pre-existing 42803 nested-aggregate bug in `by_source` + LIMIT/OFFSET-outside-aggregate pagination no-op; fixed in `api_views_functions.sql`, live-applied as MCP migration `fix_get_object_reviews_aggregates`, RPC-probed in the test); the `update_object_cached_rating_metrics` trigger recomputes via service_role (BYPASSRLS) on the import path — unaffected. After step 6 (`api.current_user_extended_object_ids`) + 8o. Folded into `rls_policies.sql` (8s/8t/8v precedent) ⇒ idempotent no-op on fresh, NO incremental caveat. Live-applied as MCP migration `object_review_read_gate`. Covered by `tests/test_object_review_read_gate.sql`.
8x. `migration_object_type_prd.sql` — **§57 new object type PRD « Producteur »** (the ONE genuine type gap found by the 2026-06-11 typology analysis, `docs/research/type-gap-analysis-2026-06-11.md`): producteurs ouverts au public (agritourisme/dégustation/vente directe — thé, vanille, curcuma, miel, distilleries) were split WITHOUT an arbitration rule across 4 `taxonomy_loi` nodes + `taxonomy_res` « Distillerie - sucrerie » + COM (Apidae has a whole DEGUSTATION/« Producteur » type; DATAtourisme has TastingProvider). Adds the enum value (**two transactions on live** — enum-use rule, same as 8u) + `taxonomy_prd` registry (position 22) + technical root + 6 assignable sub-categories (plantation / exploitation_agricole / agrotourisme / produits_terroir / distillerie_brasserie / apiculture — the first 5 mirror the migrated nodes 1:1). NO facet rows (generic modules; an `object_degustation` facet stays addable later via `ref_facet_registry`, 1 INSERT). Arbitration rule (§57, LOCKED): production+accueil → PRD · repas → RES · revente seule → COM · prestation encadrée → ACT. Frontend paired in the same pass (type union, labels, VIS archetype, explorer family, filters). Live-applied as MCP migrations `object_type_prd_enum` + `object_type_prd_taxonomy`. Idempotent; covered by `tests/test_object_type_prd.sql`.
8y. `migration_taxonomy_seeds_coverage.sql` — **§57 taxonomy coverage seeds**: only 10 of the taxonomy domains existed — PNA, PCU, VIL, ITI, FMA, HPA, RVA, ASC had NO registry row and NO nodes (the §50 import-candidate fiches and the editor §01 sub-category picker depend on them). Seeds the 8 registries + technical roots + 45 assignable nodes (PNA: plage/bassin/cascade/belvédère/forêt/site volcanique/littoral/arbre remarquable/site géologique · PCU: musée/édifice religieux/MH/patrimoine industriel/architecture créole/site historique · VIL ·  ITI (incl. `scenic_drive` route touristique) · FMA (incl. `sports_event` + `seasonal_market` — éditions datées only, the perennial market PLACE is COM per the §57 rule) · HPA (incl. `motorhome_area`) · RVA · ASC), plus the SPU « services & équipements au public » extensions (11 nodes: picnic_area — ~300 aires ONF importable, tourist_info_office (BIT as POI, linked to the ORG via org_link), public_pool, public_sports_facility, playground, tourist_parking, bus_station, carpool_area, marina, motorhome_services, public_library), the COM market-place nodes (weekly_market/covered_market/flea_market — recurrence carried by opening hours, NOT object_fma occurrences), the LOI wellness branch (3 children) + `conference_venue` (MICE), the `ref_facet_applicability` (object_meeting_room, LOI) row (the §46 nominal loosening, closing the backlog item), and the `sur_le_parcours_de` relation role (POI ↔ itinerary). After 8x (taxonomy_prd registry uses 'PRD') and the `ref_code_domain_registry`/`ref_code` DDL. Live-applied as MCP migration `taxonomy_seeds_coverage`. Idempotent; covered by `tests/test_object_type_prd.sql`.
8z. `migration_crm_module.sql` — **§61 CRM module (P2.2), actor-centered (design v2)**: one file resorbs the CRM import debt and ships vocabularies + access layer + the actor-centered model. (1) Import debt: `demand_topic_id`/`request_mood_id` were NULL on every imported interaction (resolved topics parked in `extra.oti_demand_topic_id`, raw emoji moods in `extra.humeur_raw`) — the backfills land 1 344 topics + 3 175 sentiments (100 % of carriers; the `extra` sources are preserved). (2) Topic merge: the 20 sujets OTI move from the misplaced `crm_demand_topic_oti` domain (DEFAULT partition) into `demand_topic` (automatic row movement, stable UUIDs ⇒ `extra.oti_demand_topic_id` stays resolvable); the never-referenced 11 generic topics + 22 `demand_subtopic` codes + their 33 translations are removed behind a fail-closed reference re-check (one source of truth — the `demand_subtopic` partition/column/FK stay as the EMPTY slot for a future sous-sujets vocabulary). (3) Sentiment: new `crm_sentiment` domain — dedicated partition + uniques `(id)`/`(code)` + the house ref_* RLS pair (parent policies do NOT cover direct partition access) — 6 codes mapped from the import emojis (😃 tres_positif · 🙂/ok positif · 🤔 interrogatif · 😨 inquiet · 😡 mecontent · 😭 tres_mecontent); `request/response_mood_id` renamed `*_sentiment_id` (0 consumers) with the FKs re-pointed to `ref_code_crm_sentiment` (`ref_code_mood` keeps its tourism-envies consumers). (4) Access: RPC-only authorize-once + DEFINER (§36) — read = publisher-ORG members (`api.current_user_crm_object_ids`, set-based §35; `user_can_read_crm`), write = `write_crm_notes` OR ORG admin OR superuser (`user_can_write_crm`); the crm_* tables are locked to per-command admin write families with wrapped predicates (§47/§39), so PII is NEVER reachable via direct PostgREST — the `security_definer` advisor WARNs on the RPCs are expected (§36 class); + 2 `crm_interaction` indexes. (5) ACTOR-CENTERED (user design correction, v2): the interaction is anchored on the ACTOR — `crm_interaction.object_id` goes NULLABLE + `chk_crm_interaction_anchor` (≥1 anchor actor/object) + a partial actor index; the actor scope is DERIVED from the publisher object scope (`api.current_user_crm_actor_ids` = actors linked via `actor_object_role` to an in-scope object ∪ actors carrying an interaction on one; `user_can_read/write_crm_actor`); `list_crm_directory` REWRITTEN per actor (696 actors, 61 ms live), NEW `list_actor_crm` (360° actor sheet), `list_object_crm` gains the `actors` key (roles via `actor_object_role`/`ref_actor_role`) — bidirectional navigation; `save_crm_interaction` anchors actor-first (object context optional; arms the object predicate when a context exists, else the actor predicate; adding a context NULL→object is allowed, re-parenting object→object refused 22023); `list_crm_timeline` (keyset composite, 7 args) LEFT JOINs `object` and arms the actor predicate for context-free interactions; `crm_task` stays object-anchored (`list_crm_tasks`/`save_crm_task`). `rls_policies.sql` is fixed IN PLACE (the retired crm_* FOR ALL family no longer exists at the source) ⇒ NO incremental caveat, and `seeds_data.sql` was edited in the same pass (topics seeded directly under `demand_topic`, generic blocks removed) ⇒ fresh == live; on a fresh DB the merge/backfills are guarded no-ops. After step 1 (crm_* tables) + step 4 (`user_has_permission`/`is_platform_superuser`/`current_user_admin_rank`). Idempotent, transaction-wrapped. Live-applied as MCP migrations `crm_module` + `crm_sentiment_partition_rls` + `crm_actor_centered`. Covered by `tests/test_crm_module.sql` (executed on live in ROLLBACK, PASS). Decision log §61.
8z2. `migration_crm_directory_search.sql` — **Recherche d'acteurs dans l'annuaire CRM (demande PO 2026-07-27)**. Le champ de recherche du header était inerte sur `/crm` (il alimente le store Explorer) ; il devient la recherche ACTEURS, avec le périmètre demandé par le PO : **nom de l'établissement rattaché · nom · prénom · téléphone · e-mail**. Téléphone et e-mail vivant dans `actor_channel`, ils ne sont PAS dans le payload de l'annuaire et **ne doivent pas y entrer** (1 353 valeurs PII expédiées sur une vue liste) ⇒ la recherche est **serveur** : la PII est un PRÉDICAT, jamais une valeur émise. `api.list_crm_directory` passe de 4 à 5 arguments (`p_search`) : **`DROP` de l'arité 4 obligatoire** (sinon deux surcharges coexistent et PostgREST devient ambigu — même leçon que `list_crm_timeline`) + `CREATE OR REPLACE` de l'arité 5 (rejouable) ; `REVOKE … FROM PUBLIC, anon` + `GRANT … TO authenticated, service_role` rejoués sur la nouvelle signature. **Matching** : (a) identité (`display_name`/`first_name`/`last_name`) et nom d'établissement rattaché — sous-chaîne exacte sur les colonnes générées `*_normalized` (insensible casse+accents, échappement `LIKE` repris de `api.search_actors`) **OU** approchante par trigrammes `pg_trgm` à partir de 3 caractères ; **`o.name_normalized` est la colonne générée indexée — ne jamais recalculer `immutable_unaccent(lower(o.name))`, cela défait l'index `idx_object_name_normalized_trgm`** ; (b) téléphone/e-mail **structurés, sans aucun flou** (un flou sur un numéro retourne surtout la mauvaise personne) — téléphone comparé en chiffres normalisés **des deux côtés** car la base mélange `0692123456` et `06 92 11 22 33`. **Seuil 0.45 calibré sur données live le 2026-07-27**, pas choisi arbitrairement : plus faible vrai positif `rivere→Rivière` 0.500 (à 0.55 il ne rend plus AUCUN résultat), plancher de bruit `bequ` = 38 acteurs sans rapport à 0.400 ⇒ 0.45 est le milieu de [0.40 ; 0.50] ; ces mesures sont **assertées en CI** (une version de `pg_trgm` qui déplace le scoring fait tomber le test avant que la recherche ne dérive). **Classement** `rank` : exact identité 2.0 > exact établissement 1.8 > flou (pondéré 0.9 sur l'établissement), un match canal vaut un exact (signal non ambigu) ; tri `rank DESC, last_at DESC NULLS LAST` — hors recherche `rank` vaut 0 partout, donc **l'ordre historique de l'annuaire est strictement préservé** (asserté). **`p_search` est indépendant de `v_filtered`** : un acteur « lien seul », sans aucune interaction, reste trouvable par son nom ou son téléphone. **GOTCHA §29** : `pg_trgm` vit dans `extensions` et la fonction avait `SET search_path = public, api, auth` — sans `extensions`, `word_similarity()` est INTROUVABLE À L'EXÉCUTION (même classe de panne que `uuid_generate_v4()`) ; d'où l'ajout d'`extensions` en fin de `search_path`, **vérifié par une auto-assertion de déploiement** (avec le compte de surcharges). Le prédicat s'applique **à l'intérieur** du périmètre CRM déjà calculé ⇒ aucun acteur hors périmètre ne devient trouvable et aucune valeur de canal n'entre dans le JSON — prouvé par test **persona** (obligatoire : un `SECURITY DEFINER` contourne la RLS des tables lues). *ponytail*: seuil comparé littéralement (`word_similarity(...) >= 0.45`) plutôt que via l'opérateur `<%` + la GUC `pg_trgm.word_similarity_threshold` — plafond assumé : la forme littérale n'est pas accélérée par les index GIN trgm, sans objet à 696 acteurs / ~850 objets ; bascule sur `<%` + GUC figée au niveau fonction au-delà de ~10⁴ acteurs. Après 8z (`current_user_crm_object_ids`/`_actor_ids`), step 1 (`actor_channel`, `object.name_normalized`, `immutable_unaccent`) et step 6 (`is_platform_superuser`). **Non foldé** dans `migration_crm_module.sql` (le manifest fait autorité par ordre d'application ; folder dupliquerait la définition et la ferait diverger). Idempotent, transaction-wrapped. Couvert par `tests/test_crm_directory_search.sql` (18 assertions, étape dédiée dans `sql-fresh-apply.yml`) — exécuté sur live en ROLLBACK, PASS.

9. `ui_whitelabel_branding.sql` — defines `api.is_platform_admin` (a fresh install uses this full file, not the patch).
9a. `supabase/migrations/20261106075113_branding_admin_authorization.sql` — platform branding guard, folded into step 9 for fresh installations and retained as a standalone incremental upgrade. Human authority requires an authenticated identity with canonical `app_user_profile.role IN ('owner','super_admin')`; user/app metadata never grants authority. Existing technical `service_role`/`admin` identities remain supported. Missing auth context returns `false`. The helper keeps its signature and uses `CREATE OR REPLACE`; execute is limited to `authenticated` and `service_role` (PUBLIC/anon revoked). No branding values, ORG permissions, table policies or writer signatures change. Apply after step 9; reload PostgREST is included. The legacy profile-role patch is aligned so replay cannot restore a metadata fallback. `tests/test_branding_admin_authorization.sql` exercises denied metadata, missing identities, canonical owner/super_admin, technical identities, the real writer and the real RLS predicate; all fixtures and test-only grants roll back. Production applied this same SQL on 6 November 2026 under history version `20261106075113`; the local filename was aligned without replaying SQL or modifying database history. See `docs/releases/2026-11-06-branding-authorization.md` for the bounded deployment record.
   Safe recovery for step 9a: retain the hardened guard. If a legitimate operator is denied, verify the canonical profile and current authentication context through the existing technical administration path; do not restore metadata-based authority. A failed upgrade transaction rolls back; any later correction must preserve metadata denial and pass the behavioral regression.
10. `media_bucket.sql` — `media` storage bucket + RESTRICTIVE anon/authenticated write-deny.
11. `seeds_data.sql` — depends on `ref_sustainability_action_group` from step 2.
12. `migration_legal_siret_canonical.sql` — **data fixup; run AFTER seeds** (updates seeded `ref_legal_type` rows; safe no-op on `object_legal` when empty).
13. `migration_object_location_address1_dedupe.sql` — post-import data hygiene (no-op on a fresh DB; re-run after each bulk import).
13b. `migration_taxonomy_assignable_cleanup.sql` — **§01 sous-catégorie review (2026-06-08)**: post-seed data fixup. Sets every non-root `ref_code` taxonomy node `is_assignable=true` (each domain's technical `root` stays the only non-assignable node) so an object can be assigned at **any level** of an arbitrary-depth tree and the **full breadcrumb** renders (the root is filtered out by the same `is_assignable` predicate the read functions already use — so **no SQL read/write change is needed**); capitalizes 4 lowercase leaf names (`bulle`/`chambre`/`cottage` in `taxonomy_hlo`, `atelier` in `taxonomy_loi`); merges redundant HLO `chambre_d_hote` assignments into `chambre_d_hotes`; moves/removes the misplaced HLO `table_d_hote` node into `chambre_d_hotes`; flattens the empty PSV `leisure_equipment_rental` wrapper by promoting its only child `cycle_scooter_rental` (« Location de vélos et trottinettes ») to the domain root; and refreshes `object.cached_taxonomy_codes` for the 5 affected domains. Idempotent, pure DML; **before step 14** (the cache feeds `mv_filtered_objects`). ⚠️ The hlo/loi/org/psv/res taxonomy nodes themselves currently live only in `old_data_enrichment_20260512/01_enrich_imported_old_data.sql` (NOT in this manifest), so parts of this fixup no-op on those domains in a *fresh* build until that data is folded into the seed — a **separate, pre-existing deploy-integrity gap**. **CLOSED 2026-07-01** by `migration_taxonomy_trees_seed.sql` (the `taxo` step below) which versions the full live taxonomy trees and runs last; a fresh build now reproduces the hierarchy and this 13b fixup lands on populated domains.
13c. `migration_capacity_applicability_seed.sql` — **§46 companion**: seeds `ref_capacity_applicability` (metric → object_type), which existed since the base schema (`schema_unified.sql`) but had **0 rows** — so the Explorer's `bucketCapacityOptions` filtered capacity facets against an empty set (dead HOT/RES capacity facets). 54 rows: `max_capacity` for every enum type + the per-family matrix (beds/bedrooms/pitches/campers/tents/vehicles for the HEB family; seats/standing_places for RES + leisure; bikes; floor_area_m2…). **AMENDED 2026-06-11 (§07 review): PRD/SPU coverage** — live ran 13c before the PRD (8x) / SPU (8u) enum values existed, so the `max_capacity` cross-join missed them; the amended file adds the PRD extras (seats, standing_places) + SPU extras (seats, vehicles) and was re-run on live (idempotent; MCP migration `capacity_applicability_prd_spu`; 60 rows, max_capacity × 19 types verified). Editor §07 now filters its metric options by this table (same review); the Explorer bucketing consumed it since 13c. **After step 11 (`seeds_data.sql` — needs `ref_capacity_metric`)**; runs as a post-seed data fixup. Idempotent (`ON CONFLICT DO NOTHING`); reversible (`DELETE FROM ref_capacity_applicability`).
13d. `migration_loi_prd_cleanup_retype.sql` — **§57 LOI/RES → PRD/PCU/COM/SPU data pass** (post-seed fixup; no-op on a fresh DB): re-routes the 43 live taxonomy assignments and retypes their objects per the §57 arbitration — 34 → PRD (33 LOI agro + Vakoa Distil ex-RES), 2 → PCU (Musée incl. La Cité du Volcan — kills the LOI/PCU « Musée » duplicate concept), 5 → COM (Boutique/Souvenirs), 1 → SPU (« Médiathèque », which had been mis-assigned to the LOI « Souvenirs » node). ⚠ Order is FORCED by `validate_object_taxonomy_assignment` (an assignment's domain must match the object's CURRENT type): capture → DELETE old links → retype → re-INSERT under the new domain, all in ONE transaction (a naive cross-UPDATE of `object_taxonomy` is rejected with 23514 — learned on the first live apply). The emptied source nodes (4 agro + Musée + Boutique + Souvenirs in `taxonomy_loi`, « Distillerie - sucrerie » in `taxonomy_res`) are DELETED behind a no-assignments/no-children guard; `api.refresh_object_filter_caches` re-runs for every touched object (13b precedent; refresh the MV CONCURRENTLY afterwards on live). Live result verified: PRD=34, LOI 142→101, RES 137→136, COM 1→6, PCU 0→2 (+2 §50 fiches pending), SPU 1→2. Found & flagged (NOT auto-fixed): a pre-existing duplicate « La Cité du Volcan » (`LOIRUN000000000A` published/empty vs `LOIRUN000000010V` published/documented, now PCU) — merge/archive decision pending. After 8x + 8y (+ 13b/13c order preserved). Idempotent. Live-applied as MCP migration `loi_prd_cleanup_retype`.

13e. `migration_taxonomy_label_hygiene.sql` — **Taxonomy label hygiene (2026-07-03; live remediation, no-op on a fresh DB)**: (A) deletes the junk `taxonomy_loi/loi` node — it reused the domain's own type code as a child category (name `LOI`) and had been dead until 13b's blanket `is_assignable=true` flip surfaced it as a **selectable** sub-category at the top of the Loisir tree (`buildTaxonomyNodeOptions` re-parents root's children to top-level); untags its lone carrier (`LOIRUN00000001A0`, draft — the tag = the type code echoed ⇒ zero information) and refreshes `object.cached_taxonomy_codes` for `taxonomy_loi`. (B) humanizes the 19 technical `taxonomy_*/root` labels from the raw type acronym (LOI/PCU/PNA…) to the canonical FR label (mirrors `TYPE_LABEL` in `archetypes.ts`) + normalizes `name_i18n`/`description`/`description_i18n` (drops the lone stale `name_i18n.en:"ACT"`). Roots are `is_assignable=false` and filtered out of the picker (`buildTaxonomyNodeOptions` drops `code='root'`) ⇒ invisible in the editor, but this keeps raw acronyms off any ref_code/admin surface. **Both fixes are also baked into the `taxo` snapshot below** (junk `loi` node + edge removed; 19 root lines humanized) so a fresh build converges identically without this file — 13e is the delta for the already-deployed DB. Idempotent, pure DML. After 8y/13b (roots + assignability exist); before `taxo`. Live-applied 2026-07-03 via MCP (verified: junk node 1→0, junk tags 1→0, roots acronym 19→0, 0 orphan closure rows).

13f. `migration_act_taxonomy_recategorization.sql` — **§186 recatégorisation ACT (2026-07-17 ; catalogue + données)** : l'enrichissement d'import `old_data_enrichment_20260512` avait posé les sous-catégories `taxonomy_act` par heuristique défaillante — 25 des 52 objets ACT publiés portaient un code contredit par leur nom/description (instituts de massage en « Équitation », l'opérateur tunnels-de-lave LAVE'NTURE en « Plongée sous-marine », excursions 4x4/buggy/Segway en « Randonnée guidée »/« VTT guidé »…), 3 fiches n'avaient aucune sous-catégorie, et le catalogue (12 codes projetés du scheme `type_act` par `seeds_data.sql`) ne couvrait pas les métiers réels du corpus. (A) Catalogue : +7 nœuds assignables sous la racine `taxonomy_act` — `wellness_massage` (13), `nature_discovery` (14), `motorized_excursion` (15), `caving` (16), `fishing` (17), `boat_excursion` (18), `craft_workshop` (19) — avec i18n fr+en, et « Autre activité encadrée » repoussé en position 99 ; la closure est maintenue par le trigger (rappel explicite idempotent). (B) Données : 30 UPDATE + 3 INSERT `object_taxonomy` (mapping fiche par fiche documenté dans le fichier ; `source='act_taxonomy_recat_20260717'`), sous la contrainte `uq_object_taxonomy_object_domain` (UNE sous-catégorie par objet ⇒ code = métier DOMINANT) ; garde fail-closed sur objet présent non-ACT et code inconnu (objet ABSENT = no-op — base fraîche) ; `api.refresh_object_filter_caches` par objet touché (13b/13d precedent). `fitness_wellness` et `scuba_diving` tombent à 0 usage mais restent au catalogue (catégories légitimes). Les 7 nœuds sont AUSSI dans le snapshot `taxo` (`migration_taxonomy_trees_seed.sql`, 210→217 nœuds après la suppression 13e) qui converge en fin de manifest. Après step 11 (seeds — racine `taxonomy_act`) ; ordre 13b–13f préservé ; sur live rafraîchir ensuite les MV `internal.mv_filtered_objects` + `internal.mv_ref_data_json` CONCURRENTLY. Idempotent. Live-applied 2026-07-17 (MCP migration `act_taxonomy_recategorization`). Audit complet + before/after : `docs/act-taxonomy-recategorization-2026-07-17.md`, décision log §186.

13g. `migration_taxonomy_audit_lot_a.sql` — **§187 lot A (2026-07-17 ; données seules)** : 23 corrections de sous-catégories issues de l'audit taxonomique tous domaines (`docs/taxonomy-audit-all-domains-2026-07-17.md` §A) — RES 8 (dont 2 fiches restaurant codées « chambre d'hôte »), LOI 6, PRD 4 (les apiculteurs rejoignent `apiculture`, resté à 0 usage), PSV 1 (HGL Location vtc→location_vehicule), HLO 4 (fiches récentes sans sous-catégorie). Mapping fiche par fiche commenté dans le fichier ; `source='taxonomy_audit_lot_a_20260717'` ; gardes fail-closed type/code, objet absent = no-op ; `refresh_object_filter_caches` par objet. Après step 11 + 13f. Sur live : rafraîchir ensuite les 2 MV CONCURRENTLY. Idempotent. Live-applied 2026-07-17 (MCP `taxonomy_audit_lot_a`).

13h. `migration_loi_type_boundary_retype.sql` — **§187 lot B (2026-07-17 ; catalogue + retypes)** : 18 fiches typées LOI étaient des prestations encadrées, des producteurs ou des loueurs/transporteurs (audit §B) — 11 → ACT (dont 8 sous le NOUVEAU nœud `taxonomy_act/guided_tour` « Visite guidée / accompagnement touristique », position 20 ; les accompagnateurs montagne → `guided_hiking`, Ricaric → `caving`), 5 → PRD (règle §57 production+accueil), 2 → PSV. Ordre 13d FORCÉ par `validate_object_taxonomy_assignment` (delete liens → retype → re-insert, une transaction) ; idempotent (les objets déjà migrés sortent du mapping) ; gardes fail-closed ; `refresh_object_filter_caches` par objet ; les ids gardent leur préfixe LOIRUN (classe cosmétique §186). `guided_tour` est AUSSI dans le snapshot `taxo` (218 nœuds / 199 liens). **Correction de comptage** : le brouillon initial annonçait 7 porteurs, mais le tableau de mapping et la table §B de l'audit en listent 8 (`guided_tour*`) ; le plan, la migration et le runbook sont désormais alignés sur les 8 lignes vérifiées live. Après 13g. Sur live : rafraîchir ensuite les 2 MV CONCURRENTLY. Live-applied 2026-07-17 (MCP `loi_type_boundary_retype`).

13i. `migration_taxonomy_catalog_hygiene.sql` — **§187 lot D (2026-07-17 ; hygiène du catalogue)** : désactive (`is_active=false` + `is_assignable=false` — JAMAIS de DELETE) les codes de taxonomie à 0 usage après les lots A/B : doublons RES (`table_d_hotes`, `chambre_d_hote`), codes LOI « prestation » doublonnant ACT/PSV (`randonnee_pedestre`, `speleologie_tunnels_de_lave`, `guide_accompagnateur_touristique`, `v_t_t_autres_cycles`, `restauration_traditionnelle`, `terre`, `terroir`, `horticulture`, `art`, `artisanat`), HLO (`gite_d_etape_et_de_randonnee`, `auberge`), et le domaine hérité `taxonomy_org` entier (7 codes + registre). `visite_guidee` s'auto-retire du lot tant qu'il porte des lieux légitimes. ZAMPONE recodé `artisanat`→`art_artisanat` au passage. Garde 0-usage fail-closed ; les flips `is_assignable` sont reportés dans le snapshot `taxo` (sinon il les ré-activerait en fin de manifest). Exclusions : `chocolatier` (1 porteur archivé), `autre_type_de_restauration` (fourre-tout conservé). Vérifié live : 20 codes désactivés (`terre` et `visite_guidee` se sont auto-retirés — encore portés, respectivement par Bouillon d'Aventure en attente du lot C, et par des lieux visitables légitimes) ; `api.list_catalog('taxonomy_loi')` 23 nœuds sélectionnables post-lot. Après 13g+13h. Sur live : rafraîchir les 2 MV. Live-applied 2026-07-17 (MCP `taxonomy_catalog_hygiene`).

13j. `migration_taxonomy_audit_lot_c.sql` — **§187 lot C (2026-07-17 ; arbitrages PO appliqués)** : les 20 arbitrages du handoff `docs/taxonomy-audit-lot-c-oti-handoff-2026-07-17.md` rendus EN SESSION par le PO. (1) **8 recodages** (`source='taxonomy_audit_lot_c_20260717'`) : NANA BARKET & Irise Traiteur → `traiteur`, Snack Le Boi Zoly → `snack_bar`, Couleurs du Sud Sauvage EXCURSIONS → `tourist_excursion_transport`, Zévi sur Mer → `chambre_d_hotes`, Bouillon d'Aventure → `divertissement` (reste LOI — l'option ASC écartée), L'Or du Temps + La Kaz Bon Dimanche → `gite_villa`. (2) **3 archivages** (`status='archived'`, jamais de DELETE — §108) : Le Tinto (`RESRUN00000000PR`, ÉTABLISSEMENT FERMÉ), doublon Auberge de campagne Les 4 Saisons (`HLORUN000000019T`, fiche vide de `WW`), doublon La Caverne des Hirondelles (`HLORUN00000000PX`, doublon de `PD`) ; le trigger de statut exige les claims service_role (`SET LOCAL request.jwt.claims`) — sans effet sur fresh (0 ligne matchée). (3) **Libérations** : `taxonomy_loi/terre` et `taxonomy_hlo/chambre` tombent à 0 usage ⇒ désactivés derrière la garde 0-usage (complète 13i qui les avait auto-retirés) ; flips `is_assignable` reportés dans le snapshot `taxo`. **9 fiches confirmées inchangées** (Ti Macaron, pizzerias ×2, Dolly La Fêe, Crins de Bel Air, Aster Lontan, Sucette péï, Austral Taxis, Ti Kaz Misouk) et La Rose du Sud ×2 = deux unités légitimes. Après 13i. Sur live : rafraîchir les 2 MV CONCURRENTLY. Résultat vérifié : 0 fiche publiée sans sous-catégorie (couverture 100 %). Idempotent. Live-applied 2026-07-17 (MCP `taxonomy_audit_lot_c`). Décision log §189.

taxo. `migration_taxonomy_trees_seed.sql` — **Versions the target taxonomy trees** (230 `ref_code` nodes / 211 parent links across the 19 `taxonomy_*` domains, dont les 7 nœuds HLO nature/forme §190, `taxonomy_hpa.homestay_camping` §191 et les 4 nœuds HPA §201 `declared_campground`/`residential_leisure_park`/`bivouac_area`/`motorhome_night_stop`, avec le re-parentage de `farm_camping`/`homestay_camping` sous le terrain déclaré). Closes the deploy-integrity gap flagged in 13b: the hlo/loi/org/psv/res (and res/com/loi/spu/…) taxonomy nodes lived only in `old_data_enrichment_20260512/01_enrich_imported_old_data.sql` (NOT in the manifest), so a fresh DB could not reproduce the taxonomy hierarchy — caught by the fresh-apply gate 2026-07-01 (`test_reference_catalog.sql`: *taxonomy_res parent_code never resolved*). **Idempotent + ORDER-INDEPENDENT**: Phase 1 upserts every node (`ON CONFLICT (domain,code) DO UPDATE`, no parent_id); Phase 2 resolves `parent_id` by `(domain, parent_code)` via a `VALUES` join, so it never depends on insert order or per-DB UUIDs. Runs late in the fresh manifest, immediately before `taxo2`. **Position exacte (audit §192, 2026-07-27)** : le snapshot est `\ir` **une seule fois**, à `ci_fresh_apply.sql` l. 262 — donc **AVANT** `taxo2`/`taxo3`/`taxo4`, et non « en fin de manifest » comme l'affirmaient certains commentaires (corrigé dans l'en-tête de `taxo3`). Ce sont donc les migrations `taxo*` qui écrasent le snapshot, pas l'inverse. Le snapshot est néanmoins réaligné sur les 3 libellés canoniques §192 (`Hôtel`, `Meublé de tourisme`, `Résidence de tourisme`) pour qu'il décrive réellement la cible ; `tests/test_taxonomy_accommodation_vocabulary.sql` échoue bruyamment si l'un d'eux est réverti — ne pas déplacer ce fichier après les `taxo*` sans rejouer ce test.

taxo2. `migration_taxonomy_nature_forme.sql` — **§190 HLO, nature avant forme (2026-07-24)** : wrapper atomique qui charge le manifeste gelé de 243 objets (199 automatiques publiés + 1 archive technique + 40 décisions PO + 3 fusions structurelles), exécute le corps partagé `migration_taxonomy_nature_forme_body.sql`, puis rafraîchit les 2 MV hors transaction. Catalogue : 7 créations, 4 re-parentages, 5 relibellés et désactivation sans DELETE de `gite_villa`, `bungalow_chalet`, `cottage`, `rez_de_chaussee_d_une_maison` derrière une garde zéro-porteur. Données : idempotence tri-état, source auto distincte de la source d'arbitrage, bump des 476 HLO publiés pour les partenaires, refresh des caches de tous les porteurs HLO et garde finale nature Berta/branche. Modes autorisés : fresh `0/0`, live avant `476/231`, live après `476/0` ; toute dérive abort. Le rollback exact utilise `rollback/taxonomy_nature_forme_before_state.{csv,sql}` et réactive les anciens codes avant de restaurer les affectations. Preuve cloud obligatoire avant apply : `tests/dry_run_taxonomy_nature_forme.sql` exécute migration + assertions cible + rollback + assertions initiales dans une transaction terminée par `ROLLBACK` (PASS 2026-07-24, 29,2 s, contrôle indépendant post-run : 476 publiés, 231 legacy, 0 nouveau nœud persisté). Décision PO : `docs/taxonomy-hlo-po-decision-2026-07-24.md`.

taxo3. `migration_taxonomy_camp_hpa_homestay.sql` — **§191 « Camping chez l'habitant » relève de HPA (2026-07-27)** : crée la feuille assignable `taxonomy_hpa.homestay_camping`, sœur de `farm_camping`, puis déplace les deux fiches PO-arbitrées `CAMRUN000000013J` (Le Verger de la Chapelle) et `CAMRUN00000000PH` (L'Eden du Randonneur) de CAMP vers HPA selon l'ordre imposé par `api.validate_object_taxonomy_assignment` (delete lien CAMP → retype objet → insert lien HPA). Désactive sans supprimer la feuille historique `taxonomy_camp.camping_chez_l_habitant`; le même flip et le nouveau nœud sont gelés dans `taxo`, donc aucune réactivation en fin de fresh-apply. `CAMRUN000000013G` (Camping Pré-Vert Entre 2 Songes) reste CAMP. Migration idempotente, fresh-safe (objets absents = no-op), trois assertions fail-closed intégrées ; après live apply, rafraîchir les caches des deux objets, `internal.mv_filtered_objects` et `internal.mv_ref_data_json` CONCURRENTLY, puis `NOTIFY pgrst`. CAMP et HPA partageant les mêmes cibles Apidae/DATAtourisme/schema.org/Tourinsoft, l'opération est neutre pour les partenaires hors resynchronisation incrémentale provoquée par `updated_at`. **Live-applied le 2026-07-27 à 08:59 RUN** : CAMP publié 3→1, HPA 0→2, filtres et quatre exports partenaires verts ; preuves dans `docs/taxonomy-camp-hpa-homestay-deployment-evidence-2026-07-27.md`.
taxo4. `migration_taxonomy_accommodation_vocabulary.sql` — **§192 Vocabulaire canonique de l'hébergement, lot 1 (2026-07-27)** : adopte DATAtourisme + le Code du tourisme comme référentiel et rétrograde Berta au rang de vocabulaire source / jeu d'alias. **Aucune ligne `object_taxonomy` touchée.** (A) Crée le référentiel `accommodation_family` (4 codes : `hotellerie`, `locatif`, `collectif`, `plein_air`), **délibérément hors `ref_code_domain_registry`** — la famille n'est pas assignable à un objet, c'est un axe DÉRIVÉ lu sur `metadata->>'famille'` du nœud de nature ; c'est ce qui permet à HLO de chevaucher deux familles et à RVA de relever de « collectif » sans toucher aux `object_type`. (B) 3 renommages, **`code` inchangés ⇒ `ref_interop_crosswalk` intact** : `Hotel`→`Hôtel`, `Meublé de tourisme / gîte`→`Meublé de tourisme` (« gîte » = appellation commerciale, DGCCRF), `Résidence de tourisme classée`→`Résidence de tourisme` (le classement a son propre filtre). (C) Pose `metadata.axis` (`famille|nature|sous_type|type_unite|positionnement`), `metadata.famille`, `metadata.aliases` (termes Berta) et `metadata.source_ref` sur tous les nœuds hébergement ; retire le marqueur d'import périmé `metadata.level`. (D) Désactive le référentiel orphelin `accommodation_type` (10 codes, 0 usage, absent du registry, 3 axes mélangés). (E) Retire « sous-catégorie » des libellés du registry. **Dépendance dure, gardée fail-closed en tête de fichier** : `api.refresh_object_filter_caches` construit `doc_b` à partir des libellés d'ancêtres, donc retirer « / gîte » **retirerait le token `git` de l'index de 376 fiches** (mesuré live : « gite » remonte 415 HLO publiés) — le bloc `doc_b` de `schema_unified.sql` indexe désormais `metadata.aliases` à côté du libellé canonique et **doit être appliqué AVANT** cette migration. Après taxo3. 6 assertions fail-closed. **Après commit, obligatoire** : `api.refresh_object_filter_caches` sur les 384 porteurs des sous-arbres renommés (aucun trigger ne couvre un renommage de `ref_code`), puis les 2 MV CONCURRENTLY + `NOTIFY pgrst` ; vérifier que « gite » remonte toujours 415. Décisions verrouillées consignées dans l'en-tête : **§150 AMENDÉE** (l'Explorer masque les entrées vides pour `sous_type` et `type_unite` uniquement — natures et familles restent toujours visibles ; l'éditeur expose tout le modèle) et **`TYPE_LABEL.CAMP` reste « Camping classé »** (discriminant de type CAMP/HPA sur lequel repose §191, pas un doublon du filtre Classement). Cadrage : `docs/taxonomy-hebergement-vocabulaire-canonique-2026-07-27.md`. **Garde CI permanente** : `tests/test_taxonomy_accommodation_vocabulary.sql`, jouée après taxo5 — le snapshot cible contient déjà quatre nœuds de taxo5, dont les familles n'existent pas encore à l'instant taxo4 ; le test global doit donc attendre leur enrichissement, tandis que la garde interne de taxo4 reste bornée à son propre vocabulaire. Ses 7 assertions en lecture seule couvrent l'axe déclaré, la famille résolue, l'absence de `metadata.level`, les libellés canoniques, les alias, leur indexation et le retrait d'`accommodation_type`. **Live-applied le 2026-07-27** : 8 contrôles verts, alias effectif (« location saisonniere » 31 → 376 fiches), non-régression « gite » = 415 inchangée.

taxo5. `migration_taxonomy_accommodation_hierarchy_v2.sql` — **§201 Hiérarchie v2 des hébergements (2026-07-29)** — **après taxo4**, jamais avant (elle réécrit `metadata.famille`/`axis` que §192 vient de poser ; jouée en premier elle serait silencieusement écrasée ; garde de pré-requis fail-closed en tête de fichier). Corrige les trois défauts que §192 a laissés visibles à l'écran. **(A) Deux familles neuves** `campings_terrains` et `aires_haltes_plein_air` ; `plein_air` est **conservée mais désactivée** (`deprecated` + `replaced_by` : elle mélangeait un TERRAIN et une simple AUTORISATION DE HALTE, or l'ancien terme recouvrait les deux ⇒ les DEUX nouvelles familles portent les alias « Hôtellerie de plein air » / « Hébergement de plein air », une recherche sur l'ancien mot ne doit pas trancher à la place de l'agent). **(B) Hébergement collectif au même niveau** : `auberge_collective`, `gite_de_groupe`, `gite_de_randonnee` passent de l'axe `sous_type` à `nature` — l'interface fabriquait sinon une subordination inexistante (un gîte de groupe n'est pas une variété de résidence de tourisme, laquelle vit dans le domaine RVA et était déjà une `nature`). Libellés courts **Auberge** et **Gîte**, désambiguïsés par la famille ; les appellations longues survivent en `metadata.aliases`. **`code`, `parent_id` et `is_assignable` inchangés ⇒ `ref_interop_crosswalk` intact** ; `auberge_collective_stars` n'est pas renommé (c'est un schéma de classement). **(C) Campings et terrains** : `camping` **garde son code ET son libellé** (le renommer surchargerait l'UI et casserait les correspondances partenaires pour un gain nul ; alias « Camping aménagé » / « Camping classé »), `natural_camp_area` change de famille, création de `residential_leisure_park` (PRL — `prl_stars` **existe déjà** et s'applique à HPA+CAMP, ne pas créer un second classement) et surtout de `declared_campground`, **parent RÉEL** de `farm_camping` et `homestay_camping` (source DGE : ce sont deux formes usuelles du terrain déclaré, pas trois régimes sœurs — cas live : Le Verger de la Chapelle, classé « chez l'habitant » par l'IRT tout en étant sur une exploitation). **(D) Aires et haltes** : `motorhome_area` change de famille, création de `bivouac_area` et `motorhome_night_stop`. **(E)** `outdoor_glamping` sort de l'axe nature (`is_assignable=false`, `axis=type_unite`, `replacement_domain=accommodation_unit_type`) — **gardé sur 0 porteur**, `is_active` reste TRUE jusqu'à ce que le lot 5 livre sa relève. **(F) Exactement 2 lignes `object_taxonomy`**, chacune vérifiant sa valeur source avant écriture (si la fiche a bougé depuis le gel du 29/07, la transaction échoue au lieu d'écraser une décision plus récente) : `HLORUN000000017A` Gîte Hydrangea 974 `chambre_d_hotes`→`gite_de_randonnee` (audit live, source IRT) et `CAMRUN000000013J` Le Verger de la Chapelle `homestay_camping`→`farm_camping` (**décision PO 2026-07-29**). La Roulotte Géante : **aucune écriture** (bivouac = prestation secondaire, décision PO). **INVARIANT POSÉ** : une entrée visuellement subordonnée DOIT l'être par `parent_id` dans le MÊME domaine **et** par la closure — `metadata.famille` ne produit qu'un regroupement plat. Sans `declared_campground` comme vrai parent, filtrer le parent ne remonterait pas les porteurs des enfants, puisque `api.get_filtered_object_ids` matche `cached_taxonomy_codes` (bâti depuis la closure). **ORDRE DE DÉPLOIEMENT NON NÉGOCIABLE** : le frontend rétrocompatible du lot 3 (exclusion de `is_assignable=false` dans les familles ET dans les critères complémentaires) doit être EN LIGNE **avant** ce SQL, sinon `outdoor_glamping` reste affiché comme une nature sélectionnable qui n'accepte plus d'écriture. Snapshot `migration_taxonomy_trees_seed.sql` réaligné (230 nœuds / 211 liens, 4 nœuds HPA neufs, re-parentage, libellés v2) — il s'exécute **avant** taxo5, donc un ré-apply du seul seed reverterait sinon la v2 en silence (même piège que §192). 11 groupes d'asserts fail-closed. **Après commit, obligatoire** : `api.refresh_object_filter_caches` **borné au manifeste nominatif** de 7 identifiants (3 porteurs `gite_de_groupe`, `CAMRUN000000013G`, les 2 porteurs `homestay_camping` re-parentés, Hydrangea) — **jamais** un balayage large : ces refresh réécrivent `search_document*`, colonnes NON ignorées par les 3 triggers « changement métier » de `object`, donc un refresh de masse ferait bouger `updated_at` sur tout le corpus et déclencherait une resynchronisation partenaires injustifiée (CLAUDE.md §197) — puis les 2 MV CONCURRENTLY + `NOTIFY pgrst`. **Garde CI permanente** : `tests/test_taxonomy_accommodation_hierarchy_v2.sql`, jouée juste après — 18 contrôles, dont un bloc **NON VACANT** qui crée trois porteurs témoins (un par sous-type + un hors sous-arbre) et exécute réellement `api.get_filtered_object_ids` sur `declared_campground` puis sur `farm_camping` : asserter qu'un parent existe ne prouve pas que le filtrer remonte ses enfants — c'est la classe de bug §196 (catalogue juste, filtre muet). Vérifié non vacant par sabotage (re-parentage sous `root` en gardant `metadata.famille` ⇒ test rouge). Plan : `docs/plans/2026-07-29-taxonomie-hebergements-collectifs-campings-aires-plan.md` ; gel et manifeste : `docs/research/taxonomy-hebergements-gel-revalidation-2026-07-29.md`.

taxo6. `migration_accommodation_unit_type.sql` puis `migration_accommodation_unit_type_catalog_v2.sql` — axe multi-valué « Type d'unité » et catalogue complet.

taxo7. `supabase/migrations/20260729114447_hotel_positioning_axis.sql` — **après taxo6 et avant le frontend associé**. Crée `object_hotel_positioning`, déplace les 5 porteurs live `Hôtel-restaurant` vers cet axe en restaurant leur nature `Hôtel`, conserve les 8 autres positionnements, et branche `accommodation_positionings_any` en **ET** avec la nature. Après commit : `NOTIFY pgrst, 'reload schema'`. La migration est fail-closed sur le catalogue, la RLS, les policies, l'absence de positionnement restant dans `object_taxonomy` et le branchement RPC.

**Note d'ordonnancement** : `tests/test_taxonomy_accommodation_vocabulary.sql` est joué **après taxo5**. Le snapshot `taxo` contient déjà les quatre nœuds HPA créés par taxo5, mais leurs nouvelles familles n'existent qu'après cette étape ; exécuter la garde globale juste après taxo4 produirait donc un faux échec sur cet état intermédiaire. La migration taxo4 conserve sa propre garde bornée, puis le test permanent réaffirme l'invariant complet une fois taxo5 appliquée.

14a. `migration_media_visibility_gate.sql` — **§59 media.visibility gate** (closes the §51-deferred field gate, found again by the §05 Médias editor-review consumer sweep): (A) `read_media`'s published arm composes `(visibility IS NULL OR visibility = 'public')` (§49 doctrine — the flag composes, never substitutes; BOTH the object leg and the place leg) — pre-14a, anon direct PostgREST could read 'private'/'partners' media rows of PUBLISHED objects; extended arm unchanged (the §05 editor loads private/unpublished rows). (B) `update_object_cached_main_image()` + the `maintenance.sql` sweep add the same filter to the is_main pick — a private cover could otherwise become the PUBLIC card image (`object.cached_main_image_url` feeds the explorer cards/map); the migration recomputes any cache the new filter invalidates (0 live). **NULL ≈ public for media** (matches `get_object_resource`/`get_media_for_web` and the 4014 NULL live rows = the public galleries; deliberately unlike `object_description` where NULL is extended-only). Live magnitude at gate time: 0 private/partners rows ⇒ forward-looking (8v/8w precedent), closed BEFORE the §05 visibility select puts real private rows in the table. After step 4 (rls_policies) + step 6 (`current_user_extended_object_ids`). Folded into `rls_policies.sql` + `schema_unified.sql` + `maintenance.sql` ⇒ idempotent no-op on fresh. Live-applied as MCP migration `media_visibility_gate`. Covered by `tests/test_media_visibility_gate.sql`.

14b. `migration_seed_drift_fix_legaltype_weekday.sql` — **§68 ref-seeding audit live↔source seed-drift reconcile** (post-seed fixup; **no-op on a fresh DB**): (1) inserts `ref_legal_type('raison_sociale', …)` — canonical in `schema_unified.sql` (17 codes) but missing on live (16); idempotent `ON CONFLICT (code) DO NOTHING` (an `object_legal` row keyed to it would FK-fail on live). (2) backfills `ref_code.dow_number` (ISO Mon=1..Sun=7) for `domain='weekday'`, which was NULL on live **and** on fresh because the `schema_unified.sql` backfill UPDATE runs *before* `seeds_data.sql` inserts the weekday rows (mis-ordered) — `seeds_data.sql` is fixed to set `dow_number` at insert time, so this UPDATE only touches pre-existing rows. After step 11 (`seeds_data.sql`) + step 1 (`ref_legal_type`). Live-applied as MCP migration `seed_drift_fix_legaltype_weekday_dow` (verified: legal_type 16→17, weekday dow_number 7 NULL→0). Idempotent.

14c. `migration_room_type_bed.sql` — **§72 structured bed list (Phase 2 — room descriptive)** (folded into `schema_unified.sql` / `rls_policies.sql` / `seeds_data.sql` ⇒ **no-op on a fresh DB**): adds (1) the `bed_type` FK-target `ref_code` partition (`ref_code_bed_type` + `id`/`code` uniques + the house RLS pair — mirrors `ref_code_room_type`; on fresh the dynamic partition loop in `rls_policies.sql` also covers it), (2) ~10 seeded `bed_type` codes + en/es i18n (deduped by the code-unique), and (3) `object_room_type_bed` (room → bed type + `quantity`/`position`, composite PK — sibling of `object_room_type_amenity`) with the §38 split read gate + the per-command canonical write triple (outer columns table-qualified per §55; NEVER `FOR ALL`). The editor loads/saves it via direct PostgREST like the amenity/media room links. After step 1 (`schema_unified.sql`), step 6 (`rls_policies.sql` — `current_user_extended_object_ids` / `user_can_write_object_canonical`), step 11 (`seeds_data.sql`). Live-applied as MCP migration `room_type_bed_structured` (verified: 10 codes + i18n, 4 policies = 1 read + 3 per-command, 0 FOR ALL, RLS on; security advisor clean). Idempotent. Covered by `tests/test_room_type_bed.sql`.

14d. `migration_classification_labels_expansion.sql` — **§71 §08 catalogue expansion** (folded into `seeds_data.sql` ⇒ **no-op on a fresh DB**): seeds the classements/labels the OTI was missing in the §08 « Classifications & distinctions » editor — **5 official Atout France classements** (`residence_tourisme_stars`, `village_vacances_stars`, `auberge_collective_stars`, `prl_stars` @ 1–5★ ; `ot_category` @ cat I/II/III) + **7 quality labels** (`monument_historique` classé/inscrit, `musee_de_france`, `jardin_remarquable`, `maison_des_illustres`, `accueil_velo`, `tables_auberges` 7 cat., `logis` multiple cheminées/cocottes) + a `charme` value on the existing `qualite_tourisme_reunion` (« QTIR de Charme »). **National « Qualité Tourisme™ » is NOT re-seeded** — it already exists as `LBL_QUALITE_TOURISME` (and its successor `LBL_DESTINATION_EXCELLENCE`), made §08-editable by §71 E. All `is_distinction=TRUE`, `display_group ∈ {official_classification, quality_label}` ⇒ surfaced by the §08 catalog-driven picker automatically; §10 (accessibility) untouched, §11 sustainability *labels* now §08-editable per §71 E. After step 11 (`seeds_data.sql`). i18n FR-only (audit §68 deferral). Live-applied as MCP migration `classification_labels_expansion` (then §71 E removed the `qualite_tourisme` duplicate; live now: 10 classements + 13 labels qualité + 9 labels durabilité editable in §08). Idempotent. Covered by `tests/test_classification_labels_expansion.sql` (asserts 7 quality labels).

14f. `migration_amenity_popularity_order.sql` — **§73 amenity « industry popularity » order**: seeds `ref_amenity.position` (global rank by `COUNT(object_amenity)` desc) and `ref_code_amenity_family.position` (family rank by total usage) so the §06 room **equipment picker** can group amenities by family (collapsible) and order them most-common-first instead of alphabetically. Consumed only by the room picker (`buildRoomAmenityGroups` respects `position`); §10/§05 keep their alphabetical `buildAmenityGroups`, so they are visually unchanged. **Data fixup, idempotent** (recomputes the full ranking each run), **reversible** (`SET position = 0`). **USAGE-DERIVED ⇒ a fresh DB (no objects/usage) ranks deterministically by id, not by usage** — a cosmetic ordering divergence vs live, not a schema one (the fresh-apply gate does not assert position values). After step 11 (`seeds_data.sql`) + any amenity import. Live-applied as MCP migration `amenity_popularity_order` (verified: `parking` → position 1, family `outdoor` → 1). No PostgREST reload (data only).

14g. `migration_amenity_room_scope.sql` — **§75 room-relevant amenity scope**: sets `ref_amenity.scope = 'both'` for ~30 room-relevant amenity codes (Wi-Fi, TV, clim, kitchenette/fridge/microwave, douche, sèche-cheveux, linge, coffre-fort, balcon…) so the §06 room equipment picker — which filters `scope IN ('room','both')` — shows **only** room-relevant amenities and hides the establishment-level ones (Bar, Restaurant, Parking, the 43 accessibility items, sports…). `'both'` (not `'room'`) is deliberate so they stay in the §10/§05 OBJECT picker (`scope IN ('object','both')`) ⇒ **no existing `object_amenity` selection is orphaned** (towels/shower/kitchenette have 233/229/272 object-level uses). The other 106 amenities stay `'object'`. **Data fixup, idempotent, reversible** (`SET scope='object'`); **code-list-derived ⇒ deterministic, so fresh == live** (unlike the §73 usage order). After step 11 (`seeds_data.sql`). Live-applied as MCP migration `amenity_room_scope` (verified: room picker 136 → 30 amenities, 0 object-level leaks). No PostgREST reload (data only).

14e. `documents_bucket.sql` — **§71 C justificatif storage**: creates the public `documents` bucket (mirrors `media_bucket.sql`) for §08 classification/label justificatifs — PDF (`application/pdf`, stored as-is) + scanned images (`image/jpeg`, re-encoded + EXIF-stripped by the route's shared image pipeline), 10 MB cap. Write access restricted to `service_role` (RESTRICTIVE `documents_no_anon_write` ANDs with the media one — both buckets closed to anon/authenticated direct writes); public read. All writes go through `/api/document/upload`, which authorizes the caller (`user_can_write_object_canonical`) then creates the `ref_document` row (`object_classification.document_id`). Idempotent. Live-applied as MCP migration `documents_bucket`. Order-independent (a storage bucket has no schema deps).

A1. `avatars_bucket.sql` — **User profile pictures**: creates the public `avatars` bucket for the "Mon compte → Profil" avatar upload — images only (`image/jpeg`/`png`/`webp`, 5 MB cap; re-encoded ≤ 512 px + EXIF/GPS-stripped by the shared `processImage` pipeline). Write access restricted to `service_role` (RESTRICTIVE `avatars_no_anon_write` ANDs with the media/documents ones — anon/authenticated writes require `bucket_id NOT IN ('media','avatars')`); public read. All writes go through `/api/avatar/upload`, which authorizes **as the caller** (self only — one immutable key per upload, `{user_id}/avatar-{uuid}.jpg`, derived server-side from the JWT `user.id`, never the request body; objects already at `{user_id}/avatar.jpg` stay readable; replaced generations remain discoverable by their exact owner prefix in Storage metadata; the companion SQL inventory must be integrated before GDPR activation) then persists `app_user_profile.avatar_url` (self-update RLS `id = auth.uid()`; cache-busted via a `?v=` query param). Same single-writer + metadata-strip invariant as media (CLAUDE.md §59) — a user's selfie can carry GPS EXIF. Idempotent. Live-applied as MCP migration `avatars_bucket`. Order-independent (a storage bucket has no schema deps).


Avatar generation companion (HOLD, no activation): `supabase/migrations/20261108073355_gdpr_avatar_inventory.sql` reuses the existing 19a tasks. Apply after the closed durable/provenance migration and before deploying the new avatar route, then run `Base de donnée DLL et API/tests/test_gdpr_avatar_inventory.sql`. The composed user erasure body calls `internal.gdpr_enqueue_avatar_inventory(v_operation_id, v_user_id)` after historical avatar tasks and before `auth_delete`/final report; the manifest places principal, inventory and in-flight migrations before the three targeted tests. The inventory accepts classic `storage.objects` without `archived_at`/`is_delete_marker` and hosted Storage with them; when present, archived rows and delete markers remain excluded through a row-JSON projection, with the exact bucket/owner-key predicates unchanged. The same SQL test runs against both schemas in owned native fixtures, without altering the Storage table. The service-only `api.avatar_upload_allowed(uuid)` blocks new route requests while a user operation has pending/failed tasks; missing/ambiguous capability returns the existing upload failure without Storage/profile effects. This precheck does not drain an upload already in flight. The saved catalogue205 restrictive policy blocks direct anon/authenticated writes, but service-role/S3/signed-token/old-writer fences require separate operational evidence; an old container's removal alone is insufficient. No automatic rollback or compensation deletes a file after an uncertain profile ACK, and no unconditional HTTP207 is introduced. START/status remain closed until the full integrated erasure and concurrency gates are reviewed and qualified.


Avatar in-flight companion (HOLD): `supabase/migrations/20261108073400_avatar_upload_intents.sql` creates only a private per-attempt avatar receipt and two service-only route RPCs. The composed erasure body calls `internal.gdpr_assert_no_avatar_upload(p_subject_id::uuid)` for a user AFTER caller/input validation but BEFORE inserting the erasure log or any mutation. It shares the exact per-user advisory lock with begin/complete, and requires READ COMMITTED; repeated upload UUIDs are always refused, including unfinished ones. The route waits for an exact durable begin ACK before Storage, then completes the same byte/path binding only after Storage and profile ACKs; after completion no write remains. An uncertain Storage/profile outcome leaves the intent engaged without expiry or adoption. After taking that same subject lock, begin also requires a live `auth.users` row with `deleted_at IS NULL`: an old HTTP request cannot be admitted after terminal Auth deletion even when every cleanup task is succeeded. No application profile is required for this check, preserving invited accounts and the admin upsert path. Do not clear such a row until a separate operator has proved the original producer terminal and reconciled the actual file/profile; this source provides no recovery writer. The existing upload error labels are retained. Compose principal provenance → avatar inventory → in-flight companion → tests (CLI versions 20261108070035 → 20261108073355 → 20261108073400). Run `tests/test_avatar_upload_intents.sql` and the two-session native witness; neither substitutes for integration of the guard in the full erasure RPC. START/status stay closed. The proof covers the sole normal avatar route and the installed restrictive client policies; privileged external operators remain an operational constraint. The B1 mail fallback is pre-GDPR-activation only and is not a valid application rollback after activation of this avatar fence.

A2. `branding_assets_bucket.sql` — **White-label brand logo**: creates the public `branding-assets` bucket for the Settings → branding logo upload — images only (`image/jpeg`/`png`/`webp`, 5 MB cap; re-encoded ≤ 1024 px + EXIF/GPS-stripped by the shared `processImage` pipeline with `outputFormat: 'preserve'` so PNG/WebP **transparency survives** — a logo must not be flattened onto an opaque JPEG). Write access restricted to `service_role` (RESTRICTIVE `branding_assets_no_anon_write` ANDs with the media/avatars/documents ones — anon/authenticated writes require `bucket_id NOT IN ('media','avatars','documents','branding-assets')`); public read (the login page loads the logo pre-auth via `api.get_public_branding` → `logo_public_url`). All writes go through `/api/branding/logo/upload`, which authorizes **as the caller** via `api.is_platform_admin()` — the SAME predicate that gates `api.upsert_app_branding` — then uploads service-role and returns `{logoStoragePath, logoPublicUrl, logoMimeType}` for `saveBrandingSettings` to pass to `upsert_app_branding` (the route does NOT write the branding row). This replaces the OLD off-pattern direct browser-client upload in `branding.ts` (which failed "Bucket not found", and would have failed RLS even with the bucket created — the browser client has no permissive write policy on any bucket). Same single-writer invariant as media/avatars (CLAUDE.md §59). Idempotent. Live-applied 2026-07-03 (bucket + 2 policies). Order-independent (a storage bucket has no schema deps; the admin gate lives in the route, not the bucket policy). **NB** the `ui_whitelabel_branding.sql` section 8 commented-out bucket block is superseded by this file (which adds the RESTRICTIVE deny + service-role write the inline block lacked).

14h. `migration_tags_create_and_order.sql` — **§09 « Tags & étiquettes » editor redesign — backend** (folded into `api_views_functions.sql` ⇒ **no-op on a fresh DB**): adds (1) `api.create_tag(p_anchor_object_id, p_name, p_color)` — dedup-guarded GLOBAL tag creation (`SECURITY DEFINER`, gated per-object by `internal.workspace_assert_can_write_object` = `user_can_write_object_canonical`; `ref_tag` is admin-write RLS so editor-facing creation MUST be a DEFINER fn). Dedup on `ref_tag.name_normalized` (STORED generated col, NOT `ON CONFLICT(slug)` — slug UNIQUE is case-sensitive + `idx_ref_tag_slug_ci` is non-unique), insert-or-return-existing; slug derived inline (no `api.slugify`); `gen_random_uuid()`; `created_by` set. (2) `api.set_tag_color(p_anchor_object_id, p_tag_id, p_color)` — sets a tag's GLOBAL color, same gate. **Color is a HEX `#rrggbb`** (100% of live `ref_tag.color` data is hex — the named-variant set was frontend-fallback fiction; verified 16/16 hex); both RPCs validate `^#[0-9a-f]{6}$`, create defaults to `#64748b`. (3) `api.get_object_tags_compact` re-ordered by **`tag_link.position`** (per-object §09 priority) instead of global `ref_tag.position`. ⚠ **THREE-SITE order change (deploy-integrity):** the tag aggregate is inlined as a `tags` CTE in three live sites — this fn, the `get_object_cards_batch` baseline (`api_views_functions.sql`), and its **SECURITY DEFINER override** at manifest **8j** (`migration_cards_batch_authorize_definer.sql`, the LIVE body serving the Explorer grid). 8j's file was **edited in place** (same `tl.position` change) and **re-applied** to live alongside this migration. A 4th site, `api.get_object_resource`, was deployed separately: its structured-beds change (commit ecf6ed8) went live in the §72 pass, and its tag-order line was deployed **2026-06-15** (MCP migration `get_object_resource_tag_order` — guarded surgical replace; verified `tl.position` present + beds intact). All 4 sites now order tags by `tag_link.position`. The `0029_authenticated_security_definer_function_executable` advisor on the two RPCs is expected (§36 class). After step 1 (`schema_unified.sql`), step 4 (`migration_permission_write_paths.sql` — `workspace_assert_can_write_object`/`user_can_write_object_canonical`), and the api functions file. Live-applied as MCP migrations `tags_create_and_order` + `tags_color_hex` (RPC hex fix) + `cards_batch_tag_order` (8j override re-apply). Idempotent (`CREATE OR REPLACE`). Covered by `tests/test_create_tag.sql`, `tests/test_set_tag_color.sql`, `tests/test_object_tags_compact.sql`. Decision log §76.

14i. `migration_opening_period_type.sql` — **§81 explicit, admin-extensible opening-period type** (the §14 editor «périodes d'ouverture» now requires picking a type instead of inferring it from the label): adds (1) the `opening_period_type` FK-target `ref_code` partition (`ref_code_opening_period_type` + `id`/`code` uniques + the house RLS pair — mirrors `ref_code_opening_schedule_type`), (2) **4 seeded types** with a ribbon colour + `metadata.all_year` flag in metadata (`high_season` teal, `mid_season` amber, `off_season` slate, `year_round` green `{all_year:true}` — admin can add more), (3) `opening_period.period_type_id` **nullable** FK (the 191 legacy periods stay valid → the UI falls back to label-inference until they are edited, which then requires a type), and `CREATE OR REPLACE` of (4) `api.save_object_openings` (resolves `period_type_code → id`, mirrors the schedule-type lookup) + (5) `api.build_opening_period_json` (emits `period_type_code` + `all_years` so the editor round-trips). The frontend reads the catalog via a direct `ref_code` select (domain filter, like §41 zones). The selected **type drives the date UI**: an `all_year` type means "no dates", others are dated. After step 1 (`schema_unified.sql` — `ref_code` parent + `opening_period`), the api functions file (`api_views_functions.sql`) + `object_workspace_safe_write_rpcs.sql` (the `CREATE OR REPLACE` overrides their bodies), and step 11 (`seeds_data.sql`). Validated transactionally (apply → `RAISE` → rollback) then live-applied as MCP migration `opening_period_type` (verified: 4 seeds + colours, FK column + enforcement, `build_opening_period_json` emits `period_type_code`, anon read / write-deny; security advisor clean). Idempotent. Covered by `tests/test_opening_period_type.sql`. Decision log §81.

14j. `migration_gdpr_erasure.sql` — **Art. 17 effacement / anonymisation** (plan `docs/conformite-rgpd/PLAN_effacement_art17.md`, décisions D1–D4). Ajoute (1) `gdpr_erasure_log` (registre de preuve ; RLS lecture superuser, écriture DEFINER seulement), (2) `audit.redact_subject(table,key,val,cols[])` — retire les clés PII de `audit.audit_log.before_data/after_data` en matchant `row_pk` OU le contenu `before_data` (capture les lignes DELETE dont la PK ne porte pas la FK), (3) `api.rpc_gdpr_erase_subject(kind,id,mode,reason)` `SECURITY DEFINER`, garde `api.is_platform_superuser()` avec contournement « connexion privilégiée sans JWT » (migration/test/psql). Proportionné (agit PAR SUJET, ne balaie jamais le référentiel public) : kinds actor (Tier A : identité+canaux+consentements+CRM) / incident / review / object_legal / contact_channel / user. Anonymisation par défaut (tombstone, FK préservées) ; `delete` = cascade dure. Retourne les URLs Storage à supprimer côté serveur (média = string sans FK). After step 1 (infra audit + tables PII) + step 4 (`api.is_platform_superuser`). **Live-applied 2026-06-16 as MCP migration `gdpr_erasure`** (vérifié au préalable en `BEGIN…(DDL+test)…ROLLBACK` = `VERIFICATION PASSED` ; post-apply : 3 objets présents, RLS on `gdpr_erasure_log`, advisor sécurité = uniquement le `0029_*_security_definer_function_executable` attendu sur le RPC — classe §36). **Folded into `schema_unified.sql`** (table + `ENABLE RLS` + grants + the 2 functions, placed AFTER the file's `SELECT audit.attach_missing_triggers()` call ON PURPOSE so `gdpr_erasure_log` is NOT auto-audited = matches live) + **`rls_policies.sql`** (the `gdpr_erasure_log_admin_read` SELECT policy — needs `api.is_platform_superuser`, defined in that file) ⇒ **fresh==live**, idempotent no-op on a fresh build. The Storage strip + `auth.users` delete live in `src/app/api/rgpd/erase/route.ts`. Idempotent (`CREATE TABLE IF NOT EXISTS` + `CREATE OR REPLACE`). Couvert par `tests/test_gdpr_erasure.sql`. Fold verified (transient parse-check on live: `FOLD OK`, policy resolves). **⚠ CAVEAT DE REJEU — 18a §8.5 est le DERNIER mot sur `api.rpc_gdpr_erase_subject`.** Ce fichier porte une troisième rédaction, plus ancienne, **sans** la branche acteur qui délie le compte portail (`UPDATE app_user_profile SET actor_id = NULL`). Signature identique (`TEXT,TEXT,TEXT,TEXT`) ⇒ un rejeu **isolé** sur une base où 18a est appliqué écrase le déliage **sans lever**, et l'effacement Art. 17 d'un acteur laisse son compte portail ouvert sur sa fiche. Le step CI *RGPD mirror alignment* ne garde que `ci_fresh_apply.sql` : **il ne voit pas un rejeu manuel.** Une bannière est posée en tête du fichier lui-même.

14j. `migration_pricing_vocabulary.sql` — **§83 §13 « Tarifs & extras » two-axis vocabulary** (the §13 editor now distinguishes the PUBLIC from the TYPE of tariff): adds (1) the `price_type` `ref_code` partition (`ref_code_price_type` + `id`/`code` uniques + the house RLS pair — mirrors every other ref_code partition; the parent's `(domain,code)`/`(domain,parent_id)` indexes propagate automatically), (2) **8 seeded types** (`principal`/`option`/`menu`/`pack`/`abonnement`/`taxe`/`caution`/`devis`) stored in the already-wired but unused **`object_price.indication_code` text column — NO new column, NO `save_object_commercial` change** (the saver already persists `indication_code`); a `COMMENT ON COLUMN` documents the repurpose, (3) **price_unit +10** (par chambre / logement entier / personne·jour / véhicule / entrée·billet / séance / couvert / an / unité / trajet → 20 total) and **price_kind +5** audiences (bébé / jeune·junior / scolaire / abonné / demandeur d'emploi → 15 total), (4) **`position` set on all three domains** (previously all NULL → unordered dropdowns). The editor reads the three catalogs via direct `ref_code` selects (domain filter, like §41 zones / §81 opening types); the frontend §13 became modal-driven (PricingLineEditModal / DiscountEditModal + compact lists) and dropped the write-trap «Politique & règles» block. **0 `object_price` rows live ⇒ greenfield, no data migration.** After step 1 (`schema_unified.sql` — `ref_code` parent + the partition/index fold) and step 11 (`seeds_data.sql` — the seed rows + positions). Live-applied as MCP migration `pricing_vocabulary_price_type` (verified: 3 domains 8/20/15 rows, all positioned + ordered, anon read of `price_type` OK). Idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`, `WHERE NOT EXISTS` seeds, `IS DISTINCT FROM` position update). Frontend covered by `pricing-row.test.ts`, `widgets/PricingLineEditModal.test.tsx`, `widgets/DiscountEditModal.test.tsx`, `SectionPricing.test.tsx`. Decision log §84.

14k. `migration_object_stay_policy.sql` — **§85 accommodation stay policy (heure d'arrivée / départ)**: adds `object_stay_policy` (per-object: `check_in_from`/`check_in_until`/`check_out_until` time + `conditions` text), a direct sibling of `object_pet_policy`/`object_group_policy`. For lodging (HEB) a whole-rental has a check-in window + check-out deadline, not weekly desk hours — so this is surfaced in **§06** next to the group/pet policies (the §64 HEB home); §14's weekly opening grid is KEPT for everyone (some places still refuse arrivals on certain days). Mirrors `object_pet_policy` exactly: §38 split read gate + per-command `canonical_ins/upd/del` write family (NEVER FOR ALL), `update_..._updated_at` + `trg_audit_...` triggers, house DML grants (RLS-gated). Read + write go through **direct PostgREST** (the §40/§41 child-table precedent: loader direct-selects `object_stay_policy`, saver direct upsert/delete gated by the canonical RLS) ⇒ **NO change to `save_object_commercial` or `get_object_resource`**. After step 1 (`schema_unified.sql` — `object`) + step 6 (`rls_policies.sql` — `current_user_extended_object_ids`/`user_can_write_object_canonical`) + the audit infra (`audit.log_row_changes`). Validated transactionally (apply → `RAISE` → rollback: 4 policies, 2 triggers, FK enforced, anon reads only the published parent / write denied) then live-applied as MCP migration `object_stay_policy`. Idempotent (`CREATE TABLE/POLICY/TRIGGER IF NOT EXISTS`/DROP-then-CREATE). Covered by `tests/test_object_stay_policy.sql`. Frontend: `stayPolicy` on the capacity-policies module + the §06 « Arrivée & départ » `StayPolicyButton`. Decision log §85.

14l. `migration_actor_address_kind.sql` — **§19 prestataire postal addresses** (folded into `seeds_data.sql` ⇒ **no-op on a fresh DB**): seeds an `'address'` `contact_kind` so a prestataire (actor) can hold one or more POSTAL ADDRESSES as `actor_channel` rows, authored from the §19 "Suivi prestataire" fiche (`CrmActorEditModal` "Adresses" section) through the existing `api.save_actor_channel` / `api.delete_actor_channel` RPCs — **no new table**, addresses reuse the channel CRUD + RLS. `ref_code_contact_kind` is a PARTITION OF `ref_code` FOR VALUES IN (`'contact_kind'`), so the INSERT routes to the partition and satisfies `actor_channel.kind_id`'s FK. After step 11 (`seeds_data.sql`). Live-applied as MCP migration `actor_address_contact_kind` (verified: row present in `ref_code_contact_kind`). EN/ES i18n deferred (FR-only; joins the open i18n backlog). Idempotent (`ON CONFLICT DO NOTHING`). Decision log §89.

14m. `migration_object_web_channel.sql` — **§90 object-scoped online presence (réseaux sociaux + distribution OTA)**: adds `object_web_channel` (object → a `social_network` OR `distribution_channel` `ref_code` kind + URL `value` + `is_public` field-level flag + `position`). **Single table for BOTH ref_code domains** because a single FK cannot target two partitions and `ref_code_distribution_channel` doesn't exist (those rows live in the `ref_code_other` DEFAULT partition): the table carries `(kind_id, kind_domain)` with a **COMPOSITE FK `(kind_id, kind_domain) → ref_code(id, domain)`** (the partitioned PARENT's PK; PG12+) + a `CHECK kind_domain IN ('social_network','distribution_channel')` — no partition surgery. RLS mirrors `contact_channel`: §49 split read gate (the `is_public` flag COMPOSES inside the published arm, never substitutes; outer columns table-qualified per the silent-rebinding gotcha) + per-command canonical write triple (`canonical_ins/upd/del_object_web_channel`, predicate `api.user_can_write_object_canonical`; **NEVER FOR ALL**), `update_..._updated_at` + `trg_audit_...` triggers, house DML grants (RLS-gated). Read goes through **`api.get_object_resource`** (new `web_channels` key, same read gate — folded into `api_views_functions.sql`, deployed live by surgical `pg_get_functiondef` replace) so the PUBLIC drawer renders it; the editor §03 load/save use **direct PostgREST** (the §40/§41 child-table precedent). **Retires the §20 "Distribution & réseaux sociaux" editor section** — it projected the OPERATOR actor's `actor_channel` (which can hold neither domain ⇒ structurally always empty). After step 1 (`schema_unified.sql` — `object` + `ref_code`), step 6 (`rls_policies.sql` — `current_user_extended_object_ids`/`user_can_write_object_canonical`), and the api functions file (`api_views_functions.sql`). Validated transactionally (apply → assertions → ROLLBACK = `VERIFICATION PASSED`) then live-applied as MCP migrations `object_web_channel` + `get_object_resource_web_channels` (verified: 4 policies = 1 read + 3 per-command, 0 FOR ALL, 2 triggers, composite FK accepts both domains + rejects mismatch, read path emits `web_channels`; security advisor clean). Idempotent. Covered by `tests/test_object_web_channel_read_gate.sql`. Decision log §90. **Fold into `schema_unified.sql`/`rls_policies.sql`/`migration_write_policy_percommand.sql` deferred** (incremental layer, like 14k `object_stay_policy`).

14o. `migration_opening_period_recurrence.sql` — **§14 opening periods: explicit recurrence + priority cascade** (14n is the §17 membership migration — §91). Replaces the editor's broken date model (a "Haute saison" set to dated `all_years=FALSE` never recurred; the `allYears` TS flag was conflated with "no dates"; the "Période (cycle)" bucket dropdown was a mislabeled cosmetic). Adds (1) `opening_period.is_closure BOOLEAN NOT NULL DEFAULT FALSE` (+ partial index `idx_opening_period_is_closure`) — the **closure layer**; (2) `api.opening_period_rank(is_closure,all_years,date_start,date_end)` → 4 closure / 3 fixed / 2 cyclic / 1 base, and `api.opening_period_width(...)` (narrower window wins at equal rank); (3) `api._covered_days` + `api.periods_partial_overlap` + `api.assert_no_period_overlap(jsonb)` — the **anti-overlap guard** (same-layer partial cross rejected `ERRCODE 23514`, **nesting tolerated**, closures excluded; SQL mirror of the pure TS `periodsPartialOverlap`); `CREATE OR REPLACE` of (4) `api.refresh_open_status` — was an OR of all active periods, now picks the **most-specific active period per object** (DISTINCT ON rank DESC, width ASC) and an active closure **forces closed** (stays set-based; §37 timezone perf preserved); (5) `api.save_object_openings` — `PERFORM api.assert_no_period_overlap` + persists `is_closure`; (6) `api.build_opening_period_json` — emits `is_closure`. Recurrence is DERIVED from the existing triple: base=`all_years=TRUE`+no dates, **cyclic**=`all_years=TRUE`+dates in **sentinel year 2000** (wrap déc→fév → end in 2001, satisfies the existing `CHECK date_end>=date_start`), fixed=`all_years=FALSE`+dates. (7) **Retires the `year_round` opening_period_type** (redundant with the "Toute l'année" recurrence mode; `DELETE … WHERE NOT EXISTS(period_type_id ref)` — 0 typed live ⇒ safe). The 187 live periods are all base ⇒ **0 backfill, behaviour preserved**. After step 1 (`schema_unified.sql` — `opening_period`, `refresh_open_status`, `is_opening_period_active_on_date`), the api functions file (`api_views_functions.sql` — `build_opening_period_json`), `object_workspace_safe_write_rpcs.sql` (`save_object_openings`), and **after 14i** (`migration_opening_period_type.sql`, which this `CREATE OR REPLACE`-overrides for the two RPCs). Live-applied 2026-06-17 as MCP migration `opening_period_recurrence` (+ a follow-up `execute_sql` for `save_object_openings`); verified transactionally on live (pure-fn assertions + engine base-open/closure-forces-closed + build_json `is_closure`, all rolled back; `refresh_open_status` re-run = 45/362 open, 187 periods intact, 3 period types). Idempotent (`ADD COLUMN/CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE`, guarded `DELETE`). Covered by `tests/test_opening_recurrence.sql`. Spec `docs/specs/2026-06-17-opening-periods-recurrence-design.md`, plan `docs/plans/2026-06-17-opening-periods-recurrence-plan.md`. Decision log §92. **Fold into `schema_unified.sql`/`api_views_functions.sql`/`object_workspace_safe_write_rpcs.sql` deferred** (incremental layer, like 14k/14m).
14p. `migration_opening_open_without_hours.sql` — **§14 « ouvrir un jour sans horaires » (par jour, persisté — §93)** : `CREATE OR REPLACE api.get_opening_slots_by_day` n'émet plus QUE les jours OUVERTS (un weekday rattaché à un `opening_time_period` non fermé) ; un jour ouvert SANS `opening_time_frame` ressort `[]` = **ouvert sans horaire précis** (hôtel/location : arrivée/départ libres) ; les jours fermés/absents sont omis. **Byte-équivalent** sur les données existantes (les 254 time_periods live ont tous des frames ; 0 ouvert-sans-frame, 0 `closed=TRUE` ; vérifié 0 écart `old∖[] == new` sur 187 périodes) ⇒ le nouveau cas n'apparaît qu'avec le front. **AUCUN changement `save_object_openings`** (il insère déjà la ligne `opening_time_period`+`opening_time_period_weekday` même avec `time_frames` vide). Front : `buildOpeningsPayload` ne sérialise QUE les jours ouverts (jour fermé = omis ; jour ouvert sans heures = `closed:false` + `time_frames:[]`), `buildWorkspaceOpeningWeekdaysFromCanonical` conserve les `[]` (1 slot vide au lieu de jeter le jour), `periodDayHours`/§14 affichent « Ouvert · sans horaire » au lieu de « Fermé ». **DÉPLOYER CE SQL AVANT le front** (ancien front + ce SQL = no-op sur l'existant ; nouveau front + ANCIEN SQL = tous les jours sans frame vus comme ouverts). After the api functions file (`api_views_functions.sql`). Live-applied 2026-06-17 (MCP migration `opening_slots_open_without_hours`) ; vérifié transactionnellement (jour ouvert-sans-frame ⇒ `[]`, jour fermé omis, jour à heures conservé ; ROLLBACK). Idempotent (`CREATE OR REPLACE`). Couvert par `tests/test_open_without_hours.sql`. Decision log §93. **Folded into `api_views_functions.sql`.**

14q. `migration_object_external_id_writes.sql` — **§22 « Identifiants externes » CTA fonctionnel (tranche A — folded into `api_views_functions.sql` ⇒ no-op on a fresh DB)**: adds the two admin-gated write RPCs the table never had (`object_external_id` shipped `admin_*` per-command RLS + 0 write RPC). (1) `api.rpc_upsert_object_external_id(p_object_id, p_source_system, p_external_id, p_last_synced_at)` — `SECURITY DEFINER` (bypasses the table's `admin_*` RLS ⇒ the in-function gate IS the boundary), gate = `api.is_platform_superuser() OR api.current_user_admin_role_code() IS NOT NULL` else `RAISE FORBIDDEN`; `organization_object_id := api.current_user_org_id()` (the client NEVER chooses the org); rejects canonical sources (`upper(source_system) IN ('OTI','SU')` OR `lower(source_system) LIKE '%canonical%'` ⇒ `CANONICAL_SOURCE`); `INSERT … ON CONFLICT (object_id, organization_object_id, source_system) DO UPDATE` (respects `uq_object_external_id_object_org_source`); `gen_random_uuid()`; `SET search_path = public, api, internal`. (2) `api.rpc_delete_object_external_id(p_id)` — same admin gate; the row must belong to `current_user_org_id()` (platform superuser may delete any non-canonical row) and must not be canonical. (3) `api.current_user_is_org_admin()` — tiny boolean helper mirroring the gate, consumed by the front to drive `permissions.syncIdentifiers.canDirectWrite`. All three `REVOKE … FROM PUBLIC, anon` + `GRANT … TO authenticated, service_role`. The `0028/0029_*_security_definer_function_executable` advisor on the RPCs is **expected** (§36 class — public-executable DEFINER that self-authorizes). After step 1 (`schema_unified.sql` — `object_external_id` + `uq_object_external_id_object_org_source`) and step 6 (`rls_policies.sql` — `api.is_platform_superuser` / `api.current_user_admin_role_code` / `api.current_user_org_id`). Idempotent (`CREATE OR REPLACE`). Covered by `tests/test_object_external_id_writes.sql`. Decision log §A1.

14r. `migration_object_version_read_restore.sql` — **§3.C éditeur « Versions / historique » (tranche C — folded into `api_views_functions.sql` ⇒ no-op on a fresh DB)** : 3 RPC `SECURITY DEFINER` sur la table `object_version` existante (snapshot JSONB append-only capté par `save_object_version`). (1) `api.get_object_versions(p_object_id, p_limit, p_offset)` — authorize-once (§36 : `p_object_id IN api.current_user_readable_object_ids()` sinon `RAISE 42501`) ; auteur résolu via `app_user_profile.display_name` ; `changed_fields` = clés du `data` qui diffèrent de la version précédente (`LAG(data) OVER version_number`) MOINS la liste cache/`updated_at`/`current_version`/`updated_by`/identité/colonnes générées (la même que `save_object_version` ignore, étendue aux clés identité/audit/`name_normalized`/`name_search_vector` — **byte-identique à `DIFF_IGNORE_KEYS` dans `bertel-tourism-ui/src/services/object-versions.ts`, à garder en lockstep**). (2) `api.get_object_version_snapshot(p_object_id, p_version_number)` — même authorize-once ; renvoie le `data` jsonb. (3) `api.rpc_restore_object_version(p_object_id, p_version_number)` — gate `api.user_can_write_object_canonical` ; `UPDATE object` sur les **colonnes canoniques inscriptibles uniquement** (liste explicite : object_type/name/business_timezone/commercial_visibility/region_code/updated_at_source/secondary_types/extra/name_i18n) ; EXCLUT `id`, `current_version`, `created_at/by`, `updated_at`, `is_editing`, tous les `cached_*`, les colonnes générées (`name_normalized`/`name_search_vector`), et **`status`** (le changement de statut passe par `rpc_set_object_status`/`rpc_publish_object` ; `trg_guard_object_status_change` est `BEFORE UPDATE OF status` ⇒ ne pas lister `status` l'évite). Le trigger `save_object_version` capte une **nouvelle** version pour cet UPDATE (append-only ; restaurer = nouvelle version, pas de réécriture du passé). Grants : `REVOKE … FROM PUBLIC, anon` puis `GRANT … TO authenticated, service_role` ; l'advisor `0028/0029_*_security_definer_function_executable` sur les 3 RPC est **attendu** (§36). After step 1 (`schema_unified.sql` — `object`/`object_version`/`save_object_version`/`app_user_profile`), `migration_cards_batch_authorize_definer.sql` (`api.current_user_readable_object_ids`), `migration_permission_write_paths.sql` (`api.user_can_write_object_canonical`), et la api functions file (`api_views_functions.sql`). Idempotent (`CREATE OR REPLACE` + grants gardés). Couvert par `tests/test_object_version_read_restore.sql`. **Folded into `api_views_functions.sql`.** Decision log §C.

14s. `migration_metric_snapshot.sql` — **Brique 2 registre temporel (table)** : `public.metric_snapshot`
(long-format `(snapshot_date,scope,scope_key,metric_key,value,denominator)`, unique de désambiguïsation,
RLS ON + read authenticated, écritures DEFINER/service_role). Foldé dans `schema_unified.sql`. After step 1.
Idempotent. Couvert par `tests/test_metric_snapshot.sql`. Spec
`docs/superpowers/specs/2026-06-18-dashboard-timeseries-observatory-design.md`.

14t. `migration_object_cuisine_type.sql` — **§06 Restaurant P1 : cuisine NIVEAU-OBJET** (folded into `schema_unified.sql` (table+index) + `rls_policies.sql` (RLS+grants) ⇒ **no-op on a fresh DB**). Nouvelle table descriptor-link `object_cuisine_type(object_id TEXT, cuisine_type_id UUID, position INT, PK(object_id,cuisine_type_id))` — « cuisines proposées » devient un attribut du restaurant (mirror `object_amenity`), découplé de `object_menu_item` : un restaurant déclare sa/ses cuisine(s) **sans menu** ; `position 1 = principale`. Supprime le write-trap (`menus.items[0].items[0]`, 0 menu live ⇒ sélection silencieusement jetée pour 100 % des restaurants). RLS = §38 split read gate (`published OR current_user_extended_object_ids`) + famille per-command `canonical_ins/upd/del_object_cuisine_type` (`api.user_can_write_object_canonical`, colonne externe qualifiée ; NO FOR ALL) ; `GRANT SELECT … anon` (gotcha P0.3 : anon a déjà EXECUTE sur le prédicat). `api.get_object_resource.cuisine_types` (bloc RES + FMA `associated_restaurants_cuisine_types`) et `api.search_restaurants_by_cuisine`/`search_events_by_restaurant_cuisine` repointés sur `object_cuisine_type` (folded into `api_views_functions.sql`). Catalogue `ref_code` `cuisine_type` : `metropolitan` renommé « Française » + 14 nouveaux types (folded into `seeds_data.sql`). 0 donnée à migrer. Live-applied (MCP `object_cuisine_type_p1`, vérifié : RLS on, 4 policies per-command, read gate §38, round-trip insert/delete OK). Couvert par `tests/test_object_cuisine_type.sql`. After step 1 (`schema_unified.sql`), `migration_permission_write_paths.sql` (`user_can_write_object_canonical`), `migration_cards_batch_authorize_definer.sql` (`current_user_extended_object_ids`), et `api_views_functions.sql`. Decision log §P1 (§06).

14u. `migration_object_document.sql` — **§06 Restaurant P3 : CARTE PDF** (folded into `schema_unified.sql` (table+index) + `rls_policies.sql` (RLS+grants) + `seeds_data.sql` (`document_type`) ⇒ **no-op on a fresh DB**). Lien générique `object_document(object_id TEXT, document_id UUID→ref_document, role_id UUID→ref_code_document_type, title TEXT, valid_from/valid_to DATE, position INT, PK(object_id,document_id))` — attache une/des carte(s) PDF **au restaurant** (distinct des menus structurés et de la cuisine globale). **Titre + validité portés par le LIEN** (object_document = canonical-write ; `ref_document` est admin-write ⇒ l'éditeur ne peut y écrire) ; url depuis `ref_document` (lecture publique `USING(true)`). Seed `ref_code` `document_type` : `carte`/`brochure`/`certificat` (partition était vide). RLS = §38 split read gate + per-command `canonical_ins/upd/del_object_document` (`user_can_write_object_canonical`, colonne externe qualifiée ; NO FOR ALL) ; `GRANT SELECT … anon`. `api.get_object_resource` (RES) gagne la clé **`menu_documents`** (`object_document`→`ref_document` filtré role `carte` ; comptée dans `resource_block_pricing` + `resource_block_misc` = invariant compose §101) ⇒ `get_object_with_deep_data` hérite. Upload via `POST /api/document/upload` (service-role, autorise par objet) qui crée `ref_document` puis le client insère le lien. Live-applied (MCP `object_document_p3`, vérifié : table+4 policies, round-trip `menu_documents` url/titre/validité OK). After step 1 (`schema_unified.sql` — `object`/`ref_document`/`ref_code_document_type`), `migration_permission_write_paths.sql`, `migration_cards_batch_authorize_definer.sql`, `api_views_functions.sql`, et `seeds_data.sql`. Decision log §104 (§06 P3).

14v. `migration_menu_item_section.sql` — **§06 Restaurant P2b : carte structurée à 3 niveaux** (folded into `schema_unified.sql` (colonne+index) ⇒ **no-op on a fresh DB**). `ALTER TABLE object_menu_item ADD COLUMN section_id UUID REFERENCES ref_code_menu_category(id)` (+index) ⇒ la **SECTION** (Entrée/Plat/Dessert/Boissons…) passe au niveau du **plat** : `object_menu` devient le **menu** (titre = `name` ; `category_id` = conteneur optionnel, déjà nullable), une « section » UI = les `section_id` distincts d'un menu avec leurs plats. `api.get_object_resource` (menus) émet `section` sur chaque item (foldé `api_views_functions.sql`). 0 menu/0 item live ⇒ remodelage libre. Live-applied (MCP `menu_item_section_p2b`). After step 1 (`schema_unified.sql` — `object_menu_item`/`ref_code_menu_category`) + `api_views_functions.sql`. Decision log §104 (§06 P2b).

14w. `migration_markdown_strip_descriptions.sql` — **Descriptions Markdown servies en clair + structuré (Delivery 1, famille `object_description`)** (la fonction `api.strip_markdown` est **foldée dans `api_views_functions.sql`** juste après `api.i18n_pick_strict`, AVANT ses consommateurs ⇒ ordre fresh-apply portant ; **PAS dans `schema_unified.sql`** — les helpers `api.*` n'y vivent pas, et un corps `LANGUAGE sql` référençant une fonction absente échoue au `CREATE` en 42883). `api.strip_markdown(text)` (`IMMUTABLE STRICT`, schéma `api` pour parité `i18n_pick` ; protège `\*`→`chr(1)` avant l'emphase ; règles bloc ancrées `^` + flags `gn` ; `GRANT … anon/authenticated/service_role`) dérive le texte propre des colonnes `object_description.{description,description_chapo,description_mobile,description_edition,description_adapted}` devenues Markdown-canoniques. Lecteurs **plats** wrappés `strip_markdown` (+ collapse espaces) : `get_object_card`, `get_object_cards_batch` (+ **`migration_cards_batch_authorize_definer.sql`** = forme DEFINER live, à garder en lockstep), `get_object_map_item` (→ `list_objects_map_view`), `export_publication_indesign` (`print_text`, `custom_print_text` gardé tel quel). Voie **riche** : `get_object_resource` (single + `descriptions[]`) et `get_object_resource_adapted` émettent la clé historique = `strip_markdown(i18n_pick(...))` (plat) **+** une clé sœur `*_md` = valeur résolue brute (Markdown) pour les 5 champs ; `get_object_with_deep_data` hérite (embed verbatim) ; les `*_md` transitent par `resource_block_misc` comme leurs frères plats (pas de changement des allow-lists `resource_block_*`). **Aucune colonne ajoutée, pas de migration de données** (gate diff vérifié : 180 lignes flat changent bénignement — pseudo-listes/gras aplatis, notation `3 étoiles ***` préservée ; décision PO : règles ancrées + diff, **pas** d'échappement). 0 changement de signature ⇒ `CREATE OR REPLACE` (le gros `get_object_resource` re-appliqué à live via `.tmp_pgapply/apply_range.cjs`). `NOTIFY pgrst` après application. After step 1 (`schema_unified.sql` — `object_description`/`api.i18n_pick`), `migration_permission_write_paths.sql` (`api.user_can_write_object_canonical`), `migration_cards_batch_authorize_definer.sql` (`api.current_user_extended_object_ids`), et `api_views_functions.sql`. Couvert par `tests/test_strip_markdown.sql` + `tests/test_markdown_descriptions_api.sql`. Frontend (MarkdownEditor variant `inline`, swap §04 Descriptif/Accroche, rendu tiroir `*_md`) hors manifest. Decision log §106 ; spec `docs/superpowers/specs/2026-06-21-markdown-all-description-fields-design.md`. (Type-spécifique rooms/menus/places/iti + GPX/KML + `get_object_room_types` = Delivery 2, plan séparé.)

14x. `migration_object_hard_delete.sql` — **§108 Suppression définitive d'une fiche (admin-only, irréversible)** (**NON foldé dans `schema_unified.sql`** — la policy RLS référence `api.is_platform_superuser`, définie dans `rls_policies.sql` ; folder ici casserait la passe fresh-apply en 42883). (1) `public.object_deletion_log` — journal immuable (`object_id`/`object_name`/`object_type`/`status_at_deletion`/`media_deleted_count`/`document_deleted_count`/`performed_by`/`performed_at`/`report jsonb`, PK `gen_random_uuid()`, **pas de FK vers object** — la ligne survit à la suppression ; RLS ON + read superuser-only `(SELECT api.is_platform_superuser())` ; `REVOKE … anon`, `GRANT SELECT authenticated` / `ALL service_role` ; écrite uniquement par le RPC). (2) `api.rpc_delete_object(p_object_id text, p_confirm_name text) RETURNS jsonb` (`SECURITY DEFINER`, `SET search_path = public, api, auth`) : gardes en cascade `NO_AUTH_CONTEXT` → `FORBIDDEN` (non `api.is_platform_superuser`) → `NOT_FOUND` → `FORBIDDEN_ORG` (`object_type='ORG'` rejeté — établissements only) → `MUST_ARCHIVE_FIRST` (`status<>'archived'`) → `NAME_MISMATCH` (confirmation par nom exact) ; collecte les `media.url` (object-keyed **ET** place-keyed des sous-lieux — `media` est XOR object/place, les deux partent par CASCADE) + les `ref_document.url` **orphelinés** (`ref_document` = catalogue partagé référencé par 6 chemins : lien `object_document` + 4 colonnes object-keyed SET NULL `object_classification`/`object_legal`/`object_sustainability_action`/`object_iti.status_document_id` ; on collecte tout doc référencé par l'objet puis on ne supprime ligne+fichier que si AUCUN autre objet ni `actor_consent` ne le référence — sinon SET-NULL d'un pointeur vivant + effacement d'un fichier en usage) ; journalise ; `DELETE FROM ref_document` (orphelins) ; `DELETE FROM object` (CASCADE enfants) ; retourne `{media_to_delete[], documents_to_delete[], deleted:true}` pour le balayage Storage best-effort côté route (autorisation = garde superuser du RPC, PAS la service key ; cf. route). `gen_random_uuid()` (search_path restreint, jamais `uuid_generate_v4()`). `REVOKE … FROM PUBLIC, anon` + `GRANT EXECUTE … TO authenticated, service_role` ; l'advisor `authenticated_security_definer_function_executable` (WARN) sur le RPC est **attendu** (§36 class — DEFINER auto-autorisant). After step 6 (`rls_policies.sql` — `api.is_platform_superuser`) et step 1 (`schema_unified.sql` — `object`/`media`/`object_document`/`ref_document`). Live-applied 2026-06-22 (MCP `object_hard_delete_108` ; vérifié transactionnellement : 6 gardes + happy path = objet+enfants supprimés, `ref_document` orphelin supprimé, 1 ligne de journal, arrays Storage renvoyés ; ROLLBACK, 0 fuite). Idempotent (`CREATE TABLE IF NOT EXISTS`/`DROP POLICY IF EXISTS`/`CREATE OR REPLACE`). Couvert par `tests/test_object_hard_delete.sql`. Route `/api/objects/delete` (sweep buckets `media` + `documents` en service-role) hors manifest. Decision log §108 ; spec `docs/superpowers/specs/2026-06-22-object-hard-delete-design.md`.

14y. `migration_global_search_document.sql` — **§109 Recherche Explorer globale** (colonne/index/fonction de recalcul/triggers/MV foldés dans `schema_unified.sql` ; les deux fonctions requête foldées dans `api_views_functions.sql` ⇒ **no-op on a fresh DB**). Ajoute `object.search_document tsvector` (+ index GIN, + colonne/index dans `internal.mv_filtered_objects`) : document full-text pondéré **agrégé des tables enfants** (A=nom/ville composés à la requête ; B=taxonomie+classements/labels ; C=équipements+tags+environnement+cuisines+menus+plats+régimes+allergènes ; D=prose description canonique markdown-strippée + descriptions de plats). Maintenu par `api.refresh_object_filter_caches` **étendue** + nouveaux triggers : réutilise les 4 existants (amenity/environment/classification/taxonomy) ; ajoute object_id-direct (object_description, object_menu, object_cuisine_type) + résolus via parent (`trg_refresh_caches_from_object_menu_item` pour object_menu_item ; `trg_refresh_caches_from_menu_item_link` pour object_menu_item_dietary_tag/_allergen ; `trg_refresh_caches_from_tag_link` pour tag_link target_pk). Périmètre **FR canonique** ; menus indexés seulement `is_active` + visibilité public/NULL ; descriptions = ligne canonique (`org_object_id IS NULL`) public/NULL (`description_edition` exclu). `api.get_filtered_object_ids` gagne une colonne de sortie `relevance REAL` (`ts_rank` pondéré ; 0 sans recherche ⇒ ordre legacy préservé) + un bras de filtre `search_document` actif quand `p_filters->>'search_mode' = 'global'` (signature in inchangée ⇒ DROP+CREATE pour la RETURNS, grants ré-appliqués) ; `api.list_object_resources_filtered_page` propage `relevance` et trie `ORDER BY relevance DESC, label_rank, name_normalized, id`. Le mode global est **opt-in** côté front (l'Explorer pose `search_mode='global'` ; les pickers éditeur restent nom-seul ⇒ inchangés). Backfill unique des 843 fiches via `SELECT api.refresh_object_filter_caches(o.id)` puis reconstruction MV. Live-applied 2026-06-22 (MCP `search_document_column_109`/`refresh_caches_search_document_109`/`search_document_triggers_109`/`mv_filtered_objects_search_document_109`/`get_filtered_object_ids_global_search_109`/`list_filtered_page_relevance_order_109` ; vérifié transactionnellement : jacuzzi/plat « Salade de palmiste »/végan/description remontent en global, mode nom NON élargi, menu privé NON remonté, ranking nom>équipement, ROLLBACK). `NOTIFY pgrst` après application. After step 1 (`schema_unified.sql` — object/object_menu/object_cuisine_type/object_description/tag_link/ref_*/mv_filtered_objects), `api.strip_markdown` (folded api_views_functions.sql §106), puis `api_views_functions.sql` (les deux fonctions requête) et `rls_policies.sql`. Couvert par `tests/test_global_search.sql`. Frontend (`searchScope`/`search_mode`, placeholder) hors manifest. Decision log §109 ; spec `docs/superpowers/specs/2026-06-22-global-explorer-search-design.md` ; plan `docs/superpowers/plans/2026-06-22-global-explorer-search.md`.

14z–15d. `migration_markdown_d2_*.sql` — **§112 Markdown « toutes descriptions » Delivery 2 (prose type-spécifique)** (édits **body-only** `CREATE OR REPLACE`, foldés dans `api_views_functions.sql` ⇒ **no-op on a fresh DB** ; ces fichiers `migration_markdown_d2_*.sql` sont des **descriptions de changement**, pas du DDL autonome — le DDL réel vit dans la source canonique). Étend le contrat §106 (strip le plat + émet `*_md`) aux 5 champs prose publics restants : **14z `_direction`** (`object_location.direction`, plain text, 2 sites de `get_object_resource` : adresse principale + sous-lieu) ; **15a `_room`** (`object_room_type.description`+`_i18n`, bloc `room_types` de `get_object_resource` + getter autonome `api.get_object_room_types`) ; **15b `_dish`** (`object_menu_item.description`, bloc `menus.items` + ligne `render.menu_item_lines` + tsvector recherche `doc_d` — **2 copies** : `schema_unified.sql` `api.refresh_object_filter_caches` ET `migration_global_search_document.sql` — + backfill `SELECT api.refresh_object_filter_caches(o.id) FROM object o`) ; **15c `_place`** (`object_place_description` famille i18n description/chapo/mobile/edition/adapted, bloc `places.descriptions` ; émet aussi `*_raw` = base scalaire brute pour la leg éditeur `parseDescriptionScope`) ; **15d `_iti`** (`object_iti_stage.description`, bloc `itinerary_details.stages` + 3 exports plats `build_iti_track` KML/GPX, `export_itinerary_gpx`, `get_itinerary_track_geojson`). Les blocs `to_jsonb(row)` soustraient la clé plate brute (+ la colonne `*_i18n` brute) et la surchargent par `api.strip_markdown(...)` + un frère `*_md`. **Legs éditeur jamais strippées** : room/menu chargent par select direct (pas de raw-leg) ; direction/place exposent une leg brute (`direction_md`/`*_raw`) ; iti a un override select direct. **Aucune colonne ajoutée** (sauf le tsvector recherche, déjà foldé `schema_unified.sql`), pas de migration de données (strip à la volée). 0 changement de signature ⇒ `get_object_resource` ré-appliqué à live via `.tmp_pgapply/apply_range.cjs`, petites fonctions via MCP `execute_sql`, `NOTIFY pgrst` après. Applied incrémentalement 2026-06-22 (par tâche ; vérif transactionnelle par `tests/test_{direction,room_description,dish_description,place_description,iti_stage}_markdown.sql`). After `api.strip_markdown` (folded §106) + step 1 (`schema_unified.sql`) + `api_views_functions.sql`. Frontend (`MarkdownEditorLazy` block/inline swaps, `MarkdownCellField` pour les lignes de répéteur places/iti) hors manifest. **Pas de rendu tiroir public dans cette livraison** (`*_md` émis = data-ready). Decision log §112 ; spec `docs/superpowers/specs/2026-06-22-markdown-description-fields-delivery2.md` ; plan `docs/superpowers/plans/2026-06-22-markdown-description-fields-delivery2.md`.

16a. `migration_ai_provider_config.sql` — **Extraction IA de carte §06 : configuration fournisseur (Phase 1)** (**NON foldé dans `schema_unified.sql`** — les RPCs référencent `api.is_platform_superuser`, définie dans `rls_policies.sql` ; folder ici casserait la passe fresh-apply en 42883. `CREATE TABLE IF NOT EXISTS` ⇒ idempotent/re-jouable). Table `public.app_ai_provider_config(id, label, api_kind CHECK('openai_compatible'|'anthropic'), base_url, model, key_secret_id uuid, max_output_tokens, is_active, extra jsonb, created/updated_at)` — **plusieurs profils fournisseur, UN seul actif** (index unique partiel `uq_ai_provider_active WHERE is_active`). **La clé API vit dans Supabase Vault** (`key_secret_id → vault.secrets`), JAMAIS dans la table, JAMAIS renvoyée au client. RLS ON + **aucune policy + aucun GRANT anon/authenticated** ⇒ deny-all direct PostgREST ; tout passe par les RPCs DEFINER. RPCs **super-admin gated** (`api.is_platform_superuser`, `RAISE FORBIDDEN`) browser-callable : `api.upsert_ai_provider(...)` (crée/rote le secret Vault via `vault.create_secret`/`update_secret` ; **désactive-les-autres-puis-active** pour respecter l'index partiel non-déférable — un `SET is_active=(id=…)` global laisse 2 TRUE transitoires ⇒ 23505), `api.list_ai_providers()` (renvoie `has_key` bool, **jamais la clé**), `api.set_active_ai_provider(id)`, `api.delete_ai_provider(id)` (supprime aussi le secret Vault) ; `REVOKE … PUBLIC,anon` + `GRANT … authenticated,service_role` — l'advisor `authenticated_security_definer_function_executable` (WARN) sur ces 4 RPCs est **attendu** (§36 class, self-gated). **Lecteur d'exécution serveur** `api.get_active_ai_provider_secret()` renvoie la config **+ clé déchiffrée** (`vault.decrypted_secrets`) : `REVOKE … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role` SEUL — le grant EST la frontière de confiance (inexécutable par un utilisateur connecté ; seules les routes serveur extraction/test-connexion, porteuses de la service-role key, l'appellent). `gen_random_uuid()` (search_path restreint). After step 6 (`rls_policies.sql` — `api.is_platform_superuser`) + extension `supabase_vault`. Live-applied 2026-06-22 (MCP `ai_provider_config_16a` + `ai_provider_config_16a_fix_single_active` ; vérifié transactionnellement : key round-trip Vault, list n'expose pas la clé, get_active service_role-only, un seul actif, ROLLBACK). Couvert par `tests/test_ai_provider_config.sql`. Page réglages super-admin + routes `/api/menu/extract` et `/api/admin/ai-config/test` hors manifest. Decision log §114 ; spec `docs/superpowers/specs/2026-06-22-ai-menu-extraction-design.md`.

16b. `migration_ref_code_admin_rpcs.sql` — **Phase 7.5 éditeur de référentiels `ref_code`** (**NON foldé dans `schema_unified.sql`** — les RPCs référencent `api.is_platform_superuser` de `rls_policies.sql` ; folder ici casserait la passe fresh-apply en 42883. `CREATE OR REPLACE` ⇒ idempotent). `ref_*` est admin-write RLS ⇒ l'écriture éditeur passe par 4 fonctions `SECURITY DEFINER` gated `api.is_platform_superuser()` (précédent `api.create_tag`, 14h) : `api.ref_code_domain_is_editable(domain)` (éditable = **NON structurel** : `NOT EXISTS` d'une entrée `ref_code_domain_registry` marquée `is_taxonomy`/`is_hierarchical`/`object_type` — les domaines plats n'ont souvent **pas** d'entrée registre ⇒ éditables ; les `taxonomy_*` sont structurels ⇒ lecture seule), `api.rpc_upsert_ref_code` (crée : `code` normalisé `immutable_unaccent(lower())` + **VERROUILLÉ**, `is_active=true`, `position=MAX+1`, `gen_random_uuid()` ; édite : `name`/`name_i18n`/`position`, code+domaine verrouillés), `api.rpc_set_ref_code_active`, `api.rpc_reorder_ref_code` (position = rang dans le tableau d'ids), + lecture `api.list_ref_code_domains()` (domaines éditables + compteurs `n_values`/`n_active`, `GRANT … anon`). **Gate FAIL-CLOSED** : `IF api.is_platform_superuser() IS NOT TRUE` (PAS `IF NOT …` — `is_platform_superuser()` renvoie **NULL** hors contexte auth ⇒ `NOT NULL = NULL` ne lèverait pas = fail-open ; bug attrapé + corrigé). v1 = **désactiver-pas-supprimer** (suppression à 0 référence déférée v2). L'advisor `authenticated_security_definer_function_executable` (WARN) sur les 3 RPCs d'écriture est **attendu** (§36 class). After step 6 (`rls_policies.sql` — `api.is_platform_superuser`) + step 1 (`schema_unified.sql` — `ref_code`/`ref_code_domain_registry`/`public.immutable_unaccent`). Live-applied 2026-06-23 (MCP `ref_code_admin_rpcs` + `ref_code_admin_rpcs_failclosed_gate` + `list_ref_code_domains` ; vérifié transactionnellement super-admin local + ROLLBACK : create/edit-code-verrouillé/deactivate/refus-domaine-structurel/fail-closed-sans-superadmin, 0 ligne de test persistée). Couvert par `tests/test_ref_code_admin_rpcs.sql`. Front (`services/ref-codes.ts`, `RefCodeEditor`, section « Listes & référentiels » du rail 7.1) hors manifest. Decision log §115 ; phase `docs/design/ui-ux-overhaul/phase-7-parametres.md` §7.5.

16c. `migration_moderation_rpcs.sql` — **P2.1 §120 Module Modération (`pending_change`)** (**NON foldé dans `schema_unified.sql`** — les RPCs référencent `api.is_platform_superuser`/`user_has_permission`/`current_user_crm_object_ids`/`can_read_object` de `rls_policies.sql`+migrations, et ré-invoquent les writers de `object_workspace_*` ; folder ici casserait la passe fresh-apply en 42883/42883. `CREATE OR REPLACE` ⇒ idempotent). La table `pending_change` + ses triggers `is_editing` (after insert/update/delete) **existent déjà** dans `schema_unified.sql` — **aucune DDL de table ici**. 5 fonctions `SECURITY DEFINER` schéma `api`, search_path restreint (`public, api, auth`), `REVOKE … FROM PUBLIC, anon` + `GRANT … TO authenticated, service_role` : (1) `api.user_can_moderate_object(text)` = `is_platform_superuser() OR (user_has_permission('validate_changes') AND object_id IN current_user_crm_object_ids())` (« publisher-ORG = ORG du user ») ; (2) `api.submit_pending_change(p_object_id, p_target_table, p_target_pk, p_action, p_payload jsonb, p_metadata jsonb DEFAULT NULL) → uuid` — **large** : authentifié + objet lisible (`can_read_object`), `submitted_by = auth.uid()`, statut `pending` (le trigger bascule `is_editing`) ; (3) `api.list_pending_changes(p_status DEFAULT 'pending', p_object_id DEFAULT NULL, p_limit, p_offset) RETURNS TABLE(...)` — **auto-autorisée (§36)** : périmètre publisher calculé une fois (`current_user_crm_object_ids`), ne renvoie que les lignes modérables (superuser = tout) ; libellés `object_name`/`submitter_label`/`reviewer_label` + dérivés `field_label`/`before_value`/`after_value` (depuis `metadata`) ; (4) `api.approve_pending_change(p_id, p_review_note DEFAULT NULL) → jsonb` — garde `user_can_moderate_object`, refuse si déjà résolu ; **DÉCISION CLÉ — Option A** : ré-invoque le writer structuré nommé par `metadata->>'rpc'`, **validé contre une WHITELIST** des 7 save-RPCs de section `(p_object_id, p_payload)` (`save_object_commercial`/`save_object_workspace_sustainability`/`save_object_workspace_tags`/`save_object_itinerary_nested`/`save_object_openings`/`save_object_places`/`save_object_relations`) via `EXECUTE format('SELECT api.%I($1,$2)', v_rpc)` — **jamais d'EXECUTE arbitraire** ; puis `status='applied'` + `applied_at`/`reviewed_by`/`reviewed_at`. Le writer tourne **en tant que l'appelant** (auth.uid() inchangé sous DEFINER) ⇒ re-vérifie l'écriture canonique = défense en profondeur (le modérateur doit aussi satisfaire la garde du writer : superuser aujourd'hui, sinon `edit_canonical_when_publisher`). (5) `api.reject_pending_change(p_id, p_review_note) → jsonb` — garde `user_can_moderate_object`, **note obligatoire** non vide, refuse si déjà résolu, aucun re-dispatch. L'advisor `authenticated_security_definer_function_executable` (WARN) sur les 5 fonctions est **attendu** (§36 class). After step 1 (`schema_unified.sql` — `pending_change` + triggers), step 6 (`rls_policies.sql` — helpers), steps 7/8 (`object_workspace_safe_write_rpcs.sql` + `object_workspace_gap_rpcs.sql` — les 7 writers), et `migration_crm_module.sql` (`current_user_crm_object_ids`). Live-applied 2026-06-24 (MCP `moderation_rpcs_p21` ; vérifié transactionnellement par persona viewer/contributor/editor/superuser : helper, submit large + garde de lisibilité, list self-scopée, approve gated + re-dispatch effectif (le writer supprime réellement un object_payment_method) + rpc-hors-whitelist refusé + double-résolution refusée, reject note-obligatoire + is_editing↓FALSE à 0 pending, ROLLBACK, 0 fuite ; advisors : uniquement les WARN §36 attendus). Couvert par `tests/test_moderation_rpcs.sql`. Frontend (`services/moderation.ts` RPC-only re-exporté par `services/rpc.ts`, `views/ModerationPage.tsx` câblée, `object-workspace.ts` panneau §21 repointé sur l'RPC) hors manifest. Decision log §120.

I1. `migration_reference_catalog_rpc.sql` — **Audit API Phase 1 — endpoint catalogue de référentiels** (self-contained ; appliqué en CI après `migration_moderation_rpcs.sql`). 3 fonctions `api` **SECURITY INVOKER** (les `ref_*` sont déjà lisibles anon `USING(true)` ⇒ pas de DEFINER), `STABLE`, `search_path = api, public, extensions`, `GRANT … TO anon, authenticated, service_role` : `api.public_catalog_domains() → text[]` (**whitelist default-deny** des 65 domaines publics — 59 `ref_code` [40 vocabulaires plats + 19 taxonomies] + 6 tables séparées `amenity`/`classification_scheme`/`language`/`commune`/`sustainability_action`/`sustainability_category` ; **exclut** crm_sentiment/demand_topic/mood/feedback_type/booking_status/membership_*/distribution_channel/client_type) ; `api.list_catalog(p_domain, p_lang='fr') → jsonb` (un référentiel, forme uniforme `{code,name,icon_url,parent_code,domain}`, `name = COALESCE(api.i18n_pick(name_i18n,lang,'fr'), name)` [pour sustainability_action : colonne `label`/`label_i18n`], `parent_code` résolu par self-join [taxonomies] ou jointure famille/catégorie [amenity→ref_code_amenity_family, sustainability_action→ref_sustainability_action_category], filtres `is_active`+`valid_from/to`, tri `position NULLS LAST, code` ; **lève `22023` sur domaine non-public**) ; `api.list_reference_bundle(p_domains text[]=NULL, p_lang='fr') → jsonb` (objet `{domain:[...]}` ; NULL = tous les domaines publics ; les domaines non-whitelistés sont silencieusement filtrés). Différé I1b (ajout trivial) : classification_value, capacity_metric, tag, legal_type. Needs `api.i18n_pick` (`api_views_functions.sql`) + tables `ref_*` (schema) + seeds (données). Live-applied 2026-07-01 (MCP `reference_catalog_rpc_i1` ; vérifié : 65 domaines, payment_method 15/0-null, taxonomy_res 25 parents, amenity 161/161 familles, commune 24, labels 36, sustainability_action 239/0-null, bundle filtre crm_sentiment, **appel réel en rôle anon OK**, rejet domaine non-public OK). Idempotent (`CREATE OR REPLACE` + grants). Couvert par `tests/test_reference_catalog.sql`. Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (I1).

R1a. `migration_partner_api_keys.sql` — **Audit API Phase 1 — fondation DB du modèle partenaire** (self-contained ; appliqué en CI après `migration_reference_catalog_rpc.sql`). Donne à l'API une AUTHENTIFICATION PARTENAIRE dédiée (clé API par prestataire externe, traçable/révocable/scopée) en vue de la passerelle `/api/public/*` (R1b). 2 tables schéma **`internal`** (non exposé PostgREST) RLS deny-all : `partner_api_key(id, label, key_hash UNIQUE [SHA-256 hex, jamais la clé brute], key_prefix, scopes[], is_active, expires_at, revoked_at, last_used_at, created_by, …)` + journal append-only `partner_api_call(id, key_id→SET NULL, path, status, occurred_at)`. 5 RPC `api` SECURITY DEFINER, `search_path = api, public, internal, extensions` : gestion **superuser-only** (garde **fail-closed** `is_platform_superuser() IS NOT TRUE` — `IF NOT fn()` serait fail-OPEN sur le NULL hors-auth) `rpc_issue_partner_key(label, scopes, expires_at)→jsonb` (génère `bk_live_`+24o hex, renvoie la clé brute UNE fois, stocke le SHA-256), `rpc_revoke_partner_key(id)`, `list_partner_keys()` (jamais le hash) — `REVOKE PUBLIC,anon` + `GRANT authenticated,service_role` (advisor DEFINER WARN attendu §36) ; auth/log **service_role-only** (`REVOKE PUBLIC,anon,authenticated` + `GRANT service_role` — le grant EST la frontière, cf. get_active_ai_provider_secret) `partner_authenticate(p_key_hash text)→jsonb {ok,id,label,scopes}` (le route Next hashe la clé en SHA-256 Node ⇒ la clé brute ne touche jamais la DB ; refuse inactif/expiré/révoqué ; stampe last_used_at) + `partner_log_call(key_id, path, status)`. Le rate-limit/quota = R2 (pas ici). After step 6 (`rls_policies.sql` — `api.is_platform_superuser`) + extension pgcrypto. Live-applied 2026-07-01 (MCP `partner_api_keys_r1a` + fail-closed fix ; vérifié transactionnellement : gate refuse sans superuser, auth-by-hash + scopes + révocation + log, service-role-only, 0 ligne laissée). Couvert par `tests/test_partner_api_keys.sql`. Route `/api/public/*` (R1b) hors manifest, à venir. Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (R1).

R2. `migration_partner_rate_limit.sql` — **Audit API R2 — rate-limit de la passerelle partenaire** (self-contained ; après `migration_partner_api_keys.sql`). Limiteur pg-backed **fenêtre fixe** (pas de Redis dans le stack) pour `/api/public/*` : table `internal.partner_rate_bucket(key_id→partner_api_key ON DELETE CASCADE, window_start, count, PK(key_id,window_start))` + index `window_start` + RLS deny-all ; `api.partner_rate_check(p_key_id, p_limit=120, p_window_seconds=60) → jsonb {allowed, retry_after|remaining}` `SECURITY DEFINER` service_role-only (`REVOKE PUBLIC,anon,authenticated` + `GRANT service_role`) — upsert du compteur de la fenêtre courante (`clock_timestamp`), refuse au-delà de la limite. Le route Next appelle ce check après l'auth ⇒ 429 + `Retry-After` (fail-**open** côté route si la DB tombe : un limiteur d'abus ne bloque pas le trafic légitime ; l'auth reste fail-closed). ponytail : fenêtre fixe (burst ~2× à la frontière) ; balayage des vieilles fenêtres = maintenance (index posé), pas par appel. Le front interne n'appelle PAS ce limiteur. After R1a (partner_api_key). Live-applied 2026-07-01 (MCP `partner_rate_limit_r2` ; vérifié : limite=2 → 2 OK + 3e refusé + retry_after). Couvert par `tests/test_partner_rate_limit.sql`. Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (R2).

C-4. `migration_partner_tombstone_feed.sql` — **Audit API Phase 1 — flux tombstone partenaire** (self-contained ; appliqué en CI après `migration_partner_rate_limit.sql`). Comble le trou de synchro delta : un partenaire voit les upserts (liste publiée `GET /api/public/objects`) mais **jamais les suppressions définitives** (§108 hard delete ⇒ la fiche disparaît sans signal). 1 fonction `api.list_deleted_objects_since(p_since timestamptz=NULL, p_limit int=500) → jsonb {tombstones:[{object_id,type,deleted_at}], cursor, count}` **SECURITY INVOKER** (moindre privilège, `STABLE`, `search_path = api, public, extensions`) lisant le journal **immuable** `object_deletion_log` (§108, 14x) WHERE `performed_at > p_since`, ordre `performed_at` ASC, `LIMIT` clampé 1..1000, `cursor = MAX(performed_at)` de la page (echo `p_since` si page vide ⇒ le partenaire garde son curseur). **RGPD** : projette UNIQUEMENT `{object_id, object_type→type, performed_at→deleted_at}` — **jamais** `report`/`performed_by`/`object_name`/`status_at_deletion`. **service_role-only** : `REVOKE … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role` (la passerelle appelle en service-role, qui bypasse la RLS superuser-only du journal ; si le grant s'élargissait, la RLS `object_deletion_log_admin_read` fail-close quand même). ponytail : plafond « égalité `performed_at` à la frontière de page » (négligeable — hard-deletes rarissimes : superuser-only, archivage requis, confirmation par nom ; upgrade = keyset `(performed_at,id)`). **PÉRIMÈTRE (arbitrage)** : couvre les suppressions DÉFINITIVES ; upserts/état courant = re-sync via `GET /api/public/objects` ; l'unpublish = tombstone LOGIQUE réconcilié par le partenaire (un vrai delta d'upserts exigerait un suivi de changements couvrant l'objet ET ses enfants — `object.updated_at` ne bouge pas sur l'enrichissement enfant — différé). After 14x (`migration_object_hard_delete.sql` — `object_deletion_log`). Live-applied 2026-07-01 (MCP `partner_tombstone_feed_c4` ; vérifié : grants anon/authenticated=false + service_role=true, forme vide `{count:0,cursor:null|echo}`, ET le **test transactionnel complet** [2 tombstones seedés → projection, anti-fuite RGPD des colonnes sensibles, filtre `since`, curseur=max, page vide=echo, `limit`] passe **en live self-cleaning** via `ROLLBACK_PROBE` ⇒ **0 ligne** laissée dans le journal immuable ; advisors sécu inchangés). Idempotent (`CREATE OR REPLACE` + grants). Couvert par `tests/test_partner_tombstone_feed.sql`. Route `GET /api/public/objects/deletions` (+ allowlist `list_deleted_objects_since`) hors manifest. Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (C-4).

C-5. `migration_partner_i18n_all.sql` — **Audit API Phase 1 — i18n multi-langue « all »** (**foldé dans `api_views_functions.sql`** ⇒ **no-op sur une base fraîche** ; cette migration sert les bases live existantes ; appliquée en CI après `api_views_functions.sql`). Donne à un partenaire toutes les traductions d'une fiche publiée en UN appel (`?lang=all`) au lieu de rappeler la RPC par langue. **Approche A — `get_object_resource` N'EST PAS TOUCHÉE** : 2 fonctions additives, le défaut single-langue reste inchangé **byte-à-byte** (garde §103). (1) `api.strip_markdown_i18n(jsonb) → jsonb` **IMMUTABLE**, `search_path = pg_catalog`, `{lang: markdown} → {lang: texte propre}` (réutilise `api.strip_markdown` par langue ; clés minusculées comme `i18n_pick`, valeurs vides éliminées, `NULL`/`{}`/tout-vide → `NULL` ⇒ `jsonb_strip_nulls`-friendly) — `REVOKE PUBLIC` + `GRANT anon,authenticated,service_role` (primitive pure, aucun accès données, alignée sur `strip_markdown`). (2) `api.get_object_i18n_all(text) → jsonb` **SECURITY INVOKER** (`STABLE`, `search_path = api, public, extensions`) renvoie la **famille de prose publique `object_description`** (7 champs : description/`_chapo`/`_mobile`/`_edition`/`_adapted`/`_offre_hors_zone`/`sanitary_measures`) sous forme `{field:{lang:texte propre}}`, depuis **la MÊME ligne que `get_object_resource`** (overlay ORG publisher primaire → canonique en fallback), **visibilité `public` uniquement** (pas de contexte utilisateur sur la voie partenaire ⇒ jamais d'overlay privé/NULL). **CONTRAT MARKDOWN §106/§112** : texte plat par langue, **jamais de `*_i18n` brut** sur la voie tierce. **Projette UNIQUEMENT les maps `*_i18n`** : un champ FR-only sans map est absent (son FR reste servi par la clé `description` de base). Objet publié inconnu/non-publié → `NULL` ; bloc vide → `{}`. **AUTORISATION** : `REVOKE … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role` (mirror C-4 — la passerelle appelle service-role, qui bypasse la RLS ; **self-gate `status='published'`** = défense en profondeur, un mis-call ne peut exposer un brouillon). Ne dépend que de tables cœur (`object`/`object_description`/`object_org_link`) + `api.strip_markdown` ⇒ **couvert par le gate fresh-apply** (via `api_views_functions.sql`). Live-applied 2026-07-01 (MCP `partner_i18n_all_c5` ; vérifié : grants (service_role=true, anon/authenticated=false), ET le **test transactionnel complet** [unit strip par langue/minuscule/vides/NULL + comportemental overlay→canonique, visibilité NULL incluse, chapo, gate publié→NULL, public-only→`{}`, map-only→`{}`, id inconnu→NULL] passe **en live self-cleaning** via `ROLLBACK_PROBE` ⇒ **0 ligne** fixture laissée). Idempotent (`CREATE OR REPLACE` + grants). Couvert par `tests/test_partner_i18n_all.sql`. Route `GET /api/public/objects/{id}?lang=all` (+ allowlist `get_object_i18n_all`, + trim des legs éditeur `canonical_description`/`org_description`) hors manifest. Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (C-5).

16d. `list_object_markers_rpc` — **§125 Explorer map markers (lightweight, one-call)** (folded into `api_views_functions.sql` ⇒ **no-op on a fresh DB**). New `api.list_object_markers(p_types object_type[], p_status object_status[], p_filters jsonb, p_search text) RETURNS json` — the MAP's data source, replacing the eager all-pages card fetch that fed the map. Returns ONLY the cheap direct columns a pin + hover needs (`{id,type,name,image,open_now,location{lat,lon,city}}`) for ALL matching geolocated objects in ONE call — **no per-row taxonomy/tag/badge enrichment** (that per-row work is what makes `api.list_objects_map_view` ~240 ms/item / unusable). **§36 authorize-once `SECURITY DEFINER`**: filtered id set ∩ `api.current_user_readable_object_ids()` (published ∪ extended = the SAME visibility the Explorer list enforces via the `object` SELECT RLS gate, §35/§38) evaluated ONCE ⇒ the `object_location` read runs RLS-free and never pays the per-row `api.can_read_object` scalar — the §35 anti-pattern that made a naïve markers JOIN take ~6.7 s on the editor (draft) path. Measured **113 ms** for the full corpus (840 markers) as the authenticated editor; set-equivalent to the list's visible-and-geolocated set (840 = 840, 0 discrepancy live-verified per persona; anon = published-only 361). `REVOKE … FROM PUBLIC` + `GRANT … TO anon, authenticated, service_role`; the `authenticated_security_definer_function_executable` (WARN) advisor is **expected** (§36 class — self-authorizing DEFINER). After step 1 (`schema_unified.sql` — `object`/`object_location`), `migration_cards_batch_authorize_definer.sql` (`api.current_user_readable_object_ids`), and `api_views_functions.sql` (`api.get_filtered_object_ids`). Live-applied 2026-06-26 (MCP migration `list_object_markers_rpc`). Idempotent (`CREATE OR REPLACE` + guarded grants). Covered by `tests/test_object_markers.sql`. Frontend (`MapPanel` reads markers not cards; lazy list; subtypes→`p_types`) hors manifest. Decision log §125.

15e. `migration_iti_section06_vocab.sql` — **§111 Section 06 ITI editor — vocabulaires manquants** (Phase A des fondations backend de la refonte §06 ITI). Seede **`ref_iti_assoc_role`** (8 rôles : `sur_le_parcours`/`a_proximite`/`point_de_depart`/`hebergement_etape`/`restauration`/`parking`/`point_interet`/`prestataire`) — la table était **0 ligne live** ⇒ tout `object_iti_associated_object` (« objets liés ») échouait en **FK 23503** ; `ON CONFLICT (code) DO NOTHING`. Crée **3 nouvelles partitions `ref_code`** (`iti_difficulty` 1-5, `iti_open_status` aligné sur le CHECK `object_iti.open_status` = open/partially_closed/warning/closed, `iti_stage_kind` depart/etape/point_interet/point_eau/panorama/parking/ravitaillement/arrivee) selon la recette §13 : `CREATE TABLE … PARTITION OF ref_code FOR VALUES IN (…)` + uniques par-partition `(id)`/`(code)` + paire RLS maison (`pub_ref_code_read` SELECT USING(true) / `admin_ref_code_write` FOR ALL), seeds via `INSERT … SELECT … WHERE NOT EXISTS` (ref_code PK = `(id,domain)` avec id `uuid_generate_v4()` ⇒ pas de cible `ON CONFLICT` re-jouable). Remplace les write-traps de l'éditeur §06 : Difficulté (input texte → INTEGER 1-5) et Statut d'ouverture (input texte → enum) deviennent des selects pilotés DB ; `iti_stage_kind` type explicite des étapes (stocké `object_iti_stage.extra->>'kind'`, remplace le D/A déduit de la position). After step 1 (`schema_unified.sql` — `ref_code` parent + `ref_iti_assoc_role`) et step 11 (`seeds_data.sql`). Live-applied 2026-06-22 (MCP `iti_section06_vocab` ; vérifié : 8 rôles + 5/4/8 codes, partitions dédiées + RLS). Idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`, `DROP/CREATE POLICY`, `ON CONFLICT`/`NOT EXISTS` seeds). Couvert par `tests/test_iti_section06_vocab.sql`. Spec `docs/superpowers/specs/2026-06-22-section06-iti-editor-redesign-design.md`, plan `docs/superpowers/plans/2026-06-22-section06-iti-phase-a-backend.md`. Decision log §111.

14n. `membership_vocab_seed_and_create_rpcs` — **§17 « Rattachements organisationnels » adhésions OTI** (folded into `seeds_data.sql` + `api_views_functions.sql` ⇒ **no-op on a fresh DB**): (1) seeds the **membership vocabulary socle** — `membership_campaign` ×3 (`adhesion_2025`/`adhesion_2026`/`charte` "Charte d'engagement") + `membership_tier` ×4 (`membre`/`membre_premium`/`partenaire`/`charte_gratuit` "Charte (gratuit)") into the existing `ref_code_membership_campaign` / `ref_code_membership_tier` partitions (were 0/0 ⇒ the §17 adhésion UI was a dead no-op). A **free charte = campaign `charte` + tier `charte_gratuit`** (both `object_membership.campaign_id`/`tier_id` are NOT NULL; "gratuit" is label-borne, no price column). (2) Adds **create-on-the-go RPCs** `api.create_membership_campaign(p_anchor_object_id, p_name)` + `api.create_membership_tier(...)` — exact mirror of `api.create_tag` (`SECURITY DEFINER`, gated per-object by `internal.workspace_assert_can_write_object`, dedup on `ref_code.name_normalized` STORED generated col WITHIN the domain, code derived inline + anti-collision suffix, `gen_random_uuid()`; `REVOKE … FROM anon` + `GRANT … TO authenticated, service_role` — least-privilege like `create_tag`, the per-object gate denies anon anyway). The `0028/0029_*_security_definer_function_executable` advisor on the two RPCs is **expected** (§36 class; no new ERROR-level advisor). Frontend §17 became modal-driven: actor block REMOVED (authoring lives solely in §19 `ProviderCards`), `OrgPicker` modal for org attachment, `MembershipEditModal` with creatable campaign/tier comboboxes + an explicit "Aucune adhésion" empty state. After step 1 (`schema_unified.sql` — `ref_code` parent + the membership partitions), step 4 (`migration_permission_write_paths.sql` — `workspace_assert_can_write_object`), the api functions file (`api_views_functions.sql`), and step 11 (`seeds_data.sql`). Live-applied as MCP migration `membership_vocab_seed_and_create_rpcs` (+ a grant-tighten REVOKE anon follow-up; verified: 3+4 seeds positioned, RPC create→dedup `created:false` same `ref_id`, gate enforced, security advisor = only the expected DEFINER WARN). Idempotent (`ON CONFLICT DO NOTHING` seeds, `CREATE OR REPLACE` fns). Covered by `tests/test_membership_vocab.sql` + `tests/test_membership_create_rpcs.sql`. Frontend covered by `org-links.test.ts`, `membership-edit.test.ts`, `OrgPicker.test.tsx`, `MembershipEditModal.test.tsx`, `SectionAttachments.test.tsx`. Decision log §91.

L1. `migration_object_list.sql` — **Module « Listes & templates d'envoi »** (self-contained ; appliqué en CI après `migration_partner_rate_limit.sql`, avant le refresh MV). Permet à un conseiller OTI de transformer une **sélection** (liste STATIQUE) ou un **jeu de filtres Explorer** (liste DYNAMIQUE, ré-évaluée à chaque accès) en liste curatée imprimable / envoyable / partageable par lien public brandé OTI. **2 tables** `public.object_list` (métadonnées + `kind static|dynamic` + `filters jsonb` [payload RPC-ready `{buckets:[{types,filters,search}]}`] + `filters_url` + partage `share_token/share_enabled/share_expires_at` + statut) et `object_list_item` (membres statiques : `object_id text`→`object(id)`, `position`, `note_fr/en`) — **`object.id` est TEXT**. **Verrouillées** : RLS ON + `REVOKE ALL … FROM anon, authenticated` (aucun PostgREST direct) + policies SELECT `read_object_list[_item]` (defense-in-depth) ; helpers `api.user_can_read_list/user_can_write_list` (superuser OU membre ORG ; write = créateur OU admin ORG). **RPCs `SECURITY DEFINER` authorize-once (§36/§61)**, `search_path` restreint, `REVOKE PUBLIC,anon` + `GRANT authenticated,service_role` : `create_list`/`get_list`/`update_list`/`set_list_items` (reconcile non-destructif §40)/`delete_list`/`share_list` (token = 2× `gen_random_uuid()` hex ⇒ ~244 bits, **sans dépendance `extensions`** §29)/`list_my_lists`/`mark_list_sent` (route email : `last_sent_at` + statut `sent`, write-gated). **Résolution dynamique = wrapper du leaf existant** `api.resolve_list_object_ids(p_buckets jsonb, p_published_only, p_limit)` sur `api.get_filtered_object_ids` (published-only quand demandé, borné 200 — `ponytail` plafond, upgrade = pagination) ⇒ **zéro duplication** du prédicat de filtre ; membres effectifs via helper interne `api.list_effective_object_ids` (statique = `object_list_item`, dynamique = résolveur ; **service_role-only**, jamais anon/authenticated). **RPC PUBLIQUE anon** `api.get_public_list_by_token(p_token)` (`REVOKE PUBLIC` + `GRANT anon,authenticated,service_role`) : objets **PUBLIÉS uniquement** (item draft exclu), **AUCUNE PII destinataire** (`recipient_label` jamais émis), token invalide/désactivé/expiré → `NULL` indifférencié. Trigger `updated_at` (`api.tg_object_list_touch`, `search_path=pg_catalog`). Les advisors `anon_/authenticated_security_definer_function_executable` (WARN) sur les RPC sont **attendus** (§36 class). After step 1 (`schema_unified.sql` — `object`), step 6 (`rls_policies.sql` — `is_platform_superuser`/`current_user_org_id`/`current_user_admin_rank`) et `api_views_functions.sql` (`api.get_filtered_object_ids`/`get_object_cards_batch`). Live-applied 2026-07-01 (MCP `object_list_module` + fix search_path trigger ; vérifié transactionnellement en personas : statique 3 items / reconcile / update / share / **lecture publique 2 items published-only sans PII (draft exclu)** / dynamique `resolved_from=filters` borné / **isolation cross-org** / lock grants — 0 ligne persistée ; advisors = uniquement les WARN §36 attendus). Idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP/CREATE POLICY`). Couvert par `tests/test_object_list.sql`. Frontend (module `/listes`, page publique `/l/[token]`, accroches Explorer, canaux) hors manifest — à venir. **Incrément 2026-07-02 (MCP `object_list_item_contacts_accent`, source mise à jour EN PLACE)** : helper interne `api.list_item_contacts(text[])` (**service_role-only** ; contacts PUBLICS par item — `phone` avec repli `mobile` + `web` = website, `is_public` uniquement — le flag champ §49 compose) joint dans `get_list` ET `get_public_list_by_token` (clé `contacts` par item, `'{}'` si aucun canal) + `accent` émis par `list_my_lists` (liseré des cartes de la grille) ; vérifié en live (test transactionnel personas ROLLBACK — incl. sonde de fuite canal privé sur les payloads owner ET public — + smoke sur canaux réels). Spec `docs/superpowers/specs/2026-07-01-listes-templates-envoi-design.md`, plan `docs/superpowers/plans/2026-07-01-listes-templates-envoi.md`.

E1. `migration_list_resolver_internal.sql` — **Scission du résolveur de listes dynamiques (§211)** (self-contained ; après `migration_object_list.sql` [L1], qui crée `api.resolve_list_object_ids`). **Pourquoi :** `api.resolve_list_object_ids` est `SECURITY DEFINER`, exposée en RPC PostgREST et `GRANT EXECUTE … TO authenticated` ; elle délègue à `api.get_filtered_object_ids`, dont le chemin vif lit `FROM object o` **sans intersection avec l'ensemble lisible** — un utilisateur authentifié peut donc obtenir jusqu'à 200 ids d'objets hors de son périmètre (exposition **pré-existante**, portée = des identifiants, pas de contenu ni de PII ; cf. différé). L'export d'e-mails (E2) doit résoudre jusqu'à 2 001 ids : relever le plafond du RPC public aurait multiplié cette exposition par dix. **Contenu :** le moteur est déplacé dans `internal.resolve_list_object_ids` (plafond **2001** = 2000+1 pour distinguer « exactement 2000 » de « plus de 2000 » ; `REVOKE ALL … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role`) ; `api.resolve_list_object_ids` devient un **passe-plat** qui replafonne à **200** — signature, grants et comportement strictement inchangés (`api.list_effective_object_ids` passe le littéral `200`, donc `get_list` et `list_my_lists` ne bougent pas). Idempotent (`CREATE SCHEMA IF NOT EXISTS`, `CREATE OR REPLACE`). Couvert par `tests/test_list_resolver_internal.sql` — garde **non vacante** : 205 fiches témoins, le moteur doit dépasser 200 ET le contrat public doit rester à 200, plus les privilèges des deux fonctions. Non-régression : `tests/test_object_list.sql`. Décision log §211.

E2. `migration_selection_emails.sql` — **Export de la liste d'e-mails d'une sélection (§211), plié au régime PII §208 (tâche 7, 2026-08-08)** (self-contained ; après `migration_list_resolver_internal.sql` [E1] pour `internal.resolve_list_object_ids`, après `api_views_functions.sql` pour `api.current_user_can_edit_objects`, après le module CRM pour `api.current_user_crm_object_ids`, et désormais **après `migration_actor_contacts_org_gate.sql` [16u]** pour `public.actor_contact_export_log` — voir la note d'ordre ci-dessous). **Besoin :** écrire à un sous-ensemble de prestataires (toute la base, les hébergements, une zone) sans recomposer la liste à la main — un clic, le presse-papiers, on colle dans Gmail. **RPC** `api.list_selection_emails(p_reason text, p_object_ids text[] DEFAULT NULL, p_list_id uuid DEFAULT NULL) RETURNS json`, `SECURITY DEFINER`, `VOLATILE` (elle écrit), entrées `p_object_ids`/`p_list_id` mutuellement exclusives. **Signature CHANGÉE (tâche 7)** : `p_reason` est désormais le PREMIER paramètre, **obligatoire** — la migration `DROP FUNCTION IF EXISTS api.list_selection_emails(text[], uuid)` AVANT le `CREATE`, car `CREATE OR REPLACE` sur une signature différente créerait une SURCHARGE co-existante et rendrait PostgREST ambigu. **Garde à deux étages** : (1) éditeur — `COALESCE(api.current_user_can_edit_objects(), FALSE)`, la fonction étant à TROIS valeurs, sans quoi la garde est fail-OPEN (§204) ; (2) périmètre — `api.current_user_crm_object_ids()` (fiches dont l'ORG est `publisher`) **et non** `current_user_readable_object_ids()` : lire une fiche publiée d'une autre ORG ne donne pas droit à l'e-mail `visibility='partners'` de son exploitant ; le bras superuser de ce périmètre est désormais **aligné sur `api.can_read_actor_contacts`** (§208 — `app_user_profile.role IN ('owner','super_admin')`, avec `pg_temp` en dernier dans le `search_path`) **et non plus** `api.is_platform_superuser()`, dont le premier bras dirait TRUE à une simple clé `service_role`. `archived`/`hidden` exclus. **Cascade** prestataire → fiche : bras acteur = rôle `operator`, `visibility IN ('public','partners')` (private exclu — le drapeau se compose, §49), lien temporellement valide (`valid_from`/`valid_to`), refus de consentement honoré (`actor_consent(email, FALSE)` coupe le bras acteur ; le repli sur l'adresse pro de la fiche reste licite) ; bras fiche = `contact_channel[email]`. `NULLS LAST` **obligatoire** sur les `is_primary DESC` — la colonne est nullable et `DESC` place les NULL en premier. **Retour** `{requested_count, eligible_count, excluded_count, rows:[{object_id,email,source,ord}], missing:[{object_id,name}]}` — le périmètre écarté est **compté et rendu**, jamais absorbé : une fiche silencieusement retirée se lirait comme une fiche sans e-mail. Ordre **déterministe** de bout en bout (`unnest … WITH ORDINALITY`, `ORDER BY ord`, départages terminaux sur `ac.id`/`cc.id`). Plafond **2 000** ids (vérifié par `cardinality` AVANT `unnest`) ; résolution des listes dynamiques à **2 001** via le moteur `internal` pour distinguer « exactement 2000 » de « plus de 2000 » — jamais de troncature. **Codes d'erreur** `42501` (refus), `PT400`/`PT404`/`PT413` (PostgREST mappe `PTxyz` sur le statut HTTP `xyz` et expose le SQLSTATE) — un `RAISE EXCEPTION` nu rendrait les trois indiscernables sous `P0001` ; `PT400`/`REASON_REQUIRED` pour une finalité absente ou hors bornes 5–500 caractères. **Journal §208** : une ligne est écrite dans `public.actor_contact_export_log`, DANS LA MÊME TRANSACTION que la lecture, **UNIQUEMENT quand le bras acteur a réellement émis au moins une adresse** — une sélection entièrement résolue par les adresses de FICHE n'est pas un export de PII d'acteur et n'a rien à journaliser. Colonnes renseignées : `export_run_id` (`gen_random_uuid()`), `performed_by` (`auth.uid()` serveur), `performed_org` (`api.current_user_org_id()`), `reason` (la finalité saisie, `btrim`), `format` (`'clipboard'`), `object_count` (fiches éligibles), `actor_count` (acteurs distincts émetteurs), `emitted_contact_count` (adresses émises par le SEUL bras acteur), `object_ids` (les ids éligibles), `channel_kinds` (`ARRAY['email']`) — le reste garde son défaut ; **aucune valeur de coordonnée** n'entre dans le journal (contrat de la table, §208). **GRANT à `authenticated` SEUL** — `REVOKE ALL … FROM PUBLIC, anon, service_role` explicite : un export de PII est imputable à une personne, jamais à une clé (auparavant la fonction accordait aussi `service_role`, contradiction corrigée par la tâche 7). Cette fonction est désormais la **TROISIÈME formulation** du périmètre « qui voit les coordonnées d'un acteur » (§208) aux côtés de `api.can_read_actor_contacts` et de la forme ensembliste de `api.export_actor_contacts` — les trois évoluent ensemble (voir le `COMMENT` mis à jour de `api.can_read_actor_contacts`). Idempotent (`DROP FUNCTION IF EXISTS` puis `CREATE OR REPLACE`). Couvert par `tests/test_selection_emails.sql` — garde **non vacante** : 8 fiches témoins couvrant les deux bras et les cinq exclusions, ids dupliqués, contrats d'erreur, finalité obligatoire (absente/courte/longue, sans ligne de journal), journal écrit (bras acteur, colonnes vérifiées) vs absent (bras fiche seul), absence de toute adresse dans le journal (`to_jsonb(ligne)::text` sans `@example.test`), bras superuser aligné (`app_user_profile.role='owner'` authentifié passe ; `service_role` sans `auth.uid()` ne passe pas), privilèges (`service_role` refusé), contexte lecteur éprouvé par `request.jwt.claims` (jamais `SET ROLE` seul — sans JWT le bras éditeur n'est pas emprunté et le test n'asserte que du vide, §204). État mesuré au 2026-08-07 (avant la tâche 7) : 842 fiches demandées → 840 éligibles → 821 résolues → **717 adresses distinctes** → 19 muettes. **Ordre d'application (tâche 7)** : dans `ci_fresh_apply.sql`, E2 est désormais appliquée **APRÈS** `migration_actor_contacts_org_gate.sql` [16u] (et ses tests 16u/16u-test2) — le corps de la fonction INSERT dans `public.actor_contact_export_log`, créée par 16u. **La raison de cet ordre est une dépendance LOGIQUE, pas une contrainte du moteur** — et la nuance est importante, car elle inverse le risque. Mesuré sur PG 17.6, `check_function_bodies=on` : un corps **plpgsql** qui vise une relation absente **ou** appelle une fonction absente **se crée sans aucune erreur**. Énoncé exact — ne PAS le généraliser en « seuls X et Y échouent », c'est cette généralisation qui a produit l'erreur d'origine : le validateur plpgsql **ne résout pas** les noms de relations ni de fonctions (résolution différée à l'exécution) ; il échoue en revanche sur la **syntaxe** et sur les **types** (signature et `DECLARE`). Un corps `LANGUAGE sql`, lui, est validé entièrement au `CREATE` (42P01 / 42883). `api.list_selection_emails` **est** plpgsql : appliquer E2 avant 16u ne ferait donc **pas** rougir le fresh-apply — la création **réussirait en silence**. Et il faut être précis sur la suite, sinon on remplace une erreur par une autre : **dans un fresh-apply, aucune erreur ne sortirait nulle part** — 16u passe de toute façon plus loin dans le même run, donc la table existe bien avant le moindre appel, et les tests sont joués après le manifeste complet. Le `42P01` n'existe **que sur une base LIVE où 16u n'a pas été appliquée** (c'est le cas que borne le caveat de rejeu n°2). L'ordre se respecte donc pour une dépendance logique et la lisibilité du manifeste, pas parce qu'un garde-fou l'imposerait. Décision log §211, §208.

I4. `migration_object_jsonld_schemaorg.sql` — **Audit API Phase 2 — sortie multi-standards, profil schema.org (JSON-LD)** (self-contained ; appliqué en CI après `migration_object_list.sql`, avant le refresh MV). Expose chaque fiche publiée dans un format PIVOT sectoriel — le PO a acté « les 4 » (schema.org/DATAtourisme/APIDAE/Tourinsoft) ; cette passe livre **schema.org** bout-en-bout. **Approche A — `get_object_resource` N'EST PAS TOUCHÉE** (garde §103/§130) : la sortie JSON-LD vit dans une clé SÉPARÉE, fusionnée par la passerelle sous `data.jsonld` sur `?format=jsonld` (défaut inchangé byte-à-byte, comme `?lang=all`/C-5). **(1) Table `public.ref_interop_crosswalk(profile, object_type, target_class, context_url, is_active, PK(profile,object_type))`** : le mapping `object_type → classe cible` est **piloté par TABLE, jamais hardcodé en UI/RPC** (invariant I4). Clé (profile, object_type) ⇒ « un 2e profil = un seed de plus » (aucune DDL) ; `context_url` dénormalisé par profil ⇒ le RPC ne porte AUCUNE connaissance de profil en dur. Seed profil `'jsonld'` = schema.org, les **19** `object_type` (HOT→Hotel, HLO/RVA→LodgingBusiness, HPA/CAMP→Campground, RES→Restaurant, ASC/ACT/LOI/PCU/PNA→TouristAttraction, ITI→TouristTrip, FMA→Event, PRD/PSV→LocalBusiness, VIL→TouristDestination, COM→Store, SPU→CivicStructure, ORG→Organization — tous des types schema.org valides, **valeurs PO-ajustables** car en table). RLS = paire maison `ref_*` (pub-read `USING(true)` court-circuitant l'arme admin `FOR ALL` ⇒ pas de grant P0.3 ; `auth.role()` wrappé §39). **(2) `api.get_object_jsonld(p_object_id text, p_profile text='jsonld') → jsonb`** **SECURITY INVOKER** (`STABLE`, `search_path = api, public, extensions`), **service_role-only** (`REVOKE … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role` — la passerelle appelle service-role, qui bypasse la RLS ; **self-gate `status='published'`** = défense en profondeur, un mis-call n'expose jamais un brouillon). Émet un document schema.org : `@context`/`@type` (depuis le crosswalk — unmapped (profile,type) ⇒ `NULL`, jamais de fallback hardcodé), `@id` = `urn:bertel:object:<id>` (URN stable, zéro dépendance URL front), `name`, `description` en **texte propre** (`api.strip_markdown` §106), `image` (cover `cached_main_image_url`), contacts **public-only** (`telephone` phone/mobile, `email`, `url` = website http/https — allowlist SEC-7), `address` (PostalAddress ; `addressRegion`/`addressCountry` = périmètre plateforme La Réunion/FR, fait métier documenté `ponytail` — upgrade multi-région = dériver de `code_insee`), `geo` (GeoCoordinates), `sameAs` (web_channels **public-only** http/https). `jsonb_strip_nulls` ⇒ clés absentes omises. After step 1 (`schema_unified.sql` — `object`/`object_location`/`contact_channel`/`media`/`object_web_channel`/`object_description`), `api_views_functions.sql` (`api.strip_markdown`/`i18n_pick`) et step 6 (`rls_policies.sql` — `api.is_platform_superuser`). Live-applied 2026-07-01 (MCP `object_jsonld_schemaorg_i4` ; vérifié : 19 lignes crosswalk, grants (service_role=true, anon=false), advisors sécu inchangés, sortie schema.org valide sur fiches RES réelles, ET le **test transactionnel complet** [crosswalk @type, urn @id, description strippée, PostalAddress/geo, contacts/website/sameAs public-only avec exclusion des privés, gate publié→NULL, id inconnu→NULL, profil non-mappé→NULL] passe **en live self-cleaning** via `ROLLBACK_PROBE` ⇒ **0 ligne** fixture laissée). Idempotent (`CREATE TABLE IF NOT EXISTS`, seed `ON CONFLICT DO UPDATE`, `DROP/CREATE POLICY`, `CREATE OR REPLACE`). Couvert par `tests/test_object_jsonld_schemaorg.sql`. Route `GET /api/public/objects/{id}?format=jsonld` (+ allowlist `get_object_jsonld`, merge `data.jsonld`) hors manifest. Les 3 autres profils (datatourisme/apidae/tourinsoft) = passes suivantes (seed du profil + branche de sérialisation). Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (I4) ; decision log §136.

I4b. `migration_interop_profiles.sql` — **Audit API Phase 2 — les 3 profils d'interop restants (datatourisme / apidae / tourinsoft)** (self-contained ; appliqué en CI après `migration_object_jsonld_schemaorg.sql` (I4), avant le refresh MV). Applique l'invariant §136 « un nouveau profil = un seed + une branche de sérialisation ». **(1) Seeds `ref_interop_crosswalk`** pour 3 profils × 19 `object_type` (crosswalk total 19→76) : classes DATAtourisme (ontologie `PointOfInterest` : Accommodation/FoodEstablishment/SportsAndLeisurePlace/CulturalSite/NaturalHeritage/Tour/EntertainmentAndEvent/Store/PlaceOfInterest ; `context_url` = `@vocab https://www.datatourisme.fr/ontology/core#`), types APIDAE (HOTELLERIE/HEBERGEMENT_LOCATIF/HOTELLERIE_PLEIN_AIR/RESTAURATION/ACTIVITE/EQUIPEMENT/PATRIMOINE_CULTUREL/PATRIMOINE_NATUREL/TERRITOIRE/FETE_ET_MANIFESTATION/DEGUSTATION/COMMERCE_ET_SERVICE/STRUCTURE ; `context_url` NULL), bordereaux Tourinsoft (**quasi-identité — les codes Bertel SONT de lignée Tourinsoft** : HOT/HLO/HPA/RES/PCU/PNA/FMA/ITI/ASC/DEG/COM/VIL/ORG ; `context_url` NULL). Valeurs **PO-ajustables** (données en table). **(2) `api.interop_object_core(text) → jsonb`** **SECURITY INVOKER** service_role-only : lecteur cœur PARTAGÉ (DRY) d'une fiche PUBLIÉE (published + `is_public`/visibilité public-only, `strip_markdown` §106) → `{type,name,description,image,street,postcode,city,lat,lng,phone,email,url,sameas}`. **(3) `api.get_object_interop(p_object_id text, p_profile text) → jsonb`** **SECURITY INVOKER** service_role-only : published-gate + lookup crosswalk (unmapped ⇒ NULL, jamais de fallback) + core + `CASE p_profile` construisant le document au format cible — **datatourisme** = JSON-LD (`@context` @vocab+schema/rdfs/dc/foaf, `@type ["PointOfInterest", <classe>]`, `rdfs:label`, `hasDescription`, `isLocatedAt`→`schema:PostalAddress`+`schema:GeoCoordinates`, `hasContact`, `hasMainRepresentation`) ; **apidae** = JSON (`nom.libelleFr`, `type`, `presentation.descriptifCourt`, `localisation.adresse`+`geolocalisation.geoJson [lng,lat]`, `informations.moyensCommunication`, `illustrations`) ; **tourinsoft** = enregistrement fielded (`SyndObjectID`=object.id, `type`=bordereau, `NomOffre`/`Descriptif`/`Adresse1`/`CodePostal`/`Commune`/`Latitude`/`Longitude`/`Telephone`/`Mel`/`SiteWeb`/`Photo`). **PÉRIMÈTRE HONNÊTE** : socle interopérable — structure de tête + vocabulaire de type corrects, champs CŒUR ; la conformité field-à-field à l'importeur cible (chaque plateforme a des centaines de champs + conventions régionales, Tourinsoft surtout) doit être validée contre cet importeur avant synchro de production. `get_object_jsonld` (§136) intacte. After I4 (`migration_object_jsonld_schemaorg.sql` — table `ref_interop_crosswalk`) + `api_views_functions.sql` (`strip_markdown`/`i18n_pick`). Live-applied 2026-07-01 (MCP `interop_profiles_i4b` ; vérifié : crosswalk 76 lignes, grants (service_role=true, anon=false sur les 2 fonctions), advisors sécu inchangés, sortie valide des 3 formats sur fiche RES réelle, ET le **test transactionnel complet** [3 formats : classe/type par crosswalk, adresse/géo, contacts public-only, gate publié→NULL, id inconnu→NULL, profil inconnu→NULL] passe **en live self-cleaning** via `ROLLBACK_PROBE` ⇒ **0 ligne** fixture). Idempotent (seed `ON CONFLICT DO UPDATE`, `CREATE OR REPLACE`). Couvert par `tests/test_interop_profiles.sql`. Route `GET /api/public/objects/{id}?format=datatourisme|apidae|tourinsoft` (+ allowlist `get_object_interop`, merge `data.<format>`) hors manifest. Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (I4) ; decision log §137. **⇒ I4 « les 4 » COMPLET.**

I4c. `migration_interop_batch.sql` — **Audit API Phase 2 — sortie pivot PAR LOTS pour la liste partenaire (§153)** (self-contained ; appliqué en CI après `migration_interop_profiles.sql` (I4b) — **`LANGUAGE sql` ⇒ corps validé à la CREATE (§135b), DOIT venir après I4/I4b** dont il référence les fonctions). Les 4 profils n'étaient servis que par le détail `{id}?format=…` ⇒ synchroniser le corpus = N appels détail par page. **`api.get_objects_interop_batch(p_object_ids text[], p_profile text) → jsonb`** = UN RPC batch mince `{"<id>": <document>}` qui **wrappe les sérialiseurs existants** (DRY, aucune duplication de forme) : clamp **200 ids** (= plafond `page_size` de la liste), dedup, filtre `published` UNE fois (authorize-once §36 ; chaque sérialiseur re-gate par objet = défense en profondeur), dispatch `jsonld`→`get_object_jsonld` / autres→`get_object_interop`, `WHERE doc IS NOT NULL` ⇒ un id non-publié/inconnu/non-mappé est **ABSENT** de la map (jamais d'erreur ni de fallback), NULL/vide/profil inconnu → `{}`. **PERF mesurée live (garde-fou §125)** : 200 fiches × `get_object_interop('datatourisme')` = **88 ms** (~0,44 ms/fiche — index lookups simples, per-row borné par le clamp ; rien à voir avec la classe ~240 ms/item de §125). **SECURITY INVOKER**, `STABLE`, `search_path = api, public, extensions`, **service_role-only** (`REVOKE … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role`). After I4 + I4b. Live-applied 2026-07-01 (MCP `interop_batch_i4c` ; vérifié : grants, ET le **test transactionnel complet** [published-only + draft/inconnu absents + dedup, dispatch apidae/jsonld/tourinsoft, profil non-mappé→`{}`, NULL/vide→`{}`, clamp id#201 ignoré] passe **en live self-cleaning** via `ROLLBACK_PROBE` ⇒ 0 fixture). Idempotent (`CREATE OR REPLACE` + grants). Couvert par `tests/test_interop_batch.sql`. Route `GET /api/public/objects?format=<profil>` (extraction des ids de la page → 1 appel batch → merge `item.<profil>` par fiche, curseur/page_size inchangés ; + allowlist `get_objects_interop_batch`) hors manifest. Plan `docs/api-audit/2026-06-30-api-fix-plan.md` (I4) ; decision log §153.

I4d. `migration_interop_crosswalk_leafaware.sql` — **§190 DATAtourisme HLO leaf-aware (2026-07-24)** : étend `ref_interop_crosswalk` avec la paire nullable `(taxonomy_domain, taxonomy_code)`, un CHECK de complétude, une FK composite vers `ref_code(domain,code)` et deux index uniques partiels (fallback type / raffinement taxonomique). `api.get_object_interop` choisit l'ancêtre mappé le plus proche (`ref_code_taxonomy_closure.depth ASC`), puis le fallback `object_type`. Seeds DATAtourisme HLO : `chambre_d_hotes`→Guesthouse, `location_saisonniere`→SelfCateringAccommodation, `hebergement_collectif`→GroupLodging, `gite_de_randonnee`→StopOverOrGroupLodge. Les profils jsonld/apidae/tourinsoft conservent leur mapping type. Après `taxo2` car les codes FK doivent exister. Couvert par `tests/test_interop_crosswalk_leafaware.sql`; répétition cloud sans persistance via `tests/dry_run_interop_crosswalk_leafaware.sql` (PASS 2026-07-24 : leaf, ancêtre, priorité depth 0, fallback, compatibilité I4/I4b, puis ROLLBACK ; contrôle indépendant : 0 nouveau nœud/colonne persisté).

I4e. `../supabase/migrations/20260730081425_tourinsoft_reunion_export_v1.sql` — **§207 Export Tourinsoft CRT Réunion hébergement v1 (2026-07-30, candidat pilote non déployé)**. Ajoute sans casser I4b la variante explicite `reunion-hebergement-v1` pour HOT/HLO/CAMP ; sans variante, `legacy-v1` délègue aux fonctions historiques et reste byte-identique. Table runtime `ref_interop_value_crosswalk` (30 correspondances approuvées), profil de bordereaux régional HOT→HOT/HLO→HLO/CAMP→CAM, projection set-based bornée à 200 ids et sérialiseurs unitaire/batch. Données publiées uniquement, contacts publics, médias publiables, fonctions `SECURITY INVOKER` service-role-only. L'inventaire du flux CRT classe 314 propriétés : 55 approuvées, 96 `pending_crt`, 163 exclues ; seules les approuvées sont émises. Le flux source est une preuve de lecture/syndication, **pas** un contrat d'import : ne pas activer par défaut ni écrire vers le CRT avant validation de l'endpoint, des thésaurus, cardinalités et règles de suppression. La migration a été compilée et le test complet exécuté sur PostgreSQL 17 lié dans une transaction explicitement annulée ; aucune DDL ni fixture n'a persisté. Wrapper fresh-apply : `Base de donnée DLL et API/migration_tourinsoft_reunion_export_v1.sql`; test : `Base de donnée DLL et API/tests/test_tourinsoft_reunion_export_v1.sql`; contrat : `docs/integrations/tourinsoft/reunion-hebergement-v1/`.

I4f. `../supabase/migrations/20260731041455_tourinsoft_reunion_regional_v1.sql` — **Export Tourinsoft CRT Réunion régional v1, six familles (2026-07-31, implémenté et validé en rollback, non déployé)**. S'applique **après I4e** et ajoute uniquement la variante explicite `reunion-regional-v1` : `legacy-v1` reste le défaut et `reunion-hebergement-v1` conserve son chemin existant. Quatre tables RLS portent les six profils exacts, les routes type+taxonomie, l'identité/extension par objet+profil et sa liste blanche générée ; cinq vrais manques de vocabulaire PSV et la capacité restaurant `terrace_seats` sont ajoutés. Le sérialiseur set-based (200 ids maximum, dédupliqués) ne prend que les fiches publiées et commercialement actives, rejette les routes spécifiques contradictoires, n'autorise aucun repli `ACT`/`ASC`, garde les replis `HLO`/`RES` dans la file provisoire, restitue les alias exacts du profil et superpose les valeurs canoniques publiques sur l'extension filtrée. Les tableaux sont appariés par clés métier stables ; une feuille canonique absente et un élément d'extension sans correspondant ne sont pas ressuscités. `SyndicObjectID` est propre au profil et reste absent tant que le CRT ne l'a pas confirmé, sans repli sur l'UUID Bertel. Le SIRET est borné à un enregistrement légal public/actif normalisé à 14 chiffres, jamais au JSON juridique brut. Le détail et le batch délèguent au même sérialiseur. Trois diagnostics service-only listent valeurs sans crosswalk, problèmes de routage et chemins d'extension rejetés. **Sécurité** : RLS sur les quatre tables ; aucun DML pour `PUBLIC`/`anon`/`authenticated` ; fonctions `SECURITY INVOKER` avec `search_path` fixé et exécution uniquement `service_role`; contacts publics et médias/documents publiés, publics et temporellement valides. Le contrat source combine les 411 objets et `$metadata` : 683 chemins / 1 983 occurrences, classés 187 `approved`, 278 `pending_crt`, 218 `excluded`. `$metadata` déclare aussi les champs valides non rencontrés dans le snapshot ; ce n'est pas une preuve de possibilité d'import. Wrapper fresh-apply : `Base de donnée DLL et API/migration_tourinsoft_reunion_regional_v1.sql`; test : `Base de donnée DLL et API/tests/test_tourinsoft_reunion_regional_v1.sql`; contrat : `docs/integrations/tourinsoft/reunion-regional-v1/`; audit : `docs/api-audit/2026-07-31-tourinsoft-reunion-regional-v1.md`.

**Preuve I4f sans persistance.** La migration complète a été chargée sur la base Supabase liée, avec son prérequis temporaire, dans une transaction externe ; le probe fonctionnel a produit les six familles, vérifié les surcharges et l'ambiguïté de routage, les alias, l'identité par profil, la liste blanche d'extension, l'appariement de tableaux réordonnés, le SIRET fermé, la parité détail/batch, la déduplication et les gates complets de privilèges, puis `ROLLBACK`. Le test versionné force lui-même `ROLLBACK_PROBE` dans un sous-bloc transactionnel pour retirer ses douze fiches, dont huit sorties attendues, et toutes leurs données associées. Aucun changement distant de ce dry-run n'a persisté. Le checker de contrat confirme 6 flux, 411 objets, 683 chemins, 1 983 occurrences et 683 mappings ; il valide aussi l'identité entre `extension-allowlist.json` et le bloc `$safe_allowlist$` de la migration. Les 54 tests UI ciblés et le typecheck passent.

**Ordre d'un déploiement I4f.** (1) Appliquer la migration SQL après I4e ; elle est encapsulée dans `BEGIN`/`COMMIT` et échoue atomiquement. (2) Exécuter `tests/test_tourinsoft_reunion_regional_v1.sql`, qui s'auto-nettoie par `ROLLBACK_PROBE`. (3) Recharger le cache de schéma avec `NOTIFY pgrst, 'reload schema';`, puis tester les RPC détail et batch avec un id publié. (4) Déployer la passerelle qui accepte la nouvelle valeur de `variant`. (5) Activer uniquement sur demande explicite du partenaire. En repli opérationnel, désactiver les routes `reunion-regional-v1` (`is_active=false`) coupe leurs documents sans toucher les deux variantes antérieures ; ne pas supprimer les crosswalks, codes ou extensions sans inventaire préalable. L'écriture vers Tourinsoft reste interdite tant que les décisions CRT P0 ne sont pas closes.

16e. `migration_partition_maintenance_hardening.sql` — **Partitions born-gated + maintenance object_version (audit structure DB 2026-07-02, P1a)** (self-contained ; appliqué en CI après `migration_interop_profiles.sql` (I4b), avant le refresh MV). Deux causes racines fermées : **(1)** `public.create_object_version_monthly_partition()` existait mais n'était branché sur AUCUN cron ⇒ les partitions mensuelles s'arrêtaient à 2026_05 et toutes les lignes depuis le 01/06 tombaient dans `object_version_default` (951 lignes re-homées par ce fichier : DETACH default → création des mois présents → INSERT (le trigger `trg_audit_object_version` est AFTER UPDATE/DELETE ⇒ ne tire pas) → TRUNCATE → re-ATTACH). **(2)** Les DEUX créateurs de partitions (object_version + audit.audit_log) créaient des partitions **nues** — une partition n'hérite NI du RLS NI des policies du parent ; preuve live : `audit_log_2026_08/_09` (créées d'avance par le cron) étaient `relrowsecurity=false` + 0 policy. Côté audit c'est défense-en-profondeur (schéma non exposé PostgREST, 0 grant anon/authenticated) ; côté `public.object_version` une future partition nue aurait été **lisible anon en PostgREST direct** (snapshots complets de brouillons). Les créateurs deviennent **born-gated + auto-réparants** (create-if-missing puis TOUJOURS re-assert `ENABLE RLS` + la policy du parent, forme wrappée §39 ; arm `api.is_platform_superuser()` de la policy de lecture audit conditionnel `to_regproc` — ordre fresh : `schema_unified.sql` s'applique avant `rls_policies.sql` qui définit la fonction). Nouveau `public.ensure_object_version_partitions(months_ahead)` (miroir d'`audit.ensure_future_partitions`, service_role-only) appelé par `audit.maintain_partitions()` étendu (cron quotidien `maintain-partitions` 02:00 — ANALYZE des deux parents ; rétention `drop_old_partitions(12)` **audit uniquement** : les versions d'objet sont des données produit §98/14r, jamais purgées ici). Passe de réparation idempotente sur toutes les partitions existantes des deux parents. Folded into `schema_unified.sql` ⇒ no-op convergent sur fresh. Live-applied 2026-07-02 (MCP `partition_maintenance_hardening_16e` ; vérifié : 2026_06=951 lignes, default=0, 07/08/09 créées, 16/16 partitions RLS+policy, smoke `audit.maintain_partitions()` couvre les deux parents). Couvert par `tests/test_partition_maintenance_hardening.sql`. Decision log §146.

16f. `migration_ref_code_dup_policy_cleanup.sql` — **Drop des 6 paires de policies legacy dupliquées sur partitions ref_code (audit 2026-07-02, P1b ; advisor `multiple_permissive_policies` 24 combos/table)** (self-contained ; après 16e). Six partitions portaient À LA FOIS la paire maison (`pub_ref_code_read`/`admin_ref_code_write`, posée sur CHAQUE partition par la boucle de `rls_policies.sql`) ET une paire dédiée legacy : `ref_code_payment_method`/`ref_code_environment_tag`/`ref_code_view_type` (paires françaises « Lecture publique … »/« Écriture admin … ») + `ref_code_membership_tier`/`_campaign`/`ref_code_incident_category` (paires CRM `pub_*_read`/`admin_*_write`). Les 12 policies legacy sont DROPpées (assert paire maison présente avant COMMIT) et leurs CREATE **retirés de `rls_policies.sql`** (les DROP IF EXISTS y restent en ceinture). **Nuance sémantique documentée** : les 3 arms d'écriture français portaient en plus `api.is_platform_superuser()` — leur suppression retire l'écriture superuser en PostgREST direct sur ces 3 partitions, les alignant sur les ~60 autres (voie sanctionnée = RPCs DEFINER §119 `migration_ref_code_admin_rpcs.sql`). Live-applied 2026-07-02 (MCP `ref_code_dup_policy_cleanup_16f` ; vérifié : 2 policies exactement sur chacune des 6 ; smoke anon lit les catalogues). Couvert par `tests/test_ref_code_dup_policy_cleanup.sql`. Decision log §146.

16g. `migration_fk_covering_indexes.sql` — **Index FK couvrants + drop des doublons staging (audit 2026-07-02, P2a ; advisor `unindexed_foreign_keys` 310 findings/61 tables)** (self-contained ; après 16f). Le gros du lint est de l'amplification : un FK vers le parent partitionné `ref_code` est cloné dans `pg_constraint` une fois par partition référencée (`object_taxonomy` 53 clones / UN set (ref_code_id,domain) ; `object_web_channel` 53 / (kind_id,kind_domain)) ⇒ un index composite par set réel efface le paquet. Crée ~21 index sur les tables « worthwhile » : les 2 composites + `object_relation(target_object_id)` (le probe cascade delete-objet longtemps différé) + `object_relation(relation_type_id)` + `crm_interaction` ×8 (actor_id, topics, handled_by, owner, parent — le partiel §61 `idx_crm_interaction_parent WHERE NOT NULL` est convergé en index PLEIN, même nom, sinon l'advisor/le check couvrant l'ignorent — sentiments ×2) + `object_membership` ×3 + `object_menu_item` ×3 + `object_private_description` ×3. `ref_code_taxonomy_closure` volontairement PAS indexé (l'advisor le flague encore mais ses 3 sets FK SONT couverts live — pkey + idx ancestor/descendant ; bruit d'advisor périmé, vérifié 2026-07-02). Drop des 3 jumeaux exacts `staging.idx_old_data_*` (advisor `duplicate_index` ; DO gardé — staging absent d'un fresh). Les petites tables restantes du lint sont laissées SANS index (coût d'écriture vs bénéfice nul à cette échelle — décision d'audit, pas un oubli). Live-applied 2026-07-02 (MCP `fk_covering_indexes_16g` + `fk_covering_indexes_16g_fixup_parent` ; vérifié : 0 set FK non couvert sur les 7 tables). Couvert par `tests/test_fk_covering_indexes.sql`. Decision log §146.

16h. `migration_rls_initplan_broad_sweep.sql` — **Sweep large `auth_rls_initplan` catalog-driven (audit 2026-07-02, P2b ; 129 findings advisor)** (self-contained ; après 16g, **dernier des quatre** — catch-all). Le sweep §39 (8k) avait traité les 18 policies de la famille object et différé le reste (~120 ref_*/ref_code_*/user_org_*/permissions/app_user_profile/object_version+partitions audit/promotion/publication/i18n/org_config) ; depuis, des modules NEUFS ont régressé sur l'invariant §39 (« new policies MUST use `(select auth.x())` ») : `actor`/`actor_channel`/`actor_consent` (CRM §61/§63), `pending_change` (modération §120), `incident_report`, `app_user_profile`. Fix **catalog-driven, pas une liste manuelle** : DO scannant `pg_policies` (schemas public+audit) pour tout USING/WITH CHECK portant un `auth.uid()/auth.role()/auth.jwt()/auth.email()` NON wrappé (sentinelle `( SELECT auth.` protège le déjà-wrappé) et réécrivant via `ALTER POLICY` — remède Supabase documenté, sémantique IDENTIQUE (hoist en un InitPlan par requête au lieu d'un appel par ligne scannée). 0 policy live n'utilise `current_setting()` brut (vérifié) ⇒ auth.* est toute la classe. Auto-assert : lève si un unwrapped survit. Re-run = converge tout ce qu'une migration ultérieure aurait re-créé brut — **la garde permanente est `tests/test_rls_initplan_broad_sweep.sql`** (fin de manifest : ZÉRO policy non wrappée en public/audit, sinon gate rouge — c'est le garde-fou CI que l'audit recommandait). Les templates des boucles par-partition de `rls_policies.sql` (ref_code / object_version / audit_log) + `admin_pending_change`/`admin_object_version` parent + la paire `ref_code`/`ref_code_other` sont AUSSI wrappés à la source (les futures partitions naissent wrappées via 16e). Live-applied 2026-07-02 (MCP `rls_initplan_broad_sweep_16h` ; vérifié : 129 réécrites, 0 restantes public/audit ET 0 autres schémas ; smoke anon catalogues/drafts/versions inchangé). Decision log §146.

16i. `migration_filters_open_at_event_dates.sql` — **Filtre « Ouvert à … » paramétré + filtre Dates Événements (audit filtres 2026-07-02, P1-c/P2 ; decision log §157)** (self-contained ; après 16h). Quatre CREATE OR REPLACE : `api.get_local_time_for_timezone(tz, p_at)` (résolveur d'heure locale à instant ARBITRAIRE — même validation try/catch `AT TIME ZONE` que §37, jamais de scan `pg_timezone_names`) ; `api.get_local_now_for_timezone` devient son délégué à `CURRENT_TIMESTAMP` (une seule implémentation) ; `internal.compute_open_status(p_at)` = **LE moteur d'ouverture** (2 bras EXISTS + tri-état §133 + « ouvert sans horaire » §93 + récurrence §92, publiés uniquement) ; `api.refresh_open_status()` devient son write-back à `now()` (byte-équivalent — la pastille et le filtre lisent le MÊME calcul, plus de dérive possible) ; `api.get_filtered_object_ids` gagne les clés jsonb `open_at` (ISO timestamptz ; moteur évalué UNE fois dans un CTE — jamais en LATERAL par ligne, leçon §37 ; ne matche que `is_open = TRUE`, le NULL tri-état n'est jamais matché, invariant §133) et `event:{from,to}` (recouvrement `[event_start_date, COALESCE(end,start)]` sur `object_fma` ; `recurrence_pattern` texte-libre NON évalué — limite documentée). Signatures inchangées ⇒ pas de NOTIFY pgrst. Post-apply : `SELECT api.refresh_open_status();`. Foldé : `schema_unified.sql` (3 fns) + `api_views_functions.sql` (le RPC). Couvert par `tests/test_filters_open_at_event.sql` (parité moteur/cache, parité open_at(now)==open_now, NULL jamais matché, fixture FMA rollback).

16j. `migration_filters_accessibility_label.sql` — **Filtre PMR : le label Tourisme & Handicap suffit (directive PO 2026-07-03 ; decision log §162)** (self-contained ; après 16i). Un seul CREATE OR REPLACE : `api.get_filtered_object_ids` gagne la clé jsonb `accessibility_any` (boolean — équipement famille `accessibility` OU `LBL_TOURISME_HANDICAP` `granted` ; clé DÉDIÉE : `amenity_families_any` reste équipement-pur pour le filtre transverse §159, et le payload PMR du front ne peut plus être clobbé par lui) ; `disability_types_any` gagne un bras label (subvalue_ids couvrant un type demandé, OU subvalue_ids vides = couverture inconnue ⇒ le label seul matche — état de l'import, à affiner via la saisie éditeur §10) ; `accessibility_any` ajouté à l'exclusion `use_mv` (labels non cachés — le test le prouve : fixtures en transaction invisibles du MV). Contexte : 0 objet ne porte d'équipement accessibility (catalogue 43 `acc_*` inutilisé) ⇒ le toggle PMR renvoyait TOUJOURS 0 malgré les labels T&H (Dimitile Hôtel, La Table du Dimitile). Signature inchangée ⇒ pas de NOTIFY pgrst. Foldé : `api_views_functions.sql`. Live-applied 2026-07-03 (apply_range 1050..1742 d'`api_views_functions.sql` ; vérifié : toggle PMR = les 2 objets T&H publiés, chip motor idem, corpus sans filtre inchangé). Couvert par `tests/test_accessibility_label_filter.sql` (label-only / label-typé / équipement-seul / aucun ; exclusion sur type non couvert ; pureté équipement d'amenity_families_any).

ORG1. `migration_org_onboarding.sql` — **Création d'organisation par un superadmin plateforme (chantier 2026-07-03)** (self-contained ; après `rls_policies.sql` pour `api.is_platform_superuser` et `schema_unified.sql` pour `org_config`/les triggers `object` ; non foldé — référence `api.is_platform_superuser`). Deux CREATE OR REPLACE : `api.rpc_create_org(p_name, p_region_code DEFAULT 'RUN', p_access_scope DEFAULT 'own_objects_only')` (SECURITY DEFINER, superuser-only) — **voie UNIQUE de création d'ORG** : crée l'objet ORG directement `published` (l'INSERT ne déclenche pas `trg_guard_object_status_change` = BEFORE UPDATE OF status, et un draft ORG serait impubliable faute d'ORG publisher ; `published_at` posé explicitement ; `trg_auto_attach_object_to_creator_org` no-op sur ORG) + `org_config` en une transaction ; gardes `NO_AUTH_CONTEXT`/`FORBIDDEN`/`MISSING_REQUIRED_FIELD`/`INVALID_ACCESS_SCOPE`/`DUPLICATE_ORG` (casse-insensible même région). `api.rpc_list_orgs()` (superuser-only) alimente le module « Organisations » de la console admin + le sélecteur d'ORG `/team`. Signatures nouvelles ⇒ `NOTIFY pgrst, 'reload schema';` (inclus). Advisors attendus : `authenticated_security_definer_function_executable` (WARN) sur les 2 RPC — classe §36 (auto-autorisation via `is_platform_superuser`). Live-applied 2026-07-03 (migration `org_onboarding_rpcs`, test transactionnel vert). Couvert par `tests/test_org_onboarding.sql` (création published + org_config + id ORGRUN ; 4 gardes ; list superuser-only).

ORG2. `migration_org_branding.sql` — **Branding par ORG (chantier 2026-07-03)** (self-contained ; APRÈS `ui_whitelabel_branding.sql` = `app_branding_settings` + `get_app_branding` de base, ET `migration_org_onboarding.sql` = les ORG existent ; non foldé — `user_can_manage_org_branding` référence `api.is_platform_superuser`). Table `org_branding_settings` (PK `org_object_id` FK `object` CASCADE, tous les champs identité NULLABLE = héritent, CHECK `#RRGGBB`/MIME quand non NULL, trigger type-ORG + `updated_at`) ; RLS lecture `TO authenticated USING(true)` (forme initplan-safe §39/§146), **aucune policy d'écriture directe** ; `api.user_can_manage_org_branding(org)` = superuser OU admin actif rang ≥ 30 de CETTE ORG ; `api.get_org_branding(org)` (gated) = `{raw, resolved}` pour l'éditeur ; `api.upsert_org_branding(org, …9 champs…, p_reset)` (gated, **full-state PUT**, `p_reset`=suppression) ; **`api.get_app_branding()` réécrite** — résout la surcharge ORG via `api.current_user_org_id()` (membership actif unique ⇒ non ambigu), COALESCE champ par champ avec le singleton, trio logo EN BLOC, `markerStyles`/`extra` restent plateforme, **signature/forme inchangées ⇒ zéro changement front** + clé `orgObjectId` ajoutée. `get_public_branding()` INCHANGÉE (login = plateforme). Advisors attendus : `authenticated_security_definer_function_executable` (WARN) sur les nouvelles DEFINER. Live-applied 2026-07-03 (migration `org_branding_per_org` ; vérifié : `get_app_branding` byte-équivalent plateforme table vide, `orgObjectId` présent, `get_public_branding` inchangée). Couvert par `tests/test_org_branding.sql` (résolution par champ, gates croisés org A/B, reset, public inchangée, anon 0 ligne).

16k. `migration_label_filter_sections.sql` — **Résultats sectionnés du filtre Label (decision log §173)** (self-contained ; après 16j — **le plus récent des CREATE OR REPLACE d'`api.get_filtered_object_ids`**, il DOIT porter le corps complet §157+§162+§173). Deux CREATE OR REPLACE : `api.get_filtered_object_ids` gagne la clé jsonb `label_scheme_ranked_exact_only` (restreint aux labellisés rank-0 ; démarches équivalentes exclues) ; `api.list_object_resources_filtered_page` trie `label_rank` en premier quand le filtre label est actif (même sous recherche) + renvoie `meta.label_rank_counts` = `{labelled, equivalent}` (comptes corpus, `null` sans filtre). `since_fast` intact (keyset (ts,id)). Signatures inchangées ⇒ pas de NOTIFY pgrst. Foldé : `api_views_functions.sql`. Live-applied 2026-07-06 (validate transient BEGIN/ROLLBACK vert + apply). Couvert par `tests/test_label_filter_sections.sql` (exact_only exclut les équivalents / défaut renvoie les deux / tri labellisé en premier sous recherche / meta.label_rank_counts présent).

16k2. `migration_explorer_fuzzy_search.sql` — **Recherche tolérante aux fautes dans l'Exploreur (decision log §197)** (self-contained ; **après 16k**, qui porte la définition la plus récente d'`api.get_filtered_object_ids` — le placer avant l'écraserait ; rien après 16k ne redéfinit `refresh_object_filter_caches`, `mv_filtered_objects` ni `get_filtered_object_ids`). Contenu : (1) colonne `object.search_document_text` = **la même agrégation de contenu public que `search_document`** (§109 + alias §192) mais en **texte brut normalisé** — un `tsvector` ne stocke que des lexèmes racinisés, donc inexploitables par les trigrammes ; (2) `api.refresh_object_filter_caches` produit les deux représentations **depuis le même CTE `doc`** (une seule source ; ne jamais dupliquer les sous-requêtes) ; (3) backfill des fiches existantes, **triggers « changement métier » de `object` éteints le temps du remplissage** (`update_object_updated_at` / `trg_increment_object_version` / `trg_object_version` soustraient les `cached_*` mais PAS `search_document` — oubli §109 pré-existant ; sans cette précaution 846 bumps d'`updated_at` ⇒ re-synchro complète chez tous les partenaires + 846 snapshots de version) ; (4) `internal.mv_filtered_objects` reconstruit (DROP/CREATE — on ne peut pas ALTER les colonnes d'un MV) avec `search_document_text` + `city_normalized`, **ses 12 index recréés** (l'UNIQUE est indispensable au cron `*/5` en `REFRESH CONCURRENTLY`) et `ANALYZE` (un MV neuf n'a aucune statistique : mesuré, le chemin chaud sans recherche passait de 15 à 162 ms sans lui) ; (5) `api.get_filtered_object_ids` gagne un bras trigrammes **EN REPLI** — armé uniquement quand le plein texte ne trouve rien dans le corpus (type+statut), via le CTE `fuzzy_gate` **`MATERIALIZED`** (corollaire §157 : inliné, la sonde repartirait par ligne) ; `source_rows` passe en **`NOT MATERIALIZED`** (désormais référencé deux fois : sans cela les prédicats ne descendraient plus dans le balayage du MV). **Seuil dépendant de la longueur, calibré live le 2026-07-27** : 0.45 à 4 caractères (plancher de bruit mesuré 0.400 — `bequ` ramène 217 fiches via bebe/belle/beau), 0.35 au-delà (plafond de bruit pur mesuré 0.333 ; `jaccusy`→`jacuzzi` vaut 0.375, donc le 0.45 initialement prévu échouait sur le cas d'acceptation). **`extensions` doit rester dans le `search_path`** (pg_trgm y vit — gotcha §29 : la panne serait à l'exécution) ; auto-assertion incluse. Signature inchangée ⇒ ni re-GRANT ni NOTIFY pgrst. Perf mesurée live : sans recherche 56→62 ms, `jacuzzi` (correcte) 111→122 ms et **86 résultats inchangés**, `jaccusy` 90→303 ms et **0→102 résultats**. `ponytail:` seuil comparé littéralement plutôt que via `<%` + la GUC `pg_trgm.word_similarity_threshold` — mesuré : l'index GIN trgm ferait 146→72 ms, mais au prix d'un seuil dupliqué entre le SQL et une GUC (deux sources de vérité) et le planificateur ne pousse pas le prédicat dans le MV depuis le CTE ; bascule si le corpus dépasse ~10^4 fiches. Foldé : `schema_unified.sql` (colonne + fonction de cache + MV) et `api_views_functions.sql` (`get_filtered_object_ids`). **Live-applied 2026-07-28 04:31 UTC (10 s)** — dry-run complet (migration + test) en transaction annulée d'abord, puis apply, puis `REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_filtered_objects` (re-testé à la main : le cron `*/5` ne se fige pas) + `NOTIFY pgrst, 'reload schema'` (colonne neuve sur une table exposée — le `NOTIFY` est au pied de la migration). Vérifié : 844/846 fiches remplies ; **`max(updated_at)`, `sum(current_version)` et le compte `object_version` strictement inchangés** (le backfill n'a déclenché aucune reprise partenaires) ; les 11 triggers de `object` tous ré-actifs ; en rôle `anon` `jacuzzi` reste à 86 et `jaccusy` passe de 0 à 102, `zzqtrpp`/`bequ`/mode `name` restent à 0 ; perf 16 ms sans recherche, 84 ms `jacuzzi`, 261 ms `jaccusy`. Couvert par `tests/test_global_search.sql` (étendu : remplissage par trigger, `jaccusy`→`jacuzzi` par le nom ET par le contenu, repli falsifiable via une fixture « Jacques » à 0.375, seuil 4 caractères, visibilité des cartes privées en approximatif, calibration figée, chemin MV publié).

16k3. `migration_explorer_phonetic_search.sql` — **Bras phonétique du repli de recherche, confirmé par trigramme (decision log §199)** (self-contained ; **après 16k2**, qui porte la définition la plus récente d'`api.get_filtered_object_ids` ET d'`api.refresh_object_filter_caches`). Motif, mesuré : `kafé` ne retrouvait pas `café` parce que `kafe`↔`cafe` vaut **0.400** — changer la PREMIÈRE lettre détruit trois trigrammes sur cinq (les deux de bordure plus le premier réel) — et 0.400 est **exactement** le plancher de bruit des requêtes de 4 caractères établi en §197 (`bequ`↔`bebe` = 0.400, 217 fiches sans rapport). Vrai positif et bruit ont le même score : c'est une **collision**, aucun seuil trigramme ne peut les séparer. Contenu : extension `fuzzystrmatch` **dans `extensions`** (gotcha §29, comme pg_trgm) ; `api.phonetic_document(text)` = **source unique** de la transformation « texte normalisé → codes dmetaphone », utilisée par la colonne ET par la requête ; `object.search_document_phonetic` (même contenu que `search_document`/`_text`, produit depuis le **même CTE `norm`** — §199 introduit une normalisation unique pour trois représentations) ; colonne ajoutée à `internal.mv_filtered_objects` (sinon muet pour les anonymes) ; backfill triggers-métier-éteints + `ANALYZE` (leçons §197) ; 3ᵉ bras de repli dans `get_filtered_object_ids`. **Deux étages, et l'ordre compte** : (1) préfiltre `search_document_phonetic @@ plainto_tsquery(dmetaphone(q))` — intersection de listes triées, **~1 ms** sur les 846 fiches contre ~145 ms pour un balayage trigramme, au point que le planificateur ne prend même pas d'index GIN (aucun index n'est donc créé) ; (2) confirmation **au niveau du MOT** sur les seuls candidats — ∃ un jeton dont le code dmetaphone égale celui de la saisie ET dont la similarité trigramme **à ce jeton** atteint 0.30. Confirmer sur le document ENTIER ne marche pas : mesuré, `bequ` remontait alors à 18 fiches parce qu'un mot quelconque suffisait à valider une collision portée par un autre mot. **Seuil 0.30 = plateau** (comptes identiques de 0.25 à 0.35) ; rejette `zzqtrpp`→`secteur` 0.000, `bequ`→`pique` 0.000, `kafe`→`goyavier` 0.000 ; garde `kafe`→`cafe` 0.400. **Complémentaire des trigrammes, pas concurrent** : dmetaphone est anglophone et rate le *g* doux français (`boulanjerie`/`boulangerie` = PLNJ ≠ PLNK), cas rattrapé par les trigrammes (0.600) — retirer un bras perdrait une classe de fautes. Signature inchangée ⇒ ni re-GRANT ni changement de contrat ; `NOTIFY pgrst` pour la colonne neuve. Foldé : `schema_unified.sql` + `api_views_functions.sql`. **Live-applied 2026-07-28** — vérifié en rôle `anon` : `kafé` **0 → 245** (exactement ce que rend `café` bien écrit), `café` 245 et `jacuzzi` 86 inchangés, `zzqtrpp` 0, mode `name` 0 ; `bequ` passe de 0 à **2** (irréductible : `beach`/`beco` valent 0.400, comme `cafe`) ; perf sans recherche 16 ms et `jacuzzi` 85 ms inchangées, `kafé` 369 ms (repli). Couvert par `tests/test_global_search.sql` (étendu : `kafé` retrouve `cafe` **avec preuve préalable que les trigrammes seuls ne le peuvent pas**, rejet de la collision `goyavier`, et le piège de la confirmation au mot via une fixture `pique` + `bebe`).

16l. `migration_classification_regroup_network_labels.sql` — **Reclassement §175 : Gîtes de France + Clévacances = labels qualité, pas classements officiels** (self-contained ; après le seed `seeds_data.sql` — indépendant de la chaîne `get_filtered_object_ids`). Un seul `UPDATE` idempotent : `gites_epics` + `clevacances_keys` passent de `display_group='official_classification'` à `'quality_label'`. Motif : ce sont des **labels de réseau privés** (grille en épis / en clés), pas le classement officiel de l'État (étoiles Atout France) — retour métier OTI 2026-07-06. **DONNÉE de référence seule, aucun DDL.** **⚠️ SUPERSÉDÉ par 16m** (§176 les place, avec Logis, dans le groupe dédié `graded_label`) — 16l reste dans le manifest pour l'historique ; sur une base fraîche il est transitoirement réverté puis reconvergé par 16m (idempotent). Couvert par `tests/test_classification_regroup_network_labels.sql` (mis à jour pour l'état final graded_label).

16m. `migration_classification_graded_label_group.sql` — **Groupe dédié « Labels notés » §176 : Gîtes de France + Clévacances + Logis** (self-contained ; après 16l). Un seul `UPDATE` idempotent : `gites_epics` + `clevacances_keys` + `logis` passent en `display_group='graded_label'`. Motif : ce sont des distinctions **NOTÉES** par un réseau privé (épis / clés 1-5, cheminées/cocottes 1-3) — des objets classés, mais pas par l'État. Ils méritent un groupe distinct **des classements officiels** (`official_classification`, Atout France) **ET des labels binaires** (`quality_label`, obtenu/pas obtenu). Décision OTI 2026-07-06 (séparer les notés des labels binaires ; Logis inclus car même nature). **DONNÉE de référence seule, aucun DDL.** `display_group` ne pilote que les EN-TÊTES de regroupement (filtre Explorer « Distinctions », Dashboard `DistinctionOverview`, sélecteur éditeur §08) ; **aucun RPC ne branche sur `graded_label`/`official_classification`/`quality_label`** (seuls `sustainability_labels`/`accessibility_labels` sont testés en dur, les autres partagent le bras « tout le reste ») ⇒ inerte pour le filtrage (`classifications_any` matche sur les codes `scheme:value`), le badge carte (code/label inchangés), la cocarde §133 et la barre de niveaux §174. **Front : nouveau groupe câblé dans `RANKED_LABEL_FAMILIES` (Explorer, order 2), `DistinctionOverview` (Dashboard) + `DistinctionDisplayGroup`, et `DISPLAY_GROUP_LABELS` (éditeur §08).** Foldé : `seeds_data.sql` (⇒ no-op sur une base fraîche). Live-applied 2026-07-06 (UPDATE + vérif : les 3 en `graded_label`, `official_classification` = 8 classements officiels). Couvert par `tests/test_classification_regroup_network_labels.sql`.

16n. `migration_classification_scheme_applicability.sql` — **Applicabilité des distinctions par type d'objet (audit filtres 2026-07-27 §3.2 ; signalement PO)** (self-contained ; après `seeds_data.sql` pour `ref_classification_scheme` et après `schema_unified.sql` pour l'enum `object_type` et `object_classification` ; **non foldé** — DDL + seed + asserts dans un seul fichier idempotent, comme 14x). Une table `ref_classification_scheme_applicability (scheme_id, object_type)` — **jumeau exact de `ref_capacity_applicability`**, cousin de `ref_facet_applicability` (invariant CLAUDE.md « Type→facet applicability — single registry ») — plus l'index de fan-out par type et la paire RLS maison des `ref_*` (lecture publique `USING(true)` / écriture `service_role`, `auth.role()` wrappé §39). **Motif :** `ref_classification_scheme` ne portait AUCUNE applicabilité, donc le filtre Explorer « Distinctions », le sélecteur de l'éditeur §08 et toute surface future listaient les **33 schemes `is_distinction`** quel que soit le contexte — « Classement hôtelier », « Classement camping », « Gîtes de France », « Écolabel hébergement » s'affichaient avec la seule catégorie *Visites* cochée, où aucun ne peut produire un résultat, pendant que les 4 schemes réellement pertinents (Monument Historique, Musée de France, Jardin Remarquable, Maison des Illustres) étaient noyés dans la liste. **INVARIANT — l'absence de ligne vaut « applicable partout » (fail-open)** : la restriction est un acte positif de saisie ; un scheme ajouté sans seed d'applicabilité reste visible (gêne mineure) plutôt que de disparaître silencieusement de toutes les surfaces (bug invisible, exactement la classe du filtre Label mort du §3.1 du même audit). Les consommateurs DOIVENT implémenter ce défaut. **Seed = règle métier ∪ plancher de données** : le mapping (33 schemes → 146 couples) est unionné avec tout couple `(scheme, type)` déjà porté par une ligne `object_classification` (tous statuts), de sorte qu'une erreur d'appréciation du mapping ne peut pas rendre infiltrable une fiche déjà labellisée ; un assert fail-closed le vérifie, et un `RAISE NOTICE` nomme les schemes restés sans applicabilité. En cas de doute le seed est LARGE (sur-inclure = une ligne de trop dans une liste ; sous-inclure = masquer un filtre légitime). **Front :** `explorer-reference.ts` charge l'applicabilité en requête SÉPARÉE dont **l'échec est toléré** (une base sans 16n retombe sur « aucune restriction » ; un embed PostgREST ferait au contraire échouer TOUT le chargement des références) et la projette en `ExplorerReferenceOption.objectTypes` ; `filterOptionsBySelectedBuckets` (utils/facets.ts, pure) restreint la liste à l'union des types des buckets cochés — aucun bucket coché = aucune contrainte, `objectTypes` vide/absent = conservé, et le scheme **sélectionné** est toujours conservé même devenu inapplicable (sinon un filtre actif n'aurait plus de contrôle pour l'annuler) ; le groupe « Labels & certifications » se masque quand plus aucune distinction ne s'applique. Effet vérifié live : bucket *Visites* seul ⇒ 33 → 16 distinctions, zéro classement d'hébergement. Live-applied 2026-07-27 (MCP `classification_scheme_applicability_16n` ; vérifié : 146 lignes, 33/33 schemes seedés, gate verte). Couvert par `Base de donnée DLL et API/tests/test_classification_scheme_applicability.sql` (plancher de données, aucun scheme non-distinction dans le registre, aucun classement d'hébergement sur un type du bucket Visites) et `src/utils/facets.test.ts` côté front. Audit `docs/explorer-filters-audit-2026-07-27.md` §3.2.

16o. `migration_capacity_metric_bounds.sql` — **Bornes observées des métriques de capacité, par type d'objet (audit filtres 2026-07-27 ; signalement PO sur « Capacités détaillées »)** (self-contained ; après `schema_unified.sql` pour `object_capacity`/`ref_capacity_metric` et après `rls_policies.sql` pour `read_object_capacity` ; **non foldé** — une seule vue, idempotente). Une vue `public.v_capacity_metric_bounds` (`metric_code`, `object_type`, `value_min`, `value_max`, `sample_size`) + `GRANT SELECT` à `anon`/`authenticated`. **Motif :** le tiroir « Capacités détaillées » empilait une paire Min/Max par métrique applicable au **bucket** — donc l'union HOT∪HLO∪HPA∪CAMP∪RVA : « Emplacements », « Camping-cars » et « Tentes » s'affichaient en cherchant un hôtel. Le remplaçant est un « ajouter un critère » à curseur min/max, et un curseur n'a de sens que **borné** ; des bornes inventées en dur (0–1000) seraient inutilisables. **`security_invoker = true`** (pattern maison, cf. `migration_coverage_views_security_invoker.sql` et l'incident « SECURITY DEFINER view leak » du journal) : la RLS `read_object_capacity` (forme §38) s'applique à l'appelant ⇒ `anon` voit les bornes du corpus **publié**, un éditeur y ajoute ses brouillons, cohérent avec les résultats que l'Explorer lui montre. Jamais de DEFINER ici : ce serait exposer, fût-ce en agrégat, les valeurs de fiches non lisibles. **Invariant consommateur :** une métrique **absente** de la vue = **bornes inconnues**, PAS une métrique à masquer (§150 : la surface de filtre suit le modèle, jamais les données) ⇒ le front retombe sur une saisie numérique libre avec la mention « aucune valeur saisie pour l'instant ». C'est le cas de **10 métriques sur 12** aujourd'hui (seules `max_capacity` 551 et `seats` 89 portent des lignes). **Front :** `bucketCapacityOptions` attache désormais `objectTypes` à chaque métrique et exclut `meeting_rooms` (bloc MICE) **et** `max_capacity` (déjà rendue en contrôle principal « Groupe d'au moins… » — la proposer deux fois, c'est deux commandes pour un filtre) ; `filterOptionsByObjectTypes` (utils/facets.ts, pure — `filterOptionsBySelectedBuckets` y délègue) resserre la liste sur les sous-types cochés ; `resolveCapacityBounds` unionne les bornes des types visés ; `RangeSlider` (`components/ui/`) = deux `input[range]` natifs superposés (focusables, pilotables aux flèches) **plus** deux champs numériques étiquetés — le curseur écrit toujours un nombre, seuls les champs peuvent revenir à « sans borne », et le retrait est un geste explicite (croix), sinon glisser une poignée à l'extrémité ferait disparaître le critère sous le doigt. Le payload RPC est inchangé (`capacity_filters` accepte déjà `{code, min, max}`). Attention au sens : l'arme serveur exige une ligne `object_capacity`, donc **ajouter un critère écarte les fiches qui ne renseignent pas cette capacité** — voulu. Live-applied 2026-07-27 (MCP `capacity_metric_bounds_16o` ; vérifié en `SET LOCAL ROLE anon` : 9 lignes, strictement le corpus publié). Couvert par `src/utils/facets.test.ts` (union/restriction/null) et `src/components/explorer/FiltersPanel.test.tsx` (6 cas dont « Emplacements » retiré quand seul Hôtel est coché). Audit `docs/explorer-filters-audit-2026-07-27.md`.

16q. `migration_classification_scheme_logos.sql` — **Logos des labels et classements** (self-contained ; après `seeds_data.sql` pour `ref_classification_scheme` ; **non foldé** — DML de référence + garde, idempotent). Renseigne `ref_classification_scheme.icon_url` pour **19 des 36 schemes**, vers le bucket public `assets`, dossier `labels/` (PNG hauteur 128 px, ratio préservé, marges rognées, transparence conservée quand la source en avait). **Motif :** les colonnes `icon_url` existaient depuis l'origine sur `ref_classification_scheme` ET `ref_classification_value`, mais étaient **vides à 100 %** ET — surtout — **aucune voie de lecture ne les émettait** : les trois blocs classification de `api.get_object_resource` (`classifications`, `sustainability_labels`, `accessibility_labels`) étaient les seuls du fichier à ne pas porter `icon_url`, alors que tous les autres catalogues (équipements, types de prix, tags d'environnement, actions durabilité) le font. Remplir la colonne seule n'aurait donc **rien affiché** ; la même passe ajoute `scheme_icon_url` aux trois blocs (redéployé sur live par plage de lignes 2990–5468 + `NOTIFY pgrst`). **Hébergement en bucket, pas en hotlink** : un lien vers le site du label casse au premier renommage et fait appeler un tiers depuis chaque page publique. **`icon_url` NULL est une valeur NORMALE et permanente**, pour deux raisons à ne pas confondre : (a) **pas de logo par nature (11)** — les 8 classements par étoiles (`meuble_stars`, `hot_stars`, `camp_stars`, `prl_stars`, `residence_tourisme_stars`, `village_vacances_stars`, `auberge_collective_stars`, `ot_category`), dont le grade est déjà rendu par la barre d'étoiles/épis/clés (§174) et pour qui un panonceau Atout France identique aux huit ferait doublon, plus les 3 typologies internes `is_distinction = false` (`retail_category`, `type_act`, `type_hot`) qui ne sont pas des marques ; (b) **logo non encore obtenu (6)** — `qualite_tourisme_reunion` (25 fiches, le seul qui pèse ; label régional IRT absent du web ouvert), `LBL_QUALITE_TOURISME` (1 fiche ; marque supprimée au 31/12/2026), `cte` (2), `LBL_ECO_LABEL_UE` (2), `jardin_remarquable` (0), `maison_des_illustres` (0). **Tout consommateur DOIT replier sur le libellé** — le logo décore, il ne remplace jamais le nom du label, sinon les 14 schemes sans logo disparaîtraient de l'écran. **Sourcing = recherche PUIS contrôle visuel du fichier téléchargé, jamais l'URL d'un résultat de recherche** : Wikimedia Commons sert un `Logo Logis-01.svg` qui est le logo de « GRUPO LOGIS – Logística Laboral », un logisticien espagnol, et le site de Green Destinations met en avant l'affiche de son événement annuel plutôt que la marque. Les deux ont été attrapés à l'œil et écartés. `esprit_parc` reçoit la déclinaison **« La Réunion »** de la marque (tous les porteurs sont réunionnais). **Garde fail-closed** : un `RAISE EXCEPTION` si l'un des 19 codes attendus ressort sans `icon_url` — un renommage de code ferait autrement rater le backfill en silence et le logo ne s'afficherait jamais. **Front :** `icon_url` ajouté aux deux `select()` **déjà groupés** de `reference-catalogs.ts` ⇒ **zéro requête supplémentaire** (le contrat `useReferenceCatalogsQuery` — `staleTime` 1 h + `meta.persist` — est inchangé ; ne JAMAIS aller chercher les logos par une requête dédiée) ; `TaxonomyItem.iconUrl` porte le logo jusqu'aux chips du tiroir via `DistinctionLogo` (`alt` vide, repli silencieux sur erreur de chargement ⇒ un 404 laisse le libellé seul au lieu d'une icône brisée). ⚠️ **Les 19 fichiers doivent être déposés dans `assets/labels/`** : la migration écrit les URLs, elle ne téléverse pas (pas de clé service-role hors Coolify, et le MCP Supabase n'expose pas d'upload Storage). Tant qu'ils manquent, le repli d'erreur laisse les libellés seuls — dégradation propre, pas de casse. Live-applied 2026-07-29 (MCP `classification_scheme_logos` ; vérifié : 19 schemes, 66 fiches / 70 lignes label logotées, `scheme_icon_url` sortant bien du RPC). Couvert par `src/features/object-drawer/utils.test.ts` (« logos de labels » — garde vérifiée **non vacante par sabotage** : retirer le câblage `iconUrl` fait tomber le premier cas).

16p. `migration_tags_purge_import_20260512.sql` — **Purge des tags de l'import 20260512 et réduction du catalogue §09 (design `docs/superpowers/specs/2026-07-29-tags-doctrine-gouvernance-design.md`, decision log §203 ; signalement PO « le tag *Mer et littoral* est posé sur des fiches loin de la mer »)** (self-contained ; après `schema_unified.sql` pour `tag_link`/`ref_tag`, `object_workspace_gap_rpcs.sql` pour le RPC éditeur sondé par le test, `api_views_functions.sql` pour `api.refresh_object_filter_caches`, et `seeds_data.sql` ; **non foldé** — DML + gardes dans un fichier idempotent, comme 13i). ⚠️ **À APPLIQUER EN DERNIER**, pas avant les lots traçabilité / gouvernance / requalification (design §6) : appliquée seule, elle vide l'axe public alors que rien n'empêche encore de recréer le lendemain les tags retirés. ⚠️ **Elle échoue fail-closed sur live aujourd'hui, et c'est le comportement voulu** : 5 liens de SAISIE ÉDITEUR pointent vers des tags sortants (`HLORUN00000000TV`→Panorama/Mer et littoral/Bien-être, `LOIRUN00000000QO`→Produits locaux/Boutique) ; leur sort est un arbitrage métier, pas un effet de bord de migration. **Constat :** les **4 529** liens portant `extra.source = 'old_data_enrichment_20260512'` ont été posés en UNE passe le 12/05/2026 13:52 — le même import que §186 (typage ACT) et §190 (nature/forme HLO). 830 fiches sur 846 taguées à ~5,5 tags : l'axe ne sépare plus rien (« Plein air » 68 % du corpus, « Cuisine » 64 %, « Panorama » 52 %). **Non reproductibles depuis le contenu** : 19 % seulement des fiches taguées « Boutique » contiennent un mot du champ lexical, 20 % « Patrimoine », 42 % « Mer et littoral » — borne haute, les « expliqués » incluant « vue mer » et « à 30 minutes de la mer ». 184 fiches portent « Mer et littoral » sans aucune justification ⇒ **purge, pas réparation**. **13 des 16 tags doublonnent un axe déjà filtrable** (invariant §196) : Volcan 357 vs cadre `volcan` 350 dont **350 en commun**, Panorama 445/439 dont 436, Patrimoine 264/255 dont 253. **PROVENANCE — `created_by` n'est PAS un marqueur d'import.** `api.save_object_workspace_tags` insérait `tag_link` **sans** `created_by`, donc une écriture éditeur l'a aussi à NULL : un prédicat `created_by IS NULL` détruirait du travail d'agent en croyant l'épargner. Le prédicat de purge se limite donc à `extra->>'source' = 'old_data_enrichment_20260512'` **+ `target_table = 'object'`** (`tag_link` est polymorphe ; sans cette condition le DELETE déborde le périmètre rafraîchi ensuite). Les 6 lignes `extra = '{}'` ont été **auditées et sont de la saisie éditeur** (positions contiguës depuis 0, horodatage identique par fiche, et ces 2 fiches ne portent aucune ligne d'import — signature du delete-then-insert du RPC) ⇒ **hors purge**. Le RPC **stampe désormais `created_by` + `extra.source = 'editor'`** (même passe, `object_workspace_gap_rpcs.sql`) : la provenance devient lisible pour l'avenir. **Contenu :** (1) **sauvegarde exacte** des lignes à supprimer dans `internal.tag_link_purge_backup_20260512` (forme complète + `tag_slug`/`tag_name` dénormalisés puisque le `ref_tag` disparaît en 3) — **rollback complet fourni au pied du fichier** (recrée les `ref_tag` avec leur id d'origine AVANT les liens, restaure `id`/`position`/`extra`/`created_at`, puis un seul refresh par fiche) ; (2) DELETE des liens d'import ; (3) DELETE des 15 `ref_tag` sortants (`accommodation`, `outdoor`, `food`, `panorama`, `volcano`, `wellness`, `beach`, `shopping`, `heritage`, `local_products`, `farm`, `workshop`, `guided_tour`, `organic`, `jacuzzy`), **`family` et `romantic` conservés** (seuls sans doublon structuré, désormais **seedés dans `seeds_data.sql`** — ils n'existaient que via l'enrichissement d'import hors manifest, donc une base fraîche finissait avec `ref_tag` vide : même dérive fresh/live que la taxonomie, cf. note 13b) ; (4) UN rafraîchissement de cache par fiche. **Précaution §197 :** `trg_refresh_object_filter_caches_tag_link` est **FOR EACH ROW** ⇒ trigger éteint le temps du seul DELETE (sinon 4 529 reconstructions de `search_document` pour 828 fiches), avec garde de pré-vol sur son NOM (renommé ⇒ échouer AVANT de supprimer). **Le bump d'`updated_at` sur les 828 fiches est VOULU** — contrairement au backfill §197 qui l'évitait : les tags sont dans la charge utile partenaire (`list_object_resources_since_fast`, `get_object_resource`), donc sans lui les partenaires garderaient les tags faux indéfiniment. Un snapshot `object_version` par fiche est écrit : c'est la trace de la correction. Sur live : rafraîchir ensuite `internal.mv_filtered_objects` + `internal.mv_ref_data_json` CONCURRENTLY ; pas de `NOTIFY pgrst`. Couvert par `tests/test_tags_purge_catalog.sql` — 6 assertions dont **A (l'import est parti) et E (RIEN D'AUTRE n'est parti : la sauvegarde ne contient que des lignes d'import) sont complémentaires** — une purge trop large passerait A. **Non vacuité mesurée sur live avant application** : A échouait sur 4 529 liens, B sur 15 slugs, D sur 5 tags, F avant la correction du RPC ; C est non vacant sur base fraîche depuis le seed ; E est structurellement vacant sur base fraîche (sauvegarde vide) — dit plutôt que masqué. **La garde D est une égalité EXACTE de nom normalisé** contre `ref_amenity` / `environment_tag` / `taxonomy*`, **pas une similarité** : mesuré, un seuil trigramme rate la duplication conceptuelle (« Panorama » vs « Vue panoramique » = 0.412 alors que le doublon est prouvé à 436/439 fiches) ET attrape un tag légitime (« Romantique » vs `taxonomy_hot` « Hôtel romantique » = 0.647, au-dessus de `jacuzzy`/`Jacuzzi` = 0.600) — aucun seuil ne sépare les deux, donc la similarité reste ADVISORY (suggestion à la création, lot 2) et la garde CI reste déterministe. ⚠️ **`object_environment_tag` est le JUMEAU du même import** (3 419 de ses 3 441 lignes à la MÊME minute ; vérifié : 20 fiches « Plage » au Tampon, commune sans littoral ; 5 des 6 « Lagon » au Tampon/Entre-Deux alors qu'il n'y a aucun lagon sur le territoire) — **cette migration NE LE TOUCHE PAS** : ses codes étant falsifiables par la géographie, il se répare au lieu de se purger (lot 0b, **bloqué** sur l'absence de couche côtière — aucune géométrie de commune ni de littoral en base, et `object_location.city` ne concorde pas partout avec les coordonnées).

16q. `migration_tags_curated_seed.sql` — **Catalogue de tags §09 reconstruit : 3 tags choisis, appliqués par règles à phrase spécifique dont la précision a été MESURÉE (decision log §203 ; demande PO « j'aimerais quand même qu'il reste quelques tags, bien sélectionnés »)** (self-contained ; après `schema_unified.sql`, `api_views_functions.sql` et `seeds_data.sql` ; **indépendant de 16p** — la purge ne vise que `extra.source = 'old_data_enrichment_20260512'`, donc l'ordre entre les deux est indifférent pour la donnée ; **non foldé**). **Les 3 tags, tous orphelins vérifiés (0 collision de nom avec équipement/cadre/taxonomie) et R1-conformes (fait constatable SUR PLACE)** : `vue_mer` « Vue mer » **75 fiches (8,9 %), précision 21/22** sur échantillon aléatoire LU — c'est la réponse juste au signalement d'origine : « Mer et littoral » sous-entendait le bord de mer et tombait sur des gîtes des hauts du Tampon, alors que « Vue mer » dit ce qu'on voit DEPUIS la fiche (une villa des hauts du Tampon avec vue sur l'océan le mérite vraiment) ; le cadre porte « Bord de mer » (= où l'on EST) et « Vue panoramique » (générique, 439 fiches), ni l'un ni l'autre n'est ceci. `feu_de_bois` « Cuisine au feu de bois » **55 fiches (6,5 %), précision 14/14** — très spécifique au territoire (le cari au feu de bois), jamais modélisé. `case_creole` « Case créole » **16 fiches (2,0 %), précision ~12/13 après RESSERRAGE** : la première règle incluait « créole traditionnelle » et attrapait surtout « CUISINE créole traditionnelle » plus un « atelier kaz créole (paper art) » — **détecté en LISANT l'échantillon, pas en lisant le SQL** ; exclusion ajoutée pour « mitoyen d'une case créole » (la fiche est à côté d'une case créole, elle n'en est pas une — R1). **ÉCARTÉS, la trace vaut autant que la sélection :** « Table d'hôtes » (43 fiches, précision 16/16, donc excellent) **échoue R2-a** — `taxonomy_res` porte déjà « Table d'hôtes » (nœud désactivé faute d'usage par 13i) ⇒ c'est une PROMOTION (équipement famille Gastronomie ou réactivation du nœud), pas un tag, et la garde D du test l'aurait refusé : **la doctrine a fonctionné toute seule** ; « Sud Sauvage » (90 fiches) — précision ~75 %, les excursions qui MÈNENT au Sud Sauvage sont comptées comme s'y trouvant, et la variante déterministe (commune ∈ {Saint-Joseph, Saint-Philippe}) ne ferait que doublonner le filtre commune. **Ce qui distingue cette passe de l'import de mai** (le tableau est dans l'en-tête du fichier) : phrases spécifiques au lieu de champs lexicaux ; précision **mesurée sur échantillon lu**, tag par tag ; **146 liens** au lieu de 4 529 (~1,1 par fiche au lieu de ~5,5) ; **chaque lien porte `extra.source = 'tag_rules_20260729'` ET `extra.rule`**, donc révocable règle par règle (rollback fourni au pied du fichier, total ou par règle). **Périmètre assumé** : fiches **publiées seulement** (c'est le corpus où la précision a été mesurée — l'étendre aux brouillons extrapolerait hors échantillon) ; description **canonique** seulement (pas les surcouches par ORG : une fiche porte les mêmes tags pour tout le monde) ; passe **unique**, pas un trigger — une fiche créée demain n'aura pas ces tags, la saisie reprend la main. `ponytail:` la précision n'est pas 100 % (~5 % de liens discutables sur `vue_mer` et `case_creole`) ; la sortie n'est pas un durcissement des regex (réglage aveugle) mais le rail de suggestion à valider du lot 5. Le trigger de cache `FOR EACH ROW` est éteint le temps de l'INSERT puis UN rafraîchissement par fiche (précaution §197) ; le `position` des nouveaux liens se place APRÈS les tags déjà portés par la fiche (saisie éditeur préservée). Sur live : rafraîchir ensuite les 2 MV CONCURRENTLY. Couvert par `tests/test_tags_purge_catalog.sql` (assertion **C** étendue aux 5 slugs attendus, assertion **G** : tout lien de règle porte un `extra.rule` cohérent avec le slug de son tag — un lien non nommé n'est pas révocable seul, faute exacte de l'import de mai).

pets1. `migration_pet_policy_single_source.sql` — **« Animaux acceptés » : une seule source de vérité (§196 ; signalement PO « le filtre animaux acceptés ne fonctionne pas »)** (self-contained ; après `seeds_data.sql` pour `ref_amenity` et après `schema_unified.sql` pour `object_pet_policy`/`object_amenity` ; **non foldé** — backfill de données + retrait d'un code de catalogue, idempotent et fresh-safe). **Symptôme :** le filtre Explorer ne remontait jamais rien. **Cause racine à deux couches.** (1) MODÈLE — le concept existait DEUX FOIS : la table dédiée `object_pet_policy` (seule lue par le prédicat `pet_accepted` de `api.get_filtered_object_ids`) ET l'équipement `ref_amenity.pet_friendly` « Animaux acceptés » (famille `pets`), offert dans le sélecteur d'équipements de l'éditeur — `filterEstablishmentAmenityGroups` n'écarte que la famille `accessibility`. Cocher l'équipement n'avait donc **aucun** effet sur le filtre : violation de « une seule source de vérité par concept ». (2) DONNÉE — l'import `berta_v2_csv_export` avait rangé le signal positif dans l'équipement (4 fiches) et n'avait écrit `object_pet_policy` que pour 2 refus ; le CSV Berta ne portait **aucune colonne « animaux »**, l'information vivant en texte libre dans les descriptions. **Contenu :** backfill générique depuis `object_amenity[pet_friendly]`, puis backfill depuis la **revue manuelle** des 33 fiches publiées mentionnant les animaux — 28 classées sans équivoque (11 acceptés, 17 refusés ; verbatim conservé en `conditions` quand la formulation est conditionnelle : taille de l'animal, cage de transport, jardin seulement…), **5 volontairement exclues** (3 « à voir avec le propriétaire/prestataire » = arbitrage OTI ; 2 hors sujet — « animaux de la ferme » d'un musée, animaux des hôtes) ; puis suppression des lignes `object_amenity[pet_friendly]` (le trigger `trg_refresh_object_filter_caches_object_amenity` rafraîchit les caches) et du code `pet_friendly` de `ref_amenity`. **Aucun code front à changer** : le catalogue ne l'offre plus. `pet_bed` / `pet_bowls` (panier, gamelles) **restent** — ce sont de vrais équipements, pas la politique d'accueil ; `acc_guide_dog_welcome` (chien guide, famille `accessibility`) n'est pas touché, concept réglementaire distinct. **Foldé côté seed** : `pet_friendly` retiré des deux blocs de `seeds_data.sql` (base + i18n) avec un commentaire d'invariant, donc une base fraîche ne le crée jamais. 3 assertions fail-closed dans la migration. Résultat live : filtre 0 → 11 fiches publiées « animaux acceptés », 19 refus explicites. Couvert par `Base de donnée DLL et API/tests/test_pet_policy_single_source.sql` — garde permanente **non vacante** : elle vérifie l'absence du doublon, la survie de la famille `pets`, ET fait tourner `api.get_filtered_object_ids('{"pet_accepted":true}')` sur deux objets témoins (un `true`, un `false`) pour prouver que la chaîne de filtre remonte exactement le bon. Décision log §196.

TRAIL1. `migration_trail_referential.sql` — **Référentiel des sentiers de randonnée, source ONF ArcGIS (§181, Phase 3 du design 2026-07-12)** (self-contained ; après `migration_ref_commune.sql` (8l, pour `ref_commune`), `rls_policies.sql` (pour `api.is_platform_superuser`), `migration_iti_section06_vocab.sql` (15e, pour `ref_code_iti_open_status`) et `schema_unified.sql` (pour `object`) ; non foldé — référentiel autonome, hors modèle objet). Onze tables `trail_*`/`ref_trail_*` (`ref_trail_source`, `ref_trail_manager`, `trail`, `trail_manager_link`, `trail_sync_run`, `trail_source_record`, `trail_geometry_version`, `trail_status_history`, `trail_status_override`, `trail_object_link`, `trail_commune`) + vocabulaire : domaine EXISTANT `iti_open_status` étendu de 3 codes (`not_managed`/`unknown`/`archived` — **aucune nouvelle partition**, décision §24-4 verrouillée : pas de domaine `trail_status` parallèle) + nouvelle partition `ref_code_trail_link_role` (6 codes, pont futur vers l'objet). **RLS : deny-all-direct sur les 13 tables** (RLS activée, ZÉRO policy/grant anon/authenticated — pattern exact `app_ai_provider_config` — tout accès passe par une RPC `SECURITY DEFINER`). Moteur : `internal.recompute_trail_status(trail_id)` (consolidation §9 — priorité override manuel > archived > closed > partially_closed > warning > open-garanti > open+not_guaranteed > unknown+not_guaranteed ; **« hors gestion ONF » ne devient JAMAIS `open`**, testé transactionnellement en live avant apply) + triggers sur `trail_source_record`/`trail_status_override`/`trail_manager_link`/`trail.archived_at` ; `internal.trail_sync_apply(sync_run_id, features jsonb, options jsonb)` (diff idempotent — rejeu identique = 0 événement — set-based en boucle PL/pgSQL, géométrie validée avant écriture, garde-fou payload < 50 % ⇒ `source_error` sans mutation) + `internal.trail_expire_overrides()` (repasse quotidienne, cron à activer en Phase D). Frontière technique **service_role-only** : `api.trail_sync_begin/apply_service/finalize` (`REVOKE … FROM PUBLIC, anon, authenticated`, lease anti-concurrence `uq_trail_sync_run_running_per_source`, récupération lease périmée > 30 min). Lecture admin superuser (`api.list_trails`/`get_trail`/`list_trail_sync_runs`) + lecture publique anon restreinte §17 (`api.list_public_trails`/`get_public_trail` — n'exposent JAMAIS `raw_attributes`/historique/overrides/journaux, vérifié transactionnellement). 6 RPC écriture superuser (`trail_force_status`/`trail_revoke_override`/`trail_set_visibility`/`trail_update_editorial`/`trail_create_manual`/`trail_link_source_record`). Seeds : source `onf_arcgis_reunion` (trust 80) + 8 gestionnaires (`onf`/`parc_national`/`departement`/`commune`/`oti`/`association`/`bertel`/`autre`). Advisors attendus : `rls_enabled_no_policy` sur les 13 tables (deny-all-direct intentionnel) + `anon`/`authenticated_security_definer_function_executable` sur les 5 RPC de lecture (pattern §36 authorize-once — `get_trail`/`list_trails` gatent en interne via `is_platform_superuser()`, `get_public_trail`/`list_public_trails` sont intentionnellement anon-callable). **Table vide en sortie de Phase 3** (0 sentier importé — Phase 4 = Edge Function `trail-sync`, plan séparé). Live-applied 2026-07-12 (vérifié transactionnellement avant apply : 4 scénarios de consolidation dont le cas critique hors-gestion→jamais-open, idempotence du diff engine, isolation d'une géométrie invalide au sein d'un lot, disparition/réapparition, aucune fuite de champ interne en lecture publique ; 13/13 tables RLS on live, 7 codes `iti_open_status`, 6 `trail_link_role`, 1 source, 8 gestionnaires). Rollback : script commenté en pied de `migration_trail_referential.sql` (DROP complet, condition : `trail_object_link` vide + aucune fiche `object_iti` consommant les 3 codes ajoutés). Couvert par `Base de donnée DLL et API/tests/test_trail_referential.sql`. Plan `docs/superpowers/plans/2026-07-12-referentiel-sentiers-migration-phase3.md` ; design `docs/superpowers/specs/2026-07-12-referentiel-sentiers-randonnee-design.md` ; decision log §181.

LEGAL1. `legal_documents_bucket.sql` puis `migration_unblock_team_legal_access.sql` — **§193 accès juridique des éditeurs + numéro de taxe de séjour HEB (2026-07-27)** : crée le bucket privé `legal-documents`, ajoute à `ref_document` les métadonnées Storage et la portée `public|legal_private`, crée la permission `manage_legal_compliance` et le prédicat objet `api.user_can_manage_object_legal`, puis remplace le triple RLS d'écriture `object_legal` par ce prédicat. La migration rétroattribue la permission aux éditeurs actifs **avant** le basculement des policies ; le preset UI la distribue aux futurs éditeurs. Le frontend §18 rend `tourist_tax` comme champ plat « N° de taxe de séjour » uniquement pour l'archétype HEB. Après application : `NOTIFY pgrst, 'reload schema';`. Idempotent ; couvert par `tests/test_unblock_team_legal_access.sql` et les tests Jest `SectionLegal`/`legal-edit`/`permission-presets`. **Live-applied 2026-07-27** via `supabase db query --linked` après dry-run transactionnel : 5/5 éditeurs actifs autorisés, `anon` sans EXECUTE, triple RLS dédié, bucket privé et métadonnées document vérifiés.

PERM1. `migration_object_workspace_permissions_rpc.sql` — **Agrégateur des 8 sondes de permission de l'éditeur (perf ouverture de fiche, 2026-07-29)** (self-contained ; après `rls_policies.sql`, qui porte les 8 fonctions feuilles ; **non foldé** — une seule fonction, idempotente). L'ouverture de l'éditeur émettait HUIT appels PostgREST pour huit booléens portant tous sur le même objet (`user_can_write_canonical`, `user_can_write_enrichment`, `user_can_publish_object`, `can_write_object_private_notes`, `is_object_owner`, `user_can_write_crm`, `current_user_is_org_admin`, `is_platform_superuser`) — 909 appels de chacune en production, 22 à 32 ms de temps DB chacune, mais surtout **huit allers-retours HTTP à 220-310 ms de latence mesurée depuis La Réunion**. `api.get_object_workspace_permissions(text)` les ramène à **un**. **`SECURITY INVOKER` DÉLIBÉRÉMENT, et il ne faut PAS le passer en DEFINER** : les huit feuilles sont déjà `SECURITY DEFINER` et gatent chacune elles-mêmes ; un DEFINER de plus élargirait la surface privilégiée sans rien apporter (l'agrégateur n'accède à aucune table par lui-même). **Résilience par sonde conservée** : le front utilisait `Promise.allSettled`, donc une sonde en échec laissait les sept autres répondre ; un `SELECT` unique aurait perdu cette propriété et verrouillé un éditeur légitime pour une raison sans rapport — d'où un bloc `EXCEPTION` par sonde (même sémantique observable, fail-closed par sonde). Grants : `authenticated` + `service_role`, **pas `anon`** (ce n'est ni un helper de policy SELECT ni un lecteur public — même raison que la denylist Q1b). `NOTIFY pgrst` en pied (signature nouvelle). **Live-applied 2026-07-29** (MCP `object_workspace_permissions_rpc`) après dry-run transactionnel annulé : parité stricte vérifiée entre l'agrégat et les 8 sondes individuelles **en persona `authenticated` réelle**, puis en live `prosecdef=false`, `anon` sans EXECUTE, 8 clés. Couvert par `Base de donnée DLL et API/tests/test_object_workspace_permissions_rpc.sql` — garde **non vacante** : elle ne se contente pas de vérifier l'existence et les grants, elle **compare les deux chemins sur un objet réel**, donc elle tombe si l'agrégat dérive de ses feuilles.

PERM2. `supabase/migrations/20260731092819_fix_legal_workspace_permission.sql` — **Correctif accès juridique des éditeurs (2026-07-31)** : ajoute la neuvième sonde `api.user_can_manage_object_legal(p_object_id)` à l'agrégat `api.get_object_workspace_permissions`. Sans cette clé, le frontend recevait bien les huit droits historiques mais rabattait la section juridique sur le seul rôle global `owner|super_admin` ; un éditeur portant pourtant `manage_legal_compliance` voyait donc les champs, l'ajout et le dépôt de justificatifs verrouillés. La sonde reste isolée et fail-closed, l'agrégateur reste `SECURITY INVOKER`, et le frontend utilise désormais la clé objet `legal` comme source de vérité. Couvert par `tests/test_object_workspace_permissions_rpc.sql` et `object-workspace.legal-permissions.test.ts`.

16t. `migration_legal_document_catalog.sql` — **Catalogue des documents juridiques réellement demandés aux prestataires (§209 ; liste PO du 2026-08-07)** (après `schema_unified.sql` pour `ref_legal_type`/`object_legal` et `api_views_functions.sql` pour le test ; **foldé** dans `schema_unified.sql` ⇒ **no-op sur une base fraîche**). Le catalogue d'origine portait 12 types de « documents » **inventés** (Licence d'hébergement, Assurance cyber, Gestion des déchets…) qu'aucun prestataire ne fournit, et **aucune** des 12 pièces réellement exigées à l'entrée en base. Mesuré avant écriture : `object_legal` ne portait que **5 lignes** sur toute la base (siret ×2, siren ×2, liability_insurance ×1) ⇒ restructuration sans perte. **2 renommages porteurs** faits par `UPDATE` du `code` — l'`id` est préservé donc les lignes rattachées **suivent** : `liability_insurance` → `attestation_assurance` (terme OTI ; porte la ligne live de `LOIRUN00000001C5`) et `tourism_license` → `immatriculation_atout_france` (la « licence tourisme » n'existe plus depuis 2009 ; la pièce réelle est l'immatriculation Atout France). **2 réétiquetages** des types ERP conservés parce que non redondants et réellement exigibles (`fire_safety`, `accessibility`). **8 types génériques retirés fail-closed** (`business_license`, `accommodation_license`, `safety_certificate`, `property_insurance`, `cyber_insurance`, `waste_management`, `environmental_permit`, `guide_license`) : la migration **échoue** si l'un porte encore une ligne, plutôt que de violer la FK `RESTRICT`. **11 documents installés** (le 12ᵉ arrive par renommage). **Arbitrages PO :** `is_required = false` sur tous — l'obligation dépend de la situation de l'exploitant (meublé ≠ association ≠ restaurant) ⇒ la pastille rouge « Document obligatoire expiré » du §18 devient dormante, le drapeau d'expiration **par ligne** reste actif car indépendant de `is_required` ; `is_public = false` sur tous — pièces administratives jamais diffusées par l'API partenaire ni le site public. Les 5 codes d'IDENTITÉ (`siret`, `siren`, `raison_sociale`, `vat_number`, `tourist_tax`) sont hors périmètre et gardent leur visibilité arbitrée le 2026-07-31 ; seule la dérive live↔source `siren.is_required` (posée à `false` par `migration_legal_siret_canonical.sql`, encore `true` sur live) est reconvergée. Garde de convergence en fin de transaction : exactement 5 identités + 15 documents, aucun obligatoire ni public. **Aucun `NOTIFY pgrst`** (aucune fonction/colonne touchée), aucun MV concerné (`mv_ref_data_json` ne porte pas `ref_legal_type`). Live-applied 2026-08-07 (MCP `legal_document_catalog` ; vérifié : 20 types, `attestation_assurance` porte bien sa ligne, 0 orphelin). Couvert par `tests/test_legal_document_catalog.sql` — garde **non vacante**, vérifiée rouge par sabotage (renommage de `kbis`, `attestation_assurance` repassé public). Détail en section « 16t » ci-dessous ; décision log §209.

16u. `migration_actor_contacts_org_gate.sql` — **Garde des coordonnées d'acteur + journal RGPD + RPC d'export journalisé (§208)** (après `api_views_functions.sql` (5/13) dont le leg `actors` est patché, et après `migration_cards_batch_authorize_definer.sql` (8j) qui installe la 3ᵉ feuille d'autorisation non-STUB). **Le plan §208 désignait cette étape « 16t » — créneau déjà pris par §209 ; 16u est le premier libre.** Crée `api.can_read_actor_contacts` (membre d'une ORG *publisher* via `api.current_user_crm_object_ids`, **jamais** `auth.role()` : une clé de service n'est pas une personne), le préflight `api.export_actor_capabilities` (plafonné à 500 ids, **jamais une garde** — il façonne l'offre de colonnes, l'export réautorise fiche par fiche), le RPC journalisé `api.export_actor_contacts` (authorize-once §36, finalité/format/plafond validés serveur) et le journal **immuable** `actor_contact_export_log` (aucune FK ⇒ survit à la suppression de l'objet ; **aucune valeur de coordonnée** n'y est écrite ; `REVOKE ALL` + garde `DO` qui **échoue fort** si le REVOKE n'a pas pris — un re-apply non-propriétaire ne rend qu'un `WARNING` qu'`ON_ERROR_STOP` ne rattrape pas). Durcit par `ALTER FUNCTION` le `search_path` (**`pg_temp` en dernier**) des 3 feuilles d'autorisation dont tout ceci dépend. Ferme au passage **trois voies qui fuyaient** dans `api.get_object_resource` (classe §49) : le leg structuré `actors`, `render.actor_lines` (aucune garde de ligne — un anonyme recevait des noms de personnes) et `render.contact_lines` (`is_public` non composé). `api.get_object_with_deep_data` / `api.get_objects_with_deep_data` sont **intouchées** (R1, prouvé par comparaison des définitions complètes). `NOTIFY pgrst` requis (3 fonctions exposées neuves). Couvert par `tests/test_actor_contacts_org_gate.sql` (16u-test) et `tests/test_actor_link_note_carryover.sql` (16u-test2) — gardes **non vacantes**, vérifiées rouges par sabotage. Détail en section « 16u » ci-dessous ; décision log §208.
16v. `migration_explorer_name_relevance.sql` — **Bonus nom dans la pertinence de recherche + émission de `relevance` par carte (spec 2026-08-26)** (après **16r** `migration_explorer_remplissage_filter.sql`, dont il dérive le corps). **Constat mesuré en production :** pour la saisie « le jardin créole », la fiche nommée EXACTEMENT « Le Jardin Créole » scorait `2.2577` contre `2.2395` pour « Entre 2 Songes », qui ne porte ni « jardin » ni « créole » dans son nom — l'écart était du **bruit**, et le second homonyme (LOI) tombait **5ᵉ** à `2.1266`. Cause : `ts_rank` récompense la **densité des termes dans le document**, jamais l'**exactitude du nom** ; il n'existait aucun bonus « le nom EST la requête ». **A1 —** `api.get_filtered_object_ids` ajoute au seul bras plein texte un bonus à trois niveaux sur `src.name_normalized` vs `params.search_norm` (déjà en portée) : égalité `+3.0`, préfixe `+2.0`, contenu `+1.0`, via `position()` (aucun métacaractère à échapper ; `name_normalized` NULL ⇒ tous les `WHEN` NULL ⇒ `ELSE 0`, pas de `COALESCE` requis). Étages **étanches par construction** : nom exact `[5,6)` > préfixe `[4,5)` > contenu `[3,4)` > plein texte pur `[2,3)` > flou `[0,1]` (repli §197/§199 inchangé). **Le plafond `LEAST(ts_rank, 0.99)` est PORTEUR, pas décoratif** — `ts_rank` n'est pas borné à 1 en théorie, et la mesure sur témoins montre qu'il **sature effectivement à 1.0** : sans plafond le nom exact ferait exactement `6.0` et **sortirait de son étage**. Coût nul : la liste `SELECT` est évaluée **après** filtrage, sur les seules survivantes. **A2 —** `api.list_object_resources_filtered_page` émet `relevance` **par carte**, par la même attache positionnelle que `label_match`, et **toujours** (0 sans terme ⇒ l'ordre alphabétique historique est préservé à l'identique, contrat §109). Sans cette clé le classement serveur était **inerte** : le front recolle les pages de 7 buckets et n'avait aucune autre clé ordonnable que le nom (`sortExplorerCards`), donc il annulait l'`ORDER BY relevance DESC`. **⚠️ Dérivation — NE PAS partir de `api_views_functions.sql`** : ce fichier est resté **pré-§204** (zéro occurrence de `missing_essentials`) ; le déployer **effacerait le filtre Remplissage de la production**. Le corps complet des deux fonctions vient de **16r**, vérifié **identique au `prosrc` vif ligne à ligne** avant dérivation (empreinte par ligne, 953 + 212 lignes, 20 blocs concordants — discipline §213). Signatures inchangées ⇒ **`NOTIFY pgrst` non requis**. **Vérifié en production après application :** les deux homonymes à `5.258` / `5.127`, tout le reste `≤ 2.240` ; perf inchangée (113 ms sans recherche / 130 ms avec — le socle de la fonction, pas la recherche, qui coûte ~10 ms). Idempotent (`CREATE OR REPLACE`). Couvert par `tests/test_explorer_name_relevance.sql` — garde **non vacante**, vérifiée rouge avant application (`exact hors [5,6): 3`, les 5 témoins à égalité parfaite, ordre retombé sur l'`object_id`). Le témoin du bloc B est **publié** et non `draft` : `api.get_object_cards_batch` est authorize-once (§36) et borne au périmètre lisible = publié ∪ étendu, or l'étendu dérive de l'**adhésion ORG** qu'un témoin synthétique n'a pas (vérifié : même en `service_role`, `extended = 0`) ⇒ un témoin `draft` rendrait toujours une page vide et le bloc n'asserterait que du vide. Spec `docs/superpowers/specs/2026-08-26-explorer-recherche-pertinence-concordances-design.md`, plan `docs/superpowers/plans/2026-08-26-explorer-recherche-pertinence-concordances.md`.

16w. `migration_search_objects_by_name.sql` — **RPC léger de concordance directe par nom (spec 2026-08-26)** (autonome ; après `api_views_functions.sql` pour `api.norm_search` / `api.current_user_can_edit_objects`, et après l'étape qui installe `api.current_user_extended_object_ids`). **Ce n'est PAS un filtre.** `api.search_objects_by_name(p_term text, p_limit int DEFAULT 8)` cherche dans **tout le corpus visible, indépendamment des filtres actifs de l'Exploreur** : c'est de la **navigation** (« je veux LA fiche »), pas du filtrage (« montre-moi les fiches qui… »). Confondre les deux ferait disparaître la fiche cherchée dès qu'un filtre sans rapport serait actif. **Pourquoi une fonction dédiée** plutôt qu'un chemin existant : (1) `api.get_filtered_object_ids` porte un socle d'environ **100 ms même sans filtre ni recherche** (`SECURITY DEFINER` non inlinée, tous ses prédicats planifiés à chaque appel — classe §204), et l'Exploreur le paie **une fois par bucket** (7) ; (2) `api.list_object_markers`, que la palette ⌘K utilisait, porte le même socle **et** ne rend que les fiches **géolocalisées** — une fiche sans coordonnées y était introuvable (limite `ponytail:` assumée dans `src/services/palette-search.ts`, levée par cette migration). Ici : un seul accès indexé sur `object.name_normalized` (`idx_object_name_normalized_trgm`), **mesuré ~20 ms**, un seul appel au lieu de 14. **Périmètre auto-gardé serveur** (doctrine §205 transposée — le client ne choisit rien, aucun paramètre de statut ni de périmètre n'est exposé) : `published` pour tous ; `draft` **en plus** pour un éditeur **et** dans son périmètre étendu, sous `COALESCE(api.current_user_can_edit_objects(), FALSE)` — le `COALESCE` est **obligatoire**, la sonde étant à **trois valeurs** (NULL hors contexte HTTP, superuser compris, §204) ; `archived` / `hidden` **jamais** (l'archivé est un opt-in de filtre, pas une cible de navigation). La sonde d'autorisation est appelée **une seule fois** dans le CTE `params`, pas par ligne. **Échappement LIKE** de la saisie avec le `\` traité **en premier** (sinon on ré-échapperait les échappements qu'on vient de poser) : un `%` saisi ne doit pas ramener tout le corpus. `REVOKE ALL … FROM PUBLIC` obligatoire (§204 — `EXECUTE` est accordé à `PUBLIC` par défaut sur toute fonction neuve et un `GRANT` ciblé ne le retire pas), puis `GRANT` à `anon, authenticated, service_role`. **Fonction exposée neuve ⇒ `NOTIFY pgrst` requis** (fait). Idempotent (`CREATE OR REPLACE`). Couvert par `tests/test_search_objects_by_name.sql` — garde **non vacante**, vérifiée rouge avant application (`function api.search_objects_by_name(unknown, integer) does not exist`). **Le persona éditeur du test porte un `sub` RÉEL, une adhésion active ET un rôle d'ORG `org_admin`** : une simple adhésion **ne suffit pas** (`current_user_can_edit_objects` exige superuser plateforme OU rôle d'administration d'ORG OU l'une des 4 permissions d'édition, dont il n'existe encore **aucun octroi** en base — dette SP-2), et `service_role` sans `sub` a `can_edit = TRUE` mais un **périmètre étendu vide** (vérifié) donc ne peut pas éprouver le bras brouillon. Chaque préalable est asserté **avant** usage pour que le bloc ne puisse pas passer à vide. À noter pour un futur témoin : `object_org_link.role_id` cible **`ref_org_role`**, pas une partition `ref_code`. Spec `docs/superpowers/specs/2026-08-26-explorer-recherche-pertinence-concordances-design.md`, plan `docs/superpowers/plans/2026-08-26-explorer-recherche-pertinence-concordances.md`.

16x. `migration_org_link_reconcile.sql` — **Réconciliation non destructive des liens ORG et acteurs (§214)** (après 7, 8r, 8b, 8o et 16u). Remplace les cycles DELETE/INSERT par résolution, UPSERT puis suppression du reliquat, afin qu'un éditeur ne détruise jamais le lien qui porte son propre droit d'écriture. Couvert par `tests/test_org_link_reconcile_editor.sql` ; détail en section « 16x » ci-dessous.

16y. `migration_ref_catalog_admin.sql` — **Administration générée des catalogues de référence (§211)** (après `migration_ref_code_admin_rpcs.sql` [16b] et `rls_policies.sql` pour `api.is_platform_superuser` ; **non foldé** dans `schema_unified.sql` ; idempotent). Découverte + registre éditorial + 5 RPC `api` neuves (dont 3 en SQL dynamique dont la **liste blanche est la vue**, jamais le registre) ⇒ **`NOTIFY pgrst, 'reload schema';` requis**. Détail en section « 16y » ci-dessous ; décision log §211.


16z. `migration_crm_task_multi_assignee_notifications.sql` — voir la section dédiée **16z** plus bas (CRM kanban : `crm_task.created_by` immuable, table de liaison `crm_task_assignee`, `app_notification`, contrat `assignee_ids` de `api.save_crm_task`, 3 RPCs de boîte de réception). Après 8z. `NOTIFY pgrst` requis.

17a. `migration_legal_type_courrier_fermeture.sql` — **16ᵉ pièce du catalogue `ref_legal_type` : « Courrier de fermeture » (lot 2026-08-28, chantier 2 — demande PO)** (après `schema_unified.sql` pour `ref_legal_type` et après **16t** ; idempotent). **Créneau `17a` et non `16…` : le bloc `16a`–`16z` est ÉPUISÉ** (`16x`, `16y`, `16z` pris). **Cible `ref_legal_type` et NON `ref_code` domaine `document_type`** : il existe deux catalogues de types de document, et seul le premier porte une pièce datée avec validité, statut, justificatif uploadé et drapeau de visibilité (`object_legal.type_id`, éditeur §18) ; le second n'est qu'un rôle de fichier (`object_document.role_id`, carte PDF / brochure). Un courrier de fermeture est une pièce administrative datée et non diffusable ⇒ `ref_legal_type`. **Arbitrages PO (2026-08-28) :** catégorie `business` (se range avec l'existence juridique ; la colonne n'a aucun `CHECK`, une catégorie neuve n'aurait influé que sur le tri du sélecteur au prix d'un groupe à une seule entrée) ; `is_required = false` et `is_public = false` comme les 15 autres documents — les passer à `true` rallumerait la pastille rouge « Document obligatoire expiré » sur toutes les fiches et ferait échouer le bloc (D) de `test_legal_document_catalog.sql` ; `review_interval_days = NULL` (une fermeture ne se renouvelle pas). **Réserve assumée :** le §18 s'intitule « documents juridiques » et §209 l'avait cadré sur les pièces d'ENTRÉE en base ; un courrier de fermeture est une pièce de SORTIE — arbitré par le PO, le §18 devient le porte-documents administratif de la fiche, entrée comme sortie. **NO-OP COMPLET sur une base fraîche** : la ligne est déjà installée par **16t** — elle DOIT y vivre, parce que la garde de convergence de 16t compte le catalogue **à ce point du manifeste** (une ligne posée seulement après ferait échouer 16t sur base fraîche) — et elle est également foldée dans `schema_unified.sql`. Ce fichier existe pour la base **LIVE**, qui a déjà joué 16t dans sa version à 15 documents : il porte en un seul endroit traçable ce qui a été appliqué en production, plutôt que de rejouer 16t en entier (qui SUPPRIME les 8 types retirés et réécrit 20 lignes — un pari, pas un déploiement ; discipline §213). **Garde interne fail-closed** : ligne présente, `is_required = false` ET `is_public = false`, et exactement 16 documents hors identités. **Constantes déplacées dans la même passe** (elles vivaient à cinq endroits, pas un) : garde de 16t `15 → 16` + ses deux commentaires, `tests/test_ref_catalog_admin.sql` `ref_legal_type = 20 → 21` (garde du créneau **16y**, non signalée par le plan initial — un 16ᵉ document l'aurait fait rougir), `tests/test_legal_document_catalog.sql` `v_expected` (13ᵉ entrée), la phrase de garde de ce runbook et `lot1_mapping_decisions.md`. **Après application : rien** — aucune fonction/vue/colonne touchée (pas de `NOTIFY pgrst`), aucun MV concerné (`mv_ref_data_json` ne porte pas `ref_legal_type`). Le cache de session des catalogues du frontend se purge au rechargement de page. **ZÉRO changement frontend, vérifié et non supposé** : `description` est déjà au `select` groupé (`reference-catalogs.ts`, gardé par `reference-catalogs.test.ts`), le tri du sélecteur §18 est data-driven (`is_required DESC → category → name`), `SectionLegal` range tout code non-identité du côté DOCUMENTS, `LegalDocumentEditModal` rend déjà la `description` en hint, et le seul hard-code de codes `ref_legal_type` est `LEGAL_IDENTITY_TYPE_CODES` (les 5 identités).

17b. `migration_crm_interaction_default_status.sql` — **Les demandes CRM naissaient « déjà traitées » (lot 2026-08-28, chantier 5 — signalement PO)** (après **8z** `migration_crm_module.sql` ; idempotent ; **no-op sur une base fraîche**). **Symptôme prouvé en production, pas déduit** : sur 3 144 interactions, les **3 seules** créées par l'interface (`source='bertel_ui'`) sont nées `done` puis ont été **rebasculées à la main dans les secondes qui suivent** (18 s ; 15 s avec cinq allers-retours ; 5 s, d'après `audit_log`) — 100 % de reprise manuelle. **Le défaut vivait à TROIS étages, tous sur `'done'`** : la DDL, le `COALESCE` de la branche INSERT racine de `api.save_crm_interaction`, et un front qui n'envoyait jamais `status`. Corriger un seul étage ne change rien : le `COALESCE` fournit toujours `'done'` **explicitement**, donc le `DEFAULT` DDL n'est même jamais consulté par la voie UI. **Effets en chaîne mesurés** : une demande née `done` est invisible du chip « Actives » (`p_status='active'` → `'planned'`) ; elle n'a pas de `resolved_at` (« traitée » sans preuve de traitement) ; et le prompt de clôture du kanban (`CrmTaches`, `CLOSED_INTERACTION_STATUSES`) était **structurellement mort** — `relatedInteractionStatus` valait `'done'` dès la création, donc « l'interaction liée n'est pas close » n'était jamais vrai. **(A)** SUPPRIME le `DEFAULT` **au lieu de le remplacer** : un `DEFAULT 'planned'` contredirait la règle par-sujet du RPC pour toute écriture **directe** ; sans défaut, la colonne étant `NOT NULL`, une écriture directe sans statut **échoue** au lieu de deviner (balayage `pg_proc` : les 3 seules fonctions qui insèrent ici passent toutes `status` explicitement — `save_crm_interaction`, `create_crm_artifacts_from_incident`, `log_publication_proof_interaction`). **(B)** défaut **dérivé du SUJET** sur la branche RACINE : sujet de demande renseigné ⇒ `'planned'` (c'est une demande), sans sujet ⇒ `'done'` (note interne). **Sans ce discriminant, basculer le défaut sur `'planned'` aurait transformé toutes les notes internes en demandes en attente — l'erreur symétrique de celle qu'on corrige.** Arbitrage PO 2026-08-28 : la modale porte désormais un choix **explicite** « À traiter / Déjà traitée » et envoie toujours `status` ; le défaut serveur reste le **filet** pour tout autre appelant et dit la **même** chose. **(C)** pose `resolved_at` dès l'INSERT quand le statut inséré est `'done'`, dans les **deux** branches — le bras UPDATE le faisait déjà, l'INSERT non, d'où des lignes `(done, resolved_at NULL)` que le cycle §66 ne produit **jamais**. **Ce qu'elle ne fait PAS, délibérément :** la branche RÉPONSE garde `'done'` (décision §66) ; les deux triggers gardent leur `'done'` explicite et **ne sont pas de même nature** — `log_publication_proof_interaction` a raison (le BAT EST parti), `create_crm_artifacts_from_incident` crée **aussi** une `crm_task` qui porte le travail à faire ; **aucun backfill** des 3 144 lignes existantes — en particulier les 1 721 lignes `import_berta2_commentaire` sont `done` avec `resolved_at` NULL, et leur inventer une date depuis `created_at` violerait l'invariant §218 (« une colonne de provenance ne se remplit QUE si la ligne le prouve »). L'invariant « `done` ⇒ `resolved_at` renseigné » n'est donc vrai **que pour les lignes créées à partir de maintenant**. **À SIGNALER AU PO** : le KPI historisé `crm_backlog` (`api.capture_metric_snapshots`, cron quotidien) compte `resolved_at IS NULL AND status <> 'done'` ; il vaut **170** aujourd'hui pour **71 points de série déjà écrits** dans `metric_snapshot`, et il va **monter** — non parce qu'un travail nouveau apparaît, mais parce qu'il cessera de compter comme « traité » ce qui ne l'est pas. **ATTENTION AU REJEU** : `crm_body_deploy.tmp.sql` est une copie **locale et non versionnée** du corps de `save_crm_interaction` portant l'ancien défaut ; un rejeu depuis ce fichier réintroduirait silencieusement le bug. Signature inchangée ⇒ **pas** de `NOTIFY pgrst`, aucun MV concerné. **Discipline §213 appliquée des deux côtés** : le `prosrc` vif a été vérifié **md5-identique** au corps du fichier **avant** patch (138 lignes normalisées de part et d'autre), le diff relu hunk par hunk pour ne porter QUE ce patch, puis la parité **re-vérifiée après application** (145 lignes, md5 identique). **Live-applied 2026-08-28** (MCP `crm_interaction_default_status`). Couvert par `tests/test_crm_interaction_status.sql` — garde **non vacante**, **vérifiée rouge avant application** (A1 a échoué exactement là où il devait) et **verte après**, avec un persona qui porte la seule permission `write_crm_notes` (jamais superuser — §214). Décision log §220.

17c. `migration_crm_assignee_eligibility.sql` — **On pouvait confier une tâche CRM à quelqu’un que `/crm` redirige (lot 2026-08-28, chantier 6 — signalement PO)** (après **16z** pour `api.save_crm_task`, et après `rls_policies.sql` pour `api.is_platform_superuser` ; **non foldé** dans `schema_unified.sql` ; idempotent). **Mesuré en production, pas déduit** : sur les 9 membres actifs d’OTI du Sud, TROIS n’ont ni rôle admin ni la moindre permission (`isabelle@inativel.fr`, `msmarcel@casud.re`, `nicolas@coq-trotteur.com`) ⇒ `api.current_user_can_edit_objects()` rend FALSE et `/crm` les REDIRIGE (`src/app/(main)/crm/page.tsx`) — or `api.list_crm_assignees` les proposait et `api.user_can_assign_crm` les acceptait, sa chaîne ne vérifiant QUE le partage d’organisation, aucune permission. Leur assigner une tâche les notifiait (16z) au sujet d’un écran qu’ils ne peuvent pas ouvrir. **Un `<select>` filtré n’est pas une garde** : le RPC est `SECURITY DEFINER` et exposé à `authenticated` ; la restriction doit vivre côté serveur, l’UI ne fait que cesser de proposer une impasse. **Nouveau prédicat `api.user_can_act_in_crm(uuid)`** — miroir PAR-UTILISATEUR des TROIS chemins de `api.user_can_write_crm` (superuser plateforme / rang admin d’ORG / `write_crm_notes` directe ou héritée), **plus** une condition de périmètre : l’ORG doit être `publisher` d’au moins une fiche, sans quoi `api.current_user_crm_object_ids()` est vide et son CRM est structurellement inerte — cas réel, le « Comité Régional de Tourisme » ne publie AUCUNE fiche et son unique membre est pourtant admin. **Se limiter à `write_crm_notes` était exclu** : le compte du PO (`David Philippe`) est admin SANS permission directe — un prédicat fondé sur la seule permission l’aurait exclu lui-même (vérifié). `api.user_can_assign_crm` = ce prédicat ET (co-membre d’une ORG de l’appelant OU appelant superuser) ; `api.list_crm_assignees` filtre sur le MÊME prédicat — une liste plus large que la garde offrirait un choix systématiquement refusé (22023), c’est-à-dire un piège d’écriture. **`COALESCE(…, FALSE)` ajouté (§204)** : `api.is_platform_superuser()` passe par `auth.role()`, NULL hors contexte HTTP, si bien que `user_can_assign_crm` rendait **NULL** — pas FALSE — et que le `IF NOT api.user_can_assign_crm(…) THEN RAISE` de `save_crm_task` n’empruntait PAS la branche : garde **fail-OPEN** préexistante, refermée ici parce qu’on réécrivait déjà le corps. **AUCUNE donnée touchée** : les 3 assignés présents en base passent tous le nouveau prédicat (vérifié en transaction annulée contre la base vive) et aucune ligne `crm_task_assignee` n’est supprimée — une assignation historique est une DONNÉE, pas une autorisation courante ; le filtre par personne du kanban continue d’unir les assignables aux porteurs RÉELS de tâches, donc rien ne devient inatteignable (gardé côté front par `CrmTaches.test.tsx`). **Réserve assumée, à ne pas re-découvrir** : `api.save_crm_task` n’est PAS redéployée, donc un refus pour inéligibilité rend le message historique « Assignataire hors de votre organisation » — imprécis, mais fail-closed et inatteignable depuis l’UI (qui ne propose plus ces personnes) ; le corriger aurait imposé de dupliquer un corps de 196 lignes dans un second fichier, créant deux sources pour une même fonction. Le corps vif de `save_crm_task` a tout de même été diffé contre son fichier source avant de décider (§213) : **1 seule ligne d’écart, un commentaire** (`16w`→`16z`, le renommage du manifeste) — aucune dérive. **Fixture 16z corrigée dans la même passe** : `tests/test_crm_task_multi_assignee.sql` ne donnait à `userC`/`userD` ni rôle ni permission ; sa prémisse (« un co-membre est assignable ») était vraie sous l’ancienne règle et ne l’est plus — la garde 16z a été vérifiée ROUGE avec 17c avant correction, puis VERTE après. **Vérification :** `tests/test_crm_assignee_eligibility.sql` (étape 17c-test) — structure + `REVOKE` PUBLIC/anon, les 3 chemins d’autorisation et les 4 motifs de refus, la non-nullité (§204), l’inclusion `liste ⊆ garde`, le refus EFFECTIF par `save_crm_task` **et** le passage toujours possible du chemin autorisé (une garde qui coupe tout le monde satisferait le premier test en cassant le produit), la survie d’une assignation historique. Prouvée NON VACANTE par sabotage : restriction retirée ⇒ D2 rouge. **Après application : `NOTIFY pgrst, 'reload schema';`** (trois fonctions du schéma `api`).

17c. `migration_crm_notes_probe.sql` — **La sonde d'interface CRM était PLUS STRICTE que le serveur (lot 2026-08-28, chantier 1 sous-lot 1d)** (après `rls_policies.sql` pour `is_platform_superuser`/`user_has_permission`/`current_user_admin_rank`, et après **8z** dont elle reproduit la garde ; idempotent). **Symptôme mesuré :** un administrateur d'ORG voyait **tout** le module CRM en « Lecture seule » alors que le serveur acceptait ses écritures — **2 comptes de production** dans ce cas. **Cause :** `userCanWriteCrmNotes` (`src/services/crm.ts`) ne testait que `api.user_has_permission('write_crm_notes')`, alors que `api.user_can_write_crm` / `api.user_can_write_crm_actor` accepte `write_crm_notes` **OU** `api.current_user_admin_rank() IS NOT NULL` **OU** superuser. C'est l'**inverse** d'une fuite, mais c'est la même divergence front/serveur que §214, et elle se paie en travail impossible à faire. **Correctif :** `api.current_user_can_write_crm_notes()` devient la **source de vérité unique** — re-transcrire la chaîne de `OR` en TypeScript recréerait la divergence au premier changement de règle, ce qui est exactement ce qui s'est passé. Elle reproduit la garde **sans son arme de périmètre** : elle répond « cet utilisateur peut-il écrire des notes CRM en général ? », pas « sur CET acteur » — le périmètre reste évalué par acteur/objet dans les RPC d'écriture. **Deux gardes §204, toutes deux obligatoires sur une fonction `DEFINER` neuve :** `REVOKE ALL … FROM PUBLIC` (PostgreSQL accorde `EXECUTE` à `PUBLIC` par défaut et un `GRANT` ciblé ne le retire pas) et `COALESCE(…, FALSE)` (la chaîne de `OR` passe par `auth.*()`, **NULL hors contexte HTTP** y compris en superuser — sans lui la sonde serait à **trois valeurs** et un `if (!canWrite)` côté client deviendrait **fail-OPEN**). Une garde `DO` échoue fort si le `REVOKE` n'a pas pris (un ré-apply non-propriétaire ne rend qu'un `WARNING`, qu'`ON_ERROR_STOP` ne rattrape pas). **Fonction exposée neuve ⇒ `NOTIFY pgrst, 'reload schema';` requis** (fait). **Live-applied 2026-08-28** (MCP `crm_notes_probe`). Couvert par `tests/test_crm_notes_probe.sql` — garde **non vacante**, **vérifiée rouge avant application** (A1 : la sonde était absente) et **verte après**. Le bloc **F** est le cœur du test : pour **chacun** des 3 personas, la sonde d'interface dit la **même** chose que la garde d'écriture réelle `api.user_can_write_crm` — sans lui, on ne testerait qu'une transcription de la règle, c'est-à-dire exactement ce qui a dérivé. Les deux préalables (le témoin ADMIN ne porte aucune permission ; le témoin PERMISSION aucun rôle d'admin) sont assertés **avant** usage pour que B et C ne puissent pas passer à vide. Décision log §222.

17d. `migration_team_roster_provenance.sql` — **L'écran /team ne montrait pas l'accès qui compte (lot 2026-08-28, chantier 1 sous-lot 1c)** (après `rls_policies.sql` pour `is_platform_superuser` et `migration_sp4_list_org_members.sql` ; idempotent). `api.rpc_list_org_members` n'agrégeait que `user_permission`. **D1 — l'héritage d'ORG était invisible** : `org_permission` accorde des droits à tous les membres actifs, mais l'écran affichait une case **décochée** à côté d'un badge « héritée de l'ORG » ; un administrateur qui la cochait « pour réparer » créait un **doublon**, un droit individuel redondant que plus rien ne distinguera de l'héritage. **D4 — ni le rôle d'administration d'ORG ni le statut superuser n'étaient signalés**, alors que ce sont eux qui ouvrent l'accès : **mesuré en production, les 6 Éditeurs de l'OTI portent `team_lead` ou `org_admin`**, et c'est de là que viennent leurs droits CRM — pas de leurs cases à cocher. Le compteur pouvait donc afficher un chiffre rassurant (voire `0`) à côté d'un accès total. **Ajoute deux colonnes de provenance, EN FIN de liste** (un client qui ne les connaît pas encore continue de fonctionner) : `inherited_permission_codes text[]` et `is_platform_superuser boolean`. **Colonnes SÉPARÉES de `permission_codes`, et c'est structurant** : la case à cocher pilote `user_permission` et ne doit jamais prétendre piloter l'héritage — les fusionner rendrait la case menteuse (la décocher ne retirerait pas le droit hérité). `is_platform_superuser` dérive de `app_user_profile.role`, la même source que `api.is_platform_superuser()` ; le bras `auth.role() IN ('service_role','admin')` de cette fonction ne s'applique **pas** ici, puisqu'on décrit un **compte** et non la session courante. **⚠️ Changement de type de retour ⇒ `DROP` + `CREATE` obligatoire** (`CREATE OR REPLACE` refuse de modifier un `RETURNS TABLE`), **et le `DROP` efface les `GRANT`** : ils sont reposés à l'identique (`authenticated`, `service_role` ; jamais `anon`) et vérifiés par une garde `DO` qui échoue fort. La garde d'autorisation d'entrée (rang admin actif dans l'ORG, sinon `42501`) est reprise **mot pour mot** du `prosrc` vif. **Fonction exposée modifiée ⇒ `NOTIFY pgrst, 'reload schema';` requis** (fait). **Live-applied 2026-08-28** (MCP `team_roster_provenance`) ; vérifié sur l'ORG réelle : 6 Éditeurs avec `team_lead`/`org_admin`, 3 lecteurs à 0 permission, 0 droit hérité (les 12 lignes `org_permission` sont inactives). Côté frontend : compteur passé à l'**union** (un droit à la fois hérité et individuel ne compte qu'une fois), pastilles « superuser » / « + rôle admin » / « dont N héritées », case **indéterminée** quand le droit est acquis par héritage seul, catégorie `legal` enfin traduite (D2), et un bandeau après changement de rôle (D5) — voir décision log §222.

17e. `migration_actor_channel_visibility.sql` — **Visibilité d'un canal d'acteur (lot 2026-08-28, chantier 1 sous-lot 1b ; arbitrage PO Q1 : OUI, défaut PRIVÉ)** (après **8z** ; idempotent). **Ce n'était PAS une garde trop stricte, c'était une fonctionnalité ABSENTE aux trois étages** : marquer un canal d'acteur comme privé était impossible pour **tout le monde**, superuser compris — `actor_channel` n'avait ni `is_public` ni `visibility`, `api.save_actor_channel` n'acceptait que 5 clés, et le répéteur du CRM n'avait aucun contrôle. La garde d'autorisation, elle, acceptait déjà l'Éditeur et n'est pas touchée. **SÉMANTIQUE ARRÊTÉE AVANT D'ÉCRIRE LA MIGRATION** : `is_public` ne gate **que** les surfaces de DIFFUSION ; le CRM et l'éditeur émettent toujours **tous** les canaux aux membres autorisés (le périmètre est déjà gardé par `api.can_read_actor_contacts`, §208). C'est ce choix qui rend `DEFAULT false` **sans effet visible** le jour du déploiement — sans lui, la migration aurait vidé les fiches de tous les agents d'un coup. **Mesure préalable (production)** : 1 370 canaux (689 e-mails, 674 mobiles, 7 fixes), dont **4 seulement** rattachés à un acteur dont le lien objet est `public` ; à comparer à `contact_channel`, 1 889 publics / 3 privés avec un `DEFAULT TRUE` — **le défaut inverse est délibéré**, un canal d'acteur est une coordonnée de **personne**, sa diffusion se demande et ne s'obtient jamais par omission. **État dit sans fard** : **aucune voie de lecture ne FILTRE encore sur ce drapeau**, et c'est normal — depuis §213, aucune surface ne diffuse de coordonnées d'acteur à un anonyme. C'est une **déclaration** saisissable dès maintenant, que la première surface de diffusion devra composer **DANS** le bras autorisé, jamais en s'y substituant (invariant §49). `api.export_actor_contacts` n'est **pas** filtré non plus, délibérément : c'est un contrat §208/§211 déjà arbitré, et le filtrer casserait « Copier les e-mails ». **(A)** colonne `NOT NULL DEFAULT false`. **(B)** `save_actor_channel` accepte la clé `is_public`, **gardée par `p_payload ? 'is_public'`** comme ses voisines — le RPC est appelé champ par champ, et un enregistrement partiel ne doit pas écraser la visibilité. **(C)** `list_actor_crm` **émet** `is_public` : sans voie de lecture la colonne serait **morte** (classe §16q/§209). Signatures inchangées ⇒ **pas** de `NOTIFY pgrst`. **Discipline §213 des deux côtés** : les deux `prosrc` vifs ont été vérifiés **md5-identiques** aux corps du fichier **avant** patch (54 et 98 lignes normalisées), et la parité **re-vérifiée après** (56 et 99). Un premier déploiement de `list_actor_crm` par patch chirurgical a laissé une divergence de **1 ligne** de formatage : la fonction a été **redéployée depuis le fichier** pour que la comparaison `prosrc`/source reste exploitable — c'est l'outil sur lequel repose toute cette discipline. **Live-applied 2026-08-28** (MCP `actor_channel_visibility` + `actor_channel_visibility_read_path_align`). Couvert par `tests/test_actor_channel_visibility.sql` — garde **non vacante**, vérifiée rouge avant application et verte après ; le bloc **A4** asserte **en creux** que `contact_channel` garde son `DEFAULT TRUE`, pour que l'asymétrie soit un fait vérifié et non une intention écrite en commentaire, et le bloc **E** prouve qu'un canal privé reste **rendu** au membre autorisé. Décision log §222.

17f. `migration_dashboard_crm_open.sql` — **La carte d'attention du dashboard comptait une table vide (§226)** (après **8z** pour `crm_interaction` et **16z** pour `crm_task` ; foldée dans `api_views_functions.sql` ; idempotente). **Mesuré, pas déduit** : `pending_change` contient **0 ligne depuis toujours**, si bien que le bandeau affichait « À jour — 0 demande en cours » avec un bouton vers `/crm`, pendant que 170 interactions planifiées et 2 tâches y attendaient. **`open_interactions` reprend MOT POUR MOT le prédicat de `crm_backlog`** (`api.capture_metric_snapshots`) : `resolved_at IS NULL AND status <> 'done'` — sans cette identité, la carte du bandeau et la courbe « Interactions planifiées dans le temps » de l'onglet Activité afficheraient deux chiffres différents pour la même réalité. **`open_tasks` exclut `canceled`** (`IN ('todo','in_progress','blocked')`, et non `<> 'done'`) : l'enum `crm_task_status` porte cinq valeurs et une tâche annulée n'est pas du travail en attente. **Compteur GLOBAL par décision produit (PO, 2026-08-30)** : il ne prend aucun paramètre de filtre, la carte étant un signal stable « ce qui m'attend aujourd'hui » ; l'interface le dit explicitement (« Tout le périmètre »). **N'émet aucune PII** — trois entiers, ni sujet, ni corps, ni acteur, ni assigné : c'est ce qui la dispense de reproduire la doctrine de périmètre CRM (§61) tout en restant sûre. **`REVOKE ALL … FROM PUBLIC, anon` obligatoire** (§204) suivi d'une garde `DO` qui échoue fort si le REVOKE n'a pas pris. **Fonction exposée neuve ⇒ `NOTIFY pgrst, 'reload schema';`**. Couverte par `tests/test_dashboard_crm_open.sql` — garde **non vacante**, vérifiée rouge avant application (`function api.get_dashboard_crm_open() does not exist`) et verte après. Plan `docs/superpowers/plans/2026-08-30-dashboard-etapes-1-4.md`.

17g. `migration_crm_lifecycle.sql` — **Cycle de vie des demandes CRM : `crm_status` recréé aux six valeurs, journal de transitions, temps de traitement net (tranche A2, spec `docs/superpowers/specs/2026-08-31-onglet-activite-cycle-vie-crm-design.md` §6)** (après **schema_unified.sql**, **api_views_functions.sql**, **8z**, **8z2**, le renommage `supabase/migrations/20260807124408_actor_prospects_documents.sql`, **16z**, **17b**, **17e** et **17f** ; foldée dans `schema_unified.sql` pour le type, les deux triggers d'écriture et la table journal ; idempotente ; **no-op sur la bascule** en base fraîche). **Créneau `17g` : `17a`–`17f` sont pris** — et `17c` porte une **collision connue** (`migration_crm_assignee_eligibility.sql` ET `migration_crm_notes_probe.sql` partagent l'identifiant), signalée, **non touchée ici** ; elle relève d'une passe dédiée. **Le type passe de `('planned','done','canceled')` à `('new','in_progress','awaiting_provider','resolved','closed','canceled')` par RECRÉATION** (`crm_status_v2` → `ALTER COLUMN … TYPE … USING` → `DROP TYPE` → `RENAME`) : PostgreSQL ne sait pas retirer une valeur d'un enum, et ajouter les cinq neuves laisserait un type à huit valeurs dont trois mortes que rien ne signalerait. Remappage `planned→new`, `done→resolved`, `canceled→canceled` ; le `CASE` est **exhaustif sans `ELSE`** (une valeur imprévue rend NULL et la colonne `NOT NULL` fait échouer fort — voulu). `ALTER COLUMN … TYPE` réécrit la table **sans déclencher les triggers de ligne** : **toute variante « backfill par `UPDATE` » est interdite**, elle polluerait `audit_log` d'un faux événement métier par demande. Le type ne sert qu'à UNE colonne (`crm_interaction.status`), aucune signature de fonction ne le porte : le `DROP TYPE` est donc circonscrit. **LES TROIS PANNES SILENCIEUSES, mesurées le 31/08 et non déduites.** Trois prédicats comparaient le statut **EN TEXTE** (`status::text <> 'done'`, `p_payload->>'status'`), ce qui **désarme le typage** : après renommage aucune erreur ne se produit, le prédicat se réduit à `resolved_at IS NULL` et le compteur passe de **170 à 1 891 — onze fois plus** — parce que **1 721 lignes `done` importées portent `resolved_at NULL`** (§218, 17b avait refusé de leur inventer une date). (1) `api.capture_metric_snapshots` : le cron de 03:00 aurait écrit cette valeur **chaque nuit** dans une série de 73 jours, et la rupture ressemble à un événement métier réel — personne ne l'aurait lue comme un bug. (2) `api.get_dashboard_crm_open` : la carte du bandeau aurait affiché 1 891. (3) `api.save_crm_interaction`, bras UPDATE — **le pire** : ni `'done'` ni `'planned'` ne matchent plus, on tombe dans le `ELSE` et **`resolved_at` n'est plus jamais posé**, c'est-à-dire précisément la colonne sur laquelle reposent les deux prédicats précédents. Les deux prédicats de comptage sont désormais une **liste positive TYPÉE** — `resolved_at IS NULL AND status = ANY (ARRAY['new','in_progress','awaiting_provider']::crm_status[])` — écrite **mot pour mot, indentation comprise**, dans `api.capture_metric_snapshots` et `api.get_dashboard_crm_open` ; le test compare les deux `prosrc` **littéralement**, parce qu'un test d'exécution ne voit une divergence que si le corpus la révèle. **Cinq autres fonctions échouent BRUYAMMENT — mais au PREMIER APPEL, pas au déploiement** : PL/pgSQL ne valide pas les littéraux de son corps à la création, et `DROP TYPE` **ne cascade pas** sur un `'planned'::crm_status` écrit dans un corps de fonction (la dépendance n'est tracée que pour les signatures et les types de colonne). **Un DDL vert ne vaut donc PAS validation : c'est la garde `prosrc` de fin de migration qui protège, pas le système de types.** **Précision, indispensable pour ne pas retirer une garde à tort : cette protection ne couvre PAS les trois pannes silencieuses à parts égales.** Seule (1) `capture_metric_snapshots` entre dans le volet 1b (elle ne touche pas `crm_task`) ; (2) `get_dashboard_crm_open` en est EXCLUE (son CTE `tasks` lit `crm_task`) et (3) `save_crm_interaction` en est exclue NOMINALEMENT par `TOLERANCE-17g` — ce sont les blocs (B) et (D)/(E) de `tests/test_crm_lifecycle.sql` qui gardent (2) et (3), pas cette garde `prosrc`. Retirer le bloc (B) du test en croyant la garde `prosrc` suffisante laisserait (2) sans filet. **Sept fonctions redéployées**, chaque corps **copié depuis sa source canonique** puis traduit (jamais réécrit de mémoire — le discriminant par sujet de `save_crm_interaction` est le résultat du chantier §220, il se traduit) : `capture_metric_snapshots` (api_views_functions), `get_dashboard_crm_open` (17f), `save_crm_interaction` (17b), `list_crm_timeline` (8z), `list_crm_directory_linked` (**8z2 sous son nom d'origine `list_crm_directory`, renommé par `20260807124408_actor_prospects_documents.sql` qui a créé au-dessus un wrapper homonyme ; seul le corps renommé connaît `crm_status`**), `create_crm_artifacts_from_incident` et `log_publication_proof_interaction` (schema_unified). Dans les deux RPC de liste, `p_status` **garde son contrat externe `active | done`** (vocabulaire d'INTERFACE, que le front continue d'envoyer) mais chaque filtre devient une **FAMILLE** : « Actives » = `new, in_progress, awaiting_provider`, « Traitées » = `resolved, closed, canceled` (arbitrage plan n°8). **Le journal `public.crm_interaction_status_event`** (`id, interaction_id, from_status, to_status, changed_at, changed_by`) + trigger `trg_crm_interaction_status_event` `AFTER INSERT OR UPDATE OF status`, alimenté par une fonction **SECURITY DEFINER** — sans quoi la RLS sans policy refuserait l'écriture et le journal serait **silencieusement vide**. Doctrine §61 : **RLS ON, zéro policy, zéro grant applicatif**, lecture par le seul RPC `api.list_crm_status_events(uuid)` (`REVOKE … FROM PUBLIC, anon` puis `GRANT … TO authenticated, service_role`, garde `DO` fail-closed). **Table dédiée et non `audit_log`** : sur 4 595 lignes d'audit CRM, **57** seulement sont de vrais changements de statut (1,2 %) — balayer un journal générique en JSONB qui grossit à chaque édition de champ n'est pas tenable sur un chemin d'affichage. **Amorçage par rejeu TRADUISANT** des transitions déjà présentes dans `audit.audit_log` (idempotent par `NOT EXISTS`) : c'est un backfill de **fait avéré** (chaque ligne porte son `changed_at` et son `changed_by` réels), pas une reconstitution. **CÉSURE ASSUMÉE — `audit.audit_log` n'est PAS réécrit.** Il contient déjà 4 216 `"status":"done"` et 342 `"planned"` ; les lignes neuves porteront `"resolved"` / `"new"`. **La piste d'audit est coupée en deux vocabulaires, et c'est délibéré** : un journal d'audit se lit, il ne se corrige pas — remapper son JSON falsifierait l'historique. **La traduction vit dans le LECTEUR**, c'est-à-dire dans le rejeu. **TOLÉRANCE TRANSITOIRE — `TOLERANCE-17g`, à retirer par une migration dédiée quand plus aucun front n'envoie `done`/`planned`.** Le déploiement n'est pas atomique (SQL à la main, front par build Coolify depuis `master`) : sans elle, « Marquer traitée » serait **mort** le temps du build, les sites d'écriture du front envoyant encore l'ancien vocabulaire que `save_crm_interaction` rejetterait en `22P02`. Elle vit **dans `save_crm_interaction` et nulle part ailleurs**, et son identifiant de retrait est inscrit ici **dès le premier jour** — sinon la tolérance devient elle-même une panne muette permanente. **GARDE 3 VOLETS** en fin de migration, dans un `DO` qui échoue fort. **1a** — `'planned'` n'appartient à aucun autre vocabulaire : zéro tolérance sur `pg_proc.prosrc` dans `api`/`public`/`crm`, sauf `save_crm_interaction`. **1b** — `'done'` est partagé avec `crm_task_status`, donc le volet est **ancré sur les fonctions qui touchent `crm_interaction` SANS toucher `crm_task`**, jamais sur la chaîne seule ; il **neutralise en plus la construction exacte `p_status = 'done'`** (le contrat externe de filtre, qui n'est pas le vocabulaire du type) — **sans ce retrait ciblé le volet rougirait sur `list_crm_timeline` et `list_crm_directory_linked` le jour même de son installation, quelqu'un ajouterait une exclusion PAR NOM, et cette exclusion masquerait le lendemain un vrai oubli**. **RÉSIDU ASSUMÉ du volet 1b** : une fonction qui touche les DEUX tables lui échappe (aujourd'hui `create_crm_artifacts_from_incident`, `get_dashboard_crm_open`, `save_crm_task`) — couvert par le fait que toutes les fonctions mixtes actuelles sont redéployées ici même, et par la garde CI côté dépôt (volet 3). **1c** — la tolérance existe **tant que l'exclusion existe** : retirer `TOLERANCE-17g` sans retirer les exclusions 1a/1b fait échouer ICI. **2** — `prosrc` ne contient pas les `COMMENT ON FUNCTION` (ils vivent dans `pg_description`), or deux commentaires recopiaient le prédicat mot pour mot ; le volet les balaie (jointure qualifiée par `classoid`). **RGPD — vérifié sur pièces AVANT d'écrire la table (spec §10.5)** : `changed_by` est une **attribution d'ÉQUIPE** (`auth.uid()`), même classe de rétention que `audit.audit_log.changed_by` et `object_version.created_by` ; `api.rpc_gdpr_erase_subject` opère sur les **acteurs** (tiers externes) et les déclarants d'incident, donc **aucun câblage nécessaire et aucune rétention nouvelle créée**. **⚠ FENÊTRE D'APPLICATION** : le cron `capture-metric-snapshots` écrit `crm_backlog` à 03:00 — appliquer hors de ce créneau, sans quoi `metric_snapshot` porterait une journée hybride. **⚠ ATTENTION AU REJEU** (même classe que le `crm_body_deploy.tmp.sql` de 17b) : `Base de donnée DLL et API/migration_metric_snapshot.sql`, **absent du manifeste**, porte encore l'ancien prédicat `status::text <> 'done'` de `capture_metric_snapshots` ; un rejeu manuel depuis ce fichier réintroduirait silencieusement la panne n°1. **Fonction exposée neuve ⇒ `NOTIFY pgrst, 'reload schema';`** (fait par le fichier après son `COMMIT`). Couverte par `tests/test_crm_lifecycle.sql` (étape 17g-test) — blocs A→I, dont l'invariant carte↔courbe éprouvé **par exécution ET par identité littérale des deux `prosrc`**, le temps net sur un cycle fabriqué (14 jours écoulés − 7 d'attente = 7 nets, avec sa prémisse de non-vacuité), et l'idempotence du rejeu **jouée avant toute fixture** (les transitions du test écrivent elles-mêmes dans `audit_log`, et le bloc F recule les `changed_at` — la mesurer après ferait rougir la garde pour une raison étrangère). **Fixtures des 6 tests SQL existants migrées au nouveau vocabulaire dans le même commit** : une fixture restée sur `'planned'` passerait au vert en décrivant un état qui n'existe plus. **⚠ RÉSERVE — ordre du fresh-apply, RÉSOLUE EN REVUE.** `schema_unified.sql` déclare désormais les six valeurs dès l'étape 1, alors que 8z, 8z2 et 17b conservent (par convention deploy-integrity) des corps qui écrivent encore `'planned'`/`'done'` jusqu'à ce que 17g les remplace. Les deux gardes intermédiaires du manifeste qui EXERCENT ces corps — **16z-test** (`tests/test_crm_task_multi_assignee.sql`, qui crée une interaction sans `status` ⇒ défaut `'done'::crm_status`) et **17b-test** (`tests/test_crm_interaction_status.sql`, dont le bloc B emprunte le défaut par sujet ⇒ `'planned'::crm_status`) — lèveraient donc **22P02** sur une base FRAÎCHE, avant que 17g n'ait tourné. **La production n'est pas concernée** (8z/17b y sont appliqués de longue date ; 17g ne fait que remplacer leurs corps), et le gate `sql-fresh-apply` est **déjà rouge sur `master`** pour des raisons antérieures (cf. l'encadré de 16u). **Appliqué en revue** : ces deux blocs `\ir` de test (et leur `\echo`) vivent désormais dans `ci_fresh_apply.sql` APRÈS `17g-test`, précédés d'une note de manifeste qui explique pourquoi ils n'y sont pas à leur place chronologique — ils ne pouvaient de toute façon plus passer qu'après la bascule, leurs littéraux ayant été traduits. L'alternative (traduire aussi les corps de 8z/8z2/17b sur place) reste écartée : elle créerait deux sources pour une même fonction et contredirait la convention « la dernière définition du manifeste fait foi ».

17h. `migration_dashboard_activity.sql` — **Les deux RPC de l'onglet « Activité équipe » et l'extension de la carte d'attention (tranche C-SQL, spec `docs/superpowers/specs/2026-08-31-onglet-activite-cycle-vie-crm-design.md` §2 et §4)** (après **17g**, qui redéploie `get_dashboard_crm_open` : placée avant, son corps étendu serait ÉCRASÉ par la version 17g rejouée ensuite ; foldée dans `api_views_functions.sql` ; idempotente — tout est `CREATE OR REPLACE`). **Créneau `17h` : vérifié libre** au manifeste et dans `ci_fresh_apply.sql` avant écriture. **`api.get_dashboard_team_activity()`** — rythme de saisie sur 12 semaines + table des contributeurs. **ON COMPTE DES JOURS, PAS DES VERSIONS** : `editor_days` = couples (éditeur, jour). Une passe d'import produit des centaines de versions en une après-midi — les compter ferait de cette après-midi le sommet de l'année et écraserait visuellement les semaines de travail régulier ; un indicateur de RYTHME mesure la régularité, pas le débit. Les versions sans auteur (imports et système, **57,5 % du corpus** — 2 299 sur 3 995 au 31/08) sont **exclues** : les compter ferait du « rythme de l'équipe » une mesure des imports. **Une semaine sans activité sort à ZÉRO, jamais omise** — un trou dans une série se lit « pas de données », pas « pas de travail », et les deux ne veulent pas dire la même chose. ⚠ **L'agrégation se fait AVANT la jointure sur la série des semaines.** Posé directement au-dessus du `LEFT JOIN`, `count(DISTINCT (created_by, created_at::date))` compte la ligne toute-NULL fabriquée par la jointure, parce que **`ROW(NULL,NULL)` n'est pas NULL** : une semaine vide rapporte alors **1 jour-éditeur pour 0 éditeur et 0 objet**. Mesuré sur la base vive (semaine du 2026-07-06) ; c'est la formule que le plan proposait, et le bloc (B5) du test la garde. `bulk_days` = jours où un éditeur touche **≥ 10 objets**. La distribution réelle est **bimodale** — 1, 2, 9 d'un côté ; 58, 251, 277, 308, 482 de l'autre — et **rien ne vit entre 10 et 57** : le seuil sépare deux régimes réels, il ne coupe pas une population continue. **Ce n'est pas un curseur à régler mais une hypothèse : si la distribution se remplit entre les deux modes, le seuil doit être rediscuté.** Aucune donnée vive n'éprouve la bascule ; seul le bloc (D) du test, qui fabrique 9 puis 10, la prouve. `display_name` vient de **`api.crm_user_label`** — la source UNIQUE déjà employée par le kanban CRM (16w), le journal de transitions (17g) et les notifications. **Arbitrage PO du 31/08** : le plan proposait `COALESCE(display_name, split_part(email,'@',1))` en posant la règle « jamais l'adresse entière », mais **cette formule ne tient pas sa propre règle** — deux des trois contributeurs ont leur adresse complète EN `display_name`, donc le `COALESCE` la rend telle quelle et le repli ne se déclenche jamais. Réutiliser la source unique évite qu'une personne s'appelle « cl.metro » ici et « cl.metro@otisud.com » dans le kanban ; **le correctif est en amont, dans /team**. **`api.get_dashboard_crm_activity()`** — arriéré par âge et par sujet, flux mensuel, temps net. **Les QUATRE tranches d'âge sont TOUJOURS émises**, une tranche vide à zéro (au 31/08 `d30_90` est vide sur la base vive) : n'afficher que les tranches peuplées mentirait par omission sur la forme de l'arriéré. Une demande sans date d'occurrence **vieillit au maximum** — on ne rajeunit pas une demande faute d'information. Les demandes sans sujet sont regroupées sous un libellé explicite, jamais sous une case vide. **TEMPS NET = écoulé − attente prestataire**, parce qu'un indicateur ne doit mesurer que ce que l'équipe maîtrise. Il ne porte que sur les demandes **nées après 17g** (leur premier événement de journal est la création) : les 1 721 lignes importées sans date de résolution n'en ont pas et sont donc hors moyenne **PAR CONSTRUCTION**, sans exclusion à maintenir (invariant §218 — aucune date inventée). `canceled` exclu. `avg_days` **null = pas encore mesurable**, là où zéro voudrait dire « instantané » ; au 31/08 la RPC rend `{null, 0}` sur le corpus réel, et seul le cycle fabriqué du test éprouve le calcul. **`api.get_dashboard_crm_open()`** gagne `recent_interactions` (< 90 j) et `backlog_interactions` (≥ 90 j), **calculés par SOUSTRACTION** : leur somme égale `open_interactions` **par construction** et une demande sans date d'occurrence tombe dans l'arriéré au lieu de disparaître entre deux bornes. **Les trois clés historiques sont CONSERVÉES** — l'invariant carte ↔ courbe de 17g repose dessus. ⚠ **Le bloc de prédicat canonique de 17g y est reproduit MOT POUR MOT, indentation comprise** : le bloc (B3b) de `tests/test_crm_lifecycle.sql` compare les `prosrc` de cette fonction et de `capture_metric_snapshots` à l'octet près. Le « ré-aligner » ferait rougir une garde d'un AUTRE fichier ; une garde de fin de migration **et** le bloc (I6) de 17h-test échouent des deux côtés si le bloc disparaît. Séries **GLOBALES**, sans paramètre : elles n'obéissent pas au panneau de filtres (même raison que 17f). §204 sur les deux fonctions neuves ; `NOTIFY pgrst`. Garde : `tests/test_dashboard_activity.sql`, **prouvée ROUGE avant application** (42883 : les fonctions n'existaient pas), verte après, et **non vacante par SIX sabotages** en transaction annulée levant chacun sur sa propre garde.

17m. `migration_crm_task_email_documents.sql` — **Tâches CRM : outbox e-mail d'assignation, description, pièces jointes (spec `docs/superpowers/specs/2026-08-31-crm-task-email-description-attachments-design.md`)** (**APRÈS 16z**, qui est la source canonique du corps de `api.list_crm_tasks` — 17m le REDÉPLOIE avec une clé de plus, placée avant 16z elle serait ÉCRASÉE par la version 16z rejouée ensuite — et après toute migration ultérieure qui toucherait cette fonction ; idempotente ; **`NOTIFY pgrst, 'reload schema';` requis** et fait par le fichier, trois fonctions `api.*` neuves ou modifiées). **Créneau `17m` : vérifié libre** au manifeste et dans `ci_fresh_apply.sql` avant écriture. **⚠ RENUMÉROTÉ depuis le créneau initial** : ce chantier a été coupé de `master` avant qu'un AUTRE chantier (permissions par rôle métier, §227) ne pousse en premier et n'occupe désormais quatre créneaux sur `master` ; renommage documentaire pur, la migration est **déjà appliquée en production** (nom Supabase `crm_task_email_documents`, 2026-09-01) sous ce contenu. **⚠ LE SQL PART AVANT LE FRONT, ET CE N'EST PAS UNE PRÉFÉRENCE DE RANGEMENT.** Le déploiement n'est pas atomique (SQL à la main, front par build Coolify depuis `master`) et les deux sens d'inversion ne coûtent PAS la même chose. Front d'abord : (1) les trois routes `/api/task-document` appellent `api.user_can_write_crm_task`, qui n'existe pas encore — PostgREST rend `42883`, la route le lit comme un refus de droit et répond **403 avec un message de droits TROMPEUR** (« Cette action n'est pas autorisée avec vos droits actuels »), envoyant l'utilisateur et le support chercher une permission manquante là où il n'y a qu'une fonction absente ; (2) le ping `/api/crm/notify-drain` posé après chaque assignation appelle `api.claim_unmailed_notifications`, absente elle aussi — **les e-mails ne partent pas DU TOUT, et en silence** : le ping est délibérément *fire-and-forget*, personne ne voit son échec, et rien ne s'accumule côté DB puisque les colonnes d'outbox n'existent pas encore. SQL d'abord : les colonnes, la table et les fonctions attendent simplement un front qui ne les appelle pas encore — **aucun symptôme, aucune perte**. **Contenu.** (1) **`app_notification` devient un OUTBOX e-mail** (`email_claimed_at` / `email_sent_at` / `email_error` / `email_attempts`) drainé par la route Next `/api/crm/notify-drain` : le relais SMTP est autorisé **par IP du VPS**, ni une Edge Function ni un trigger DB ne peuvent envoyer — c'est ce qui interdit le trigger `pg_net` qu'on attendrait ici. Claim `SKIP LOCKED` + **TTL 10 min** : un crash entre le claim et l'envoi re-rend la ligne réclamable — un e-mail n'est jamais perdu, un doublon n'est possible QUE dans cette fenêtre de panne (arbitrage assumé, le même que celui du bras d'acquittement en échec). Le contenu du message est **100 % dérivé en DB** (aucune donnée client n'entre jamais dans un e-mail) et les libellés de personnes sont **JOINTS à la lecture, jamais stockés** (effacement RGPD respecté). Trois bras ferment la **boucle claim/échec** qui bouche la file : destinataire sans adresse **absente** ou **vide** (`NULLIF`) ⇒ ligne TERMINÉE sur place (`no_recipient_email`) ; et **`email_attempts < 5`**, qui ferme la MÊME classe de panne pour l'autre moitié du problème — l'adresse syntaxiquement valide dont la boîte refuse **définitivement** (compte fermé, domaine en rejet) échoue, redevient réclamable, et **reste en tête de `ORDER BY created_at`** : elle consomme un des 20 créneaux de CHAQUE drain, à jamais. Une ligne épuisée **sort** de la file : ni supprimée ni marquée envoyée (`email_sent_at` reste NULL — aucun e-mail n'est parti), diagnosticable par `email_error` + `email_attempts`, relançable par un geste EXPLICITE d'exploitation (`UPDATE … SET email_attempts = 0`). **⚠ BACKFILL DE L'ARRIÉRÉ** : `ADD COLUMN email_sent_at` fait naître toutes les lignes historiques à NULL, donc **réclamables** — sans le `UPDATE … email_error = 'backfill_pre_17i'` posé juste après l'ajout des colonnes, le premier drain e-maillerait des assignations vieilles de plusieurs jours, déjà vues dans l'interface. **⚠ `backfill_pre_17i` NE SE RENOMME PAS** : cette chaîne est une valeur déjà ÉCRITE EN PRODUCTION (une ligne `app_notification.email_error` la porte réellement depuis l'application du 2026-09-01) — elle garde le numéro de créneau `17i` sous lequel elle a été écrite, avant que ce créneau ne soit renuméroté `17m` pour collision avec §227 ; c'est un marqueur historique, le renommer ferait diverger le fichier de la base. **Ce backfill n'est PAS idempotent au sens métier** : le REJOUER sur une base vivante terminerait ce qui attend dans la file à cet instant (au pire quelques minutes, la file étant drainée à chaque assignation) — même classe d'avertissement que le rejeu de 17b/17g. Les deux RPC d'outbox sont **`service_role` seul** (`REVOKE … FROM PUBLIC, anon, authenticated`) : un navigateur ne doit pouvoir ni vider la file ni lire des adresses e-mail. Index de parcours **borné sur `kind` ET sur `email_attempts`**, et **`DROP` préalable obligatoire** : `CREATE INDEX IF NOT EXISTS` ne compare que le NOM, un environnement portant une rédaction antérieure du prédicat garderait silencieusement l'ancienne définition. (2) **`api.user_can_write_crm_task(uuid)`** — LE prédicat d'écriture d'une tâche, factorisé : **même règle que `api.save_crm_task`** (`user_can_write_crm` sur l'`object` de la tâche), tâche inconnue ⇒ `false` et jamais une erreur qui fuiterait. Gate des trois routes `/api/task-document`. (3) **`crm_task_document`** — pièces jointes d'une tâche : fichier dans le bucket **privé** `actor-documents` (chemin `tasks/{task_id}/…`), `ref_document.access_scope = 'crm_private'`, **RLS `service_role` only, zéro grant `anon`/`authenticated`** (comme `actor_document`) ; écrite par les routes Next en `service_role`, lue par `list_crm_tasks`. (4) **`api.list_crm_tasks` émet `documents[]`** par tâche (`[]` jamais null : le front itère, il ne teste pas la nullité ; `id` EST le `document_id`, jamais l'id de la ligne de liaison). **`size_bytes` est CASTÉ SOUS GARDE `^\d{1,18}$`** : `ref_document.extra` est un jsonb LIBRE partagé avec tous les autres flux documentaires, et un cast nu ferait lever `22P02` (valeur non numérique) ou `22003` (valeur numérique débordant `bigint`) **non pas sur la pièce fautive mais sur `api.list_crm_tasks()` TOUT ENTIÈRE** — une seule ligne malformée écrite par un autre flux abattrait le kanban CRM de TOUS les utilisateurs du périmètre ; 18 chiffres valent au plus 999 999 999 999 999 999, strictement sous le maximum d'un `bigint`, la borne ferme donc les deux moitiés PAR CONSTRUCTION. **⚠ REJEU** : `supabase/migrations/20260807124408_actor_prospects_documents.sql:428` porte le MÊME cast nu sur la même clé pour les documents d'ACTEUR — hors périmètre de 17m, tâche de fond ouverte. Couverte par `Base de donnée DLL et API/tests/test_crm_task_email_documents.sql` (étape **17m-test**), **prouvée ROUGE avant application** (`P0004` sur A1 : les colonnes d'outbox n'existaient pas), verte après, et **non vacante par douze sabotages** en transaction annulée levant chacun sur SA propre garde.

17i. `migration_role_permission_matrix.sql` — **Le rôle métier CONFÈRE les droits, réglables par ORG (§227)** (après `rls_policies.sql` et `migration_sp4_list_org_members.sql` ; idempotente ; `NOTIFY pgrst` requis). **⚠ NUMÉROTÉE 17i MAIS APPLIQUÉE ICI, APRÈS 17m** — et ce n'est pas un rangement : `17j` retire le bras `current_user_admin_rank() IS NOT NULL` des gardes d'écriture CRM, or l'étape **17c-test** (`tests/test_crm_notes_probe.sql`, bloc B) EXIGE qu'un membre au seul rang d'administration d'ORG, sans aucune permission, puisse écrire des notes CRM — c'était le fait à corriger à l'époque, c'est le fait à retirer depuis. Remonter ces quatre étapes à leur place numérique rendrait `17c-test` rouge sur base fraîche. **Conséquence à connaître** : `17c-test`, `16z-test`, `17b-test` et `17m-test` sont jouées SOUS LE RÉGIME PRÉ-§227, celui sous lequel elles ont été écrites ; ce ne sont pas des gardes de l'état final. **⚠ DETTE DE PACKAGING CONSTATÉE AU PACKAGING DE 18a** : ces quatre étapes étaient **déjà en production** (2026-08-31) et **absentes** de ce manifeste comme de `ci_fresh_apply.sql` — trou d'intégrité fresh-apply révélé par 18a, qui dépend d'`org_role_permission`. **Contenu.** Trois couches d'octroi passent à DEUX : AJOUT d'`org_role_permission` (ORG × rôle métier × permission) et d'un chemin « rôle » dans `api.user_has_permission()` ; RETRAIT du chemin `org_permission`, qui accordait à TOUS les membres d'une ORG sans regarder leur rôle (le 31/08, douze appels à `rpc_grant_org_permission` ont ainsi donné les 12 permissions du catalogue à trois Lecteurs) ; `user_permission` reste, lu comme ce qu'il est : des EXCEPTIONS. Sème la matrice SP-2 documentée pour chaque ORG existante **et** pose un trigger `AFTER INSERT ON object` qui la sème pour toute ORG créée ensuite — sans quoi une ORG neuve naîtrait avec une matrice VIDE, ses Éditeurs porteraient l'étiquette et zéro droit, et la panne serait muette et différée. `rpc_list_org_members` émet désormais `role_permission_codes` (DROP + CREATE : `CREATE OR REPLACE` ne renomme pas une colonne de sortie) et `is_platform_superuser`. **Garde pré-vol** : la migration REFUSE de s'appliquer si `org_permission` porte encore une ligne active — vacante sur base fraîche (0 ligne), elle ne mord qu'en reprise. **⚠ CE QUE CETTE ÉTAPE A COÛTÉ AUX TESTS D'AUTRUI, dans le même commit** : `tests/test_unblock_team_legal_access.sql` donnait le rôle `editor` à ses trois témoins ; depuis §227 ce rôle confère `edit_canonical_when_publisher`, `attach_documents` ET `manage_legal_compliance`, ce qui retournait quatre de ses assertions (le témoin « seule permission = juridique » gagnait l'écriture canonique et l'ajout de pièces, le témoin « sans permission juridique » gagnait la gestion juridique, et la révocation de l'exception individuelle ne changeait plus rien). Le fait gardé n'a pas changé — la porte juridique lit une PERMISSION, pas une appartenance — ce sont les rôles-témoins qui ont été retournés : `viewer` pour isoler l'exception individuelle, `contributor` (sept droits, aucun juridique) pour le témoin négatif, témoin PLUS FORT que `viewer` qui ne prouverait que l'absence de tout.

17j. `migration_crm_write_requires_permission.sql` — **L'écriture CRM exige la permission, jamais le seul rang d'administration (§227)** (après **17i** ; idempotente). Retire `api.current_user_admin_rank() IS NOT NULL` des QUATRE gardes d'écriture CRM. Le test n'était pas un SEUIL mais une NON-NULLITÉ : `team_lead` vaut 10, très en dessous du rang 30 exigé pour écrire une permission — n'importe quel rôle d'administration ouvrait donc l'écriture CRM en court-circuitant le système de permissions, donc le rôle métier. Constaté en production APRÈS 17i : un compte rétrogradé Lecteur, 0 permission, conservait `team_lead` et écrivait toujours le CRM. `api.user_can_write_list` porte le même motif et n'est **pas** touchée ici : sa règle est « créateur OU admin d'ORG », sans permission en jeu — c'est 17k qui la traite. Patch gardé qui **lève** si le motif est absent : interdit le no-op silencieux.

17k. `migration_list_write_creator_only.sql` — **Écrire une liste : son créateur, pas « n'importe quel rôle admin » (§227)** (après **17j** ; idempotente). Dernier porteur du motif fermé par 17j. Pas de permission inventée : il n'existe aucun droit « écrire une liste » au catalogue `ref_permission`, et en créer un retirerait aux Lecteurs une fonction de travail qu'ils ont toujours eue. Second bras étroit contre les listes ORPHELINES — `object_list.created_by` ne porte AUCUNE clé étrangère : un administrateur d'ORG de rang ≥ 30 peut reprendre une liste dont le créateur n'est plus membre actif. `COALESCE(..., FALSE)` §204 : sans lui la garde serait fail-OPEN chez ses appelants (`IF NOT …`).

17l. `migration_list_create_superuser_only.sql` — **Créer une liste : superuser plateforme UNIQUEMENT (§227)** (après **17k** ; idempotente ; détail complet en section `## 17l`). **⚠ CE QUE CETTE ÉTAPE A COÛTÉ AUX TESTS D'AUTRUI, dans le même commit** : `tests/test_object_list.sql` créait ses listes sous un `tourism_agent` membre d'ORG — refusé en `42501` depuis 17l, le fichier mourait à sa première ligne utile. Son `userA` devient `super_admin`, seul persona qui PEUT désormais créer une liste ; `userB` reste `tourism_agent` puisque c'est LUI qui porte l'isolation cross-org assertée en fin de fichier, et l'élever ferait passer cette garde pour de mauvaises raisons.

18a. `migration_actor_portal.sql` — **Portail acteur (spec `docs/superpowers/specs/2026-09-01-portail-acteur-design.md`)** (idempotente ; **`NOTIFY pgrst, 'reload schema';` requis** et fait par le fichier ; détail complet en section `## 18a`). **Créneau `18a` : vérifié libre** au manifeste, dans `ci_fresh_apply.sql` et dans le `README.md` avant écriture ; le bloc `17a`–`17m` est épuisé. **TROIS contraintes d'ordre, toutes tenues :** (1) **APRÈS 17i** — la migration LIT `org_role_permission` pour dériver les vérificateurs (`api.list_object_verifier_ids`) ; (2) **APRÈS 17m**, source canonique du corps d'`api.list_crm_tasks` — 18a la REDÉPLOIE avec la clé `extra`, placée avant 17m elle serait ÉCRASÉE par la version 17m rejouée ensuite ; (3) **APRÈS `schema_unified.sql`**, qui porte le MIROIR d'`api.rpc_gdpr_erase_subject` : la section 8.5 de 18a redéploie cette fonction avec la branche acteur qui délie le compte portail (`app_user_profile.actor_id`) dans les DEUX modes, et passer avant `schema_unified.sql` ferait écraser ce déliage **sans la moindre erreur**. **⚠ TROISIÈME RÉDACTION AU DÉPÔT** : `migration_gdpr_erasure.sql` porte une variante de cette même fonction **sans** la branche acteur ; elle est **volontairement absente** de `ci_fresh_apply.sql` — rejouée après 18a elle effacerait le déliage en silence. Le step CI **RGPD mirror alignment** garde les deux faits : `schema_unified.sql ≡ migration_actor_portal.sql` (md5 du corps, prémisse de non-vacuité incluse) et « `migration_gdpr_erasure.sql` n'est pas inclus au manifeste ».

18b. `migration_ref_amenity_visit_modes.sql` — **Seed `ref_amenity` : trois modes de visite déjà écrits par l'éditeur, absents de tout catalogue (arbitrage PO 2026-09-03 ; détail complet en section `## 18b`)** (idempotente, aucun `NOTIFY pgrst` requis — donnée pure, aucune fonction/vue touchée). `visite_libre` / `visite_guidee` / `audioguide` (`VISIT_MODE_CODES`, `editor-completion.ts` + `BlockVIS.tsx` §06) n'existaient dans **aucun** catalogue, ni en prod ni dans les seeds. **Ce n'est pas un orphelinat de données silencieux, c'est un blocage de sauvegarde** : `object_amenity.amenity_id` est une FK `NOT NULL` → `ref_amenity(id)`, et le bras `amenities` d'`object_workspace_safe_write_rpcs.sql` lève `ERRCODE 23503` dès qu'un code ne résout à aucun `ref_amenity.code` — comme `characteristics` est un module à écriture groupée (§48 single-owner : amenities + moyens de paiement + tags environnement dans le même payload), cocher un seul de ces trois boutons en §06 et sauvegarder faisait échouer la sauvegarde **entière** de la fiche VIS. Vérifié en base : 0 ligne `object_amenity` ne référence ces codes aujourd'hui (impossible structurellement, pas une coïncidence). **Famille NEUVE `visit_mediation`, jamais `accessibility`** : ce sont des modes de visite, pas des aides d'accessibilité — le catalogue porte déjà ce rôle sous des codes `acc_*` distincts (`acc_flexible_visit`, `acc_visit_device`), et le filtre public d'accessibilité ne lit **que** la famille `accessibility`. Aucune des 21 familles existantes ne convenait (`services`/`entertainment` sont un fourre-tout hôtelier/loisirs). Conventions reproduites du bloc B-3/B-4 de `seeds_data.sql` (famille `accessibility`) : `INSERT INTO ref_code (domain='amenity_family', ...) ON CONFLICT DO NOTHING` pour la famille, `WITH family AS (...) INSERT ... ON CONFLICT (code) DO UPDATE` pour les équipements. `scope='object'`. Couverte par `tests/test_ref_amenity_visit_modes.sql`, **prouvée ROUGE avant application** (`P0004` : les trois codes absents), verte après, rejeu (2 applications dans la même transaction) sans doublon.

19a. `supabase/migrations/20260905195257_gdpr_cleanup_operations.sql` — **PRIV-01/02, remédiation bornée de l'effacement RGPD (Art. 17)** (après `migration_unblock_team_legal_access.sql` pour `ref_document.storage_bucket/storage_path/access_scope`, et après `supabase/migrations/20260807124408_actor_prospects_documents.sql` pour `actor_document` ; **redéfinit par `CREATE OR REPLACE`** `audit.redact_subject` et `api.rpc_gdpr_erase_subject` foldés dans `schema_unified.sql` — dernier mot sur base **fraîche** (appliqué en fin de manifeste) **et** base **upgradée** ; ne touche pas au fold historique lui-même). **Table neuve** `internal.gdpr_cleanup_task` (deny-all-direct, zéro policy/grant hors `service_role`) : tâches `storage_remove`/`auth_delete` rattachées à `gdpr_erasure_log.id` (`operationId`), survivant au sujet effacé, lues/acquittées uniquement par les 2 RPC neuves `api.rpc_gdpr_get_cleanup_status`/`api.rpc_gdpr_ack_cleanup_task` (`service_role` uniquement — le serveur Next.js revérifie lui-même JWT + `api.is_platform_superuser` avant tout appel). **Correctifs du corps existant :** `audit.redact_subject` matche désormais aussi `after_data` (une valeur qui n'apparaît QUE dans `after_data` était invisible) ; l'acteur redige désormais `crm_interaction` sur **les deux** clés `actor_id` **et** `handled_by_actor_id` (une interaction où seul `handled_by_actor_id` portait le sujet n'était jamais rédigée) ; l'ID `crm_task` lié à un signalement (collecté mais inexploité) voit désormais sa `description` (copie en clair de la description de l'incident) effacée et rédigée ; la bibliothèque privée d'acteur (`actor_document`) et les justificatifs de consentement (`actor_consent.document_id`) sont détachés à l'effacement, avec **rétention** des documents encore réellement utilisés ailleurs (`object_document`/`object_classification`/`object_legal`/`object_sustainability_action`/`object_iti.status_document_id`/`actor_consent`/autre `actor_document`) — seuls les documents devenus orphelins sont mis en file pour suppression Storage puis détachés de `ref_document` ; le rapport porte `retainedSharedDocuments`/`manualReviewRequired` et un `unresolvedScope` honnête (aucune affirmation « PII purgée » globale, orphelins Storage historiques et sauvegardes/caches dits **non couverts** par ce lot, instantané ponctuel — pas un balayage du bucket). **`subject_kind='user'`** : garde-fous de compte alignés sur `/api/admin/delete-user` (SEC-01) — auto-cible refusée insensible à la casse, cible `owner` toujours refusée, cible `super_admin` réservée à un appelant `owner` (`api.is_platform_owner()`, jamais `user_metadata`) ; `mode='delete'` met en file une tâche `auth_delete` (exécutée par l'API Admin Supabase, hors SQL, jamais par suppression SQL de `auth.users`) et `mode='anonymize'` ne touche **jamais** le compte `auth.users` (`authRetained:true` explicite dans le rapport — anonymisation du PROFIL seul, pas de la personne). Avatar utilisateur retiré via le chemin **connu** du serveur (`avatars/<userId>/avatar.jpg`), jamais reconstruit depuis la colonne. Contrat d'entrée de `api.rpc_gdpr_erase_subject` inchangé (même signature, même garde D4 superuser/JWT). Côté application : `src/app/api/rgpd/erase/route.ts` (résolution des tâches Storage/Auth par bucket connu ou origine Supabase configurée, jamais une URL étrangère ; bouton de reprise par `operationId`, qui ne rappelle jamais le RPC d'effacement), `src/services/rgpd.ts`, `src/views/RgpdErasurePage.tsx`/`ErasureResultPanel.tsx`. Couvert par `Base de donnée DLL et API/tests/test_gdpr_cleanup_operations.sql` (fixtures avatar/incident/`handled_by_actor_id`/document privé d'acteur/document partagé-promu retenu/match `after_data`-seul/refus de permission anon-authenticated sur les 2 RPC de nettoyage/rollback atomique sabotage). **Portée explicitement NON résolue par ce lot** : énumération des orphelins Storage antérieurs à ce lot, upload concurrent à l'instantané ponctuel, sauvegardes/caches — voir `report.unresolvedScope`.

19c. `supabase/migrations/20260906034134_task_notification_creator_sender.sql` — Expéditeur des notifications d'assignation : ajoute `creator_email` / `creator_name` au JSON de `api.claim_unmailed_notifications`, joints à la lecture depuis `crm_task.created_by` → `auth.users` / `app_user_profile`. Le créateur est celui enregistré à la création, même si une autre personne réaffecte la tâche ; aucun nom ni e-mail n'est stocké dans la notification. Historique sans créateur, compte supprimé ou adresse absente : repli SMTP côté serveur. Les notifications `fiche_submission_reviewed` gardent l'expéditeur SMTP configuré. À appliquer **après `migration_actor_portal.sql`**, puis déployer le serveur Next ; `NOTIFY pgrst` inclus. Préserve les deux espèces, TTL 10 min, `SKIP LOCKED`, limite de cinq tentatives et accès `service_role` seul. Test transactionnel : `tests/test_task_notification_creator_sender.sql` (identités distinctes, payload falsifié ignoré, coordonnées relues, repli, portail, TTL et droits).

DB08. `supabase/migrations/20261106092254_object_initial_publication_guard.sql` — apply after the final RLS, role matrix and ORG onboarding sources. Adds an `AFTER INSERT` guard ordered after the real publisher auto-attach. Ordinary `draft` creation stays available; initial `published` requires the same permission AND publisher scope as the existing publication helper. Non-platform ORG creation is refused through both direct INSERT and the generic create RPC; the existing platform onboarding and service/import exemptions remain. No creator/realm policy or UPDATE status rule changes. The workflow runs `tests/test_object_initial_publication_guard.sql` with the real authenticated Postgres role and request claims, including non-vacuous draft/direct-publication/create-then-publish successes, role revocation, other-ORG denial, missing identity, atomic rollback and platform ORG onboarding. Not applied to production by this change. Local native PostgreSQL evidence uses extracted canonical authorization/RPC/auto-attach definitions over a reduced substrate; the complete Supabase fresh gate remains required before runtime convergence is certified.

14. `REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_ref_data_json;` then `REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_filtered_objects;`
15. Smoke tests (see Verification below).

**Upgrade-only — NOT part of a fresh install:** `branding_admin_profile_role_patch.sql` (only for databases that ran an older `ui_whitelabel_branding.sql` before its admin guard checked `app_user_profile.role`).

Fresh-install migrations and post-seed fixups use idempotent DDL/data patterns and are transaction-wrapped where the files contain `BEGIN`/`COMMIT`. RPC scripts are idempotent through `CREATE OR REPLACE` plus grants/revokes; review local/pilot-only scripts before reapplying.

18c. `migration_test_org_isolation.sql` — Isolation du bac a sable. Apres toutes les policies et le portail ; applique la dimension de test et rejoue `tests/test_test_org_isolation.sql`, y compris le croisement des liens explicites du portail.

18c0. `supabase/migrations/20261106083901_object_realm_derived_write_guard.sql` — Invariant d’écriture du champ dérivé `object.is_test`, intégré à la source 18c et conservé comme upgrade ciblé. Après 18c ; le test `tests/test_object_realm_derived_write_guard.sql` suit 18c1 pour exercer aussi le flux des tombstones. Voir le protocole de release ci-dessous.

18c1. `migration_partner_tombstone_feed.sql` — Flux des suppressions definitives partenaire, excluant le bac a sable ; apres creation de `object_deletion_log.is_test` par 18c, avant le test d'isolation.

18d0. `migration_test_org_facets.sql` — Fonction de generation des facettes par type, avant le seed qui l'appelle.

18d. `migration_test_org_seed.sql` — Corpus et remise a zero du bac a sable, apres 18c et 18d0 ; suivi de `tests/test_test_org_seed.sql`.

### CL-SEC-03 — Autorisation des canaux Realtime privés

Le manifeste exécutable inclut `supabase/migrations/20261107123311_realtime_channel_acl.sql` après le registre DB07 et avant le rafraîchissement des vues. Le test `tests/test_realtime_channel_acl.sql` exerce les politiques sous les rôles réels de la pile jetable puis annule les données synthétiques.

Les trois salons exigent un profil back-office courant et excluent les comptes Découverte identifiés dans les métadonnées Auth serveur. Un agent de tourisme doit avoir une adhésion ORG active. Les rôles de plateforme owner et super_admin gardent leurs accès selon le salon. Le roster global sépare production et test tout en restant inter-ORG dans le même realm. Le salon CRM reprend le droit d’entrée de la page. Realtime v2.78.10 exige le droit de lecture Broadcast pour rejoindre ces deux salons privés. Seule l’émission Presence est autorisée aux clients. Le salon d’une fiche exige une lecture courante dans le realm et réserve l’émission Broadcast à l’autorité d’écriture canonique.

La migration prépare les politiques de jointure. Une connexion ouverte conserve les droits mis en cache jusqu’à une nouvelle jointure, un nouveau JWT ou l’expiration du jeton. Les clients doivent utiliser les salons privés avant la désactivation du réglage Realtime « Allow public access ». Qualifier la coexistence, la reconnexion et l’arrêt des anciens salons sur une pile jetable avant la bascule du réglage.

### DB02 — Retrait des pièces jointes CRM

`supabase/migrations/20261108013154_crm_document_unlink.sql` suit les gardes CRM,
l'identité Découverte et la migration de purge `20261107233351` dans le manifeste frais.
Elle crée les deux RPC `api.unlink_crm_actor_document(uuid, uuid)` et
`api.unlink_crm_task_document(uuid, uuid)`. Seul le rôle `authenticated` reçoit
`EXECUTE`. Chaque appel contrôle les droits actuels sur l'acteur ou la tâche
et verrouille le parent, la ligne de catalogue puis le lien exact. Le catalogue
et le fichier restent disponibles aux autres références. Les photos du portail
conservent leur lien acteur, géré par leur propre parcours.

Chaque lien effectivement retiré écrit atomiquement une ligne dans
`internal.crm_document_detachment`. Elle conserve le type et l'UUID du parent,
le document, l'acteur associé à la tâche au moment du retrait s'il existe,
l'appelant et la date. Les colonnes de stockage sont recopiées seulement pour
une paire connue et excluent les URL. Le reçu ne contient ni contenu du document
ni lien signé. Une paire déjà absente ne crée aucune ligne. Un échec d'écriture
du reçu annule le retrait. Une nouvelle association suivie d'un nouveau retrait
produit son propre reçu.

La table privée appartient à `postgres`, sous RLS sans policy ni octroi direct
aux rôles API. Elle n'a aucune FK vers les entités ou les comptes pour préserver
la provenance après leur suppression. Ces lignes décrivent un ancien lien et
ne constituent aucun droit d'effacement. Le futur inventaire RGPD doit intégrer
ces reçus avant son activation. Le démarrage hébergé reste fermé pendant cette
préparation, avec la fermeture des anciennes routes traitée séparément.

La migration épingle le prédécesseur de `api.user_can_write_crm_task(uuid)`
avant de qualifier sa table CRM et son chemin de recherche. Le prédicat,
la signature et les droits existants de cette fonction restent identiques.

Préparer l'application qui appelle ces RPC avant la bascule. Installer la
migration et confirmer les signatures, les droits effectifs et le rechargement
de PostgREST avant de basculer les routes. L'ancienne application n'appelle pas
ces RPC. Le témoin `tests/test_crm_document_unlink.sql` couvre les liens partagés,
les droits, les statuts, les relances sans nouveau reçu et le rollback du retrait
si le reçu échoue, dans une transaction annulée. La remise en service
d'une suppression physique exige un protocole distinct de protection des clés
et des références.

### Upload privé de documents CRM

`crm_document_upload_intents.sql` et la migration `20261108021542` préparent les
POST acteur et tâche. Une intention privée existe avant Storage. Seul le serveur
peut confirmer la clé et l'empreinte préparées. L'attachement courant crée le
catalogue, le lien et le résultat dans une seule transaction. Une reprise SQL du
même identifiant relit les droits et retourne le résultat acquis sans recréer un
lien retiré entretemps.

Les octets, les intentions et les métadonnées sont conservés après un résultat
inconnu. Les POST ne font aucune compensation destructive ni relance automatique
Storage. La réponse normale reste `201 { documentId, title }`. Un nouveau POST
client constitue une nouvelle intention. Une réponse perdue peut donc laisser un
upload conservé à examiner, sans en déduire une absence d'effet. Si l'ACK de
l'attachement est perdu, le POST renvoie son erreur habituelle et conserve le
résultat acquis. La RPC idempotente peut retrouver ce résultat sous les droits
courants. La récupération automatique par l'interface ne fait pas partie de ce
lot.

La table privée `internal.crm_document_upload` conserve la cible, l'appelant, le
nom du fichier, la clé et l'empreinte ainsi que les acteurs aux instants de
préparation et d'attachement. Le futur inventaire RGPD doit consulter ces deux
instantanés et les intentions non attachées, puis traiter les données de titre.
Aucune FK ne retire cette provenance avec le parent ou le catalogue. Le reçu ne
donne aucun droit de suppression physique. Installer le SQL et qualifier ses RPC
avant les deux nouvelles routes POST. Drainer les anciens POST pendant la bascule
applicative pour éviter une compensation encore en vol. Le PATCH suit son lot
distinct.

Le lot ferme également l'exécution API de l'ancien effacement quatre arguments
et du lecteur de statut, tout en préservant leurs définitions et identités. La
base hébergée sans tuple durable conserve cette absence. Un tuple partiel est
refusé. Sur base fraîche, le témoin capture d'abord un administrateur autorisé et
les octrois positifs, puis vérifie la fermeture et l'absence de mutation.
L'ancien Next répond `503 setup_incomplete` pour START et
`500 operation_lookup_failed` pour RESUME avant tout effet externe. Le futur
lecteur des deux tables de provenance et le traitement sûr des références
partagées restent requis avant la réouverture RGPD.

### Reprise du protocole RGPD et provenance CRM

`gdpr_crm_document_provenance.sql` et sa copie exacte, la migration `20261108070035`,
s'appliquent après `20261108021542`. Le préflight ne reconnaît que trois états :
base hébergée avec l'ancien effacement fermé connu, base fraîche issue de 19a, de la
garde realm, du lecteur 202 et de la fermeture 205, ou post-état exact pour un rejeu.
Il refuse avant toute écriture un tuple partiel, un corps ou des attributs inconnus,
une dérive des tables de tâches ou de provenance et un effacement encore ouvert. La
migration installe ou reprend la table de tâches et les
RPC de statut et d'acquittement, ajoute `after_data` à `audit.redact_subject` et
remplace le corps d'effacement. Le SQL de cette étape ne modifie aucun objet Storage.

Les RPC RGPD et `audit.redact_subject` restent réservées au propriétaire. Le rôle
`service_role` perd aussi son accès direct aux tâches. START et RESUME conservent
donc leurs réponses `503 setup_incomplete` et `500 operation_lookup_failed`.
L'activation exige une qualification globale séparée. Les trois versions CLI sont strictement ordonnées :
`20261108070035` (principal), `20261108073355` (inventaire), `20261108073400`
(intentions). Les compagnons incluent respectivement la compatibilité des colonnes
Storage optionnelles et la garde du compte Auth courant décrite ci-dessus. Aucun
ancien nom de migration compagnon n'est encore présent dans le manifeste.
Le RPC user prend le verrou de sujet avant le journal et appelle l'inventaire après
les tâches avatar historiques. Le test intégré prouve un refus sans mutation pendant
un upload engagé, puis l'inventaire d'une génération orpheline après sa fin.
Les anciennes tâches `raw_url` peuvent doubler une tâche canonique du même avatar :
cette compatibilité héritée ne constitue pas un permis de suppression. Aucun appel
provider n'est exécuté ici. Le traitement exclusif des tâches, la récupération des
intentions inconnues et le retrait de tous les writers legacy/privilégiés restent
des conditions de l'activation future.

La migration `20261108074602` s'applique après ces trois versions et refuse (`55000`)
toute file contenant une tâche non réussie : un claim ne peut pas être inventé pour
un envoi antérieur. Chaque tâche prend un claim durable, lié à sa cible normalisée,
avant tout effet Storage ou Auth. Un alias se rattache au reçu de la cible, y compris
depuis une autre opération, et ne réussit qu'avec lui. Une tentative sans issue connue
reste définitive : aucun TTL, aucune reprise, et `avatar_upload_allowed` reste faux.
Sa résolution est une décision manuelle du propriétaire, non outillée ici.
L'ancien acquittement à quatre arguments échoue en `55000`. Les RPC restent réservées
au propriétaire jusqu'à une release explicite ; un rejeu de `20261108070035` est
ensuite refusé par son préflight. Le test `tests/test_gdpr_cleanup_claims.sql` n'est
pas inscrit au manifeste et doit s'exécuter après cette migration.

L'effacement d'un acteur inventorie ses bibliothèques, ses consentements, les pièces
de ses tâches et les reçus de détachement et d'upload. Seul un lien vivant du sujet
peut conduire à un `DELETE` du catalogue et à une tâche `storage_remove`, et seulement
si aucune référence ne subsiste. La rétention porte sur toutes les FK vers
`ref_document`, sans filtre de statut de fiche, ainsi que les photos publiées et les
autres entrées qui désignent la même clé Storage.

Un reçu sert à retrouver et à rédiger. Il ne crée ni suppression ni tâche. Le titre
et les snapshots acteur des reçus sont rédigés ; le titre du catalogue ne l'est que
si plus rien n'utilise le document. `report.crmProvenance` liste les identifiants à
examiner et `manualReviewRequired` passe à vrai.

Une photo du portail en cours de validation, de proposition ou d'analyse provoque
un refus `55000` avant toute mutation. Restent des verrous de la future activation,
rappelés par `report.unresolvedScope` : alias et copies Storage, générations d'objet,
avatar du compte portail délié. Le test `tests/test_gdpr_crm_document_provenance.sql`
suit la migration dans le manifeste frais, car les suites antérieures s'exécutent
avant la fermeture.

### Revue historique des pièces de tâches détachées (fermé)

L'overlay `gdpr_historical_task_audit_review.sql` et la migration CLI
`20261108083121` s'appliquent après les claims `20261108074602`, puis START
`20261108075514` lors de la composition finale. START épingle l'ancien corps à
son installation seulement ; à l'exécution il appelle la même signature. Ce lot
ne modifie ni `20261108070035` ni ses octets historiques. Le manifeste de cette
branche isolée n'importe pas les lots frères : leur ordre final reste à composer.

Les `parent_id` des reçus de tâches absents de l'inventaire courant sont listés
sous `report.crmProvenance.historicalTaskAuditReviewIds` et imposent
`manualReviewRequired=true`, même si le catalogue du document a disparu. Cette
liste signale une portée de revue potentielle ; elle n'affirme ni qu'une trace
existe en production ni qu'elle a été nettoyée. Aucune rédaction supplémentaire
par identifiant de tâche historique n'est faite : son nouveau titulaire et son
historique restent intacts. Aucune tâche provider ni aucun grant ne sont ajoutés.
Le corps connu est gardé, le rejeu du post-état est neutre, et les OID/ACL/attributs
sont conservés. Les anciennes RPC RGPD restent owner-only. Cette source n'active
pas l'effacement et ne fournit pas un mécanisme de résolution de la revue.

### CI enforcement (fresh installation)

The GitHub Actions gate `.github/workflows/sql-fresh-apply.yml` checks the committed `Base de donnée DLL et API/ci_fresh_apply.sql` with `ON_ERROR_STOP` on a blank disposable Supabase database. The driver omits folded steps. The RGPD mirror alignment check excludes `migration_gdpr_erasure.sql` (14j). The job verifies its own inputs and final guard installation. It cannot detect live-only drift, authorize an upgrade or certify a deployed database.

## Incremental Update Order

**Existing databases, including local rehearsals.** Stop if the target or installed guard cannot be identified. The complete manifest and `ci_fresh_apply.sql` belong only on a blank disposable database. Earlier release transcripts and historical recipes below record prior decisions. This procedure supersedes generic replay orders, linked-project rehearsals, bulk refreshes and routine rollback advice elsewhere in the runbook.

Follow [capture](#capture), [rehearsal](#rehearsal), [drift](#drift), [postcheck](#postcheck) and [restore](#restore). Require independent review for the exact target and reviewed SQL before any deployment. The single-file runner rejects the retired dry-run flag. Keep it out of rehearsals and routine rollouts.

### Capture

Record the target identity, UTC time, PostgreSQL version, source revision, migration history and reviewer privately. For every affected routine in every schema, capture the complete current `pg_get_functiondef` where applicable, exact signature and overload, argument names, defaults, result, kind, language, volatility, strictness, parallel and security flags, owner, configuration including search path, comments, raw ACL and effective grants including PUBLIC, anon, authenticated and service_role. Include dependencies, triggers, RLS status, policy predicates and current behavior. Keep the guard's predecessor fingerprint separately. Compare the installed preimage against Git and migrations and explain any drift. Preserve unrelated behavior. Never use a bootstrap excerpt, an extractor output or an earlier migration as the incremental source.

### Rehearsal

Confirm the actual guard's installed interface, privileges, activation, schema coverage and history against the [versioning rules](#empreintes-et-déclaration-exactes-du-garde). Stop if any evidence or an independently reproducible offline fingerprint method is missing. Rebase the approved delta on the complete captured definition. Derive and review the exact candidate fingerprint before guarded execution. Store the reviewed SQL and rollback preimage privately. For each signature declare both predecessor and target fingerprints as **literal values in the same transaction as the DDL**. Never derive the expected version from a live query inside that transaction. Never disable a guard or expose its helpers to applications.

Use independent disposable copies of the verified predecessor, synthetic data and a separately verified blank instance for fresh installation. Require an operator-supplied `Invoke-BertelFixture` wrapper and independent review before any fixture. This name describes a requirement. Stop until the operator supplies the implementation and proof.

- Verify signed provisioning, wrapper and client digests, local-only authentication and isolation without network egress, forwarding, shared mounts or credentials. Start with empty home and application-data directories. Reject inherited PostgreSQL settings, passwords, startup files, prompts, arbitrary hosts and connection strings.
- Permit only approved SQL basenames and pinned transitive includes with verified guard coverage, including temporary routines. Reject traversal, links, redirects, process commands, connection changes and unreviewed directives.
- On the **same connection**, check the provisioner's random marker, database, role, instance, isolation and expiry against the signed record before loading any fixture. The wrapper must never set its own marker. Enforce `ON_ERROR_STOP`. Reject missing or mismatched results, errors and lost connections. Every new session must repeat validation.
- Prove each refusal with a fake client and zero fixture statements before a single authorized disposable trial. Retain identity digests, counts, guard results and exit status. Discard disposable instances after use.

### Drift

On separate isolated copies use approved synthetic fixtures to verify refusal for an undeclared change, stale predecessor, wrong target and undeclared historical target. Require the documented guard error, transaction failure and unchanged definitions, ACLs, policies and behavior confirmed from another connection. Never attempt a historical restore to test rejection. Rehearse the accepted exact pair, verify the result before commit and independently recheck the installed fingerprint. Confirm the latest target still matches the reviewed predecessor before a separately authorized rollout. On drift recapture, rebase, obtain renewed review and repeat rehearsal.

### Postcheck

Compare installed definitions, metadata, fingerprints, effective permissions, migration state, behavior for authorized and denied roles, side effects and exact partner output on isolated fixtures. A fresh CI pass cannot establish equivalence to production.

- Q1a and Q1b must preserve revocations for anonymous and PUBLIC access to maintenance, trigger and write routines. Check authenticated and service grants separately, including the anonymous denylist tests and permitted public readers.
- Sections 47 and 48 must preserve per-command write policies, the actor link editor rules and the current actor-aware relations writer. `object_workspace_safe_write_rpcs.sql` creates the owner-based `workspace_opening_period_write` for ALL. `migration_write_policy_percommand.sql` removes it. Running the former last can restore the old rule. Compare the reviewed policies on `public.opening_period` instead. Require the `read_opening_period` SELECT gate, **no FOR ALL** policy, and the reviewed canonical write predicate `api.user_can_write_object_canonical(object_id)` on `canonical_ins_opening_period` (WITH CHECK), `canonical_upd_opening_period` (USING and WITH CHECK) and `canonical_del_opening_period` (USING). Verify with `test_write_policy_percommand.sql` in isolation.
- Section 146 must preserve wrapped auth checks in public and audit policies. Require `test_rls_initplan_broad_sweep.sql` on the disposable predecessor and candidate.
- Section 18a must preserve unlinking `app_user_profile.actor_id` during erasure and verified account cleanup. Use only synthetic cases.
- Assess schema-cache and materialized-view impacts individually. Any required refresh, recalculation or repair needs separate review and partner-output checks.

### Restore

Roll back a failed open transaction. After a committed change pause affected writes and preserve evidence. Prefer a guarded forward correction against current definitions. A complete older routine requires a separate explicit user request, its actual reference, the exact signature and historical target hash in the reviewed plan. Pin the new predecessor and historical target literally under the same guard. A generic fix or revert is insufficient. History before guard installation may be incomplete. An unknown version confers no authorization.

### Visitor information and completion v2 (2026-12-10)

The fresh manifest places the location, visitor-information and completion changes in its final guarded stage. For an existing target, follow [capture](#capture) and [drift](#drift) and preserve the reviewed [completion preimages](releases/2026-12-10-visitor-completion-preimage.json). Treat these as historical evidence. Verify current definitions and any required ordering before a new change.

1. Audit incomplete, invalid and placeholder main coordinate pairs, plus publication evidence
   for previously published records without a valid pin. The migration stores verified exceptions
   separately and does not backfill object publication timestamps. Test a new publish, a legacy
   republication and an attempt to remove a published pin.
2. Apply the compatible SQL before the editor release. Verify scope answers with an editor,
   contributor and read-only account. An old client's omission preserves the address declaration;
   a separate visitor-information patch touches only its changed keys. Moderation uses the
   existing manual-apply route for proposed visitor answers.
3. Switch the dashboard to the v2 snapshot keys. Preserve the v1 series under the old calculation,
   and capture real v2 observations from the release date onward. Existing PNA fiches with no
   access answer appear in the missing-information list until an editor documents access.
4. Verify the reloaded editor, Explorer filters and cards, dashboard totals and distinct history
   series before completing the rollout. See the [rehearsal record](releases/2026-12-10-visitor-completion-verification.json).

### Partner response structure (2026-12-27)

Leave `api.i18n_pick` unchanged. Removing its last language fallback can drop keys in partner
responses when both the requested translation and the base column are missing. Check card,
full and exchange formats with a missing base and a single translation in a third language.
Check the names and types of fields recursively. The existing nullable `open_now` can become
unknown and the existing `closed_days` array can contain weekday codes.

### French descriptions and partner exports (2026-12-28)

Apply `20261228010000_french_description_fallback.sql` once after the guarded migrations
through `20261226090000`. It changes seven readers of `object_description` in one transaction.
The French text in the translation map wins, then usable base text, then the existing
language fallback. Cards and adapted descriptions can use their existing secondary source.
Other languages and the raw translation map keep their previous behavior. No content is copied.

Capture the installed definitions, grants and fingerprints before rollout. The migration
pins separate production and fresh-install definitions where they differ. If any reader
drifts, stop and review the new definition, including the production visibility checks.
Run `tests/test_french_description.sql` on a disposable copy. Compare the partner JSON before
and after, including array positions, missing bases, Markdown, plain text, JSON-LD and
the interop formats. Reject any change in paths or types. Verify the seven new fingerprints
and unchanged privileges after deployment. Keep the originals for a separately authorized
guarded rollback. This migration needs no web image or data backfill.

### Open or closed state on the record page (2026-12-25)

`20261225091000_deep_data_open_now.sql` adds one key, `open_now`, beside `object` in
`api.get_objects_with_deep_data` and its wrappers. For a published record it is the state its
Explorer card shows: true, false, or null when the hours are unknown. For any other record it is
null, because the cached state is no longer refreshed; the card of an archived or hidden record can
still show the last one.

- The web release and this migration can be delivered in either order. Until the key arrives, the
  record page works the state out from the day's hours, as before.
- Before: the guard and the migration both refuse a live fingerprint other than `daab05aa…`.
- After: run `tests/test_deep_data_open_now.sql` on a rehearsal copy, then compare one open and one
  closed record between its Explorer card and its page.

### A period that names no day is unknown, not closed (2026-12-25)

Two independent migrations, function bodies only: no signature, grant, data or `updated_at` change.
Both are independent of the web release.

1. `20261225120000_opening_unknown_without_days.sql` replaces `internal.compute_open_status` and
   `api.is_object_open_now`. A period in force that names no day, or periods that say nothing about
   today, give no state instead of « Fermé »: the Explorer pill, the « Ouvert maintenant » filter and
   the record page then agree. Closures, days marked closed and seasons with days stay closed. The
   next 15-minute refresh rewrites the cache.
2. `20261225121000_opening_closed_days.sql` replaces `api.build_opening_period_json` (5 arguments):
   the record page receives `closed_days` (until now always empty).

Predecessors and targets are pinned as full definition fingerprints (body and attributes).

- Before: confirm the installed fingerprints of each routine against the accepted predecessors
  written in the migration. The October values matched production on 2026-12-27.
- `20261225121000` accepts the fresh-install definition and the installed definition captured
  on 2026-12-27 (`cabe9043…`). The latter omits two blank lines. Retain the full preimage
  privately and recheck all fingerprints and grants immediately before applying.
- Rehearsal (local disposable cluster only):
  `PSQL=... node tools/sql/rehearse_opening_status.cjs <port>`. It creates databases named per run,
  drops only those, and checks both predecessor
  variants and refuses a changed `search_path`, a changed volatility, an unknown body and a wrong
  target, leaving every definition unchanged.
- Night sessions are two frames (`…-24:00`, then `00:00-…` the next day): the table refuses a
  frame that ends before it starts, and both are read in the record's `business_timezone`.
- Known gap, older than this change: `20261026104513_open_status_priority.sql` is not in the
  fresh-install manifest; `20261225120000` also accepts the fresh bodies, so a new install gets the
  same rule. `tests/test_open_status_tristate.sql` checks the older alias `o.id` and fails on a
  database that already has the October rule.
- Restore only through the guard, with an explicit `rollback` request.

### Signature of a shared list (2026-12-26)

`20261226090000_public_list_publisher.sql` replaces only the body of
`api.get_public_list_by_token`: the payload gains `publisher` `{name, website}` when the list's
organisation is published outside the sandbox (website: its public website channel), else null. No
signature, grant, data or `updated_at` change. Web release and migration can be delivered in either
order: without the key the shared page names no organisation; the current web app ignores it.

- Before: the guard refuses any installed definition other than `386eadda…`. Its body equals the
  production capture of 2026-11-06. The full definition matched on 2026-12-27. Recheck before rollout.
- Rehearsal (local disposable cluster only):
  `PSQL=... node tools/sql/rehearse_public_list_publisher.cjs <port>`.
- After: run `tests/test_public_list_publisher.sql` on a rehearsal copy, then open one shared link of
  a known organisation and check its name.
- Restore only through the guard, with an explicit `rollback` request.

## Verification (Before/After)

Use only verified disposable instances for these comparisons. Review the examples through [rehearsal](#rehearsal) before running them with synthetic data.

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT api.list_object_resources_since_fast(
  p_since := NOW() - INTERVAL '7 days',
  p_limit := 100,
  p_status := ARRAY['published']::object_status[]
);
```

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT api.list_object_resources_filtered_since_fast(
  p_since := NOW() - INTERVAL '7 days',
  p_limit := 100,
  p_filters := '{"bbox":[2.0,48.5,3.0,49.0]}'::jsonb
);
```

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT api.list_objects_with_validated_changes_since(
  NOW() - INTERVAL '30 days'
);
```

Also run the curated benchmark script:

```sql
\i 'Base de donnée DLL et API/test_performance.sql'
```

When using the new filtered MV path, run one direct plan check:

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT object_id
FROM api.get_filtered_object_ids(
  p_filters := '{"within_radius":{"lat":48.8566,"lon":2.3522,"radius_m":5000},"amenities_any":["wifi"]}'::jsonb,
  p_types := ARRAY['RES','HOT']::object_type[],
  p_status := ARRAY['published']::object_status[],
  p_search := 'restaurant'
)
LIMIT 100;
```

## Success Criteria

- Existing partners receive identical observable responses on the isolated comparison.
- Key endpoints show stable or improved execution time.
- No permission regressions on protected data paths.
- Installed policy definitions match the reviewed predicates and effective permissions.

## Rollback Plan

1. Follow [restore](#restore) for every schema and routine. Historic file revisions confer no restoration authority.
2. Review dependencies, workload and recovery separately before proposing removal of any index. Historical index names include
   - `idx_pending_change_validated_effective_ts`
   - `idx_object_updated_at_id`
   - `idx_object_updated_at_source_id`
   - `idx_object_published_updated_at_id`
   - `idx_object_published_updated_at_source_id`
3. Repeat the [postcheck](#postcheck) against the reviewed baseline in isolation.

## Post-Deployment Monitoring (24h)

- Track P95/P99 latency of list/filter endpoints.
- Track database CPU and buffer/cache pressure during peak periods.
- Check for permission-denied errors on RPC calls.
- Confirm no unexpected policy drift after the authorized change.
- Confirm `mv_filtered_objects` freshness remains within target SLA (5-15 minutes).
- Alert if refresh fails repeatedly or row-count drifts unexpectedly from published main-location baseline.

## MV Refresh Scheduling (Supabase pg_cron)

This historical example changes scheduled work. Assess necessity, cost and staleness during [postcheck](#postcheck). A schedule change requires separate authorization.

```sql
SELECT cron.schedule(
  'refresh-mv-filtered-objects',
  '*/10 * * * *',
  $$REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_filtered_objects;$$
);
```

Health checks:

```sql
SELECT COUNT(*) AS mv_rows FROM internal.mv_filtered_objects;
SELECT COUNT(*) AS baseline_rows
FROM object o
JOIN object_location ol ON ol.object_id = o.id AND ol.is_main_location IS TRUE
WHERE o.status = 'published';
```

## Other Scheduled Jobs (pg_cron)

`api.refresh_open_status()` recomputes `object.cached_is_open_now` for published objects. It is **heavy** (~18–22s/run on ~373 objects: correlated EXISTS over the `opening_*` chain + per-object timezone LATERAL). To avoid periodic instance saturation that amplified the Explorer timeout, it runs **every 15 min, staggered** off the `*/5` MV refresh:

```sql
SELECT cron.alter_job(job_id := <id>, schedule := '3,18,33,48 * * * *');  -- refresh-open-status
```

"Open now" staleness budget: ≤15 min. A set-based rewrite (sub-second) is a tracked follow-up (`lot1_mapping_decisions.md` §35).

## 16r — `migration_explorer_remplissage_filter.sql` (§204, filtre Remplissage)

À appliquer **après** `taxo6` (`migration_accommodation_unit_type.sql`), qui porte la
dernière définition de `api.get_filtered_object_ids`. L'appliquer avant écraserait le patch.

Contenu :

- `internal.v_object_essentials` — source **unique** du bundle des 8 essentiels visiteur,
  jusque-là recopié dans le corps de `api.get_dashboard_completeness` ;
- `api.get_dashboard_completeness` rebranchée dessus — sortie vérifiée **octet à octet**
  identique avant/après sur deux périmètres (publiées, tous statuts) ;
- `api.object_missing_essentials` — helper `SECURITY DEFINER` du chemin cartes, avec
  `REVOKE ALL FROM PUBLIC` + gate éditeur + auto-autorisation des ids ;
- `api.get_filtered_object_ids` — clés `missing_essentials_buckets` / `missing_essentials_any` ;
- `api.list_object_resources_filtered_page` — champ `missing_essentials` par carte.

**Après application — hors transaction :**

```sql
NOTIFY pgrst, 'reload schema';   -- OBLIGATOIRE : api.object_missing_essentials est nouvelle
```

Aucun `REFRESH MATERIALIZED VIEW` n'est nécessaire : la migration ne touche ni
`internal.mv_filtered_objects` ni `internal.mv_ref_data_json`.

**Vérification.** `tests/test_remplissage_filter.sql` doit passer, ainsi que
`tests/test_global_search.sql`, `tests/test_accommodation_unit_type.sql`,
`tests/test_pet_policy_single_source.sql` et `tests/test_dashboard_scorecards.sql` —
preuve qu'aucune régression §197/§199/§201 n'a été introduite en remplaçant les 43 Ko de
`get_filtered_object_ids`, et que les scorecards suivent le rebranchement du Dashboard.

**Coût de planification assumé.** Le prédicat ajoute **+4,4 ms par appel de
`get_filtered_object_ids`, filtre éteint** (mesuré par bissection sur live : les ajouts au
CTE `params` et le `CASE` par ligne sont gratuits ; c'est la simple présence du `EXISTS`
sur la vue qui fait planifier un sous-plan à chaque appel — la fonction étant
`SECURITY DEFINER`, elle n'est pas inlinée). Aucune garde ne peut l'éviter : le coût
précède l'exécution. L'échappatoire documentée, si ce chemin devient critique, est de
matérialiser `v_object_essentials` et de la rafraîchir avec le cron des 10 min — au prix
d'une fraîcheur ≤ 10 min, or ce filtre **est** une liste de travail.

## 16s — `migration_remove_auberge_collective_scheme.sql` (§206, retrait du classement auberge collective)

Décision de la réunion « Point V3 BERTEL » du 2026-07-17 : une auberge collective est une
catégorie **déclarée** (art. L325-1 du Code du tourisme), jamais classée en étoiles par
Atout France — le schéma `auberge_collective_stars` était un excès de périmètre de
l'expansion §71 (14d). Position dans l'ordre d'application : **en fin de manifeste**
(après 16r-test) — sans contrainte réelle d'ordre, la migration étant un no-op partout où
le schéma n'existe pas.

Contenu :

- garde **fail-closed** : refuse si une attribution `object_classification` référence le
  schéma (0 sur live au 2026-07-30) ;
- `DELETE` de la ligne d'applicabilité (16n), des 5 valeurs d'étoiles, puis du schéma ;
- le retrait est fait **à la source** (invariant §196) : `seeds_data.sql`,
  `migration_classification_labels_expansion.sql` (14d) et
  `migration_classification_scheme_applicability.sql` (16n) n'insèrent plus ce code —
  sur base fraîche la migration est un no-op complet.

**Après application :** rien — aucune fonction/vue touchée (pas de `NOTIFY pgrst`), aucun
MV concerné (`mv_ref_data_json` ne porte pas les schémas de classement). Le cache de
session des catalogues côté frontend (TTL 1 h) se purge tout seul.

**Vérification.** `tests/test_classification_labels_expansion.sql` doit passer : il exige
désormais **4** classements officiels §71 et **l'absence** de `auberge_collective_stars`
(garde anti-réintroduction par un futur re-collage de seeds).

## 16t — `migration_legal_document_catalog.sql` (§209, catalogue des documents juridiques demandés aux prestataires)

Signalement PO du 2026-08-07 : le catalogue `ref_legal_type` livré à l'origine portait 12 types de
« documents » **inventés** (Licence d'hébergement, Assurance cyber, Gestion des déchets…) qu'aucun
prestataire ne fournit jamais, et **aucun** des 12 documents réellement demandés à l'entrée en base.
Mesuré avant écriture : sur toute la base, `object_legal` ne portait que **5 lignes** (siret ×2,
siren ×2, liability_insurance ×1) — catalogue quasi vierge, donc restructurable sans perte.

Position dans l'ordre d'application : **en fin de manifeste** (après 16s-test) — sans contrainte
réelle d'ordre au-delà de `schema_unified.sql` (`ref_legal_type` + `object_legal`) et de
`api_views_functions.sql` (le test appelle `api.get_object_legal_data`).

Contenu :

- **2 renommages porteurs**, faits par `UPDATE` du `code` : l'`id` est préservé, donc les lignes
  `object_legal` déjà rattachées **suivent** (aucune donnée perdue, aucune FK cassée) —
  `liability_insurance` → `attestation_assurance` (terme employé par l'OTI ; porte la ligne live de
  `LOIRUN00000001C5`) et `tourism_license` → `immatriculation_atout_france` (la « licence tourisme »
  n'existe plus depuis 2009 : la pièce réelle est l'immatriculation au registre des opérateurs de
  voyages tenu par Atout France) ;
- **2 réétiquetages** des types ERP conservés parce que non redondants et réellement exigibles :
  `fire_safety` → « Attestation de sécurité incendie (ERP) », `accessibility` → « Attestation
  d'accessibilité (ERP) » ;
- **retrait fail-closed de 8 types génériques** (`business_license`, `accommodation_license`,
  `safety_certificate`, `property_insurance`, `cyber_insurance`, `waste_management`,
  `environmental_permit`, `guide_license`) : si l'un d'eux porte encore une ligne `object_legal`, la
  migration **échoue** plutôt que de violer la FK `RESTRICT` ou d'effacer une saisie ;
- **11 documents installés** (le 12ᵉ, l'attestation d'assurance, arrive par renommage) : avis de
  situation SIRENE, KBIS, extrait INPI, statuts d'association, CERFA meublé de tourisme, CERFA
  chambre d'hôtes, récépissé de déclaration en mairie, permis d'exploitation, licence restaurant,
  diplôme d'activité, carte professionnelle ;
- **arbitrages PO** : `is_required = false` sur **tous** les documents (l'obligation dépend de la
  situation de l'exploitant — meublé ≠ association ≠ restaurant ; la pastille rouge « Document
  obligatoire expiré » du §18 devient donc dormante, le drapeau d'expiration **par ligne** reste
  actif car il ne dépend pas de `is_required`) et `is_public = false` sur **tous** (pièces
  administratives, jamais diffusées par l'API partenaire ni le site public). Les 5 codes d'IDENTITÉ
  (`siret`, `siren`, `raison_sociale`, `vat_number`, `tourist_tax`) sont **hors périmètre** et
  gardent leur visibilité arbitrée le 2026-07-31 ; seule exception, la dérive live↔source sur
  `siren.is_required` (`migration_legal_siret_canonical.sql` la pose à `false`, la base live portait
  encore `true`) est reconvergée ici ;
- **garde de convergence** en fin de transaction : exactement 5 identités + 16 documents, et aucun
  document obligatoire ou public. (15 documents à l'origine ; le 16ᵉ — `courrier_fermeture` — a été
  ajouté le 2026-08-28, voir le créneau **17a**. La ligne vit dans CETTE migration parce que la garde
  compte le catalogue à ce point du manifeste.)

Le nouveau catalogue est **foldé dans `schema_unified.sql`** (bloc « Insert common legal types »,
réécrit et commenté) ⇒ **no-op complet sur une base fraîche**.

**Après application :** rien — aucune fonction/vue/colonne touchée (pas de `NOTIFY pgrst`), aucun MV
concerné (`mv_ref_data_json` ne porte pas `ref_legal_type`, que le frontend lit en direct via
PostgREST). Le cache de session des catalogues côté frontend se purge au rechargement de page.

**Vérification.** `tests/test_legal_document_catalog.sql` (étape 16t-test) : les 12 pièces OTI
présentes sous le bon libellé, les 8 génériques **et** les 2 anciens codes renommés absents, aucune
ligne `object_legal` orpheline, aucun document obligatoire ou public, les 5 codes d'identité intacts,
et — **non-vacuité** — une ligne témoin qui traverse réellement la FK et ressort de
`api.get_object_legal_data` avec son libellé humain et `is_public = false`. Vérifié rouge par
sabotage (renommage de `kbis` ; `attestation_assurance` repassé public).

---

## 16u — `migration_actor_contacts_org_gate.sql` (§208, garde des coordonnées d'acteur)

**Créneau.** Le plan §208 désignait cette étape « 16t ». Ce créneau était **déjà pris** par §209
(`migration_legal_document_catalog.sql`, commité avant) : la migration prend **16u**, premier créneau
`16x` libre. Le nom de fichier, la bannière du manifeste et cette section disent tous 16u.

**Position dans l'ordre d'application — deux contraintes réelles, pas cosmétiques :**

1. **APRÈS `api_views_functions.sql` (5/13).** Le leg `actors` de `api.get_object_resource` y est
   patché ; 16u en dépend.
2. **APRÈS `migration_cards_batch_authorize_definer.sql` (8j).** 16u durcit par `ALTER FUNCTION` le
   `search_path` de `api.current_user_readable_object_ids`, dont **8j installe le corps réel**. Les
   `ALTER` ne portent **pas** d'`IF EXISTS` : un ordre incorrect échoue **bruyamment**, plutôt que de
   sauter le durcissement en silence. C'est voulu.

Dans le manifeste, ces deux étapes sont très en amont — la contrainte est donc déjà satisfaite.

### ⚠ Risque de rejeu n°1 — effets de `api_views_functions.sql` sur une base existante

`api_views_functions.sql` (étape 5) contient une **déclaration anticipée** de
`api.current_user_readable_object_ids` sous forme de **STUB** : `SELECT NULL::text WHERE false`, sans
`SECURITY DEFINER` et sans `search_path`. Le re-déployer sur une base vivante ne se contente donc pas
de **dé-durcir** la feuille : il remplace son corps par une fonction qui rend **l'ensemble VIDE**.

Conséquences, aucune ne produisant d'erreur :

- la garde §208 se ferme (fail-closed — acceptable) ;
- **`api.list_object_markers` se vide aussi** : tous les pins de la carte disparaissent, sans message
  nulle part. C'est un bug d'interface sans trace, pas une panne visible.

Vérifier le corps actuel, le durcissement du chemin de recherche et les résultats de la carte. Toute correction suit la [procédure de mise à jour](#incremental-update-order).

### ⚠ Risque de rejeu n°2 — dépendance des étapes 7 et 8r envers 16u

`api.save_object_relations` (défini en **7** `object_workspace_safe_write_rpcs.sql` et en **8r**
`migration_actor_links_editor.sql`, deux copies synchronisées — c'est bien l'ordre du manifeste :
`\ir object_workspace_safe_write_rpcs.sql` est l'étape 7/13, `\ir migration_actor_links_editor.sql`
l'étape 8r) appelle désormais `api.can_read_actor_contacts`, créée par 16u.

**Et le rejeu ne se plaint de rien** — c'est tout le danger. Mesuré sur PG 17.6,
`check_function_bodies=on` : un corps **plpgsql** qui appelle une fonction absente (ou vise une
relation absente) **se crée sans erreur** — le validateur plpgsql ne contrôle que la SYNTAXE, les
noms étant résolus à l'EXÉCUTION. Énoncé exact — ne PAS le généraliser en « seuls X et Y
échouent », c'est cette généralisation qui a produit l'erreur d'origine : le validateur plpgsql
**ne résout pas** les noms de relations ni de fonctions, mais il échoue bel et bien sur la
**syntaxe** et sur les **types** (signature et `DECLARE`). Un corps `LANGUAGE sql`, lui, est validé
entièrement au `CREATE` (42883 / 42P01). `api.save_object_relations` **est** plpgsql : rejouer
7 ou 8r sur une base où 16u n'est pas passée **RÉUSSIT EN SILENCE**, et le `42883` ne sort qu'à
l'**exécution** — au premier enregistrement de relations par un conseiller, en production, sans
qu'aucun déploiement n'ait rougi.

Pour une [mise à jour](#incremental-update-order), contrôler cette dépendance sur la cible et tester le chemin d'écriture sur une copie isolée.

### Ce que la migration installe

- `api.can_read_actor_contacts(object_id)` — la garde. Membre d'une ORG **publisher**
  (`api.current_user_crm_object_ids`, 8z) ou superutilisateur plateforme lu **directement** dans
  `public.app_user_profile.role` — délibérément **pas** `api.is_platform_superuser()`, dont le premier
  bras est `auth.role() IN ('service_role','admin')` : ce serait exactement la classe d'appelant que
  ce chantier existe pour arrêter. Fail-closed sur `auth.uid() IS NULL`.
- `api.export_actor_capabilities(ids)` — le **préflight**. Façonne l'**offre** de colonnes de la
  modale ; **ce n'est jamais une garde** (l'export réautorise fiche par fiche). Plafonné à 500 ids —
  au-delà, l'appelant découpe. Le front est fail-closed tant qu'il n'a pas répondu.
- `api.export_actor_contacts(…)` — la lecture **journalisée**, authorize-once (§36), finalité /
  format / plafond validés serveur, `authenticated` uniquement.
- `public.actor_contact_export_log` — le journal **immuable** : aucune FK (il survit à la suppression
  de l'objet et à l'effacement RGPD), **aucune valeur de coordonnée** n'y est écrite, `REVOKE ALL`
  sur les rôles clients, et une garde `DO` qui **échoue fort** si le REVOKE n'a pas pris (un re-apply
  par un rôle non propriétaire ne rend qu'un `WARNING`, qu'`ON_ERROR_STOP=1` ne rattrape pas).
  `export_run_id` / `batch_index` / `batch_count` sont des **assertions de l'appelant**, pas des faits :
  seuls `performed_by`, `object_ids` et `performed_at` sont probants.
- Trois voies qui **fuyaient** dans `api.get_object_resource` (classe §49) sont fermées : le leg
  structuré `actors` (PII + canaux), `render.actor_lines` (qui n'avait **aucune** garde de ligne — un
  anonyme recevait des noms de personnes) et `render.contact_lines` (`is_public` non composé). Les
  deux fuites ont été **reproduites avant correctif**.
- `api.get_object_with_deep_data` / `api.get_objects_with_deep_data` sont **intouchées** (invariant R1
  du plan), prouvé par comparaison des **définitions complètes** — un `grep deep_data` sur le diff
  aurait laissé passer une modification mi-corps.

**Après application :** `NOTIFY pgrst` **requis** (trois fonctions exposées neuves). Aucun MV concerné.

### Vérification

`tests/test_actor_contacts_org_gate.sql` (16u-test) — 4 personas pilotées par `request.jwt.claims`
(**`SET ROLE` seul ne suffit pas** : `auth.uid()`/`auth.role()` sont NULL en session psql, tous les
personas s'effondrent sur la même branche fail-closed et le test n'asserte que des ensembles vides).
Équivalence garde ↔ **forme ensembliste de l'export** (pas la paire garde↔préflight, devenue
tautologique) sur 9 couples persona × fiche **existante**, plus un cas épinglant la divergence voulue
sur un id inexistant. Vérifié **rouge** par deux sabotages : **D2** (retrait du `CASE` sur le champ
`contacts` ⇒ les valeurs sentinelles ressortent) et **J1** (usurpation de `app_user_profile` /
`user_org_membership` par une relation TEMP quand `pg_temp` n'est pas en dernier).

`tests/test_actor_link_note_carryover.sql` (16u-test2) — `api.save_object_relations` **reporte**
`actor_object_role.note` depuis l'instantané pris **avant** le DELETE quand l'appelant échoue la
garde, et l'écrit normalement quand il la passe. Sans ce report, la rédaction de `note` en lecture
transformait le save en **destruction silencieuse**. Vérifié rouge sans le report.

> **État du gate CI au 2026-08-08 :** `sql-fresh-apply` est **rouge sur `master`** pour des raisons
> **antérieures et étrangères à §208** — taxonomie §192 vs seeds (×2), plus `object_hotel_positioning`,
> `ref_classification_scheme_applicability` et `opening_period.is_closure` créés par
> `supabase/migrations` mais absents du manifeste. Tant qu'il n'est pas réparé (passe dédiée), ces deux
> gardes ne protègent **rien automatiquement**.

---

## 16x — `migration_org_link_reconcile.sql` (§214, l'écriture ne détruit plus le droit d'écrire)

**Créneau.** Après `E2` dans le manifeste, premier `16x` libre après 16u. Doit passer **APRÈS**
les étapes 7 et 8r (elles installent le corps de `api.save_object_relations` — les ré-appliquer
après 16x **rouvrirait le défaut**), après 8b (`api.user_can_write_object_canonical`), après 8o
(la famille d'écriture par commande de `object_org_link`) et après 16u (la branche `actors`
appelle `api.can_read_actor_contacts`).

### Le défaut

**Les deux branches `org_links` et `actors`** faisaient `DELETE FROM … WHERE object_id = …` puis
ré-inséraient tout. Le défaut **vif** était sur `org_links` ; le jumeau `actors` est décrit plus bas.
Or pour un **éditeur** — ni superuser, ni propriétaire — le droit d'écrire **EST** ce lien :

```
api.user_can_write_canonical = user_has_permission('edit_canonical_when_publisher')
                               AND EXISTS(object_org_link publisher → api.current_user_org_id())
```

Après le DELETE, cet `EXISTS` est faux **dès l'instruction suivante**. Le `WITH CHECK` de
`canonical_ins_object_org_link` refuse donc la ré-insertion :

```
42501  new row violates row-level security policy for table "object_org_link"
```

Toute la transaction est annulée. **La fonction détruisait le droit qui l'autorise.**

Le symptôme utilisateur était « je ne peux pas rattacher un prestataire » : §15 (relations),
§17 (rattachements ORG) et §19 (prestataires) sont **un seul module front**, `relationships`, donc
un seul appel RPC — qui porte `org_links` dès que le chargeur a pu les lire (le cas nominal).
Le front mappait le 42501 sur « Cette action n'est pas autorisée avec vos droits actuels »
(`mapMutationError`), affiché sous le libellé du module, « Liens vers fiches ».

**Un administrateur ne le voyait jamais** : il passe par `api.is_object_owner` →
`api.is_platform_superuser()`, qui ne lit pas `object_org_link`.

### Le correctif

Réconcile non destructif, dans cet ordre — chacune des 4 étapes a une raison :

1. résoudre le payload **sans écrire** (une référence invalide ne doit rien avoir touché) ;
2. **retirer le drapeau principal devenu obsolète AVANT d'en poser un nouveau** — sinon l'unique
   partiel `uq_object_primary_org` (un seul principal par fiche) refuserait l'état transitoire :
   ce serait une régression **introduite par le correctif**, que le delete-all n'avait pas ;
3. `INSERT … ON CONFLICT DO UPDATE` du jeu cible — la ligne qui autorise l'appel n'est jamais
   supprimée ;
4. supprimer **en dernier** ce que le payload n'a pas repris (un retrait délibéré reste possible).

La fonction reste **`SECURITY INVOKER`** : modèle de sécurité inchangé, la RLS gate toujours chaque
ligne écrite, l'autorisation d'entrée reste `internal.workspace_assert_can_write_object`. **Aucune
policy n'est touchée.** Les branches `object_relations`, `incoming_relations` et `actors` (dont le
report §208/T13b de `actor_object_role.note`) sont reprises **à l'identique** du corps vif
(`prosrc` md5 `ada466d11941fa7017558a9f63d8513b`, diff §213 effectué avant toute écriture).

**Effet de bord souhaitable :** une ligne inchangée n'est plus supprimée puis recréée — elle garde
son `created_at`, et `audit.log_row_changes` cesse d'enregistrer un DELETE + un INSERT à chaque
enregistrement du module.

**Après application :** `NOTIFY pgrst` (émis dans la transaction). Aucun MV concerné, aucune DDL.

### ⚠ Caveat de rejeu — 16x est le DERNIER mot sur ce corps

`object_workspace_safe_write_rpcs.sql` (7) et `migration_actor_links_editor.sql` (8r) portent tous
deux une copie du corps. Elle est **repliée** (les trois sont désormais byte-identiques ; les
copies 7 et 8r avaient divergé sur un bloc de commentaires, corrigé au passage). Lors d'une [mise à jour](#incremental-update-order), préserver la réconciliation différentielle du corps courant et tester que les liens inchangés conservent leurs droits.

### Le jumeau `actors`, refermé dans la même passe

La branche `actors` avait **exactement la même forme**, et `actor_object_role` porte lui aussi un
droit d'écriture : `api.is_object_owner` est vrai pour qui détient sur la fiche un lien acteur
**primaire** dont l'e-mail est le sien (`api.user_actor_ids` fait le pont par `actor_channel`).
Un appelant dont ce serait l'**unique** titre subissait le même 42501, dans l'autre table.

Mesuré sur la base vive le 2026-08-26 : **0 utilisateur** dans ce cas — c'était donc un piège de
maintenance, pas une fuite vive. Il est fermé ici sur demande PO pour que la **classe entière**
disparaisse, pas parce qu'il blessait quelqu'un. Preuve qu'il était réel : le bloc H du test,
joué seul contre le corps `delete-all`, échoue en
`42501 … for table "actor_object_role"`.

**Le report de note §208/T13b y est préservé — et simplifié.** Il n'existait que pour compenser le
`DELETE` : un appelant qui échoue `api.can_read_actor_contacts` charge `note: null` (rédaction T13)
et l'aurait donc effacée en enregistrant ; l'ancien corps prenait un instantané **avant** le DELETE
pour la réinjecter. Sans DELETE, « reporter » se réduit à **ne pas écrire la colonne** : la ligne
conservée garde sa note en base. Même garantie, un mécanisme de moins — l'instantané
`v_actor_notes_before` a disparu. La sonde reste évaluée **une** fois avec son `COALESCE(…, FALSE)`
(§204), forme assertée par `tests/test_actor_link_note_carryover.sql` (16u-test2), **rejoué vert**
contre le nouveau corps.

### Limite assumée, préexistante et non aggravée

Un appelant qui retire **délibérément** le lien portant son propre droit (son ORG publisher, ou son
propre drapeau primaire) se verrouille : l'appel échoue en 42501 à l'étape 2 ou 4. C'est honnête et
bruyant, et c'est le « last-publisher self-lock-out » déjà inscrit au registre des différés.

### Vérification

`tests/test_org_link_reconcile_editor.sql` (16x-test) — persona éditeur **réel** (`request.jwt.claims`
**et** `SET LOCAL ROLE authenticated` : `SET ROLE` seul rend `auth.uid()` NULL et le test devient
vacant ; `set_config` seul laisse le harnais en BYPASSRLS, or c'est précisément la RLS qui est
l'objet du test). Le témoin ne porte **que** `edit_canonical_when_publisher` — ni rôle plateforme,
ni rang admin, ni lien acteur primaire, chacun lui donnant le droit par un **autre** chemin.

B l'éditeur enregistre et le lien publisher **survit** · B2 deux enregistrements de suite (le droit
n'est pas consommé) · C le superuser écrit **toujours** (la garde se mesure des deux côtés, §213) ·
D un authentifié sans membership reste refusé en 42501 (le correctif n'ouvre rien) · E un lien omis
du payload est bien supprimé (pas de sur-correction) · F la bascule du principal ne heurte pas
`uq_object_primary_org` · G un doublon dans le payload lève toujours 23505, jamais absorbé en
silence (§212).

Un **second témoin** couvre le jumeau : propriétaire **par lien acteur** (claim `email` →
`api.user_actor_ids`), sans membership ni permission — H il enregistre ses prestataires et le lien
qui porte son droit **survit**. I le report de note §208/T13b survit au réconcile.

Vérifié **rouge** contre le corps delete-all, **sur les deux tables** : `42501 … for table
"object_org_link"` (bloc B) et `42501 … for table "actor_object_role"` (bloc H, rejoué seul).
**Vert** avec 16x appliquée. Rejoués verts contre le nouveau corps :
`test_actor_link_note_carryover.sql`, `test_actor_links_editor.sql`,
`test_actor_contacts_org_gate.sql`. Toutes ces exécutions en transaction annulée contre la base
vive, le 2026-08-26.

> **État du gate CI :** `sql-fresh-apply` reste **rouge sur `master`** pour des raisons antérieures
> et étrangères à §214 (cf. l'encadré de 16u). Cette garde a donc été rejouée **à la main** contre le
> déployé ; elle ne protège rien automatiquement tant que le manifeste n'est pas réparé.
---

## 16y — `migration_ref_catalog_admin.sql` (§211, administration générée des catalogues de référence)

Livre en un seul fichier une interface d'administration générée pour tous les catalogues `ref_*` du
projet, plutôt qu'un écran dédié par catalogue (103 catalogues à date). Deux sources, une liste :

- **`internal.v_ref_catalog`** — la DÉCOUVERTE, zéro configuration. Un CTE `UNION ALL` réunit les
  **32 tables** `public.ref_*` qui ne sont pas des partitions (le test `pg_inherits`, pas le nom,
  écarte les 55 partitions `ref_code_<domaine>` tout en gardant `ref_code_domain_registry` et
  `ref_code_taxonomy_closure`, qui portent le même préfixe sans en être) et les **71 domaines**
  distincts de `ref_code`. Pour un domaine, qui n'est pas une relation (`reloid` NULL), la vue
  **synthétise** sa forme éditable (5 colonnes : `code`, `name`, `name_i18n`, `position`,
  `is_active`) et sa clé primaire (`ref_code.id`) — sans cette synthèse, `primary_key_columns` vaut
  `[]` et `is_identifiable` vaut `false` pour les 71 domaines, qui se verrouilleraient **en silence**.
  La cible d'une FK sortante est normalisée en `catalog_key` (`ref_code:<domaine>`, jamais le nom de
  partition), et les FK entrantes d'un domaine sont résolues via l'OID de sa partition — sans quoi
  elles restent vides pour les 71 domaines quelles que soient leurs FK réelles.
- **`public.ref_catalog_registry`** — l'ÉDITORIAL : nom lisible, famille de rangement, et
  verrouillage **métier** motivé (`readonly_reason` obligatoire par contrainte `CHECK`). Ne seede
  QUE les verrouillages métier (ex. `ref_permission`, lu en dur par le contrôle d'accès) ; une table
  absente du registre reste visible et éditable, rangée en « À classer ».

**Verrouillages DÉRIVÉS vs SEEDÉS.** `internal.ref_catalog_access` calcule l'accès effectif en deux
temps : d'abord les verrouillages **structurels**, dérivés à chaque appel — relation sans clé
primaire (`ref_interop_crosswalk`), domaine non éditable selon `api.ref_code_domain_is_editable`
(les 19 domaines `taxonomy_*`) — puis, seulement si aucun des deux ne s'applique, le verrouillage
**seedé** du registre. Les verrouillages structurels ne sont délibérément PAS dans le registre : les
y dupliquer ferait croire que le seed est la garde, et un oubli de seed futur deviendrait une
ouverture. `api.list_ref_catalogs` (maître) et `api.get_ref_catalog` (détail) consomment le même
helper dérivé — sans quoi une table sans clé primaire s'afficherait éditable dans la liste puis se
verrouillerait à l'ouverture.

**Invariant de sécurité.** La liste blanche des 3 RPC d'écriture (`api.rpc_upsert_ref_row`,
`api.rpc_delete_ref_row`, `api.rpc_reorder_ref_rows`, tous en SQL dynamique) est **la vue
`internal.v_ref_catalog`, jamais le registre** `ref_catalog_registry`. Un registre vide laisse le
système fonctionnel, seulement dégradé (tout rangé en « À classer », rien de nouveau verrouillé) ;
un registre **corrompu** ne peut donc pas ouvrir une écriture hors `public.ref_*`. Inverser les deux
— faire du registre la liste blanche — transformerait une simple erreur de seed en élargissement de
privilège. Chaque RPC revalide en outre le payload colonne par colonne contre `v.columns` (une
colonne absente de la vue lève `UNKNOWN_COLUMN`) et refuse toute cible hors catalogue découvert
(`UNKNOWN_CATALOG`) — vérifié par sabotage contre `object` et `auth.users` dans le test.

Les 3 RPC d'écriture délèguent, pour l'espèce `ref_code_domain`, aux RPC existantes de
`migration_ref_code_admin_rpcs.sql` (`api.rpc_upsert_ref_code`, `api.rpc_set_ref_code_active`,
`api.rpc_delete_ref_code`, `api.rpc_reorder_ref_code`) plutôt que de réécrire l'écriture des 71
domaines — c'est aussi pourquoi cette migration ne peut s'appliquer qu'après elle.

**Non foldé.** Comme les autres migrations récentes de cette famille, `migration_ref_catalog_admin.sql`
n'est **pas** repliée dans `schema_unified.sql` : elle dépend de `api.is_platform_superuser`, définie
dans `rls_policies.sql`, qui s'applique après le schéma de base dans l'ordre du manifeste.

**Après application :** `NOTIFY pgrst, 'reload schema';` est **requis** — cinq fonctions du schéma
`api` sont neuves (`api.list_ref_catalogs`, `api.get_ref_catalog`, `api.rpc_upsert_ref_row`,
`api.rpc_delete_ref_row`, `api.rpc_reorder_ref_rows`), toutes `REVOKE ALL FROM PUBLIC` puis `GRANT
EXECUTE TO authenticated, service_role` (pas `anon`). Le flag advisor
`0028/0029_*_security_definer_function_executable` sur ces 5 RPC est **attendu** : c'est la classe
des fonctions `SECURITY DEFINER` publiquement exécutables qui s'auto-autorisent (chacune vérifie
`api.is_platform_superuser()` en première ligne et lève `FORBIDDEN` sinon), au même titre que les
RPC authorize-once déjà documentées (§36). Aucun MV concerné.

**Vérification.** `tests/test_ref_catalog_admin.sql` (étape 16y-test) prouve, sur les tâches 1 à 4 :
le compte EXACT des catalogues découverts (32 tables + 71 domaines, calculé — pas un seuil `>=` qui
masquerait une disparition) ; qu'un domaine `ref_code` est identifiable et décrit avec sa forme
synthétisée à 5 colonnes ; les formes de clé primaire réelles (simple, naturelle non-uuid comme
`ref_commune.insee_code`, composite, absente) ; la normalisation de cible de FK en `catalog_key` ; la
non-divergence entre le maître et le détail sur `access`, catalogue par catalogue ; un balayage
EXHAUSTIF de `api.get_ref_catalog` sur les 103 catalogues (aucun ne doit lever d'erreur) ; un
compteur d'usage qui FUSIONNE deux FK entrantes distinctes vers `ref_language` (`object_language` et
`object_review`) plutôt que d'être une simple somme sur une seule table ; le cycle complet
créer/éditer/refuser-de-changer-le-code/supprimer sur les trois formes de clé (uuid simple,
naturelle, composite) ; la délégation `ref_code` avec arguments NOMMÉS (un appel positionnel
inverserait silencieusement code et libellé) et l'activation/le réordonnancement toujours câblés
après absorption de l'éditeur historique ; le réordonnancement d'une table sous index unique partiel
(écriture en deux phases, `ref_language`) et le refus des listes incomplètes, dupliquées, `NULL` ou
porteuses d'une clé inconnue ; et l'**assertion de sécurité** — une écriture ou une suppression
visant `object` ou `auth.users` lève `UNKNOWN_CATALOG`, jamais un succès silencieux.


---

## 16z — `migration_crm_task_multi_assignee_notifications.sql` (CRM kanban : créateur, assignation multiple, notifications)

**Créneau.** Après `16y`, premier libre : `16z`. (La première rédaction visait `16w` ; `master` a pris `16v`/`16w`/`16y` et déplacé §214 en `16x` pendant que cette branche vivait de son côté — le créneau se re-choisit à la fusion, jamais à l'écriture.) Doit passer **APRÈS 8z**
(`migration_crm_module.sql`, qui installe `crm_task`, `api.user_can_assign_crm`,
`api.user_can_write_crm`, `api.save_crm_task`, `api.list_crm_tasks`,
`api.list_object_crm`). **NON foldé** dans `schema_unified.sql` : les corps référencent des
fonctions de 8z, folder casserait la passe fresh-apply en 42883.

Brief d'origine : `docs/superpowers/plans/2026-08-28-crm-kanban-task-improvements.md`.

### Ce que la passe installe

| Objet | Contrat |
| --- | --- |
| `crm_task.created_by` | Provenance **immuable** : posée à l'INSERT (`auth.uid()`), jamais réécrite par un payload d'UPDATE même s'il porte la clé. |
| `crm_task_assignee(task_id, user_id, assigned_by, assigned_at)` | Source de vérité de « qui doit faire la tâche ». PK `(task_id,user_id)`, index `(user_id, task_id)` pour « mes tâches ». |
| `crm_task.owner` | **Conservé** — valeur de compatibilité de déploiement = plus petit uuid de l'ensemble. Sa suppression est une migration de **contraction ultérieure**, jamais celle-ci. |
| `app_notification` | Générique (`kind`, CHECK fail-closed), `recipient_id` = **frontière de sécurité**. Index `(recipient_id, read_at, created_at DESC)` + `(task_id)`. |
| `api.save_crm_task` | Contrat `assignee_ids` (tableau JSON d'uuid) ; réconcile non destructif ; notification des seuls entrants. |
| `api.list_crm_tasks`, `api.list_object_crm` | **Même** contrat de tâche : `assignees[]` (jamais `null`), `created_by_id`, `created_by_name`. |
| `api.list_my_notifications`, `mark_notification_read`, `mark_all_notifications_read` | Boîte de réception. Destinataire **toujours** `auth.uid()`, jamais un paramètre. `list` rend `{items, unread_count}` — **pas de RPC de comptage séparé** (voir décision 5). |

### Six décisions qui ne sont pas des détails

**0. `assigned_at` n'est JAMAIS backfillé** (corrigé deux fois en revue). Trois rédactions :
1. `assigned_at = crm_task.created_at`, « le seul instant observé » — faux : `crm_task.owner`
   est **modifiable**, donc sur une tâche réassignée `created_at` est la naissance de la
   TÂCHE. C'était exactement le défaut que la décision 1 refuse, commis deux paragraphes plus
   bas dans le même fichier.
2. `created_at` seulement si `updated_at = created_at` (« jamais modifiée ») — faux aussi :
   `update_updated_at_column()` et `api.save_crm_task` posent `NOW()`, le timestamp de
   **transaction**, constant. Une création suivie d'une réassignation **dans la même
   transaction** laisse l'égalité intacte. Reproduit sur live (transaction annulée) : témoin
   réassigné de A à B, `updated_at = created_at` toujours vrai.
3. Retenu : **NULL pour toute ligne reprise**, `assigned_at` NULLABLE pour pouvoir le dire.
   Il n'existe pas de test bon marché qui sépare « jamais réassignée » de « réassignée dans
   sa transaction de création » ; on cesse donc de dériver. `audit.audit_log` garde la
   réponse pour qui en aurait besoin — aucun consommateur ne lit `assigned_at`.

La règle vit dans `internal.crm_backfill_assignees_from_owner()`, **fonction nommée et non
INSERT en ligne**, parce que c'est la seule forme que la garde puisse éprouver : un test qui
recopie l'INSERT vérifie sa propre copie, et 5 sabotages du backfill passaient au vert.
Le test fabrique ses témoins puis appelle cette fonction.

**1. `created_by` n'est PAS backfillé** (écart assumé au brief §4.1, qui proposait
`created_by = owner` en « approximation best-effort »). L'historique du créateur n'existe
pas ; une approximation écrite dans une colonne de **provenance** devient indiscernable d'un
fait au premier lecteur suivant, et rien ne permet ensuite de l'en distinguer. Les 4 tâches
antérieures (mesuré sur live le 2026-08-28) restent `NULL` et l'UI affiche « Créateur
inconnu » — une information vraie. Symétriquement `crm_task_assignee.assigned_by` est NULL
sur les lignes backfillées — **et `assigned_at` aussi** : voir la décision 0 ci-dessus, qui
est la seule version à jour de cette règle.

**2. Le réconcile est non destructif** — ordre imposé : résoudre → **calculer le diff** →
`INSERT … ON CONFLICT DO NOTHING` → `DELETE` du reliquat **en dernier**. Un
delete-all + re-insert (a) réécrit `assigned_at`/`assigned_by` des assignés **inchangés** à
chaque édition de titre, et (b) fait redevenir « nouveau » tout le monde, donc **re-notifie
l'équipe entière à chaque enregistrement**. Le motif §214 stricto sensu (« ne jamais
détruire la ligne qui porte le droit d'écrire ») ne s'applique pas ici —
`api.user_can_write_crm` probe l'**objet**, pas l'assignation — mais l'ordre reste le même
parce qu'il est le bon par ailleurs. Un verrou `FOR UPDATE` sur la ligne tâche sérialise
deux réconciles concurrents.

**3. `IS DISTINCT FROM`, jamais `<>`, pour exclure l'auteur.** `auth.uid()` est **NULL hors
contexte HTTP** (psql, pooler, service_role) : `u <> auth.uid()` vaut alors NULL pour toutes
les lignes et le `WHERE` n'en garde **aucune** — personne ne serait notifié, sans erreur.
Même famille que le piège à trois valeurs de `api.current_user_can_edit_objects()` (§204).

**4. Pas de RPC de comptage séparé** (corrigé en revue). Un `count_my_unread_notifications`
interrogé toutes les 30 s semblait l'option économe ; il ouvrait un trou silencieux : une
**cardinalité ne dit pas de quoi la boîte est faite**. Lire une ancienne notification pendant
qu'une neuve arrive laisse le compte identique, et l'arrivée n'était jamais annoncée. Le front
observe donc la liste (`{items, unread_count}`), et `unread_count` — calculé sur TOUTES les
non-lues, indépendamment de `p_limit` — garde la pastille exacte. La garde 16z-test assère
désormais que ce RPC **n'existe pas** : le ré-introduire ré-ouvrirait le trou.

**5. `app_notification.payload` ne contient AUCUN nom de personne.** Tout libellé
(destinataire, créateur, titre de tâche) est **joint à la lecture** depuis `app_user_profile`
/ `crm_task`. C'est ce qui met ces libellés dans la portée de
`api.rpc_gdpr_erase_subject` (branche `'user'`, qui anonymise `app_user_profile`) **sans
qu'aucune purge de `payload` soit nécessaire**. Y recopier un `display_name` créerait une
copie de PII hors de portée de l'effacement.

### Consommateurs non cités par le brief, vérifiés sur live avant écriture

- **`api.create_crm_artifacts_from_incident`** (TRIGGER sur `incident_report`) insère dans
  `crm_task` **en direct**, sans passer par `api.save_crm_task` : les tâches d'incident
  naissent sans assigné et sans créateur. Le contrat tient (`assignees: []`, jamais `null`) ;
  conséquence produit **assumée** : elles ne remontent pas dans le filtre « mes tâches » et
  se voient via « Toutes les personnes ». Ne pas leur inventer d'assigné.
- **`api.rpc_gdpr_erase_subject`** — voir décision 4 ci-dessus. Les deux tables neuves
  référencent `auth.users` en `ON DELETE CASCADE` : une suppression de compte les nettoie.

### Accès

RLS activée sur les deux tables neuves + famille **par commande** `admin_{read,ins,upd,del}_*`
réservée `service_role`/`admin` (forme enveloppée `(SELECT auth.role())`, §39), **et**
`REVOKE ALL … FROM PUBLIC, anon, authenticated` : la lecture PostgREST directe est fermée par
le grant lui-même, avant même la RLS. Les 3 RPCs de notification portent
`REVOKE … FROM PUBLIC, anon` + `GRANT … TO authenticated, service_role`.
`api.notify_task_assignees` n'est accordée qu'à `service_role` (fonction d'écriture interne,
jamais appelable depuis le navigateur). **Pas de Realtime** sur `app_notification` : la
première version fonctionne par polling RPC, ce qui évite d'exposer la table à une
publication Realtime.

### Garde

`tests/test_crm_task_multi_assignee.sql` (16z-test). **L'ordre du bloc B est critique** : B0
vérifie la complétude du corpus AVANT que le test n'appelle lui-même la fonction de reprise —
cet appel réparerait tout et masquerait une migration qui aurait oublié la sienne (constaté).
B0 et B1 vérifient l'IDENTITÉ de l'assigné (`a.user_id = ct.owner`), pas seulement l'existence
d'une ligne : une reprise qui assignerait tout le monde à un autre utilisateur valide passait
sinon au vert. Avec `count(*) = 2` sur les témoins, cela ferme aussi les lignes surnuméraires.
B5 compare la LIGNE ENTIÈRE (`to_jsonb`) et non une colonne : une rédaction antérieure ne
regardait que `assigned_at`, si bien qu'un `DO UPDATE SET assigned_by = NULL` passait au vert.
Le backfill est ensuite éprouvé sur des
**témoins fabriqués** (une tâche jamais modifiée, une tâche modifiée) passés à
`internal.crm_backfill_assignees_from_owner()` — jamais par déduction sur le corpus. La
rédaction précédente déduisait « ligne backfillée » de `created_by IS NULL` : faux à
retardement, car le trigger `incident_report` crée des tâches sans créateur **après** 16z, et
la garde aurait rougi dès qu'une d'elles serait assignée normalement (bloc B6, qui encode
maintenant ce cas). Personas **réels** par
`request.jwt.claims` (jamais `SET ROLE` seul : sans JWT `auth.uid()` est NULL et toutes les
assertions deviendraient vides). Blocs A→H, dont : ordre des assignés prouvé **par le nom**
au moyen d'un témoin dont l'ordre alphabétique **contredit** l'ordre des uuid ; invariant de
backfill non vacant (le corpus contient des tâches avec `owner`) ; sentinelle de provenance
(`assigned_at` écrit à `2001-01-01`) — comparer à `now()` ne distinguerait rien, `now()`
étant figé sur toute la transaction.

**Vérifié ROUGE par 15 sabotages** (migration + test rejoués en transaction annulée contre la
base vive, 2026-08-28) :

| Sabotage | Assertion qui tombe |
| --- | --- |
| réconcile destructif (`DELETE` tout puis `INSERT`) | E3 `assigned_at` d'un assigné inchangé |
| notifier `v_requested` au lieu de `v_new_assignees` | E3/E4 aucune notification supplémentaire |
| `ORDER BY a.user_id` au lieu du nom | C2 tri par nom affiché |
| `created_by` modifiable par l'UPDATE | G immuabilité |
| `WHERE TRUE` au lieu de `IS DISTINCT FROM p_actor` | E1 pas d'auto-notification |
| `assigned_at = created_at` inconditionnel (rédaction 1) | B2 date sur une ligne backfillée |
| `created_at` si `updated_at = created_at` (rédaction 2) | B2 idem — l'égalité ne prouve rien |
| `assigned_by = ct.owner` (auteur inventé) | B1 assigned_by sur une ligne backfillée |
| colonne `assigned_at` omise ⇒ DEFAULT `now()` | B2 date posée par omission |
| backfill en `DO UPDATE` (il réécrit) | B5 un second passage ne doit rien réécrire |
| `api.count_my_unread_notifications` ré-introduite | A ce RPC ne doit pas exister |
| l'appel de la reprise retiré de la MIGRATION | B0 corpus incomplet avant l'appel du test |
| backfill en `DO UPDATE SET assigned_by = NULL` | B5 ligne entière comparée, pas une colonne |
| reprise vers un AUTRE utilisateur valide | B0 la ligne doit exister pour `ct.owner` |
| ligne surnuméraire en plus du bon owner | B1 `count(*) = 2` + `user_id = ct.owner` |

### Application

```
node .tmp_pgapply/run_sql_file.cjs "Base de donnée DLL et API/migration_crm_task_multi_assignee_notifications.sql"
```

puis `NOTIFY pgrst, 'reload schema';` (4 fonctions `api.*` neuves) — le fichier le fait déjà
après son `COMMIT`.

### ✅ APPLIQUÉE EN PRODUCTION le 2026-08-28

Appliquée via `run_sql_file.cjs` (le fichier EXACT du dépôt, sha `8e9e94b`), puis
**ré-appliquée intégralement** pour prouver l'idempotence sur la base vive : aucun
changement au second passage. Vérifications :

| Contrôle | Résultat |
| --- | --- |
| Reprise depuis `owner` | 4 lignes pour 4 tâches ; `user_id = ct.owner` sur les 4 ; 0 `assigned_by`, 0 `assigned_at` (aucune provenance inventée) |
| `crm_task` | 4 tâches intactes ; `max(updated_at)` **inchangé** (aucun trigger déclenché ⇒ aucun faux signal de reprise pour les partenaires) |
| `created_by` | 0 ligne backfillée — conforme à §A |
| Structures | 2 tables, 3 index, 8 policies par commande, RLS ON, **0 grant** anon/authenticated |
| Contrat de lecture | `owner_id`/`owner_name` TOUJOURS émis (le front déployé est l'ANCIEN) **et** `assignees[]` + `created_by_*` présents |
| Garde 16z | rejouée **verte** contre le déployé, en transaction annulée ; harnais prouvé non vacant par un `ASSERT FALSE` témoin |
| PostgREST (HTTP réel, clé anon) | `list_my_notifications`, `mark_all_notifications_read` ⇒ **401 `42501`** (exposées mais anon refusé) ; `count_my_unread_notifications` ⇒ **404 `PGRST202`** (retirée de la surface d'API) |

**Advisors après application** — 0 ERROR.
- Sécurité : 6 `authenticated_security_definer_function_executable` sur les RPC 16z —
  **attendus** (classe §36, DEFINER auto-autorisants). Un 7e lint,
  `function_search_path_mutable` sur `api.crm_user_label`, était **introduit par cette
  passe** : corrigé immédiatement (`SET search_path TO 'pg_catalog'`, le corps n'utilise que
  des primitives `pg_catalog`) et la migration ré-appliquée.
- Performance : 2 `unindexed_foreign_keys` INFO sur `crm_task_assignee.assigned_by` et
  `app_notification.created_by`. **Volontairement non indexées** : ce sont des colonnes de
  provenance, aucun chemin de lecture ne filtre dessus (même arbitrage que 16g pour les
  petites tables). À revoir si un écran d'imputabilité les interroge un jour.

## 19b — `supabase/migrations/20260905204133_audit_price_age_bounds.sql` (DB-02, bornes d'âge `object_price`)

`chk_age_ranges_valid` est une seule `CHECK` en `AND` de quatre comparaisons ; quand un
`age_min_*` est `NULL`, `age_max_* >= NULL` vaut `NULL`, et `NULL` **passe** une `CHECK`. Un
`age_max_enfant`/`age_max_junior` négatif traverse donc dès que le min correspondant n'est pas
renseigné. Ajoute `chk_age_max_nonneg`, une contrainte nommée indépendante qui exige
`age_max_enfant >= 0` et `age_max_junior >= 0` chacun pour son propre compte, posée `NOT VALID`
(les nouvelles écritures sont bloquées immédiatement) puis `VALIDATE`e dans la même migration si
aucune ligne existante ne la viole. Ne touche pas `chk_age_ranges_valid` (ordre min/max toujours
gardé).

### Rejeu / upgrade sur base LIVE — si des lignes existantes violent la contrainte

La migration ne répare et ne supprime jamais de ligne : si `chk_age_max_nonneg` reste `NOT
VALID` après application, elle a émis un `NOTICE` avec le nombre de lignes en violation (aucun
identifiant, aucune PII) et s'arrête là. Procédure opérateur :

1. Repérer les lignes concernées :
   ```sql
   SELECT id, object_id, age_min_enfant, age_max_enfant, age_min_junior, age_max_junior
   FROM object_price
   WHERE (age_max_enfant IS NOT NULL AND age_max_enfant < 0)
      OR (age_max_junior IS NOT NULL AND age_max_junior < 0);
   ```
2. Corriger chaque ligne au cas par cas (donnée métier, pas une déduction automatique).
3. Une fois le corpus propre, valider la contrainte :
   ```sql
   ALTER TABLE object_price VALIDATE CONSTRAINT chk_age_max_nonneg;
   ```
4. Vérifier : `SELECT convalidated FROM pg_constraint WHERE conrelid = 'object_price'::regclass AND conname = 'chk_age_max_nonneg';` doit renvoyer `true`.

Tant que la contrainte reste `NOT VALID`, elle bloque déjà toute **nouvelle** ligne négative —
seul le passé reste à traiter.

**Reste à faire : déployer le frontend** (la branche n'est pas poussée). Jusque-là PROD
tourne l'ANCIEN front sur le NOUVEAU backend — configuration prévue et vérifiée ci-dessus.
Ensuite seulement : régénérer `dbdoc/` + `db-graph-out/` et `graphify update .`. **Ordre de déploiement : base d'abord, front ensuite** — les nouvelles
clés de lecture sont additives et `owner_id`/`owner_name` survivent, donc le front déployé
pendant la fenêtre continue de fonctionner.

> **État du gate CI :** `sql-fresh-apply` reste **rouge sur `master`** pour des raisons
> antérieures et étrangères à 16z (cf. l'encadré de 16u). Cette garde a donc été jouée **à la
> main** contre le déployé (migration + test dans une transaction annulée) ; elle ne protège
> rien automatiquement tant que le manifeste n'est pas réparé.

---

## 17i — Permissions par rôle métier, réglées par ORG (§227)

`Base de donnée DLL et API/migration_role_permission_matrix.sql`
Rollback : `Base de donnée DLL et API/rollback/rollback_role_permission_matrix.sql`

**Manifeste : étape `17i`**, après **17d** `migration_team_roster_provenance.sql` — dernier
autre définisseur d'`api.rpc_list_org_members`, que cette migration recrée. Déclarée dans
`ci_fresh_apply.sql` le **2026-09-04** seulement ; jusque-là appliquée en PROD mais absente du
manifeste, donc **jamais** exercée par la garde CI (cf. l'encadré de la liste ordonnée).

**Intégration CI du 2026-09-04 :** le premier run (`33837270977`) applique les trois
migrations mais échoue sur `test_unblock_team_legal_access.sql` : ses témoins `editor`
héritent désormais des droits canoniques, documentaires et juridiques. La correction
de fixture issue du chantier portail conserve toutes les assertions : `viewer` avec
exception juridique individuelle, `contributor` sans droit juridique, et `editor`
dans une autre ORG pour vérifier la frontière de périmètre. Aucune règle de production
n'est modifiée par cette correction.

### Pourquoi

Le rôle métier n'était qu'une **étiquette** (SP-2 §24 : « aucun droit implicite »). Le
2026-08-31 à 11:54, douze appels à `rpc_grant_org_permission` — depuis les cases
« Permissions par défaut de l'organisation », logées dans le tiroir d'un MEMBRE nommé — ont
accordé les 12 permissions du catalogue à l'ORG entière. `api.user_has_permission` acceptant
le chemin ORG, les **trois Lecteurs** de l'ORG ont gagné écriture CRM, publication, horaires,
tarifs, galerie et conformité juridique. Le compteur de /team affichait « 12 permissions »
pour tout le monde : il ne mentait pas, il constatait.

La couche fautive est une couche d'octroi **aveugle au rôle**. Elle est retirée.

### Ce que la migration fait

| | |
| --- | --- |
| **+** | `org_role_permission` (ORG × rôle × permission), RLS lecture par membre de l'ORG, écriture par RPC seulement |
| **+** | Chemin « rôle » dans `api.user_has_permission` (corrélé sur `ubr.role_id`) |
| **+** | `api.rpc_set_role_permission` / `api.rpc_list_role_permissions` (rang ≥ 30) |
| **+** | Trigger `trg_seed_org_role_permission` — une ORG créée plus tard naît avec sa matrice |
| **~** | `api.rpc_list_org_members` : `inherited_permission_codes` → `role_permission_codes` |
| **−** | Chemin `org_permission` dans `user_has_permission` |
| **−** | `api.rpc_grant_org_permission`, `api.rpc_revoke_org_permission` |

`org_permission` (la TABLE) est conservée pour la traçabilité de l'incident.

### Garde pré-vol — bloquante

La migration **refuse de s'appliquer** si `org_permission` porte encore une ligne active :

```sql
SELECT count(*) FROM org_permission WHERE is_active;   -- doit valoir 0
```

Sinon, chaque ligne doit d'abord être reportée dans `org_role_permission` ou en
`user_permission`, faute de quoi des membres perdent l'accès sans préavis.

### ✅ APPLIQUÉE EN PRODUCTION le 2026-08-31

Précédée d'une remédiation de données : les 12 `org_permission` de `ORGRUN000000000B` ont été
désactivées, et deux droits ré-accordés en individuel (`a.mir` → `manage_team_messages`,
`d.philippe` → `write_crm_notes`) parce qu'ils n'étaient tenus que par l'héritage.

| Contrôle | Résultat |
| --- | --- |
| Dry-run transactionnel avant application | syntaxe OK, garde pré-vol passante, seed 7 (contributor) / 12 (editor) par ORG |
| Seed après application | 38 lignes actives, 2 ORG × (7 + 12) |
| **Sabotage** de la garde de rôle | Lecteur avant = `false` → droit accordé au rôle `viewer` = `true` → retiré = `false` ; Éditeur par son rôle seul = `true`. Joué en transaction **annulée**, 0 trace |
| Trigger nouvelle ORG | ORG factice insérée en transaction annulée ⇒ contributor 7, editor 12, viewer 0 |
| Consommateurs | les 13 fonctions dépendantes intactes (elles héritent), 0 policy RLS à retoucher |
| Accès effectifs avant/après | inchangés pour 9 membres sur 10 ; `s.gaze` passe 11 → 12 (gagne `write_crm_notes` par son rôle — arbitrage §214, il l'avait déjà via son rang `org_admin`) |

Le va-et-vient du sabotage est la seule preuve qui vaille : une jointure de rôle morte
rendrait `false` en permanence et un test « le Lecteur ne peut pas écrire » passerait quand même.

### Trou connu, NON fermé par cette migration

Cinq fonctions court-circuitent les permissions pour quiconque porte **un** rôle admin, quel
qu'il soit — le test est `api.current_user_admin_rank() IS NOT NULL`, pas un seuil :

```
api.user_can_write_crm · api.user_can_write_crm_actor · api.current_user_can_write_crm_notes
api.save_crm_actor · api.user_can_write_list
```

Constaté en production : `xyz.makimura@gmail.com` est **Lecteur à 0 permission** mais garde
`team_lead` (rang 10) — il peut donc écrire du CRM. Décision en attente : un rôle
d'administration doit-il conférer l'écriture CRM indépendamment du rôle métier ?

> **Décidé le 2026-08-31, et FERMÉ** : arbitrage PO « non, un lecteur ne doit jamais écrire le
> CRM ». **17j** retire le motif des quatre gardes CRM (`user_can_write_crm`,
> `user_can_write_crm_actor`, `current_user_can_write_crm_notes`, `save_crm_actor`) et **17k**
> du cinquième (`user_can_write_list`). Vérifié sur la base vive le **2026-09-04** : **0**
> fonction porte encore `current_user_admin_rank() IS NOT NULL` hors commentaire.

### Ordre de déploiement

Base d'abord, **front ensuite mais sans délai** : le front déployé appelle encore
`rpc_grant_org_permission` / `rpc_revoke_org_permission`, supprimées ici. Pendant la fenêtre,
cliquer une case « Permissions par défaut de l'organisation » affiche une erreur au lieu
d'accorder — le piège est désarmé, mais l'écran est incohérent.

---

## 17j — L'écriture CRM exige la permission, jamais le seul rang admin (§227)

`Base de donnée DLL et API/migration_crm_write_requires_permission.sql`
Rollback : `Base de donnée DLL et API/rollback/rollback_crm_write_requires_permission.sql`

**Manifeste : étape `17j`**, après **17i** et **17c** `migration_crm_notes_probe.sql`.
⚠️ **Sa place est dictée par le patch sur place de `save_crm_actor`** : le motif est comparé
**tel quel, en minuscules**, or le dernier définisseur de cette fonction dans le manifeste est
l'étape **8z3** `../supabase/migrations/20260807124408_actor_prospects_documents.sql`, qui le
porte en minuscules et **exactement une fois** (`migration_crm_module.sql`, plus haut, l'écrit
en MAJUSCULES et ferait lever le `RAISE` « le bras a changé de forme »). Toute remontée de cette
étape au-dessus de 8z3 casse le fresh-apply. Déclarée dans `ci_fresh_apply.sql` le **2026-09-04**
seulement.

### Pourquoi

17i a fait du rôle métier la source des droits. Restait un second système d'autorisation qui
l'ignorait : quatre gardes d'écriture CRM acceptaient `api.current_user_admin_rank() IS NOT NULL`
— une **non-nullité**, pas un seuil. `team_lead` vaut 10, très en dessous du rang 30 exigé pour
écrire une permission, et suffisait pourtant à ouvrir tout le CRM.

Constaté APRÈS 17i : `xyz.makimura@gmail.com`, rétrogradé Lecteur à 0 permission, gardait
`team_lead` et écrivait toujours le CRM. /team affichait « 0 permission » à côté d'un accès
réel — 17i avait rendu le compteur honnête, ce bras le rendait de nouveau menteur.

Arbitrage PO 2026-08-31 : **« non, un lecteur ne doit jamais écrire le CRM »**.

### Ce que la migration fait

Retire le bras de rang admin de quatre gardes. Après elle : superuser plateforme, ou
`write_crm_notes` (conférée par le rôle, ou accordée en exception).

| Fonction | Traitement |
| --- | --- |
| `api.user_can_write_crm(text)` | réécrite |
| `api.user_can_write_crm_actor(uuid)` | réécrite |
| `api.current_user_can_write_crm_notes()` | réécrite (COALESCE §204 conservé — sans lui la sonde est à 3 valeurs et le front devient fail-OPEN) |
| `api.save_crm_actor` | patch guardé sur la source vive (~200 lignes, un seul bras à corriger) |

Le patch de `save_crm_actor` porte deux gardes : **motif absent ⇒ RAISE** (pas de no-op
silencieux) et **motif en plusieurs exemplaires ⇒ RAISE** (`replace` remplace tout, on
n'édite pas un site non relu).

### Volontairement NON touché

`api.user_can_write_list` porte le même motif mais une règle différente — « créateur de la
liste OU admin de l'ORG », aucune permission en jeu, et `ref_permission` n'a pas de droit
« écrire une liste ». Le retirer fermerait l'édition des listes d'autrui sans rien pour la
rouvrir. Décision distincte.
`can_delete_object_private_note` / `can_manage_object_private_note` comparent un **seuil** de
rang, pas une non-nullité : classe différente, hors sujet.

### ✅ APPLIQUÉE EN PRODUCTION le 2026-08-31

| Contrôle | Résultat |
| --- | --- |
| Relevé pré-application | 1 seul membre concerné : `xyz.makimura` (Lecteur + `team_lead`, 0 permission) |
| Dry-run transactionnel | patch + sabotage joués puis annulés, 0 trace |
| **Sabotage** de la garde | Lecteur+`team_lead` = `false` → `write_crm_notes` accordée en exception = `true` → retirée = `false`. La garde lit bien la permission |
| `save_crm_actor` | 3867 → 3822 caractères, soit exactement les 45 du bras retiré — le reste de la fonction intact |
| Balayage final | les 10 membres testés en se plaçant dans leur session : **4 Lecteurs à `false`** (`team_lead` compris), **6 Éditeurs à `true`** |
| Policies RLS | aucune ne porte le motif sur une écriture CRM (1 seule mention, en SELECT sur `actor_contact_export_log`) |

### ✅ APPLIQUÉE EN PRODUCTION — 2026-09-04

**Historique uniquement.** Le message de succès ci-dessous ne démontre pas l'annulation des écritures. Ces commandes sont retirées des répétitions. Suivre la [procédure isolée](#rehearsal).

Appliquée par `node tools/sql/apply.cjs` (runner node-pg du dépôt, qui lit le fichier lui-même —
`psql` n'est pas installé sur ce poste et le plafond de l'outil MCP interdisait un envoi de 123 Ko).

| Étape | Résultat |
|---|---|
| `apply.cjs migration_actor_portal.sql --dry-run` | `DRY-RUN OK (annule)` — message historique du lanceur |
| `apply.cjs migration_actor_portal.sql` | `APPLIQUE` |
| `apply.cjs migration_ref_amenity_visit_modes.sql --dry-run` puis réel | `DRY-RUN OK` puis `APPLIQUE` |
| **`apply.cjs tests/test_actor_portal.sql`** | **`blocs A-D1, E, H, D2, G, F2, F, I, J OK`** — ⇒ **le bloc F est enfin exécuté** (obligation O5 levée) |

**Contrôles d'après déploiement, tous verts :**

```
fiche_submission + org_actor_module_visibility      créées
fonctions 18a                                       14 / 14
approve_pending_change                              (p_id, p_review_note, p_applied_manually)
codes 18b dans la famille visit_mediation           3 / 3
cloisonnement du bac à sable préservé               3 / 3 fonctions
whitelist déployée de submit_actor_fiche            ARRAY['save_object_commercial','save_object_openings']
garde is_actor_persona sur submit_pending_change    posée
actor_id écrivable par authenticated                FALSE   (display_name reste TRUE)
résidus de fixtures / soumissions / matrice         0 / 0 / 0
comptes role='actor'                                0
```

**md5 `prosrc` après déploiement** — `user_actor_ids` est la SEULE des dix fonctions de référence à
n'avoir pas bougé, ce qui est exact : 18a ne la re-déploie pas. Les dix autres ont changé parce que
les sections 1, 2, 7 et 8 les re-déploient toutes.

```
approve_pending_change                78b171f997cd630da118ecc81382448d
claim_unmailed_notifications          8877cac288096b255ab0f076fe79f030
current_user_extended_object_ids      2f6785003718cdfa4030bb4ea4970ef8
enforce_app_user_profile_role_change  5250d35c5c517eb095e687f36bb6ea0b
is_object_owner                       ebc71d1957e73a2544a1797551b1f9e6
list_crm_tasks                        4b86ecd1fdda5509b4e4d897dc27a78a
list_pending_changes                  e7cfcdc8ac6ee7e76010536bd10e9bc1
mark_notifications_emailed            cc42feea883957a9dbd2671d83201d08
rpc_gdpr_erase_subject                af723bd148603158d64f15062cf559bc
submit_pending_change                 998569fd10b16ffd408fd8fed5563b29
user_actor_ids                        2bd0f6be5734b46322d1ba8239175d6f   (INCHANGÉE)
```

⚠ **La branche n'est PAS poussée** (`git push` refusé par les permissions du poste). La production
porte donc quatre commits de correction de sécurité qui n'existent encore dans aucune référence
distante : `02edef8`, `e044cfb`, `acb5012`, `bfe55c0`, plus le merge `34ccbe1`. **À pousser dès que
possible** — c'est le seul écart dépôt↔prod ouvert par ce déploiement, et il est connu.

### Front

`MembersTable` affirmait en `title` qu'un rôle d'administration « ouvre notamment toute
l'écriture CRM » : devenu faux, corrigé dans le même lot. La pastille « + rôle admin » reste —
à partir du rang 30 le membre peut s'accorder des permissions, ce que le compteur ne dit pas.

---

## 17k — Écrire une liste : son créateur, pas « n'importe quel rôle admin » (§227)

`Base de donnée DLL et API/migration_list_write_creator_only.sql`
Rollback : `rollback/rollback_list_write_creator_only.sql`

**Manifeste : étape `17k`**, après **L1** `migration_object_list.sql`, seul définisseur
d'`api.user_can_write_list`. Déclarée dans `ci_fresh_apply.sql` le **2026-09-04** seulement.

Dernier porteur du motif fermé par 17j : `api.user_can_write_list` acceptait
`current_user_admin_rank() IS NOT NULL`. `team_lead` (rang 10) donnait donc le droit de
modifier, partager, marquer envoyée ou **supprimer** la liste de n'importe qui — y compris à un
Lecteur (`xyz.makimura@gmail.com`).

**Pas une permission, contrairement au CRM** : `ref_permission` n'a aucun droit « écrire une
liste », et une liste est une sélection personnelle, pas du contenu publié. La règle juste est
l'appartenance, pas le droit.

**Le piège évité** : « créateur seul » pur créerait des listes orphelines — `object_list.created_by`
ne porte AUCUNE clé étrangère (seule `org_object_id` en a une). Au départ d'un membre, sa liste
resterait inéditable par tous. D'où un second bras étroit : un admin d'ORG **rang ≥ 30** peut
reprendre une liste dont le créateur n'est plus membre actif.

`COALESCE(..., FALSE)` ajouté (§204) : `is_platform_superuser()` rend NULL sans claim `role`, et
`IF NOT NULL THEN RAISE` ne se déclenche pas — la garde aurait été fail-OPEN.

### ✅ APPLIQUÉE le 2026-08-31 — sabotage 5 cas, transaction annulée

| Cas | Attendu | Obtenu |
| --- | --- | --- |
| Lecteur + `team_lead`, liste d'autrui | `false` | `false` |
| Éditeur + `team_lead` (rang 10), liste d'autrui | `false` | `false` |
| le créateur | `true` | `true` |
| rang 30, créateur **désactivé** (orpheline) | `true` | `true` |
| rang 30, créateur **actif** | `false` | `false` |

Les deux dernières lignes diffèrent : le bras de reprise regarde bien l'appartenance.
**Balayage final : 0 fonction ne porte plus `current_user_admin_rank() IS NOT NULL`.**

---

## 17l — Créer une liste : superuser plateforme UNIQUEMENT (§227)

`Base de donnée DLL et API/migration_list_create_superuser_only.sql`

⛔ **PAS ENCORE DÉCLARÉE au manifeste (état au 2026-09-04) — et c'est délibéré.** Sa place
naturelle est après **L1** `migration_object_list.sql`, seul définisseur d'`api.create_list`,
dans le bloc §227 de fin de chaîne. **La déclarer maintenant ferait rougir `sql-fresh-apply`** :
`tests/test_object_list.sql`, que le workflow **rejoue après le manifeste** (étape « §211 E1
Listes module non-regression »), appelle `api.create_list` ligne 98 sous une persona
`authenticated` dont `app_user_profile.role` vaut `tourism_agent` — `is_platform_superuser()`
y est FALSE, l'appel lèverait `42501` et les assertions suivantes tomberaient.

Le test n'est pas cassé : il encode la règle produit **d'avant** l'arbitrage PO du 2026-08-31
(« tout membre crée des listes »). Le rendre conforme est une décision produit, pas une
réparation de manifeste — deux formes possibles, à trancher :

1. donner à la persona de création `app_user_profile.role = 'super_admin'` (le test continue de
   couvrir static/dynamic/partage/isolation, il change juste de créateur) ;
2. **ou** garder la persona `tourism_agent` et retourner l'assertion : la création doit
   désormais lever `42501` — ce qui ferait du test la garde manquante de 17l.

La seconde est la seule qui **prouve** 17l ; la première ne fait que ne plus la contredire.

Vérifié le 2026-09-04 : `test_object_list.sql` est le **seul** test du dépôt qui appelle
`api.create_list` ou `api.user_can_write_list` — c'est donc le seul obstacle.

Pas de fichier de rollback versionné : la restauration consiste à redéployer `api.create_list`
depuis `migration_object_list.sql`.

`api.create_list` ne portait **aucune** garde : tout membre créait des listes, Lecteur compris
(2 des 12 listes en base sont d'un Lecteur). Arbitrage PO 2026-08-31, lecture stricte.

⚠️ **Coût assumé, signalé avant application** : l'ORG `ORGRUN00000001C4` n'a aucun superuser
plateforme (`s.gaze` est `org_admin` mais `tourism_agent`). Elle ne peut plus créer de liste par
elle-même. Si cette autonomie redevient nécessaire, une ligne suffit :
`OR COALESCE(api.current_user_admin_rank(), 0) >= 30`.

`NO_ORG` devient inconditionnel : l'ancien test laissait un superuser sans ORG créer une liste à
`org_object_id` NULL — invisible et inéditable pour tout le monde, son auteur compris.

**Les 12 listes existantes ne sont pas touchées** : ni transfert, ni suppression. Seule la
création est fermée.

### ✅ APPLIQUÉE le 2026-08-31 — sabotage, transaction annulée

| Appelant | Résultat |
| --- | --- |
| Éditeur + `team_lead` | `42501` |
| `org_admin` **non** superuser | `42501` (c'est le point de l'arbitrage) |
| superuser plateforme | liste créée, `org_object_id` renseigné |
| listes existantes | 12, intactes |

### Front

Le bouton « Nouvelle liste » (`ListsManageView`, deux emplacements) et « Créer une liste »
(`SelectionBar` de l'Exploreur) sont masqués hors superuser — sans quoi l'écran promettrait une
action que le serveur refuse. Sélecteur `isPlatformSuperuser`, **délibérément distinct** de
`canAdministerTeam` (qui accepte le rang ≥ 10) ; un test garde les deux séparés.

## 18a — Portail acteur : persona, portée, soumissions vérifiées, validation D9

`Base de donnée DLL et API/migration_actor_portal.sql`
Spec : `docs/superpowers/specs/2026-09-01-portail-acteur-design.md`

Un prestataire n'avait aucune place dans le modèle d'accès : il fallait ou bien lui donner un
compte d'équipe (donc l'écriture canonique sur tout un périmètre), ou bien ne rien lui donner.
Cette migration ouvre la troisième voie : une **persona `actor`** dont la portée est le lien
`actor_object_role` de son propre profil — pas le pont e-mail historique, qui résout un compte
vers *tout* acteur partageant l'adresse. Un acteur **propose** ; il n'écrit jamais le canonique
(**D7** : `api.is_object_owner` lui répond FALSE, alors que ce même prédicat donnait déjà
l'écriture canonique aux acteurs primaires). Chaque proposition devient une `fiche_submission`
+ N `pending_change` + une **tâche de vérification multi-assignée** aux vérificateurs de l'ORG,
dérivés d'`org_role_permission` (§227, 17i). Côté équipe, **D9** ferme le trou « `manual_apply`
jamais approuvable » : `api.approve_pending_change(p_applied_manually)` permet d'acquitter une
rubrique qu'aucun writer structuré ne sait appliquer, et la validation peut être **partielle**.

**Whitelist de re-dispatch à SEPT writers.** La section 7 redéploie `api.approve_pending_change`
sur la liste **VIVE** du `prosrc` de production — `save_object_rooms` **exclu**, alors que
`migration_moderation_rpcs.sql` (16c) en listait huit. C'est la liste d'`api.submit_actor_fiche`
qui commande : une asymétrie entre les deux ferait entrer une proposition qui ne pourrait plus
jamais être approuvée, et `uq_fiche_submission_open` garderait la fiche bloquée **à vie**.
Conséquence assumée et **portée dans le même commit** : la section F de
`tests/test_moderation_rpcs.sql` est retournée en **sonde de refus** (`22023`, ligne intacte,
`capacity_total` inchangé) et le libellé du step CI dit désormais « save_object_rooms EXCLU ».
Une ronde précédente avait retourné la section **sans** l'insertion au manifeste : la CI est
passée au rouge et le retournement a été annulé (`7ebccc5`). Les deux vont ensemble ou pas du tout.

**Miroir RGPD.** La section 8.5 redéploie `api.rpc_gdpr_erase_subject` avec la branche acteur qui
délie le compte portail. Le même corps vit dans `schema_unified.sql` ; sur base fraîche 18a passe
APRÈS et gagne, donc une divergence du miroir **ne lèverait nulle part** — elle se paierait à la
prochaine install qui rejouerait `schema_unified.sql` seul. Le step CI **RGPD mirror alignment**
compare les deux corps octet pour octet, avec une prémisse de non-vacuité (extraction ≥ 50 lignes)
sans laquelle un renommage rendrait deux extractions vides, donc deux md5 égaux, donc un vert qui
ne compare plus rien. Le même step refuse l'entrée de `migration_gdpr_erasure.sql`
(troisième rédaction, sans la branche acteur) dans `ci_fresh_apply.sql`.

### ⏳ PAS ENCORE APPLIQUÉE — packaging seul

Ce chantier est **packagé, pas déployé**. Le tableau de sabotage ci-dessous est à remplir APRÈS
application, comme pour 17g/17l.

Les sondes se jouent en `BEGIN; … ROLLBACK;` (un appel `execute_sql` = une transaction), sauf celles
du tableau A, qui sont toutes en lecture seule. Aucune ne demande de créer un compte `role='actor'`
durable : les fixtures naissent et meurent dans la transaction annulée.

**A. Non-régression — la migration ne doit rien avoir bougé d'autre**

| Sabotage / sonde | Attendu | Constaté |
| --- | --- | --- |
| `SELECT count(*) FROM app_user_profile WHERE role='actor'` | `0` — la migration est **inerte** tant qu'aucun compte acteur n'existe | _à relever_ |
| `api.current_user_extended_object_ids` sur un `tourism_agent` réel connu | ensemble **inchangé** avant/après | _à relever_ |
| md5 des `prosrc` des 9 fonctions du relevé initial (valeurs de référence ci-dessous) | **seules** les fonctions écrites par 18a ont changé — les autres à l'octet près | _à relever_ |
| `SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname='approve_pending_change'` | `1` — le `DROP FUNCTION IF EXISTS api.approve_pending_change(uuid, text)` a laissé **une seule** signature, à trois paramètres. Deux signatures ⇒ `42725` sur tout appel à deux arguments | _à relever_ |

Valeurs de référence, relevées en production le 2026-09-02 puis re-relevées identiques le
2026-09-03 (la base n'avait pas bougé entre les deux) :

```
approve_pending_change            3cf2a45631df18e22e0b4c5cd81d9e2e   ← 18a §7 la réécrit
can_read_extended                 4d6febed63160210d5a6de7e37143314
claim_unmailed_notifications      a6fed3aaf46683854a1c266c673aa7aa   ← 18a §8 la réécrit
current_user_extended_object_ids  490062f9215cec873569f1f91fef32e8   ← 18a §1.5 la réécrit
is_object_owner                   c1cc3ac8996cf9cdf0f5dd0adb7ae53c   ← 18a §2 la réécrit (D7)
list_crm_tasks                    05fc0595046e4bc0e28579fa082b8459   ← 18a §8 la réécrit (extra)
list_pending_changes              437a70e99f4825173c0a0d6d15dad465   ← 18a §7 la réécrit
mark_notifications_emailed        dfe7343cc63971b8fc7f369e1f52e58f   ← 18a §8 la réécrit
rpc_gdpr_erase_subject            073dc1ae220a13d304e70321465d33e9   ← 18a §8.5 la réécrit
user_actor_ids                    2bd0f6be5734b46322d1ba8239175d6f
```

Deux seulement doivent rester **identiques** après application : `can_read_extended` et
`user_actor_ids`. Toute autre immobilité est un signe que la section correspondante n'a pas pris.

**B. Les invariants du chantier — un par ligne**

| Invariant | Sabotage / sonde | Attendu | Constaté |
| --- | --- | --- | --- |
| **D7 — l'écriture canonique est fermée aux acteurs** | `api.is_object_owner(<fiche de l'acteur>)` sous un JWT acteur, puis sous un membre publisher de la même fiche | `FALSE` pour l'acteur, `TRUE` pour le membre. Avant 18a ce même prédicat rendait **TRUE** pour un acteur primaire : c'est un droit qu'on retire, pas un droit qu'on n'a jamais donné. Bloc C de `tests/test_actor_portal.sql` | _à relever_ |
| **Portée — lien expiré** | `actor_object_role` posé avec `valid_to = CURRENT_DATE - 1` | la fiche **n'apparaît pas** dans `api.current_user_portal_object_ids()` (`migration_actor_portal.sql:95-96`) | _à relever_ |
| **Portée — lien futur** | même fixture avec `valid_from = CURRENT_DATE + 1` | la fiche **n'apparaît pas** | _à relever_ |
| **Portée — objet ORG** | lien valide vers un objet `object_type = 'ORG'` | la fiche **n'apparaît pas** (`:97` — l'éditeur ne sait pas les ouvrir) | _à relever_ |
| **Portée — le pont e-mail ne l'élargit pas** | un second acteur partageant l'adresse du compte, lié à une **autre** fiche | cette autre fiche **n'apparaît pas** : la portée passe par `app_user_profile.actor_id` (D8), jamais par `api.user_actor_ids` | _à relever_ |
| **Portée — deux rôles sur la même fiche** | poser `operator` **et** `sales_manager` valides sur le même objet | la fiche apparaît **une seule fois** (`SELECT DISTINCT`, `:91`). Sans lui l'accueil du portail la montrerait en double | _à relever_ |
| **Verrou « une seule vérification ouverte »** | deux `api.submit_actor_fiche` sur la même fiche, la première non résolue | le second lève **`PT409`**, jamais `23505`. Les deux chemins sont couverts : le pré-check (`:547`) et le blindage `EXCEPTION WHEN unique_violation` autour de l'INSERT réel (`:602`), **même message et même code** | _à relever_ |
| **Attestation imputable — ce qu'elle écrit** | `api.approve_pending_change(<ligne manual_apply>, …, p_applied_manually => TRUE)` | `status='approved'` (**jamais** `applied`), `applied_at` **NULL**, et `metadata` porte `applied_manually` / `attested_by` / `attested_at` (`:948-951`). Ces trois clés sont écrites **explicitement**, pas déduites de `status` | _à relever_ |
| **Attestation — aucun re-dispatch** | même appel, puis relire la table cible de la rubrique (p. ex. `object_description`) | **rien n'a été écrit** : une attestation acquitte, elle n'applique pas | _à relever_ |
| **Attestation — refus sans elle** | même ligne, `p_applied_manually => FALSE` | `22023`, ligne **intacte** en `pending`. C'est ce refus qui bloquait la fiche à vie avant 18a | _à relever_ |
| **Whitelist §120 — SEPT, et miroir exact** | lire les deux tableaux `v_allowed` : `api.submit_actor_fiche` (`:517-520`) et `api.approve_pending_change` (`:884-892`) | **7 entrées identiques**, `save_object_rooms` **absent des deux**. Une asymétrie où `submit` est plus permissif fabrique une fiche acceptée puis jamais approuvable, donc bloquée à vie par `uq_fiche_submission_open` | _à relever_ |
| **Plancher dur de la matrice de visibilité** | `api.rpc_set_actor_section_visibility(<org>, <type>, 'legal', TRUE)` — c'est-à-dire une tentative de **re-rendre visible** un module du plancher | refus explicite « Le module … appartient au plancher non paramétrable » (`:444-445`). Les 9 modules du plancher sont dans une fonction `IMMUTABLE` (`:299-305`), non paramétrable par construction | _à relever_ |
| **La résolution libère le verrou (UPDATE)** | résoudre la dernière ligne `pending` d'une soumission par `approve`/`reject` | `fiche_submission.status` quitte `pending` **par trigger**, et une nouvelle `submit_actor_fiche` passe (plus de PT409) | _à relever_ |
| **La résolution libère le verrou (DELETE / déliage)** | **supprimer** la dernière ligne `pending`, ou lui mettre `submission_id = NULL` | même résultat. Le trigger est `AFTER DELETE OR UPDATE OF status, submission_id` et résout `OLD` **et** `NEW` : sans ce bras, aucune RPC ne savait plus refermer la soumission et la fiche restait en PT409 à vie | _à relever_ |
| **Une soumission vidée n'annonce pas une validation** | vider une soumission de toutes ses lignes, puis lire la notification produite | l'issue n'est **pas** `approved` — on n'annonce pas « vos modifications ont été validées » à quelqu'un dont on vient de détruire les lignes | _à relever_ |
| **RGPD — aucun nom dans le payload** | lire `app_notification.payload` d'une ligne `kind='fiche_submission_reviewed'` | jeu de clés **exactement** `{submission_id, outcome, object_id}` (`:1288-1289`), et **aucune** valeur égale à un `display_name` de la base. `object_id` est un identifiant technique, assumé (arbitrage Task 8) | _à relever_ |
| **RGPD — déliage du compte portail, mode `anonymize`** | `api.rpc_gdpr_erase_subject(<acteur>, 'anonymize')` | `app_user_profile.actor_id` passe à NULL, `fiche_submission.note` (l'**original** du message libre) est nettoyée, et les lignes d'audit `app_user_profile` sont rédigées — sinon le trigger d'audit re-noue lui-même le lien acteur↔compte qu'on vient de couper | _à relever_ |
| **RGPD — déliage du compte portail, mode `delete`** | même appel en `delete` | même résultat. Le nettoyage de `fiche_submission.note` se fait **avant** la branche de mode : après, la FK `ON DELETE SET NULL` a déjà délié et le nettoyage serait muet | _à relever_ |

### 🔴 OBLIGATOIRE — le bloc F du test n'a JAMAIS tourné ; c'est le PUSH qui le referme

`Base de donnée DLL et API/tests/test_actor_portal.sql` **lignes 1891-2399 (bloc F)** n'a été
exécuté par **aucune** passe de validation, dans **aucun** environnement. **La migration est
prouvée** (harnais de mutation + rejeu) ; **le test censé la garder ne l'est pas.**

⛔ **NE JAMAIS DÉCOUPER CE FICHIER, ET NE JAMAIS LE COLLER DANS `execute_sql`.** Il fait
**175 977 octets** — au-dessus du plafond MCP (~120 Ko) **à lui seul**, migration ou pas ; le
déploiement de 18a n'y change rien. Et c'est **UN SEUL** `BEGIN` (l. 189) / `DO $$` / `ROLLBACK`
(l. 2514) : le couper en deux passes ne « contourne » rien — c'est **exactement** le geste qui a
fait tomber le bloc F entre deux passes la première fois, et il permettrait de cocher cette étape
en croyant l'avoir jouée.

✅ **La voie existe déjà, et elle joue le fichier ENTIER, bloc F compris, sans aucun plafond** :
le step CI **« Actor portal test »** (`.github/workflows/sql-fresh-apply.yml:436-439`) lance
`psql -v ON_ERROR_STOP=1 -f "Base de donnée DLL et API/tests/test_actor_portal.sql"`, et l'étape
`18a-test` du manifeste (`ci_fresh_apply.sql:543`) le rejoue par `\ir`. Le workflow se déclenche
sur tout `push` touchant `Base de donnée DLL et API/**.sql`.

⇒ **POUSSER LA BRANCHE REFERME O5.** Rien à jouer à la main.

**Comment cocher cette étape :** attendre le run vert, le lire, et **consigner son lien ici** :

> Run CI qui a joué le bloc F pour la première fois : _\<lien du run\>_ — _\<date\>_

Tant que ce lien n'est pas collé ci-dessus, le bloc F ne garde rien.

En complément **facultatif** — et seulement là où `psql` et une chaîne de connexion existent
(absents de ce worktree) — le fichier peut être rejoué contre la base vive :
`psql "$DB_URL" -v ON_ERROR_STOP=1 -f "Base de donnée DLL et API/tests/test_actor_portal.sql"`.
**Sans `BEGIN` externe** : le fichier porte les siens.

### ⚠ AVANT LE PREMIER COMPTE `role='actor'` — prérequis de mise en service

Déployer 18a est sans risque : la migration est **inerte** tant qu'aucun compte acteur n'existe
(D7 est gaté par `AND NOT api.is_actor_persona()`, `migration_actor_portal.sql:195`).
**Inviter un partenaire ne l'est pas.** Les six prérequis ci-dessous se vérifient avant la
**première invitation**, pas avant l'application.

Les états portés au tableau ont été relevés en base au packaging de 18a. Les n°5 et n°6 portent
sur des **données**, pas sur du code : ils **doivent être re-relevés au moment de la mise en
service**. La matrice §227 est réglable par ORG, et un canal de contact peut être saisi ou retiré
à tout moment.

| # | Prérequis | État vérifié en base au packaging de 18a |
| --- | --- | --- |
| 1 | **18a déployée**, avec `p_applied_manually` | ⛔ **NON** — c'est le prérequis dont tout dépend. Voir « Ordre de déploiement » ci-dessous |
| 2 | **Le front accepte le rôle `actor`** (`normalizeRole`, `USER_ROLE_LABELS_FR`, routage par défaut) | livré en branche. Sans lui, tout compte acteur bloque sur l'écran de session |
| 3 | **17i-17l en production ET au manifeste fresh-apply** | ✅ **vert** — `org_role_permission` **existe en production** (58 lignes, les 2 permissions présentes). Seul le manifeste `ci_fresh_apply.sql` les ignorait ; corrigé au packaging de 18a |
| 4 | **La description canonique arrive sur le chemin réel** | ⏳ **invérifiable avant déploiement** — demande un JWT acteur, qui n'existe pas encore. À vérifier au premier parcours de recette : la présentation existante doit arriver dans `descriptions.object`, sinon la rubrique s'affiche vide et un report manuel effacerait le texte |
| 5 | **Les canaux publics de l'office sont saisis** | ⛔ **ROUGE** — détail ci-dessous |
| 6 | **Les vérificateurs ont aussi l'écriture canonique** | ✅ **vert** — détail ci-dessous |

**Prérequis 5 — le détail, et il est pire que « aucun canal public ».** Les **trois** ORG n'ont
**aucun canal de contact du tout** :

```
OTI du Sud                      0 e-mail public · 0 tél public · 0 canal privé
Comité Régional de Tourisme     0 · 0 · 0
Bac a sable (test)              0 · 0 · 0
```

Conséquence exacte : `office_email` et `office_phone` seront **NULL pour toutes les fiches**, et
les deux replis du portail — « envoyez vos photos à l'office » (les photos sont en lecture seule
pour un partenaire, D11) et « signaler une erreur » — se termineront sur
« Contactez votre office de tourisme. » **sans adresse ni numéro**. Le partenaire lit une phrase
qui ne mène nulle part. **C'est une saisie côté OTI, pas du code** : aucun correctif logiciel ne
peut inventer une adresse.

**Prérequis 6 — le détail, et pourquoi un zéro compte.** Un **seul** rôle métier porte
`validate_changes`, et ce même rôle porte **aussi** `edit_canonical_when_publisher` dans les
3 ORG — donc quiconque peut vérifier peut aussi appliquer. Porteurs :

```
ORGRUN000000000B   OTI du Sud                    5
ORGRUN00000001C4   Comité Régional de Tourisme   1
ORGTST0000000001   Bac a sable (test)            0
```

Le **0** du bac à sable n'est pas anodin. Pour une fiche publiée par cette ORG, la branche
primaire de `api.list_object_verifier_ids` ne rendrait **personne**, et le repli tomberait sur
l'unique superutilisateur plateforme. Cela **fonctionne** — c'est exactement ce que le repli
superutilisateur a été écrit pour couvrir — mais il faut le savoir avant de recetter sur cette
ORG : la tâche de vérification n'ira pas à un agent de l'office.

⚠ Ce prérequis se re-vérifie **par ORG et à chaque mise en service**. Un rôle métier auquel on
retire `edit_canonical_when_publisher` en gardant `validate_changes` produirait un vérificateur
qui voit la tâche, clique « Approuver », et prend un `42501` au re-dispatch — la fiche du
partenaire resterait bloquée.

#### Trois prérequis hors code, découverts en cours de chantier

Ils ne sont dans aucun plan et **aucune ligne de code ne peut les fermer**.

**a. `NEXT_PUBLIC_APP_URL` DOIT être posée en production.** Sans elle, l'origine des liens
retombe sur l'en-tête `Host` de l'appelant, dans **deux** routes :
`bertel-tourism-ui/src/app/api/crm/notify-drain/route.ts:62` (l'e-mail de retour au partenaire) et
la fonction `inviteOrigin()` de `bertel-tourism-ui/src/app/api/crm/actor-access/route.ts`
(le lien d'invitation, qui porte un jeton). C'était sans grande portée tant que ces liens ne partaient qu'à des membres de
l'équipe ; **depuis 18a ils partent à des partenaires externes**. ⚠ **Rien n'échoue si elle
manque** : le repli est silencieux, aucune erreur, aucun log. C'est un prérequis qu'on ne
découvre pas en le ratant.

**b. L'allowlist Supabase (Auth → URL Configuration) doit accepter `…/set-password*` AVEC la
query string.** La route d'invitation demande
`redirectTo: <origine>/set-password?espace=1` (`actor-access/route.ts`, champ `redirectTo` de
l'appel `inviteUserByEmail`). Si le motif
autorisé ne couvre pas la query string, Supabase retombe sur le *Site URL* et **`?espace=1` est
perdu** : `/set-password` affiche alors la copie destinée au personnel de l'office, et le
partenaire lit un texte qui ne le concerne pas. C'est aussi la **seule** défense contre un
`redirectTo` forgé — raison de plus pour la vérifier plutôt que de la supposer.

**c. Le gabarit d'e-mail « Invite user » est un champ du dashboard Supabase — arbitrage PO.**
Copie de référence : `docs/supabase-email-templates/invite-user.html`. Il est **partagé entre le
personnel de l'office et les partenaires** : un seul gabarit pour les deux publics. Il dit
aujourd'hui « Plateforme tourisme & CRM » (`:38`) et « Rejoignez-nous ! » (`:46`) — du jargon
interne pour un gîteur, et **c'est le premier texte qu'il lira de Bertel**. **Aucune ligne de code
ne peut le corriger** : il vit dans le dashboard. Deux issues ont été identifiées, **aucune n'est
posée** : neutraliser le gabarit pour qu'il convienne aux deux publics, ou le brancher sur
`{{ .Data.espace }}` pour qu'il dise deux choses différentes. **Décision PO requise avant la
première invitation.**

#### Une contrainte produit à consigner, pas une contrainte technique

`uq_fiche_submission_open` n'autorise **qu'une seule vérification ouverte par fiche**. Tant que
l'office n'a pas répondu, le partenaire ne peut rien renvoyer sur sa propre fiche. L'office
s'engage donc sur un délai — **5 jours ouvrés** (arbitrage PO du 2026-09-03, copie affichée
« en général sous une semaine ») — et doit **surveiller l'âge des vérifications en attente**. Une
vérification oubliée n'est pas un retard : c'est un partenaire muré.

### Ordre de déploiement

**Historique uniquement.** Cette chronologie décrit le lot de l'époque. Pour toute nouvelle livraison, suivre la [procédure de mise à jour](#incremental-update-order). Un ancien MD5 ne remplace jamais l'empreinte du garde.

**1. Pousser la branche.** C'est ce geste qui referme la **seule preuve manquante du SQL**. Le
bloc F de `tests/test_actor_portal.sql` (lignes 1891-2399) **n'a jamais été exécuté**, dans aucun
environnement : le plafond de l'outil MCP (~120 Ko) a forcé un découpage en deux passes et le
bloc F est tombé entre les deux. Le step CI le joue **en entier** par `psql -f`, sans plafond
(cf. la sous-section 🔴 ci-dessus). ⛔ Ne jamais découper le fichier ni le coller dans
`execute_sql` pour « rattraper » : c'est exactement le geste qui a fait tomber le bloc F.

**2. Attendre le run CI vert, et le lire.** C'est le **premier fresh-apply portant 17i→18b** : la
première épreuve réelle des quatre créneaux §227 qui manquaient au manifeste, et des deux fichiers
de test d'autres chantiers corrigés dans le même commit (`tests/test_unblock_team_legal_access.sql`
et `tests/test_object_list.sql`, qui encodaient la règle **pré-§227**). Vérifier nommément les
étapes `18a` (`ci_fresh_apply.sql:540`), `18a-test` (`:543`), et les steps « Actor portal test »,
« RGPD erasure test » et « RGPD mirror alignment ». **Ne rien appliquer en production avant
d'avoir ce run**, et coller son lien dans la sous-section 🔴 ci-dessus.

**3. Déployer 18a, PUIS 18b.** 18a est un unique `BEGIN;…COMMIT;` : tout ou rien, un échec ne
laisse rien derrière lui. Les quatre étapes §227 (17i-17l) sont **déjà en production** — ne rien y
rejouer. Relever les 9 md5 juste avant (tableau A ci-dessus).

**4. ⛔ Ne mettre le front en production qu'APRÈS le SQL. Jamais l'inverse.**
`bertel-tourism-ui/src/services/moderation.ts:139` envoie désormais **toujours**
`p_applied_manually`. La base d'avant 18a n'a que `api.approve_pending_change(uuid, text)`, et
**PostgREST résout les surcharges par le jeu de noms de paramètres** ⇒ **`PGRST202`** tant que la
§7 n'est pas là, rendu à l'écran comme « Approbation impossible. ».
`api.list_pending_changes` change d'arité mais **pas** de jeu de paramètres, **donc la file
d'attente s'affiche normalement** : la panne est **muette et localisée au bouton**. Concrètement,
l'agent d'office ne peut plus approuver **une seule ligne**, avec un message qui ne dit pas
pourquoi, et le partenaire reste bloqué en `PT409` sur sa propre fiche jusqu'à ce que quelqu'un
comprenne.

**5. Rejouer `tests/test_actor_portal.sql` seul** contre la base migrée, **sans la migration dans
le payload** — c'est la seconde façon de refermer le bloc F, et elle vaut confirmation du run CI
sur des données réelles. **Sans `BEGIN` externe** : le fichier porte les siens
(`BEGIN` l. 189, `ROLLBACK` l. 2514). Là où `psql` et une chaîne de connexion existent
uniquement — le fichier fait 175 977 octets et ne passe pas par `execute_sql`.

**6. Re-relever les 9 md5 `prosrc`** du relevé initial et prouver que **seules les fonctions
visées** ont bougé (tableau A ci-dessus, valeurs de référence incluses). Vérifier dans la foulée
que la whitelist d'`api.approve_pending_change` porte bien **sept** writers, `save_object_rooms`
exclu, et qu'il ne reste **qu'une seule** signature à trois paramètres.

Puis, et seulement alors : remplir le tableau de sabotage, basculer le marqueur
« ⏳ PAS ENCORE APPLIQUÉE », et **ne créer aucun compte `app_user_profile.role = 'actor'`** tant
que les six prérequis de mise en service ne sont pas verts.

### Trois invariants à ne pas re-perdre

Ils sont défendus dans le code, mais chacun se re-perdrait sous un remaniement de bonne foi.

1. **La whitelist §120 est à SEPT writers, et `submit` et `approve` doivent porter la MÊME.**
   `api.submit_actor_fiche` (`migration_actor_portal.sql:517-520`) et
   `api.approve_pending_change` (`:884-892`). **Une asymétrie fabrique une fiche bloquée à vie** :
   si `submit` est le plus permissif, la proposition entre en base, l'approbation la refuse en
   `22023`, et `uq_fiche_submission_open` ne libère jamais le partenaire. N'ajouter une entrée
   qu'après l'avoir posée **des deux côtés**, et mettre à jour l'assertion miroir du bloc D2 de
   `tests/test_actor_portal.sql`.

2. **Le plancher dur de la matrice de visibilité n'est pas paramétrable.**
   `api.actor_portal_floor_modules()` (`:299-305`) est une fonction `IMMUTABLE`, pas une table, et
   `api.rpc_set_actor_section_visibility` refuse le plancher **même pour le re-rendre visible**
   (`:444-445`). Les 9 modules y sont pour des raisons distinctes, pas par prudence générale :
   `relationships` parce que son writer réécrit `actor_object_role`, c'est-à-dire **le périmètre
   même de l'acteur** ; `places` parce que son writer supprime les médias des sous-lieux absents
   du payload ; `media` parce qu'aucun chemin d'application n'existe (D11).

3. **L'attestation de report manuel est déclarative.** La base la rend **imputable et visible**
   (`applied_manually` / `attested_by` / `attested_at`, `:948-951`), elle **ne peut pas vérifier
   que le report a eu lieu**. **L'écran est donc la seule garde** : case obligatoire, décochée à
   chaque ouverture, bouton « Certifier et valider ». Si l'office demande à réduire la friction du
   geste groupé, la reprise correcte est un **second bouton nommé** — jamais une case redevenue
   facultative. Une attestation cochée par réflexe fait cesser « validée » de vouloir dire quelque
   chose, et le partenaire lit « validée » sur une fiche publique qui n'a pas bougé.

### Front

L'interface du portail (spec D10 §228) est **livrée en branche, non poussée** : l'espace
`/espace` et les 8 rubriques du registre
`bertel-tourism-ui/src/features/portal/portal-rubrics.ts`, l'écran d'attestation de
`/moderation`, la carte d'accès portail du CRM, le réglage de visibilité de `/settings`, et le
retour au partenaire par notification et e-mail.

La migration reste **inerte** tant qu'aucun `app_user_profile.role = 'actor'` n'existe — mais le
front, lui, **ne l'est pas** : voir le geste n°4 de l'ordre de déploiement ci-dessus. Le front en
production avant le SQL casse l'approbation pour l'office entier, en silence.

## 18b — Seed `ref_amenity` : trois modes de visite hors catalogue depuis la mise en service de l'éditeur

`Base de donnée DLL et API/migration_ref_amenity_visit_modes.sql`

**Constat.** `VISIT_MODE_CODES` (`bertel-tourism-ui/src/features/object-editor/editor-completion.ts`)
et les trois `Toggle` de `BlockVIS.tsx` (§06) écrivent depuis leur mise en service les codes
`visite_libre`, `visite_guidee` et `audioguide`. Une recherche en base (`ILIKE` sur
`%visit%`/`%guid%`/`%audio%`/`%tour%` + `%visite%`/`%guid%`/`%audio%` sur `code`/`name`) ne
remonte **aucun** de ces trois codes — ni en production, ni dans `seeds_data.sql`. Seuls des
codes de la famille `accessibility` (`acc_audio_description`, `acc_flexible_visit`,
`acc_visit_device`, `acc_sign_language`, `acc_tactile_guidance`, `acc_braille_or_audio_docs`,
`acc_guide_dog_welcome`, `acc_visual_audio_announce`) plus `boutique`/`tour_desk` remontent :
aucun « mode de visite ».

**Ce que ça casse réellement — pas un orphelinat silencieux, un blocage de sauvegarde.**
`object_amenity.amenity_id` est une FK `NOT NULL REFERENCES ref_amenity(id) ON DELETE CASCADE` :
il ne peut structurellement jamais exister de ligne « orpheline » qui référencerait un code
absent du catalogue. La preuve tient dans le bras `amenities` d'`object_workspace_safe_write_rpcs.sql` :

```sql
v_id := internal.workspace_uuid(v_row->>'amenity_id');
IF v_id IS NULL THEN
  SELECT id INTO v_id FROM public.ref_amenity WHERE lower(code) = lower(v_row->>'amenity_code');
END IF;
IF v_id IS NULL THEN
  RAISE EXCEPTION 'Unknown amenity reference: %', v_row USING ERRCODE = '23503';
END IF;
```

Le front (`object-workspace.ts`, `buildCharacteristicsRpcPayload`) envoie `{ amenity_code: code }`
pour chaque code sélectionné — jamais d'`amenity_id`. Tant qu'un code n'a pas de ligne
`ref_amenity`, la résolution échoue et la fonction lève `23503`. Or `characteristics` est un
module à **écriture groupée** (règle §48 single-owner citée dans `BlockVIS.tsx` : « tariffs are
edited in §13, opening hours in §14 ») — `amenities`, moyens de paiement et tags environnement
partagent le **même payload**. Cocher **un seul** des trois boutons « Visite libre / Visite
guidée / Audioguide » en §06 et sauvegarder faisait donc échouer **toute la sauvegarde** de la
fiche VIS, pas seulement la rubrique Visite. Vérifié en base : `SELECT count(*) FROM
object_amenity oa JOIN ref_amenity ra ON ra.id = oa.amenity_id WHERE ra.code IN
('visite_libre','visite_guidee','audioguide')` → **0**, sur un total de 6210 lignes
`object_amenity` — attendu, pas une coïncidence : la garde `23503` rend la chose impossible.

**Famille : `visit_mediation` (NEUVE), jamais `accessibility`.** Ce sont des modes de visite —
comment le visiteur parcourt le site — pas des aides d'accessibilité. Le catalogue porte déjà ce
rôle-là sous des codes `acc_*` dédiés et **distincts** : `acc_flexible_visit` (rythme/horaires
adaptables sur demande) et `acc_visit_device` (dispositif d'aide de visite accessible). Les
ranger sous `accessibility` **fausserait le filtre public d'accessibilité**, qui ne lit **que**
cette famille-là — et `nonAccessibilityAmenityCount()` (`editor-completion.ts`) exclut
explicitement `accessibility` du calcul de complétude §06 ; la réciproque doit rester vraie :
rien qui n'est pas une aide d'accessibilité ne doit s'y trouver. Aucune des 21 familles
existantes ne convenait davantage : `services` (bureau d'excursions, conciergerie, pressing…) et
`entertainment` (jeux de société, bibliothèque…) sont un fourre-tout hôtelier/loisirs, pas la
médiation d'un site de visite patrimonial/muséal. `visit_mediation` reprend le vocabulaire du
sous-titre §06 de l'éditeur lui-même (« Modes de visite et équipements de médiation »).

**Conventions reproduites** (bloc B-3/B-4 de `seeds_data.sql`, famille `accessibility`) : la
famille est semée par `INSERT INTO ref_code (domain='amenity_family', code, name, description)
... ON CONFLICT DO NOTHING` — la forme à 4 colonnes que suivent 20 des 21 familles existantes
(seule `accessibility` porte un `metadata` enrichi, non repris ici pour une famille à 3 membres).
Les équipements suivent le patron exact des 43 codes `acc_*` : `WITH family AS (...) INSERT INTO
ref_amenity (...) ... ON CONFLICT (code) DO UPDATE SET ...`. `scope='object'` (comme les 113
autres lignes `scope='object'` du catalogue — un mode de visite est une propriété du site visité,
jamais d'une chambre). `position` laissé `NULL`, comme toutes les familles/équipements ajoutés
après la passe de tri par popularité réelle (`migration_amenity_popularity_order.sql`, §73) —
`business`/`comforts`/`equipment`/`family`/`sustainable` et leurs membres portent déjà
`position=NULL` pour la même raison.

**Idempotence.** `ON CONFLICT DO NOTHING` (famille) / `ON CONFLICT (code) DO UPDATE` (équipements,
contrainte `ref_amenity_code_key`). Aucun `DROP` : rien n'est recréé dans ce fichier — pas de
risque de la classe Task 7 (un `DROP` incomplet qui abat un rejeu transactionnel).

### ⏳ PAS ENCORE APPLIQUÉE — packaging seul

Comme 18a, ce chantier est **packagé, pas déployé** ; le déploiement est fait par le contrôleur.

### Preuve TDD (menée en base LIVE, lecture seule + transactions annulées uniquement)

| Étape | Résultat |
| --- | --- |
| ROUGE (`tests/test_ref_amenity_visit_modes.sql` seul, `BEGIN…ROLLBACK`, avant migration) | `ERROR: P0004: A: visite_libre doit exister exactement une fois dans ref_amenity` |
| VERT (migration + test dans le même `BEGIN…ROLLBACK`) | tous les `ASSERT` passent, aucune erreur |
| REJEU (migration appliquée **deux fois** dans le même `BEGIN…ROLLBACK`, puis test) | `visit_mediation` : 1 ligne ; les 3 codes : 1 ligne chacun — aucun doublon |

Couverte par `tests/test_ref_amenity_visit_modes.sql` (étape **18b-test**, `ci_fresh_apply.sql`) et
par le step CI `ref_amenity visit modes test` (`.github/workflows/sql-fresh-apply.yml`).

### Front

Aucun changement front dans ce créneau. La rubrique « Équipements » du portail acteur pour les
sites de visite (type `VIS`) est un chantier distinct (Task 13) qui dépend de ce seed pour ne
plus buter sur `23503` dès qu'un mode de visite est sélectionné.

## 18c / 18d — Organisation de test à données isolées

`migration_test_org_isolation.sql` (la dimension) + `migration_test_org_seed.sql` (le corpus).
Spec : `docs/superpowers/specs/2026-09-04-test-org-isolated-data-design.md`.

### Pourquoi

Aucun moyen d'exercer la plateforme sur des données jetables : toute fiche créée pour essayer
une fonctionnalité entrait dans le corpus réel, devenait visible de tous, et **partait à l'API
partenaire**.

`org_config.access_scope = 'own_objects_only'` existe depuis §172 et **ne restreint rien** : une
policy distincte, `public_objects_published`, accorde `status='published'` au rôle `public`
(donc `anon` compris), par un autre chemin. Le périmètre était déclaré, pas appliqué.

### Ce que les migrations font

Un unique prédicat, écrit partout à l'identique :

```sql
o.is_test = (SELECT api.current_user_test_realm())
```

Une **égalité**, donc les deux sens à la fois — le corpus de test ne sort pas, et le compte de
test ne voit pas la production. Deux prédicats séparés auraient laissé un des sens s'oublier ;
c'est exactement ce qui est arrivé à `access_scope`.

`object.is_test` est dénormalisé mais **entretenu par trigger** depuis `org_config.is_test_org` :
l'organisation reste la source de vérité, la garde ne lit qu'une constante par ligne (pas de
jointure dans le chemin RLS le plus chaud, celui réécrit en ensembliste pour §35).

### Ce que le plan n'avait pas vu, et que les tests ont trouvé

| # | Trouvé par | Conséquence si non fermé |
| --- | --- | --- |
| `can_read_object` ne couvre que **15 policies de lecture sur 58** ; les 42 autres inlinent le contrôle de publication depuis §35 | revue avant application | media, contact_channel, descriptions, tarifs, horaires grands ouverts — *la fiche entière*, avec le test « la fiche est invisible » au vert |
| Le chemin **2C** de `current_user_extended_object_ids` (`access_scope = 'all_published'`) accorde tout le corpus publié | bloc C du test, passé rouge | rouvre à lui seul ce que `public_objects_published` venait de fermer |
| `object_deletion_log` ne portait aucune dimension de test | bloc G du test | supprimer une fiche de test publiait son id et son type au **flux de tombstones partenaire** (C-4) |

Les 42 policies sont réécrites **génériquement**, à partir du `qual` décompilé : on n'injecte que
le prédicat, chaque policy garde ses conditions propres. Un `DO` block **refuse de valider** s'il
reste une seule policy de lecture testant la publication sans prédicat de realm.

### L'API partenaire

Elle appelle en `service_role`, qui **court-circuite toute la RLS** : aucune des gardes RLS ne la
protège. Le prédicat est donc écrit dans les corps de fonction (21 emplacements), et testé
séparément.

### ✅ APPLIQUÉES EN PRODUCTION le 2026-09-04

| Vérification | Mesure |
| --- | --- |
| Flux partenaire complet (parcours du curseur) | 5 pages, **848 fiches servies, 0 de test** — exactement le corpus de production |
| Policies de lecture sans prédicat de realm | 0 |
| Matview de l'Explorer | 848 lignes = published non-test |
| Corpus de test | 271 fiches, **19 types couverts**, 200 acteurs fictifs |
| Compte de test simulé | 271 fiches de test visibles, **0 fiche réelle** ; fiche complète (localisation, description, contacts) |
| Fiche **creee** dans le bac a sable, puis publiee | `is_test` = true ; invisible de `anon` ; absente de l'API partenaire |
| `test_test_org_isolation.sql` | 9 blocs verts, **rouge avant application** |
| `test_test_org_seed.sql` | 7 blocs verts |

### La profondeur PAR TYPE — `migration_test_org_facets.sql` (18d0)

18d remplissait les tables **communes** (localisation, description, contacts, acteur, ouverture,
équipements, tarifs, classements) et s'arrêtait là. Les 270 fiches n'avaient donc **aucune ligne
de facette** : sentiers sans distance ni tracé ni étape, manifestations **sans date**, hôtels sans
chambre, restaurants sans carte. Le corpus était complet au sens du *nombre* de fiches et vide au
sens du *métier*.

La garde de 18d ne le voyait pas : elle vérifiait la profondeur **commune**, c'est-à-dire
exactement ce que le semeur construisait. *Une garde qui n'interroge que ce qu'on a fait ne dit
rien de ce qu'on a oublié* — même motif que les 42 policies inlinées de 18c.

- **Ordre** : 18d0 s'applique **avant** 18d, qui appelle `internal.seed_test_facets` depuis
  `seed_test_corpus`. C'est la seule façon que `rpc_reset_test_data()` resème aussi les facettes ;
  une passe de rattrapage séparée aurait disparu au premier « Réinitialiser » sans revenir.
- **Le registre décide** : `ref_facet_applicability` (+ `trg_assert_facet_applicable`). 7 types
  (COM, PCU, PNA, PRD, PSV, SPU, VIL) n'ont aucune facette et n'en reçoivent pas.
- **Piège relevé** : `object_iti.open_status` n'accepte que 4 des 7 codes de
  `ref_code_iti_open_status` — `not_managed`, `unknown` et `archived` sont refusés par le CHECK
  de la colonne.

| Type | Facettes semées |
| --- | --- |
| ITI | `object_iti` (distance, dénivelé, durée, boucle, statut, **tracé LineString**), 4 étapes géolocalisées, 1-3 pratiques, `object_iti_info`, 6 points de profil |
| FMA | `object_fma` (dates, horaires, récurrence) + **3 occurrences étalées** (passée, proche, lointaine) |
| ACT, ASC | `object_act` (durée, participants, difficulté, âge, encadrement) |
| HOT, HLO, CAMP, HPA, RVA | 3 types de chambre (capacités, surface, literie, prix) ; salle de réunion 1 fiche sur 2 |
| LOI | salle de réunion 1 fiche sur 2 |
| RES | une carte + 4 plats |

Le bloc I de `test_test_org_seed.sql` garde tout cela, et sa moitié générique est **pilotée par le
registre** : si un type gagne une facette demain et que le semeur l'ignore, il rougit sans qu'on
touche au test. **Non-vacuité prouvée par sabotage** — les 5 assertions rougissent quand on
détruit tour à tour étapes, tracé, dates, chambres et cartes.

### Creer une fiche DANS le bac a sable

C'est la condition d'un bac a sable utile — on n'y vient pas pour lire — et le chemin le plus
fragile du cloisonnement, parce qu'il repose sur un **enchainement de triggers** :

```
rpc_create_object
  -> trg_auto_attach_object_to_creator_org   (AFTER INSERT sur object : pose object_org_link is_primary)
     -> trg_object_org_link_is_test           (AFTER INSERT sur object_org_link : marque object.is_test)
```

Si l'auto-rattachement cesse un jour de poser `is_primary`, les fiches creees dans le bac a sable
**naitront en production** — publiques des leur publication, et servies a l'API partenaire, sans
aucune erreur. Le bloc I de `test_test_org_isolation.sql` garde precisement cela : creation,
publication, puis verification par `anon` **et** par `service_role`.

### L'identité d'acteur traverse les organisations (correctif 18c-bis)

Un utilisateur est relié à des fiches **par son e-mail** — `api.user_actor_ids()` joint
`actor_channel.kind='email'` sur l'e-mail de session. Ce chemin (1a/1b du read gate) **ignore
complètement l'organisation**, donc il ignorait aussi le realm : le prédicat n'avait été posé que
sur le chemin 2C.

Les deux sens fuyaient, mesurés sur la base live :

| Croisement | Avant | Après |
| --- | --- | --- |
| Testeur dont l'e-mail est celui d'un acteur **réel** | voyait la fiche de production `LOIRUN00000000VI` | 0 fiche réelle |
| Utilisateur de production dont l'e-mail est posé sur un acteur du **bac à sable** | voyait la fiche de test `PNATST0000000012` | 0 fiche de test |

Le second n'a rien de théorique : **poser un e-mail sur un acteur du bac à sable est exactement ce
qu'on y fait pour éprouver le portail acteur** (§228).

**Le correctif filtre l'UNION ENTIÈRE en un seul point** — un `JOIN object … WHERE o.is_test =
(SELECT api.current_user_test_realm())` posé sur le résultat des 5 chemins, plutôt qu'un prédicat
répété chemin par chemin qui se serait re-oublié au prochain chemin ajouté. Le prédicat inline de
2C disparaît, devenu redondant.

**L'écriture passait par le même trou** : `api.is_object_owner` s'appuie sur `user_actor_ids()` et
renvoyait `true` sur une fiche de production pour un compte de test. L'`UPDATE` direct ne touchait
0 ligne — mais **par effet de bord** de la policy SELECT, pas par une garde : un RPC
`SECURITY DEFINER` qui consulte `is_object_owner` puis écrit n'aurait eu aucun filet. La garde
porte désormais le prédicat. `user_can_write_canonical` était déjà sain (il exige le lien d'ORG).

**Découverte annexe** : les e-mails d'acteurs sont **uniques globalement** (« Email … is already
used by actor … »). Cela limite la portée du croisement — un même e-mail ne peut pas être porté
par un acteur de chaque côté — mais ne l'empêche pas, puisqu'il suffit qu'un *utilisateur* d'un
realm porte l'e-mail d'un *acteur* de l'autre.

Bloc J de `test_test_org_isolation.sql`, **non-vacuité prouvée par sabotage** : en restaurant la
forme d'avant (prédicat sur le seul 2C), le bloc rougit.

### Ouvrir un compte de test

Aucun code supplémentaire : l'ORG « Bac a sable (organisation de test) » apparaît dans le
sélecteur d'organisation de **/settings > Équipe**. On y invite un compte par e-mail ; l'invité
choisit son propre mot de passe via `/set-password`, comme pour toute autre organisation.

Comptes **dédiés** : pas de double appartenance. Le realm se calcule par utilisateur, pas par
session — un compte présent dans les deux mondes serait de test partout, y compris sur les
fiches réelles.

### Remise à zéro

`api.rpc_reset_test_data()` — superuser plateforme, **sans argument** (la cible est constante, on
ne peut pas la pointer sur une organisation de production), et refus si l'ORG visée n'est pas
`is_test_org`. Exposée dans **/settings > Corpus de test**, avec confirmation par saisie.

La purge porte sur `is_test`, **pas sur le préfixe d'id** : une fiche créée à la main dans le bac
à sable doit disparaître aussi, et une fiche de production ne doit pas disparaître parce qu'elle
porterait un id malheureux.

### Ordre de déploiement

1. `migration_test_org_isolation.sql` (18c) — **en dernier dans le manifeste** : sa réécriture
   générique des policies doit voir toutes les policies déjà créées.
2. Les changements voulus sur les fonctions, **rebasés sur leurs définitions
   actuellement installées**, livrés par une nouvelle migration à empreintes
   contrôlées selon la règle générale en tête de ce document. L'ancienne recette
   d'extraction directe depuis `api_views_functions.sql` est retirée pour toutes
   les fonctions : ses corps de bootstrap peuvent précéder plusieurs migrations.
   `tools/sql/extract_functions.cjs` ne produit plus que du JSON de comparaison.
   Pour l'Exploreur, exécuter `tests/test_explorer_filter_contract.sql` sur la base
   de recette après la dernière migration.
3. `migration_explorer_rls_setbased.sql` (chemin 2C), `migration_cards_batch_authorize_definer.sql`,
   `migration_partner_tombstone_feed.sql`.
4. `migration_test_org_seed.sql` (18d).

## Integration portail et bac a sable — 2026-09-04

Le portail conserve 18a et le seed des modes de visite 18b. Le bac a sable utilise
18c (isolation), 18d0 (facettes) puis 18d (corpus), apres le portail.
La migration du portail conserve le filtre de realm sur les cinq chemins de lecture
historiques, sur la portee explicite du portail et sur le lien owner, en plus du refus
d'ecriture canonique pour la persona actor. Le bloc J du test d'isolation est rejoue
apres les deux migrations pour verifier que le portail ne rouvre pas le pont e-mail.
Les numeros des anciens rapports restent des reperes historiques de leurs branches.

La CI a egalement revele que `migration_explorer_name_relevance.sql` est le dernier
definisseur de `get_filtered_object_ids` : le filtre de realm et le contournement
de la MV pour un compte de test y sont conserves, comme dans `api_views_functions.sql`.

## 18e — Permission du bloc CRM Accès portail — 2026-09-04

Appliquer `supabase/migrations/20260904060259_actor_portal_access_permission.sql`
avant le déploiement de l’interface et de la route `/api/crm/actor-access`.
Le manifeste de création utilise la copie identique
`Base de donnée DLL et API/migration_actor_portal_access_permission.sql`, puis
`tests/test_actor_portal_access_permission.sql` (fixtures annulées par ROLLBACK).

La permission `manage_actor_portal_access`, catégorie CRM, apparaît dans
Administration → Équipe → Permissions par rôle métier, sous le libellé
« Gérer l’accès au portail prestataire ». Elle n’est accordée à aucun rôle par défaut.
Seuls les superutilisateurs plateforme (`super_admin` / propriétaire `owner`, selon
la définition existante) voient initialement le bloc. Cocher Éditeur permet ensuite
de le déléguer aux éditeurs de l’organisation. Les exceptions individuelles existantes
fonctionnent également. Le périmètre CRM de chaque acteur reste vérifié côté serveur.

En l’absence du RPC ou en cas de refus, le bloc est masqué ; la route refuse les
quatre opérations, y compris la lecture du statut. La migration est rejouable sans
effacer les permissions accordées ultérieurement. Aucun compte portail n’est modifié.

Validation du 2026-09-04 : 130 tests Jest ciblés passent (route, service, carte et
fiche CRM, matrice et tiroir des permissions), ainsi que `tsc --noEmit`. Le test SQL
transactionnel passe sur la base connectée, puis le manifeste complet et ses tests
passent en CI sur une base vierge : [run 33843400996](https://github.com/D-OTIsud/Bertel/actions/runs/33843400996),
commit `cea707a`. La migration incrémentale a ensuite été appliquée en base.
Le masquage côté interface et la garde de route nécessitent le redéploiement de l’application.

Contrôle après application : catalogue et RPC présents, zéro octroi actif par rôle
et zéro exception individuelle. Le graphe DB a été régénéré avec les fonctions et
policies du catalogue vivant ; l’export `tbls` ayant dépassé 180 secondes, le relevé
existant des tables a été conservé (cette migration ne change ni table, ni colonne, ni FK).

## 18f — Découverte publique du bac à sable — 2026-09-04

`https://bertel.re/?test=true` ouvre `/test`, sans identifiants. Le lien discret
« Essayer l’espace de test » du login utilise cette même entrée. `/login?test=true`
fonctionne également. Le bandeau propose « Quitter le test ».

La migration `supabase/migrations/20260904062635_public_sandbox_entry.sql` a été
appliquée en base ; sa copie canonique `migration_public_sandbox_entry.sql` et le
test transactionnel `tests/test_public_sandbox_entry.sql` sont ajoutés au manifeste.
Le premier appel à `/api/sandbox/session` prépare une identité de découverte
partagée, marquée exclusivement via Auth Admin, membre contributeur de l’ORG de
test. Aucun e-mail n’est envoyé. Aucun compte de travail n’est converti, aucun rôle
administrateur ni permission portail n’est accordé. Les fiches fictives sont
modifiables ; CRM en écriture, administration et remise à zéro restent fermés.

Le serveur vérifie ce périmètre avant d’émettre une session. Les RPC de préparation
ne sont exécutables que par `service_role`. Le marqueur signé `app_metadata` garde
le realm de test même après révocation de l’appartenance (jamais `user_metadata`).
La clé serveur existante `SUPABASE_SERVICE_ROLE_KEY` reste nécessaire, comme pour
les autres routes Admin ; aucune clé supplémentaire n’est requise.

Dans le navigateur, tokens et cache de découverte utilisent des clés distinctes,
dans `sessionStorage`. La session de travail en `localStorage` reste intacte, ainsi
que les autres onglets. Entrée et sortie rechargent la page pour reconstruire les
clients avec le bon stockage. Une erreur de vérification du realm bloque l’ouverture.

Validation : les assertions SQL passent sur la base connectée et sont annulées par
ROLLBACK. Le parcours navigateur local utilise des réponses Auth simulées : il
vérifie le lien, l’entrée directe, le stockage séparé, la récupération après erreur
et la sortie. L’émission d’une session Auth réelle doit être confirmée après
redéploiement : aucune clé Admin n’est disponible dans l’environnement local de test.

Résultats du 2026-09-04 : 44 tests Jest ciblés passent ; le build de production
(`npm run build`) passe sur un checkout propre du commit `2debe19`, avec `/test`
et `/api/sandbox/session` présents. Le manifeste SQL complet et ses régressions
passent en CI : [run 33845734056](https://github.com/D-OTIsud/Bertel/actions/runs/33845734056).
Le graphe DB a été rafraîchi avec les fonctions/policies vivantes et une extraction
ciblée de `internal.sandbox_discovery_identity` depuis `pg_catalog` (export tbls
trop long). La prévisualisation a confirmé l’entrée, la sortie et la préservation
du stockage de travail, avec Auth simulée. Le cache de développement de la
prévisualisation n’a pas été utilisé pour valider le build de production.

## Listes personnelles, mise à la une et cycle de vie — 2026-09-07

SQL appliqué en production le 7 septembre 2026. La migration ciblée est
`supabase/migrations/20260907044528_listes_personnelles_une_cycle_vie.sql` ;
le retour arrière est `Base de donnée DLL et API/rollback/rollback_listes_personnelles_une_cycle_vie.sql`.
Le manifeste frais applique cette migration puis `tests/test_listes_cycle_vie.sql`
et `tests/test_listes_dynamic_cover_realm.sql` en étape 19d, après les fixtures
des anciennes permissions de listes.

La route d'envoi et la base doivent être publiées ensemble :
`mark_list_sent(uuid, uuid)` devient réservée au serveur après acceptation SMTP.
L'ancienne signature `mark_list_sent(uuid)` est retirée. Le retour arrière SQL
nécessite aussi le retour arrière de l'interface et de la route serveur.

Préflight en lecture seule du 7 septembre à 05:09 UTC, projet
`ryycrdhlkmzpxwwwwupy` : 12 listes, dont 10 dépassant 21 jours d'inactivité,
aucune dépassant un an, aucun lien activé, 12 couvertures explicites vides.
`pg_cron` est installé. Ces comptes ont été confirmés avant application à
06:48 UTC, puis après application à 06:53 UTC : 12 listes conservées,
10 archivées, aucune suppression. Ils ne prouvent pas l'exécution quotidienne
du job. La migration programme
`purge-expired-lists` à 04:00 UTC, sans exécuter de purge immédiatement.

Le déploiement doit utiliser seulement la migration ciblée, après revue des
résultats et des sauvegardes habituelles, sans rejouer le manifeste complet.
Les listes à la une sont exemptées de rétention ; les autres sont archivées
à 21 jours, puis supprimées à un an depuis la dernière activité métier.
L'archivage conserve les règles existantes des liens publics.

Consulter `docs/listes-cycle-vie.md` pour les règles, la validation locale et
les limites connues, les sauvegardes et les preuves d'application. La version
`20260907044528` est enregistrée dans l'historique Supabase ; les privilèges de
la nouvelle signature et l'unicité du job actif ont été contrôlés en lecture seule.
Le déploiement de l'application et de sa route d'envoi via Codify reste à réaliser.

## Publication des autres changements prêts — 2026-09-07

Le même lot de code inclut les paramètres SMTP, l'expéditeur des notifications
CRM, la traduction IA dans l'éditeur et le portail, et les pages de paramètres.
Les validations locales déjà réalisées sont conservées ; aucune nouvelle
campagne Claude, aucun e-mail réel et aucun appel au fournisseur IA n'ont été
lancés pour la publication.

Deux migrations supplémentaires ont été appliquées individuellement, sans
rejouer le manifeste complet, puis enregistrées dans l'historique Supabase :

- `20260906031607_smtp_settings` : table de configuration SMTP, RPC admin et
  lecture du secret réservée au serveur. Aucun paramètre ni secret inséré.
- `20260906034134_task_notification_creator_sender` : le drain reçoit
  l'identité du créateur initial de la tâche pour l'expédition.

Les prérequis Vault/RBAC/CRM ont été vérifiés et les définitions des fonctions
existantes sauvegardées localement avant application. Le contrôle du catalogue
à 06:55 UTC confirme RLS, restrictions des RPC à `service_role`, présence du
créateur dans la fonction de drain et les deux versions de migration.
Voir `docs/smtp-settings.md` et `docs/ai-translation.md` pour le fonctionnement
et les limites restantes. Le lot de préparation des réseaux sociaux appartient
à une tâche distincte encore en cours et n'est pas inclus dans cette publication.

Le graphe DB et la référence HTML ont été régénérés après application : fonctions
et policies complètes du catalogue vivant, tables Listes et SMTP relues intégralement.
L'export global tbls ayant dépassé 90 secondes, les autres tables conservent leur
snapshot antérieur. La portée exacte est consignée dans
`db-graph-out/REFRESH_20260907.md` ; les pages `dbdoc/` restent des sorties locales
régénérables conformément au `.gitignore` du dépôt.

Le premier contrôle CI de cette publication a appliqué le manifeste complet,
puis échoué en rejouant après 19d le contrat historique de `test_object_list.sql`
(brouillons internes et lecture des listes des collègues). Ce test est conservé
dans le manifeste juste avant 19d. Le contrôle final du workflow exécute les
tests du cycle de vie et des couvertures/realms, conformes aux nouvelles règles.
Cette correction concerne uniquement l'ordre des vérifications d'installation ;
elle ne nécessite aucune nouvelle migration en production.
L'ordre corrigé a été vérifié sur PostgreSQL local : contrat historique avant
la migration, puis S0–S14 et les cas dynamique/couverture/realm après migration.
Les fixtures, les claims et les changements locaux sont annulés par rollback.

## 19f — Inbox des propositions de listes — 2026-09-07

La migration `supabase/migrations/20260907085838_list_feature_notifications.sql`
ajoute l'espèce `list_feature_requested` à `app_notification`. Une proposition
notifie les administrateurs actifs de rang au moins 30 de l'ORG exacte, ainsi que
les superusers plateforme. Le payload est strictement
`{list_id, list_name, org_object_id}` ; `task_id` reste `NULL` et aucun CRM task
n'est créé.

Cette espèce est seulement dans l'inbox. `api.claim_unmailed_notifications` et
l'index de file e-mail continuent de ne sélectionner que
`crm_task_assigned` et `fiche_submission_reviewed`, donc une proposition ne peut
pas être envoyée par SMTP. Les reprises de proposition et le backfill sont
dédupliqués. Une acceptation, un refus, ou la suppression/purge de la liste retire
les lignes inbox ; une proposition devenue archivée ou dont le reviewer a perdu le
droit est masquée dynamiquement de `items` et de `unread_count`.

Les trois grilles de listes émettent aussi `has_active_share_link`, calculé de
`share_enabled`, du token et de l'expiration. `status = 'shared'` conserve sa
signification éditoriale et historique : il ne doit jamais servir de preuve qu'un
lien de capacité est encore actif.

Vérifier hors ligne le refus des simulations par le lanceur. Cette commande utilise des doublures sans connexion et ne valide pas les notifications.

```powershell
node --test tools/sql/apply.test.cjs
```

Réserver `tests/test_list_feature_notifications.sql` à une instance jetable,
isolée et vérifiée selon la procédure de [mise à jour](#incremental-update-order).
Ne jamais utiliser un projet lié pour cette répétition. Le manifeste frais l'insère après
19d, car il dépend de `app_notification` (16z/18a) et du contrat de listes 19d.

Appliquée en production le 7 septembre 2026, projet `ryycrdhlkmzpxwwwwupy`,
version `20260907085838`, après validation de la migration et de ses fixtures
dans une transaction annulée. Le contrôle à 09:17 UTC confirme l'historique,
RLS sur l'inbox, les helpers internes interdits aux clients et à `service_role`,
le champ de partage actif, 15 listes conservées et aucun claim e-mail de
proposition. Le déploiement du front-end via Codify reste à réaliser.

## 19g–19h — Documents actifs des fiches — 2026-09-08

Les migrations `20260908051913_active_object_documents.sql` et
`20260908053837_attach_classification_evidence.sql` ont été appliquées le
8 septembre 2026. Le manifeste frais les applique après les notifications
et avant le rafraîchissement final des vues matérialisées.

La RPC `api.get_active_object_documents(text)` vérifie le droit d'édition sur
la fiche et renvoie ses documents actifs, groupés en documentation juridique
et justificatifs de classement ou de label. Les documents expirés, futurs ou
inactifs sont exclus. L'interface ajoute une carte compacte qui ouvre leur liste
dans une modale ; sa disponibilité dépend du déploiement du front-end.

Le fichier public de la seconde migration conserve uniquement le filtrage
générique des dates et statuts. Les 64 affectations réelles de justificatifs ont
été appliquées séparément ; leur SQL exact est conservé localement sous
`outputs/private-data-migrations/`, exclu de Git. Ne pas rejouer cette affectation
ni les migrations déjà enregistrées en production.

Validation : contrôle des autorisations de la RPC et d'un document expiré sur
la base ; typecheck et 36 tests frontend ciblés réussis sur le checkout de
publication. Aucun appel supplémentaire au fournisseur IA.

## 19i — Notifications des propositions internes — 2026-09-11

La migration `supabase/migrations/20260911152231_internal_pending_change_notifications.sql`
ajoute `pending_change_submitted` à la cloche et à l'outbox e-mail existante.
Le déclencheur sur `pending_change` couvre les propositions internes dont
`submission_id` est nul. Le portail garde ses notifications de vérification.

Une seule notification reste ouverte par destinataire, fiche et auteur tant
qu'une rubrique attend une décision. Une validation partielle conserve son
identité et ses états de lecture/envoi ; la dernière résolution ou suppression
la retire. Les destinataires suivent les droits effectifs de modération et le
realm de la fiche, en excluant l'auteur. Ces droits sont revérifiés à la lecture
et avant de réclamer un e-mail. Aucun nom de personne n'est figé dans le payload.

Déployer d'abord l'application qui reconnaît la nouvelle espèce, puis appliquer
la migration ciblée : un ancien drain ne sait pas rendre ce type d'e-mail.
La migration ne configure pas SMTP et ne crée pas d'alertes historiques.
L'absence de SMTP laisse les e-mails en attente dans l'outbox.

Le manifeste frais applique cette étape après 19h. Le test transactionnel
`Base de donnée DLL et API/tests/test_internal_pending_change_notifications.sql`
vérifie les destinataires, la déduplication, le cycle de modération, les contrats
cloche/e-mail et la non-régression du portail. Le workflow SQL le rejoue après
l'installation complète. Les soumissions simultanées et la résolution concurrente
doivent aussi être vérifiées avec deux connexions sur une base de test.


## Consolidation SQL partenaire — 2026-11-05

La consolidation sur master conserve ses évolutions récentes (notifications Listes 19f, documents 19g/19h, propositions internes 19i, dashboard/realm et historique). Trois migrations partenaires qui manquaient au dépôt sont ajoutées avec leurs inverses et tests :

- **R2a** : `supabase/migrations/20261019145445_partner_admission.sql`, immédiatement après `migration_partner_rate_limit.sql`. `api.partner_admit` réunit authentification et quota dans une courte transaction INVOKER service-role-only. L'authentification reste fail-closed ; seule la panne du quota reprend la politique fail-open existante. Les lectures lourdes restent hors de cette transaction. Test : `tests/test_partner_admission.sql`.
- **19j** : `supabase/migrations/20261019142132_partner_api_identity_initplan.sql`, après les dernières définitions portail et actor realm. Courriel évalué une fois et sortie anticipée seulement si uid ET e-mail sont absents. Maintient les chemins email-only/uid-only, le realm et les ACL. Test : `tests/test_partner_identity_gate.sql`. Le corps canonique portail porte aussi cette sortie anticipée.
- **19k** : `supabase/migrations/20261019151241_partner_resource_render_reuse.sql`. Neuf substitutions gardées dans `get_object_resource`, réutilisation locale des lignes contacts/médias/capacités/équipements, sans cache inter-requêtes ni raccourci d'autorisation. La source canonique master reçoit ces neuf fragments seulement. Test : `tests/test_render_reuse.sql`.

Le numéro 19f de l'ancien document partenaire est remplacé par 19j pour ne pas réutiliser le créneau déjà affecté aux notifications Listes. Les fichiers de migrations gardent leurs versions historiques. Le contenu historique de `docs/PARTNER_API_IDENTITY_PERFORMANCE_ROLLOUT.md` rapporte des mesures et applications antérieures ; cette consolidation ne prétend ni les rejouer ni établir l'état actuel de production.

**Fresh bootstrap uniquement** : 19k restaure le prédécesseur par l'inverse, capture un oracle `pg_temp` dans la même session, applique l'optimisation puis compare les JSON et fixtures. Ne jamais utiliser cette séquence inverse/capture/forward sur une API vivante. L'oracle conserve les autres évolutions du builder master ; ce n'est pas une copie ancienne complète.

**Installation incrémentale** : respecter l'historique Supabase de la cible ; ne pas rejouer une migration déjà enregistrée. Admission SQL doit précéder le nouveau gateway ; pour un rollback, restaurer d'abord l'ancien gateway puis `rollback_partner_admission.sql`. Identité et render possèdent leurs scripts inverse gardés dans `Base de donnée DLL et API/rollback/`. Toute définition plus récente doit être rapprochée avant un inverse. Après un rejeu manuel de sources anciennes portail/realm/RLS, remettre les migrations finales dans l'ordre documenté.

**Déjà master, non recopié** : les préparations places/rooms v1 `20261026102125`/`20261026102949` sont présentes et identiques aux copies locales récentes. Ne pas remplacer SURF2/SURF3 par ces scripts upgrade-only : ils portent des gardes du catalogue vivant et de nouveaux contrats ; les tests historiques de surface gardent l'ancien régime. La présente consolidation ne les applique pas et ne valide pas leur déploiement. Aucune donnée d'import privée, candidat expérimental ni ancien graphe DB n'est intégré ici.

**Validation et limites** : aucune connexion production. Parsing SQL/PLpgSQL local, cohérence des neuf fragments et des inverses, existence/ordre des includes ; l'exécution de toutes les fixtures et d'un fresh bootstrap PostgreSQL isolé reste à réaliser avant de certifier la convergence runtime. Les nouveaux constats d'audit des droits sont consignés séparément, sans correctif ajouté à ce lot.

Résultat local de la consolidation : pglast 8.4 valide le SQL des 12 fichiers ajoutés/modifiés, les fonctions procédurales modifiées et les quatre blocs DO d'admission séparément ; 224 includes existent et l'ordre des dépendances est vérifié ; les neuf fragments inverses restaurent exactement la définition master initiale du builder après normalisation LF ; `git diff --check` passe. Aucun exécutable PostgreSQL/Docker local n'était disponible. Ces contrôles de source ne remplacent pas les tests d'exécution.

## 20a — Socle photo seul pour installation fraîche

`Base de donnée DLL et API/partner_photo_album_fresh_install.sql` est une
initialisation **neuve uniquement**, après les dernières migrations canoniques
portail, CRM, realm, notifications et lecteurs publics. Ce fichier ne constitue
pas une migration universelle vers une base existante. Sa garde refuse un
contrat album déjà présent, même une seule des 53 nouvelles signatures ou un
artefact partiel, et toute divergence des quatre prédécesseurs partagés de
soumission/modération. Aucun lecteur public de master n'est redéfini.

Le socle déclare les fonctions finales du contrat photo, ses trois tables
privées, les reçus CAS office, les index, les deux triggers de proposition et
les six restrictions DML photo. Il garde les mutations acteur fermées, l'analyse
photo désactivée et non configurée, l'ancien classement et l'expéditeur CRM
générique fermés. Il n'installe aucun lot carte, menu, séjour ou horaires et ne
normalise aucun objet ni photo. L'ouverture acteur demeure un cutover explicite
distinct ; elle ne résulte pas d'une installation fraîche.

Le manifeste exécute dans la même session psql la capture synthétique des
lecteurs/JSON publics, le socle puis leur comparaison intégrale. La suite
transactionnelle photo vérifie ensuite les signatures et droits, la fermeture,
les reçus CAS/rejeux, les refus de portée et un recours photo privé non vide :
lecture acteur, fermeture explicite, lecture office après recours lié et refus
pour un autre office/acteur. Les chemins photo et pièce jointe CRM restent
distincts. Le workflow SQL la rejoue réellement après l'installation complète,
sans option oubliée ou identifiant opérateur.

Un contrôle commun du catalogue vérifie les 57 sources, signatures, attributs,
configurations et ACL exactes, y compris les droits requis. Il atteste aussi les
colonnes, contraintes FK/CHECK, index et ACL des trois tables, les expressions,
commandes et rôles des sept policies ciblées, les triggers et les deux index
publics. Il s'exécute avant le COMMIT de l'initialiseur et dans les tests. Dix
altérations transactionnelles jetables doivent être refusées : retrait d'un
droit requis, ajouts anon/service_role, configuration, policy homonyme permissive,
expression/rôles affaiblis, FK/CHECK/index manquant et type de colonne modifié.

### Base photo déjà activée

Ne rejouer **ni** cet initialiseur, **ni** le paquet historique du 5 novembre,
**ni** une fermeture/réactivation pour aligner les fichiers du dépôt. Le contrôle
`Base de donnée DLL et API/checks/check_partner_photo_album_existing.sql` est
strictement en lecture seule et se termine par ROLLBACK. Il reconnaît les sources
et attributs du contrat déjà actif avec ce même contrôle intégral du catalogue.
Il exige les écritures acteur ouvertes et une analyse OFF comme dans l'état livré ; il ne change jamais ces états.

Un succès permet de documenter l'adoption du socle dans la traçabilité de la
cible existante, sans répéter ses DDL et sans inventer une entrée d'historique.
Une divergence impose un delta revu et testé sur une copie isolée. Le paquet
historique, ses empreintes et les preuves opérateur gardent leur provenance
distincte. Les données, liens Storage et reçus existants doivent rester intacts.


## Invariant du realm dérivé — 2026-11-06 (packaging, non déployé)

La migration ciblée est `supabase/migrations/20261106083901_object_realm_derived_write_guard.sql`, générée par la CLI Supabase et intégrée à 18c pour les installations fraîches. Elle ne modifie aucune policy ni aucun lecteur public. Les décisions existantes de création, publication, appartenance et écriture canonique restent celles des chemins autorisés.

`object.is_test` doit correspondre à la propre configuration d’une ORG, sinon à la configuration de son ORG primaire, sinon à `false`. Le trigger refuse une valeur contradictoire sur INSERT ou UPDATE avec SQLSTATE `42501` et détail `object_realm_is_derived`. Une création ordinaire garde le défaut `false`, puis l’auto-rattachement existant classe atomiquement le brouillon d’un membre du bac à sable. Les changements légitimes passent par le lien primaire ou par la configuration d’ORG ; une bascule de `is_test_org`, la suppression d’une configuration ou le déplacement de sa clé `org_object_id` synchronise dans la même transaction les anciennes et nouvelles ORG ainsi que leurs enfants primaires actuels. Quand la source disparaît, la règle existante s’applique : autre source primaire éventuelle, sinon `false`. Une suppression interne d’ORG par FK CASCADE applique la même règle aux enfants qui survivent. Cela n’élargit pas le RPC applicatif de suppression définitive, qui continue de refuser les ORG. Les tombstones historiques conservent leur classification au moment de la suppression, y compris après ces opérations.

Le seed et son bootstrap ORG transmettent la dérivation canonique courante à l’INSERT de leurs UPSERT. PostgreSQL exécute BEFORE INSERT avant ON CONFLICT : le défaut false ne convient donc pas au rejeu d’un identifiant déjà rattaché au bac à sable. Un nouvel identifiant dérive encore false, puis le lien primaire le classe. La garde INSERT/UPDATE ne possède aucune exception pour ce cas.

Les transitions des sources prennent des verrous advisory transactionnels par identifiant d’ORG trié, puis un verrou SHARE sur chaque ligne ORG, puis synchronisent les objets concernés dans l’ordre de leurs identifiants. La garde d’objet ne prend aucun verrou de source puisqu’elle possède déjà sa ligne dérivée. Une suppression d’objet en cascade ne resynchronise pas la ligne disparue. En isolation REPEATABLE READ, une source devenue obsolète échoue par `40001` et nécessite le rejeu de la transaction complète. Les identifiants et signatures des cinq fonctions existantes, leurs propriétaires et ACL sont préservés par CREATE OR REPLACE ; leurs relations sont qualifiées et `pg_temp` est placé en dernier. Les deux nouveaux helpers de garde/verrouillage ne sont pas exécutables par PUBLIC, anon, authenticated ou service_role. Aucun paramètre de session ne contourne l’invariant.

### Upgrade ciblé et contrôles

1. Faire passer le workflow SQL fresh-apply complet sur le commit de release. Relever, en lecture seule sur la cible, l’historique Supabase, les cinq définitions remplacées, leurs propriétaires/ACL et les triggers correspondants ; rapprocher toute définition plus récente avant application. La seule lecture ciblée faite durant ce packaging a trouvé zéro objet incohérent selon la règle prospective ; ce constat n’est pas une preuve de déploiement.
2. Vérifier que le nombre de lignes de `public.object` dont `is_test IS DISTINCT FROM api.object_expected_is_test(id)` est nul **après avoir rapproché la règle prospective** : propre org_config, puis lien primaire, puis false. Le helper antérieur ignorait la propre configuration d’une ORG ; il ne suffit donc pas comme préflight du nouveau contrat. La migration refait ce contrôle prospectif en SQL indépendant sous verrou et refuse toute divergence sans corriger de données. Elle corrige d’abord, dans sa même transaction et avant l’installation du trigger, le seul fragment INSERT/VALUES du semeur existant. Les deux corps prédécesseurs connus sont gardés par leurs md5 (canonique et variante live avec seed_test_media), avec cibles exactes après substitution ; un corps inconnu fait échouer toute l’opération. Si le semeur n’existe pas encore sur une base fraîche, sa source corrigée est installée par 18d. Aucune migration CLI ultérieure n’est requise pour rendre l’upgrade sûr.
3. Appliquer seulement ce fichier d’upgrade via le flux Supabase du projet, en respectant son historique ; ne pas rejouer le manifeste frais ni toute la source 18c sur une cible existante. Il ouvre sa propre transaction, borne l’attente de verrou à 500 ms et la durée à 15 s, et verrouille les trois tables de sources/dérivés avant le préflight. Une contention fait échouer entièrement l’opération : choisir une autre fenêtre après analyse, sans retirer les gardes. Ne pas enregistrer une version déjà appliquée.
4. En postflight lecture seule, confirmer la version enregistrée, la présence du trigger `trg_guard_object_is_test`, les signatures/attributs/ACL attendus, et zéro divergence avec le nouveau helper. Vérifier également que les corps des lecteurs publics et les policies n’ont pas changé. Le rechargement du schéma PostgREST est inclus. Les tests de comportements et de concurrence utilisent une base jetable, avec témoins synthétiques, jamais des comptes réels.

Un échec de transaction ne laisse aucun changement. Après application, toute récupération conserve l’invariant : analyser la source canonique et livrer un correctif en avant. Ne pas supprimer la garde ni restaurer un ancien corps qui autorise une classification indépendante.

### Validation et limites du packaging

Le test transactionnel versionné exerce des écrivains autorisés A/B/test, une édition ordinaire positive, le refus atomique des contradictions dans les deux sens, une valeur cohérente, la création d’un brouillon avec auto-rattachement, des sources temporaires trompeuses, un super_admin qui bascule la configuration, les changements de lien primaire et de clé objet, la suppression et le déplacement d’une configuration avec refus contradictoires associés, une cascade d’ORG laissant un enfant survivant, et des témoins publics/partenaires/tombstones non vides. Le workflow le rejoue après le manifeste complet pour détecter les redéfinitions ultérieures. Le test séparé `tests/test_object_realm_seed_replay.sql`, placé après 18d et rejoué en fin de CI, exige le vrai corpus non vide, reproduit l’échec de l’ancien caller dans une sous-transaction annulée, rejoue le bootstrap ORG et le vrai seed complet deux fois, puis compare identifiants, realm et nombres de lignes filles.

Sur PostgreSQL 17 local isolé, le prédécesseur a reproduit le défaut puis l’upgrade, le test transactionnel et quatorze scénarios à deux connexions ont passé : config/lien dans les deux ordres, insertion de configuration absente dans les deux ordres, écriture directe en attente d’une bascule, REPEATABLE READ obsolète, déplacements croisés, suppression en cascade d’un objet concurrente à une bascule, suppression/déplacement de source contre changement de lien dans les deux ordres, et écritures directes en attente de ces transitions. Le harnais local exécute les vraies fonctions de maintenance, le vrai auto-rattachement et le vrai lecteur de tombstones ; ses helpers d’autorisation et son sérialiseur de ressource sont simplifiés. Il ne remplace pas la CI Supabase complète, qui reste requise avant intégration. Les deux variantes exactes du patch du seed, leurs propriétaires/ACL/attributs conservés, le rejeu idempotent et le refus d’une dérive inconnue ont aussi été exécutés sur PostgreSQL 17 local. Aucune mutation de production n’a été effectuée. Le graphe DB issu du catalogue vivant n’est pas présenté comme mis à jour avant déploiement.
## Documents légaux privés — DB07 (préparé, non déployé)

Le lot et les préconditions de bascule sont décrits dans [le dossier de release DB07](releases/2026-11-06-private-object-documents.md). L’upgrade ciblé est `supabase/migrations/20261106105258_private_object_document_access.sql`, après les deux migrations de documents actifs du 8 septembre. Le manifeste frais l’applique puis exécute `tests/test_private_object_document_access.sql`. La CI rejoue ce test à la fin du manifeste.

Cette migration change des fonctions et une policy restrictive, sans déplacer ni supprimer de fichier, sans modifier les lignes Storage ou la visibilité d’un bucket. Elle ne ferme donc pas à elle seule les anciennes URLs publiques. Le transfert physique, la réécriture ciblée des références puis le retrait des seules sources classées exigent le plan opérateur privé et leur propre validation. Ne pas rejouer le manifeste frais sur une cible existante.


## 20b — Droits actuels des objets — packaging du 6 novembre 2026

La source finale `Base de donnée DLL et API/object_current_rights.sql` s’applique après le portail, l’isolation de realm, la migration d’identité `20261019142132` et le socle photo. Le manifeste la suit de l’upgrade autonome `supabase/migrations/20261106100603_object_current_authorization.sql` pour vérifier son rejeu. Sur une cible existante, utiliser uniquement cet upgrade gardé ; ne pas rejouer la source fraîche ni d’anciennes migrations de policies. Ce document ne constate aucun déploiement.

L’autorité privée dépend de l’état actuel des tables : membership ORG actif et permissions actuelles du publisher, ou profil actuellement actor avec actor_id explicitement attribué et lien objet valide du portail. Un e-mail de contact, un ancien claim de rôle ou created_by ne donne aucun droit supplémentaire. Le champ created_by conserve sa provenance ; sa vérification à l’INSERT reste une règle d’intégrité. Les 17 clauses DML ciblées (object, chambres/équipements/lits/médias et media_tag) perdent uniquement leur bras créateur. Les commandes, rôles, mode permissif et identités de policies restent en place. Les droits d’un lecteur ORG toujours actif restent ceux du modèle existant après retrait du rôle d’édition. Une exception individuelle active fonctionne seulement dans sa portée publisher actuelle.

Les cinq helpers redéfinis sont user_actor_ids, current_user_actor_id, current_user_extended_object_ids, is_object_owner et user_can_write_object_canonical. Le nom historique is_object_owner conserve uniquement les autorités techniques/plateforme existantes ; les permissions spécialisées de juridique, pièces jointes, CRM et notes privées gardent leurs propres contrôles actuels. Le portail explicite demeure distinct d’un writer canonique. Les conditions de realm, les lecteurs publics, les décisions de création/publication et les périmètres des exceptions techniques ne sont pas élargis. En particulier, la résolution de realm continue de reconnaître un actor_id de test explicitement attribué, sans imposer un membership ORG au portail.

**Borne de l’historique publié.** Les lecteurs de versions conservent la règle existante « publié ou portée étendue ». Ce lot ferme l’historique d’un objet privé et la restauration après révocation ; il ne redéfinit pas la lecture d’historique publié par un compte authentifié. Une URL privée déjà signée n’est pas révoquée rétroactivement : les nouveaux accès doivent refaire le gate courant, les URL déjà émises restent bornées par leur mécanisme d’expiration.

**Upgrade et récupération.** Rapprocher d’abord les cinq corps et les 17 policies de la cible en lecture seule. L’upgrade accepte seulement les prédécesseurs finaux revus (variante live et différence de commentaires du writer canonique frais) ou ses postconditions exactes. Il refuse toute autre dérive avant modification. Une transaction unique borne l’attente de verrou à 500 ms et la durée à 15 s ; aucun backfill ni remplacement de créateur n’est exécuté. CREATE OR REPLACE préserve les identités, propriétaires et ACL, ALTER POLICY conserve commandes/rôles/mode. Les search_path sont épinglés avec pg_temp en dernier. En postflight, contrôler les cinq hash cibles, les 17 expressions, leurs attributs/ACL et l’absence de bras created_by hors intégrité INSERT sur ces tables. En cas de refus ou de panne, la transaction entière s’annule ; analyser la dérive ou livrer un delta en avant, sans rétablir de droit via créateur/e-mail.

**Preuves et exécution des tests.** Le noyau transactionnel vérifie chaque groupe DML avec un writer courant non vide puis les mêmes refus après rétrogradation, exception individuelle révoquée, départ, homonymie, realm, rôle/liaison/lien portail, claims inchangés et autorité plateforme actuelle. La suite de surfaces couvre historique privé/restauration, document juridique mappé, CRM, correction/galerie/reçu existant et proposition/preview privés du portail ; tous ses témoins sont synthétiques et annulés. Le même oracle public que le socle photo compare 13 définitions et quatre JSON anonymes non vides avant/après. Huit gardes historiques conservent leurs écritures positives via de vrais memberships publisher et permissions courantes, ou remplacent explicitement leurs anciennes attentes d’héritage e-mail par un refus. Les huit suites adaptées s’exécutent ensemble après l’overlay final pour éprouver la politique actuelle ; leurs anciennes positions de bootstrap ne portent plus une attente d’héritage. Les sept étapes workflow devenues identiques (noyau/surfaces et cinq anciennes gardes déjà rejouées au même état final) sont retirées ; le test après COMMIT conserve sa phase distincte.

Le test distinct `tests/test_object_current_rights_committed_revocation.sql` est réservé à une base jetable et exige `-v current_rights_disposable=true`. Il réutilise les mêmes claims dans de nouvelles transactions après COMMIT de la révocation, sans refresh. Il passe en toute dernière étape de CI sur le DB_URL loopback explicite ; ses identifiants synthétiques sont nettoyés, ses traces d’audit/version append-only disparaissent avec cette base jetable. Il ne fait pas partie des inclusions normales du manifeste. Les scripts versionnés ne déplacent aucun blob, n’émettent aucun e-mail et n’appellent aucun fournisseur IA.

Sur le harnais PostgreSQL 17 local, les vrais corps d’autorisation et les 17 expressions de policies sont exercés sur un substrat relationnel réduit. Le prédécesseur a reproduit le droit par e-mail ; le noyau corrigé, les requêtes après révocation commitée, les deux variantes d’upgrade, le rejeu et le refus atomique de dérives inconnues passent. Ce harnais ne qualifie pas les builders/RLS Supabase complets : la suite de surfaces et le fresh-apply complet restent à exécuter en CI avant intégration. Aucune mutation de production n’est comprise dans ce lot.

### 20b.1 — Sources d’autorité privilégiées, delta séparé du noyau 5/17

L’overlay `object_canonical_write_sources.sql` et l’upgrade CLI neuf `supabase/migrations/20261106115711_object_canonical_write_source_hardening.sql` durcissent uniquement quatre fonctions finales : current_user_org_id, user_has_permission, is_platform_superuser et user_can_write_canonical. Les cinq fonctions du noyau et les 17 clauses de policies restent celles du lot initial. Aucune migration historique ni le témoin DB03 d’ombre volontairement mal formée n’est réécrit.

La chaîne bornée est user_can_write_canonical → user_has_permission + current_user_org_id, ainsi que is_object_owner → is_platform_superuser. Les huit relations d’autorité sont qualifiées public : object_org_link, ref_org_role, ref_permission, user_permission, org_role_permission, user_org_membership, user_org_business_role et app_user_profile. Chaque fonction possède son propre search_path avec pg_catalog en tête et pg_temp en dernier ; sécuriser seulement l’appelant ne suffit pas quand le callee réinstalle son chemin. Les fonctions gérées auth.uid/auth.role sont seulement inventoriées : elles lisent le contexte via current_setting sans table d’autorité, et ne sont pas modifiées. Les helpers de publication/enrichissement et les autres chaînes restent hors de ce delta ; ce contrôle ne prétend pas sécuriser toute la base.

Les prédicats, jointures, tests de rôle, LIMIT 1 et résultats NULL sont conservés. Les anciens corps live et frais sont épinglés séparément quand leurs commentaires diffèrent ; toute autre dérive du corps, du chemin ou des attributs contrôlés est refusée. L’upgrade valide les quatre prédécesseurs avant tout remplacement, puis compare chaque tuple pg_proc complet avant/après, sauf prosrc et proconfig qui sont les seules modifications voulues : OID, propriétaire, ACL et autres attributs doivent rester identiques. La transaction utilise les mêmes bornes courtes de verrouillage/durée que le noyau. Le manifeste applique la source finale puis vérifie le rejeu de ce nouvel upgrade avant les tests ; une cible existante utilise l’upgrade dédié après la migration de droits courants, sans rejouer les anciennes sources. Aucun déploiement n’est constaté ici.

La preuve PostgreSQL 17 locale restaure chaque vrai prédécesseur indépendamment : les quatre fonctions échouent sur des ombres mal formées, puis chacune accepte une autorité contrefaite non vide dans le témoin de régression correspondant. Après correction, le test versionné `tests/test_object_canonical_write_sources.sql` garde un vrai writer courant et un vrai administrateur positifs, refuse les faux profils/grants/memberships et le faux publisher sur une ligne étrangère publiée réellement visible, puis refuse après révocation effective du rôle, de l’exception individuelle et du profil privilégié. Les variantes live/fraîche, le rejeu et le refus atomique de dérives de corps/chemin/parallel passent, avec tous les autres attributs pg_proc conservés. Le témoin DB03 existant reste requis en CI complète. Cette preuve est SQL sur un rôle de test local ; elle ne revendique aucune exploitation REST. Le harnais réduit ne remplace pas Supabase fresh-apply. Une récupération livre un delta sûr en avant, sans rétablir un chemin de résolution non fiable.

## Admission IA : source fraîche et reçu de production

Le manifeste frais inclut `ai_request_admission.sql`, dont les octets restent ceux
du source relu initialement sous `20261106145451`. Le DO gardé a réellement été
appliqué une fois sous la version `20261106200353`, puis réconcilié en lecture
seule : 192 versions, 191 anciennes inchangées et catalogue/droits conformes.
Voir le [record de production](releases/2026-11-06-ai-admission-production.md).
Le fichier de cette version contient exactement la requête appliquée ; le source
frais distinct reste inchangé et ne charge pas la garde liée au snapshot191.

Le [record de préparation](releases/2026-11-06-ai-admission-mcp-preparation.md) conserve la filiation :
contre-revue du payload exact, nouveau préflight, choix du transport, un seul
essai et postflight en lecture seule sans appel d’admission ni compte de test.
L’atomicité du corps DO n’établit pas un contrat général du reçu Management API.
Le déplacement du blob sous sa vraie version et le retrait du fichier145451
jamais appliqué ne rejouent aucun SQL ni ne modifient l’historique distant.
Ne pas exécuter à nouveau cette garde, ni lancer un `db push` global. Un rollback
applicatif conserve ce schéma additif ; la protection distribuée exige encore
le déploiement du nouveau serveur sur toutes les répliques.

### Autorité de lecture de l’Explorer

La migration `20261107193944_explorer_filtered_read_authority.sql` est appliquée
à la fin du manifeste frais. Elle filtre les candidats de
`api.get_filtered_object_ids` avant le classement et le repli flou. Le chemin
sur table vive exige le corpus courant et une publication, un droit étendu
actuel ou une identité technique reconnue par la policy objet. Le chemin sur
vue matérialisée exige que la fiche réelle soit encore publiée au moment de la
requête. Le wrapper invoker et ses appels restent identiques.

Pour un upgrade, comparer les empreintes du corps et de la définition sous
`search_path = pg_catalog, pg_temp`, avec les retours chariot retirés. La
migration accepte les prédécesseurs frais et live épinglés, vérifie ses trois
ancres et contrôle les empreintes finales, l’OID, le propriétaire et l’ACL.
Une empreinte inconnue arrête la transaction. Contrôler les mêmes métadonnées
après application, sans appel métier. Le test SQL frais couvre les brouillons
des deux ORG, la recherche floue, l’identité absente, le service technique et
la publication devenue obsolète dans la vue. La matrice HTTP utilise les JWT
synthétiques de la pile jetable et appelle directement la RPC.

### Référence stable du départ RGPD — raccord fermé

Le manifeste frais applique `20261108074602_gdpr_cleanup_claims.sql` puis
`20261108075514_gdpr_start_request_identity.sql`, puis
`20261108083121_gdpr_historical_task_audit_review.sql`, avec leurs tests respectifs.
Les nouvelles RPC restent owner-only ; ce raccord ne les active pas et ne
change pas ses droits. Le wrapper START conserve l’effacement à quatre arguments ;
l’overlay suivant change seulement son rapport de revue historique.

Le serveur reçoit au départ un `requestId` distinct de l’`operationId` généré
par l’effacement. Le wrapper lie ce premier identifiant au vrai journal dans
la même transaction. Un POST contenant seulement `requestId` effectue une
recherche par l’auteur courant et retourne seulement ces deux identifiants ;
une absence, une panne ou une réponse non confirmée ne déclenche jamais de
nouveau départ. La reprise existante utilise ensuite le vrai `operationId`
et les claims de nettoyage. Une référence différente ne contourne pas une
opération du même sujet dont les tâches ou la revue restent non résolues.

L’ancien POST de départ sans référence est refusé sans effet. Le client et la
vue restent inchangés dans ce lot ; leur conservation locale par compte et
leur état de départ non confirmé nécessitent encore la validation dédiée.
La recette HTTP intégrée sur pile jetable reste distincte des doubles Jest
et des témoins PostgreSQL réduits ; aucun appel fournisseur ou déploiement
n’est attesté par ce raccord fermé.

### Noms métier des vocabulaires du thésaurus

Le manifeste frais applique `thesaurus_business_domain_names.sql` après les seeds
et le modèle éditorial, puis son test dédié, avant le rafraîchissement final des
vues matérialisées. La migration d’upgrade correspondante est
`20261110045904_thesaurus_business_domain_names.sql` ; les deux corps sont identiques.
Le dictionnaire relu couvre les 78 domaines connus, en tenant compte de leur usage :
« Commerces », « Catégories de menu », « Types de forfait », « Publics tarifaires »,
« Ambiances touristiques », et « Niveaux et mentions des labels et classements ».

La correction porte sur les noms des vocabulaires, le registre des domaines et
les libellés des catalogues. Elle complète les 19 libellés de catégories absents
du registre éditorial, dans leur famille effective « À classer ». Leur accès
reste déterminé par le contrôle structurel existant ; aucun droit n’est ajouté.
Les identifiants, langues exigées, définitions obligatoires, statuts d’activation,
concepts, brouillons et publications existantes restent inchangés.

Les noms d’un manifeste déjà publié restent historiques. Une nouvelle publication
par le circuit existant est nécessaire pour présenter les nouveaux noms dans le
manifeste courant ; la migration ne réécrit aucune version publiée. Le test frais
contrôle les noms métier, l’accès effectif de tous les catalogues, la conservation
des données éditoriales et l’absence de toute écriture au deuxième passage.

### Définitions complètes et corrections par lots du thésaurus

Sur une installation existante, l'ordre de livraison est explicite :

1. Appliquer `20261110075054_thesaurus_required_definitions.sql` : définition
   obligatoire pour tous les domaines. Les concepts et les publications existants
   restent inchangés ; chaque nouvelle publication contrôle tout son instantané.
2. Appliquer `20261110075103_thesaurus_complete_admin_batches.sql`, puis
   `20261110075111_thesaurus_simple_business_names.sql` et
   `20261110081126_thesaurus_legacy_search_term_roundtrip.sql`. Livrer le client associé.
   Les noms courts couvrent les 78 domaines, sans « taxonomie » dans les intitulés.
   L'administration peut relire les listes internes ; les lecteurs publics
   conservent leur filtre de visibilité. Les opérations par lots réutilisent les
   contrôles d'autorité et de concurrence des opérations unitaires.
3. Créer, relire, valider et publier l'enrichissement complet par le circuit normal.
   Inclure les concepts privés et historiques dans la revue sans les rendre publics
   ni réactiver les valeurs historiques. Les empreintes fraîches sont lues après
   les changements de politique et de noms, avant de créer les brouillons.
4. Seulement lorsque tout le corpus est prêt, appliquer
   `20261110095723_thesaurus_complete_editorial_definitions.sql`. Son contrôle
   préalable refuse une base existante encore incomplète. FR/EN/ES/DE deviennent
   obligatoires ; une définition vide, provisoire ou identique au nom est refusée.
   Une langue supplémentaire présente exige également nom et définition.
5. Publier les métadonnées par le circuit authentifié, puis contrôler le manifeste,
   le corpus entier, les lecteurs publics et l'absence de brouillons oubliés.

L'installation de la phase 2 a été confirmée le 10 novembre 2026 sous la version
native `20261110095723`, après les 1 449 corrections et la publication 24. Le
contrôle d'exploitation confirme la définition obligatoire et FR/EN/ES/DE pour
les 78 domaines, avec leurs valeurs par défaut et contraintes renforcées. Le
corps du noyau d'activation conserve son empreinte MD5
`985839358c6e0d68eb7db280f42bb6ed`. Le reçu de livraison suit séparément la
publication qui expose ces métadonnées dans le manifeste courant.

Les miroirs frais sont, dans cet ordre après `thesaurus_business_domain_names.sql` :
`thesaurus_required_definitions.sql`, `thesaurus_complete_editorial_definitions.sql`,
`thesaurus_complete_admin_batches.sql`, `thesaurus_simple_business_names.sql`,
`thesaurus_legacy_search_term_roundtrip.sql`.
Le driver `ci_fresh_apply.sql` les charge chacun avec son test homonyme sous
`tests/`. Sur base vierge sans publication active, la politique complète peut
être installée avant l'enrichissement ; le premier contenu publié doit la respecter.

Les tests SQL de cette livraison créent des comptes et claims synthétiques :
ils sont réservés à la pile jetable de CI, jamais à la production. Les aides
ajoutées ne sont pas des points d'entrée privilégiés ; le noyau d'activation et
les contrôles d'autorité de publication restent en place. Le succès de la CI
ne constitue pas une preuve d'application ou de publication sur la cible.

Le correctif des recherches héritées expose leur tableau dans l'espace privé et
persiste la proposition uniquement pendant la publication ordinaire : omission
conserve, tableau vide efface. Le recalcul des alias utilise la valeur publiée.
Le champ reste exclu des documents publics. Le registre de préparation vérifie
l'ancienne empreinte du writer avant d'actualiser uniquement cette entrée ; les
autres fonctions, le noyau d'activation et ses droits restent inchangés.

### Timeout borné du RPC d'administration du thésaurus

`20261110091117_thesaurus_admin_rpc_timeout.sql` fixe à 30 secondes le
`statement_timeout` de `api.thesaurus_admin(text,jsonb)` et demande un rechargement
du cache de schéma PostgREST. Son miroir frais est `thesaurus_admin_rpc_timeout.sql`,
suivi du test `tests/test_thesaurus_admin_rpc_timeout.sql` dans le manifeste.

PostgREST relève le paramètre attaché à la fonction avant sa requête principale.
Le réglage concerne **toutes les actions de cette façade**, pas seulement la
publication. Il ne change ni son corps, son propriétaire, ses ACL ou son mode de
sécurité, ni les contrôles de préparation et d'activation. Les rôles conservent
leurs délais : `authenticated` et `authenticator` à huit secondes, `anon` à trois
secondes sur la cible observée. Les autres points d'entrée ne reçoivent pas cette
exception. Un `SET` exécuté dans le corps de la fonction n'offre pas le même effet.

Après installation, vérifier `pg_proc.proconfig` sur la signature exacte, le
rechargement du schéma et un appel HTTP authentifié par le circuit normal. Une
lecture SQL directe ne prouve pas à elle seule que PostgREST utilise le nouveau
délai. Le test frais compare les corps, les ACL, les autres paramètres des fonctions
et les configurations des rôles avant/après ; il ne prétend pas qualifier le
transport HTTP. L'exception reste bornée et ne remplace pas l'analyse des étapes
coûteuses ; Supabase documente un plafond configurable de 60 secondes pour les
appels client/dashboard.

Références officielles : [paramètres de fonction PostgREST](https://docs.postgrest.org/en/stable/references/transactions.html#hoisted-function-settings),
[liste des paramètres relevés](https://docs.postgrest.org/en/stable/references/configuration.html#db-hoisted-tx-settings),
[cache de schéma](https://docs.postgrest.org/en/stable/references/schema_cache.html#schema-cache-reloading-with-notify)
et [timeouts Supabase](https://supabase.com/docs/guides/database/postgres/timeouts).

### Métadonnées multilingues figées du thésaurus

L’upgrade `thesaurus_domain_metadata_localization` et son miroir frais
`thesaurus_domain_metadata_localization.sql` ajoutent `vocabulary.name_i18n` pour
les 78 domaines existants. FR/EN/ES/DE sont non vides et `name` égale le français.
Un nouveau domaine doit fournir explicitement ses traductions ; aucun défaut ne
les invente. Le dictionnaire canonique est
`tools/thesaurus-content/domain-labels.i18n.json`. Le générateur et le validateur
garantissent l’égalité des deux SQL et du dictionnaire.

Avant installation, exiger une transaction READ COMMITTED, le prédécesseur exact
des fonctions, aucun brouillon ou révision validée en attente, et une revue des
droits. L’ajout de colonne change les empreintes optimistes du vocabulaire ; les
brouillons ne sont jamais rebasés automatiquement. Le verrou source partagé S2
puis K1 exclusif sérialisent la vérification avec les éditeurs. Une attente de
verrou supérieure à cinq secondes ou un brouillon restant annule l’installation.

Le seul changement d’activation concerne la construction des nouvelles
métadonnées : chaque domaine fige `name_i18n`, et le manifeste reçoit
`metadata_scope=release_snapshot` et `metadata_checksum=md5(domains::text)` en
JSONB PostgreSQL. L’empreinte existante des concepts garde son sens. Le lecteur
projette cette empreinte de métadonnées depuis le manifeste sélectionné ; les
anciennes publications sans cette clé la gardent absente. Les remplacements sont
gardés par les empreintes exactes des corps et conservent OID, propriétaires,
ACL et paramètres. La capacité d’héritage temporaire du rôle de migration est
limitée au remplacement puis restaurée exactement, par grantor.

L’installation ne publie rien et ne réécrit aucune version historique. Après CI
complète et postflight des métadonnées, utiliser le circuit super-administrateur
authentifié existant `bootstrap`, avec les domaines publics relus, la publication
attendue et une clé d’idempotence propre à l’opération. Cette republication de
métadonnées n’exige aucune fausse révision de concept. Vérifier les anciens
manifestes, le checksum et les documents des concepts, le nouveau checksum des
métadonnées, les domaines publics/internes et l’outbox. Ne pas injecter de claims,
assumer le rôle de publication ni extraire une session en production.

La CI fraîche inclut le test transactionnel de bootstrap et de republication
après ce miroir. Le harnais temporaire PostgreSQL 17
`tools/thesaurus-content/test_domain_metadata_migration.py` vérifie séparément le
remplacement sous rôle non superuser, la restauration des grants, les patches
partiels et la concurrence ; ce harnais réduit ne remplace pas la pile Supabase
complète. La revue et ses limites figurent dans
`docs/audits/2026-11-10-thesaurus-sql-review.md`.

### Neuf dictionnaires natifs et appartenances aux groupes

Après la migration de métadonnées, `thesaurus_native_dictionary_adapters` ajoute
neuf adaptateurs typés : six dictionnaires publics (`iti_assoc_role`,
`object_relation_type`, `capacity_metric`, `legal_type`, `review_source`,
`sustainability_group`) et trois vocabulaires privés de relations métier
(`actor_role`, `contact_role`, `org_role`). Les 78 domaines antérieurs gardent
leurs paramètres ; les neuf nouveaux domaines restent non gouvernés à
l’installation. Les rôles d’autorisation et les permissions ne deviennent pas
des concepts. La matrice exhaustive des 104 catalogues se trouve dans
`docs/audits/2026-11-10-thesaurus-catalog-coverage.md`.

La migration exige le prédécesseur exact des onze fonctions et de la vue source,
une transaction READ COMMITTED, aucun brouillon et des verrous bornés. Elle
vérifie le contrat de préparation avant de l’étendre et restaure exactement les
appartenances temporaires au rôle de publication. Elle ne crée aucun concept,
ne publie aucun contenu et ne réécrit aucun instantané historique. Le détail de
la revue et les conditions de qualification figurent dans
`docs/audits/2026-11-10-thesaurus-native-sql-review.md`.

Après qualification complète, installer par migration native, vérifier les
identités et sources, puis charger des propositions construites depuis les
identités et empreintes fraîches. Le contrôle éditorial portable porte sur les
134 entrées publiques (`node tools/thesaurus-content/validate-native-dictionaries.mjs`).
L’option `--include-private` contrôle aussi les 14 entrées privées depuis le
contexte opérateur local, qui ne doit pas être ajouté au dépôt. Enregistrer,
valider, prévisualiser et publier avec la session super-administrateur existante.
Une première lecture authentifiée de l’espace sans `read_only:true` synchronise
les identités canoniques, sans publier de contenu. L’import des 148 propositions,
leur validation par groupes de 100 au plus, puis une prévisualisation commune
précèdent la publication atomique des 148 révisions avec versions attendues,
empreinte de prévisualisation, publication attendue et clé d’idempotence. La
publication normale gouverne les neuf domaines représentés ; les trois privés
gardent `is_public=false`. Ne pas faire de bootstrap avant cet enrichissement :
les définitions et traductions natives incomplètes seraient refusées. Aucun
jeton de session n’est extrait de l’administration.

Les appartenances natives des actions aux groupes restent distinctes du parent
de catégorie. Les nouveaux documents figent `member_of` et `members` ; le
JSON-LD utilise les prédicats Bertel correspondants. Les deux catégories peuvent
être différentes, conformément aux FK natives. Le test frais transactionnel
`tests/test_thesaurus_native_dictionary_publication.sql` vérifie les identités,
une appartenance entre catégories distinctes, les deux moteurs de rendu, les
copies d’instantanés non concernés, les écritures différées, les champs protégés
et la non-exposition privée. Les comptes et claims de ce test sont réservés à
la pile jetable de CI.
