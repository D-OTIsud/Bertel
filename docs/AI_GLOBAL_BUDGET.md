# Budget global IA — préparation locale

La migration `20261209190000_global_ai_budget.sql` et le helper serveur sont préparés uniquement. Aucune configuration financière, migration distante, clé ni requête fournisseur n'a été appliquée. En l'absence de configuration, les requêtes payantes sont refusées.

## Décisions à renseigner avant activation

| Décision | Configuration |
| --- | --- |
| Plafond global par jour, en USD | `internal.ai_budget_config.daily_limit_microusd` : entier, 1 USD = 1 000 000 microUSD |
| Fuseau du jour comptable | `timezone` : nom IANA reconnu par PostgreSQL ; choisir avant activation |
| Seuil d'alerte | `alert_fraction`, strictement entre 0 et 1 inclus |
| Destination opérationnelle surveillée | variable serveur `AI_BUDGET_ALERT_WEBHOOK_URL`, HTTPS ; reçoit un POST JSON, doit répondre 2xx en moins de 3 secondes |
| Modèles et fournisseurs autorisés | lignes `internal.ai_budget_model`, couple exact URL de base approuvée/modèle |
| Borne financière certifiée | `max_cost_microusd`, plafond de coût de **chaque requête physique** dans l'enveloppe documentée |
| Enveloppe autorisée | `max_input_bytes` (tout le JSON UTF-8, images base64 et système compris), `max_images`, `max_output_tokens` |
| Preuve et validité | `pricing_version` (version/date des conditions tarifaires vérifiées), `valid_until` obligatoire |
| Rapprochement automatique éventuel | `usage_complete=true`, prix standard entrée/sortie en microUSD par million de tokens, seulement si les conditions ci-dessous sont prouvées |

Aucun tarif, plafond journalier ou fuseau n'est choisi implicitement. Une borne financière doit couvrir le modèle exact, l'entrée texte et images, leur résolution maximale admissible, le raisonnement/sortie, le protocole et tous frais annexes. Une estimation en caractères ou un tarif mémorisé n'est pas une preuve. Si les conditions fournisseur ne permettent pas cette borne, laisser ce couple absent : l'appel est refusé. L'expiration force une nouvelle validation des tarifs et conditions.

Exemple symbolique pour une grille par tokens : si les bornes fournisseur vérifiées sont `T_texte`, `T_images` (somme des maxima pour toutes les images autorisées et leur résolution), `T_protocole` et `T_sortie` (raisonnement inclus), avec les tarifs configurés `P_entrée` et `P_sortie` en microUSD par million de tokens, choisir au minimum `ceil(((T_texte + T_images + T_protocole) × P_entrée + T_sortie × P_sortie) / 1 000 000) + F`, où `F` borne tous les frais annexes en microUSD. Les bornes doivent correspondre à l'enveloppe effectivement acceptée ; aucune conversion caractères/tokens ni résolution implicite n'est présumée. Si une grille, une limite de vision ou un frais ne peut pas être borné, ne pas autoriser ce modèle. Pour les adaptateurs compatibles, le maximum explicite reste la limite conservatrice configurée par le gestionnaire.

Les prix de rapprochement sont facultatifs. `usage_complete` doit rester faux tant que l'exploitant n'a pas vérifié que `usage.prompt_tokens` inclut **toutes** les entrées facturées, images et tokens cachés compris ; que `completion_tokens` inclut toute sortie/raisonnement facturée ; que les tokens en cache ne sont jamais plus chers que le tarif standard ; et qu'aucun autre frais, multiplicateur ou paiement différé ne s'applique. Le calcul conserve l'arrondi supérieur au microUSD. Les champs et tarifs sont figés dans chaque réservation : changer un tarif ne modifie pas une requête en cours.

Le fuseau est validé à chaque insertion ou modification de configuration, puis gelé dès la première réservation. La réservation n'effectue aucune consultation du catalogue des fuseaux sous son verrou global. Une modification de configuration ne peut pas ouvrir une autre enveloppe quotidienne. Toute transition de fuseau nécessite une migration explicitement revue, après désactivation et rapprochement, à une frontière comptable. Une modification manuelle des compteurs ou bornes relève exclusivement de l'exploitation privilégiée.

## Comportement et limites

Chaque fetch physique réserve son maximum **avant** l'envoi. Le verrou PostgreSQL global sérialise les processus, instances et reprises. Un UUID déjà utilisé est refusé, il n'autorise jamais un nouvel envoi. Un retry, un test de configuration et chacune des deux extractions possèdent leur propre réservation. Les contrôles Auth/MFA/droits précèdent le helper.

Le compteur inclut les dépenses rapprochées et toutes les réservations en attente. L'indisponibilité ou une réponse malformée du compteur refuse l'envoi. Le dépassement du plafond refuse l'envoi. Une configuration absente, expirée ou dépassée refuse l'envoi. Le franchissement du seuil exige la livraison de l'alerte avant de payer ; si cette livraison échoue, la réservation reste conservée et aucun fetch fournisseur ne démarre.

Cas certain sans coût : si la livraison de l'alerte de seuil échoue avant `send()`, aucun appel fournisseur n'a démarré. Cette version conserve néanmoins la réservation par prudence et simplicité ; elle ne la confond pas avec une dépense confirmée. L'événement serveur `ai_budget_alert_failed_before_send` identifie explicitement cette issue pour rapprochement privilégié. Une restitution automatique dédiée de ces réservations est une amélioration possible ; ne pas relancer le fournisseur avec le même UUID. Cette fermeture concerne uniquement l'IA et n'empêche pas les autres fonctions de Bertel.

Après une réponse finale 2xx JSON `chat.completion`, le helper accepte uniquement un usage entier, cohérent et terminal. Le JSON examiné est limité à 256 Kio et 3 secondes ; une réponse plus grande reste utilisable par la route mais ne libère aucune réserve. Une tarification complète certifiée permet de restituer seulement la différence vérifiée. Le rapprochement est idempotent et corrige le jour d'origine, même après minuit. Un coût calculé supérieur au plafond certifié désactive immédiatement le budget : il s'agit d'un incident de configuration à investiguer, pas d'une autorisation à dépasser.

Timeout, abandon navigateur, erreur réseau/HTTP, réponse tronquée, usage absent/incomplet, panne de rapprochement ou arrêt du processus : **aucune restitution ni expiration automatique**. Le maximum demeure compté. Les réservations non rapprochées sont visibles dans `internal.ai_budget_reservation` (`reconciled_at IS NULL`). Les rapprocher avec la preuve de facturation fournisseur ; ne pas supprimer une ligne ni réinitialiser son compteur sur simple absence de réponse.

Les tables sont sous RLS, sans politique ni droit client ; les deux RPC sont exécutables uniquement par `service_role`. Le helper ne journalise pas de texte, image, identifiant utilisateur, clé ni corps fournisseur.

## Alertes et recette opérationnelle

Les événements JSON contiennent uniquement `event`, `reservationId` et `at`. Les événements sont `ai_budget_threshold`, `exhausted`, `unbounded`, `unavailable`, `counter_unavailable`, `reservation_retained`, `reconciliation_unavailable` (préfixe `ai_budget_` sur chacun). Ils sont également écrits dans les journaux serveur. Raccorder le webhook à une destination surveillée et tester son routage/accusé de réception avant activation. Superviser l'absence de livraison, les journaux `counter_unavailable`, l'expiration des certificats et les réservations retenues ; celles-ci peuvent saturer volontairement le plafond. Un accusé HTTP prouve l'acceptation par le récepteur, pas la lecture humaine.

Recette isolée : appliquer la migration dans une base jetable disposant des schémas `internal`/`api` et des rôles Supabase, puis exécuter `tools/ai-quota/global-budget.test.mjs` avec `AI_BUDGET_DISPOSABLE=true`, `AI_BUDGET_TEST_DB_URL` pointant exclusivement vers la base loopback `bertel_budget_test`, et `AI_BUDGET_PSQL` si nécessaire. Le test vérifie deux backends réellement bloqués sur le verrou, le plafond partagé, la reprise, l'anti-rejeu, les remboursements idempotents, l'arrêt sur certificat faux et les privilèges.

Les tests `src/lib/ai-budget.server.test.ts` simulent exclusivement base, fournisseur et webhook. La régénération du graphe DB doit suivre `tools/db-graph/README.md` après application sur un catalogue jetable complet ; les documents de production ne prétendent pas inclure cette migration locale.
