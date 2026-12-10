# Garde des versions de routines — complément ciblé du 10 décembre 2026

La [capture de catalogue](ROUTINE_VERSION_GUARD_CATALOG.json) provient de la
connexion Supabase **Bertelv3**, projet `ryycrdhlkmzpxwwwwupy`, le
**10 décembre 2026 à 07:20:40 UTC**. Le registre de production contient les
migrations `20261210071932_routine_definition_guard` et
`20261210071947_routine_definition_history_seed`.

Ce relevé est limité au nouveau schéma privé et à ses event triggers. Il ne
contient ni corps de routine ni lignes métier et ne constitue pas une extraction
complète du catalogue. Les compteurs de registre ci-dessous sont datés de cette
capture ; des changements ultérieurs peuvent les augmenter.

## Objets installés et accès

Le schéma `routine_guard`, appartenant à `postgres`, contient cinq tables :

| Table | Rôle |
| --- | --- |
| `managed_schemas` | Schémas applicatifs explicitement enrôlés. |
| `registry` | Version courante et lignée de chaque routine suivie. |
| `history` | Versions complètes observées par le garde. |
| `legacy_body_history` | Empreintes historiques importées avec provenance, sans réinstaller leurs corps. |
| `change_plan` | Déclarations de transitions liées à la transaction. |

Les cinq tables ont RLS activée, sans politique applicative. Aucun des rôles
`anon`, `authenticated` ou `service_role` ne possède l'accès au schéma, un droit
effectif de lecture/écriture des tables, ou EXECUTE sur les douze helpers. Les
helpers ne sont pas des RPC applicatives. Les droits administratifs nécessaires
au déploiement restent distincts des identités et permissions de l'application.

La capture observe **727 routines actives**, **727 versions observées** et
**1 371 empreintes historiques de corps**. La liste explicite couvre `api`,
`audit`, `crm`, `internal`, `private`, `public`, `ref`, `staging`,
`storage_reservation_api`, `storage_reservation_private` et `thesaurus`.
Le helper `managed_namespace` couvre aussi les nouveaux schémas de `postgres`
hors schémas plateforme et extensions.

Trois event triggers sont activés en mode ordinaire `O` :

| Event trigger | Événement | Helper |
| --- | --- | --- |
| `bertel_routine_guard_start` | `ddl_command_start` pour les créations/modifications de routines et créations de types concernées | `before_ddl()` |
| `bertel_routine_guard_end` | `ddl_command_end`, y compris changements de schéma/type et objets pouvant déplacer des dépendances | `after_ddl()` |
| `bertel_routine_guard_drop` | `sql_drop`, y compris suppressions en cascade | `on_drop()` |

Le trigger de contrainte `routine_guard_final_target`, sur `change_plan`, est
`DEFERRABLE INITIALLY DEFERRED` et appelle `assert_final_target()`. Les définitions,
tags, contraintes, index et empreintes des douze helpers sont conservés dans le
JSON de métadonnées.

## Contrat de changement

`current_fingerprint(identity)` renvoie l'identité et les SHA-256 de définition et
de corps. La définition est rendue sous `search_path = pg_catalog`, les CR sont
retirés et les autres espaces conservés. Les corps `AS` utilisent `prosrc` ; les
corps SQL standard analysés utilisent leur partie `BEGIN ATOMIC`/`RETURN`
rendue ; les agrégats utilisent leur document `pg_aggregate` résolu. Propriétaire
et ACL ne font pas partie de ces empreintes et doivent être contrôlés séparément.

Un changement déclare dans la même transaction sa signature, son empreinte de
départ revue et son empreinte de résultat répétée avec
`declare_change(identity, expected_sha256, target_sha256, operation, target_identity, rollback_request)`.
Ces empreintes sont des valeurs littérales du plan : relire automatiquement le
hash courant pendant l'application pour fabriquer la précondition annulerait
la détection de dérive.

Le garde vérifie le résultat final, traite suppression/recréation, changement de
signature et suppressions en cascade, puis ferme le plan terminé. Une ancienne
version connue exige `rollback`, la cible exacte et une référence à la demande
spécifique de l'utilisateur. Le champ de référence ne prouve pas cette demande :
la base ne lit pas les conversations. Une correction ordinaire se construit sur
la version courante ; elle n'autorise pas une restauration historique.

L'histoire est observationnelle : une version antérieure à l'installation et
absente de l'amorçage ne peut pas être reconnue comme ancienne. Les écritures
directes des catalogues et les pouvoirs exceptionnels de maintenance de la
plateforme restent hors garantie. Aucun réglage de contournement applicatif
n'est fourni ; retirer le garde pour livrer une routine est interdit par la
[règle de déploiement](../docs/SQL_ROLLOUT_RUNBOOK.md).

## Portée de la fusion

Le graphe ajoute uniquement les cinq tables, douze helpers, le trigger différé
et les trois event triggers, avec leurs relations ciblées. Les autres objets et
relations conservent leur état et leur provenance ; la référence HTML et les
pages tbls ne sont pas régénérées. Les tests de DDL transactionnel et du contrat
Exploreur ont été joués sur la base de recette isolée ; la capture de production
ci-jointe prouve l'installation et les métadonnées, pas une nouvelle campagne
complète de tests en production.
