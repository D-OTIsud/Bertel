# Filtres Exploreur et absence de photos — complément ciblé du 10 décembre 2026

Les captures proviennent du connecteur Supabase **Bertelv3**, projet
`ryycrdhlkmzpxwwwwupy`. Elles ne contiennent ni corps de routine ni lignes métier.
Le [premier relevé](EXPLORER_FILTER_REPAIR_CATALOG.json), à **07:16:10 UTC**,
documente la réparation des prédicats manquants. Le
[relevé final](EXPLORER_ZERO_PHOTOS_CATALOG.json), à **07:28:25 UTC**, documente
le contrat strict demandé pour « Il manque · Photos ». Le graphe pointe sur ce
dernier état de production.

## État installé

La migration `20261210070416_restore_explorer_filter_contract` a rétabli dans
`api.get_filtered_object_ids(jsonb, public.object_type[], public.object_status[], text)`
les deux clés `missing_essentials_buckets` et `missing_essentials_any`, leur garde
éditeur, et le prédicat `accommodation_positionings_any`. Les contraintes de
lecture et de realm, la concordance littérale des noms, le classement, le repli
phonétique, la cuisine, les prestataires et les équivalences du thésaurus ont été
préservés. Ces fonctionnalités figurent toutes dans les marqueurs du relevé.

Après installation du [garde de versions](ROUTINE_VERSION_GUARD.md), la migration
`20261210072731_explorer_zero_attached_photos` a changé uniquement le sens de
`photos` dans la sélection des essentiels manquants :

- Une fiche correspond si **aucun média directement attaché à son `object_id`
  ne possède le type de référence `photo`**.
- Une photo attachée suffit pour exclure la fiche de ce seul critère, quels que
  soient sa publication et sa visibilité. Vidéos et documents ne comptent pas
  comme photos.
- Avec plusieurs essentiels sélectionnés, le OU interne demeure :
  « Photos ou Contact public » peut donc retenir une fiche qui possède une photo
  mais manque de contact public.
- Les paliers de remplissage se combinent en ET avec les essentiels sélectionnés.
  Le positionnement hôtelier se combine en ET avec la nature d'hébergement.
- Les scores de remplissage, leurs seuils historiques de quantité de médias et
  les badges de carte sont conservés. Une photo peut donc rester insuffisante
  pour un score complet sans satisfaire le filtre strict d'absence de photos.

La garde éditeur reste appliquée aux deux clés de remplissage. Pour un lecteur
ordinaire, ces clés sont ignorées et le helper des essentiels ne renvoie pas les
informations éditoriales. Les propriétaires, ACL, attributs et signatures des
fonctions ne sont pas modifiés par ces corrections.

## Empreintes de production

Les SHA-256 sont canoniques sous `search_path = pg_catalog`, CR retirés ; le
MD5 porte sur `prosrc` normalisé LF et permet la comparaison avec les anciens
relevés du dépôt.

| État | Version de migration | MD5 du corps |
| --- | --- | --- |
| Réparation des prédicats, état intermédiaire du 10 décembre | `20261210070416` | `2266edbb4ebeb04e0257c33ac8293bf7` |
| Absence stricte de photos, état final | `20261210072731` | `b028cd03b49c6654cd19ff0779d57868` |

L'empreinte finale de définition est
`f274ee7fc18e125aeb28c8214b5032799d74723f3c3c03462181b660e906c8d0` ;
celle du corps est
`9e49582f60541d6b57d57cdfd01b2924a6468e82ebfa3c7dc203611c46690c4a`.
Le relevé historique [NAME_SEARCH_CATALOG.json](NAME_SEARCH_CATALOG.json)
conserve sa date et son ancien état ; il n'est pas réétiqueté comme actuel.

## Consommateurs et validation

La capture liste quatorze appelants directs détectés dans les définitions du
catalogue : pages de fiches, lecteur incrémental, marqueurs et vue cartographique,
six KPI du tableau de bord, résolveur de listes dynamiques, lecteurs partenaires
et projection des appartenances aux sélections. Une liste statique conserve ses
identifiants explicites ; les listes dynamiques réévaluent les filtres transmis.
Les politiques et contrôles propres à chaque lecteur restent applicables.

La recette isolée PostgreSQL a éprouvé les chemins production et installation
fraîche, le rejeu, les photos privées/non publiées, les médias non photographiques,
les critères combinés, les rôles, les cartes, les totaux et les marqueurs. Les
tests concernés sont `test_remplissage_filter.sql`,
`test_explorer_filter_contract.sql` et `test_explorer_zero_photos.sql` ; le
finaliseur frais applique le contrat strict à travers le garde déjà actif.
La capture de production jointe vérifie séparément migrations, empreintes et
marqueurs de fonctionnalité ; elle ne prétend pas rejouer toutes les fixtures en
production.

## Portée de la fusion

Seul le nœud existant du moteur Exploreur reçoit les nouvelles métadonnées et
sources. Trois lectures ciblées sont ajoutées vers
`internal.v_object_essentials`, `public.object_hotel_positioning` et
`public.ref_code`. Les autres nœuds et toutes les relations antérieures sont
préservés. Les ajouts du garde sont documentés séparément ; aucune extraction
complète, régénération tbls ou nouvelle référence HTML n'est revendiquée.
