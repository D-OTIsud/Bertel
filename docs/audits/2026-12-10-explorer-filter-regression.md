# Explorer filter regression, 10 December 2026

Before the repair, the deployed `api.get_filtered_object_ids` ignored three keys
in the JSON filter object sent by Explorer. Cards read their missing-field
badges from a separate function, `api.object_missing_essentials`. An accurate
badge could therefore appear on a record that should have been excluded.

## Production comparison before deployment

At 10:45 Réunion time, we ran the installed function and the proposed SELECT
in the same read-only transaction. We compared the proposed IDs in both
directions with an independent query of the underlying records. The
completeness check covered every real non-organisation record across the four
Explorer statuses, with the editor permission check enabled. The hotel check
covered published hotels. Counts can change as staff edit records.

| Selection | Deployed result | Proposed result | IDs differing from the independent reference after repair |
|---|---:|---:|---:|
| « 1–2 manquants » or « 3 et plus », together with « Il manque · Photos » | 927 | 400 | 0 |
| Hotel positioning « hotel_with_restaurant » | 8 | 5 | 0 |

Of the 400 records below target, 138 had zero media and 262 had at least one.
The existing completeness definition counts attached media rows. All attached
media on real records at the time of the type check were classified as photos.
The targets are one for events, two for PSV, VIL, COM and SPU, and four
otherwise. The accommodation named Ti Kaz Ananas had nine and 400 Virages had
five. Both Boyer records had one each. They qualified for the original
below-target rule. The subsequent product decision was to exclude them from
« Il manque · Photos » as soon as one photo is attached.

## Origin and evidence

1. The July 29 and August 26 feature definitions contain the two completeness
   keys and the hotel-positioning predicate. The August change also ranks exact,
   prefix and contained names above ordinary full-text matches, and explicitly
   warns against reinstalling the older bootstrap function. See
   [the August migration](../../Base%20de%20donn%C3%A9e%20DLL%20et%20API/migration_explorer_name_relevance.sql).
2. The September 4 deployment added sandbox isolation by extracting 13
   functions from the bootstrap file. Its search function descended from the
   earlier accommodation-unit implementation, which lacked those additions.
   The production rollout is recorded in [the deployment commit](https://github.com/D-OTIsud/Bertel/commit/cc7c4a708fb8eebe01654acc6f4ab1e22ee8b1b2).
3. A [follow-up that day](https://github.com/D-OTIsud/Bertel/commit/35220742393e50b3264a37c1be0df9ef766b4990)
   added the isolation conditions to the final definition used by fresh-install
   CI. This accounts for a working fresh-install definition coexisting with a
   stale production definition.
4. The October 26 production capture records the **exact** September function
   body hash, `3d46f26d568ec24804b69ff3916abd87`. The November 6 catalog body
   (`de1cfd5c970156aca0f25105f45ee239`) is the later bootstrap body plus the
   thesaurus substitution. The current body
   (`af5d01057ee2cb69272c42fe9a4c7312`) matches the November 27 production
   capture. Later patches retained the omission. The deployment record and
   hash identify the source with high confidence. They do not timestamp the
   individual database DDL command. See the [October capture guard](../../supabase/migrations/20261026104513_open_status_priority.sql)
   and [November catalog capture](../../db-graph-out/NAME_SEARCH.md).

## Downstream effects

| Area checked | Finding |
|---|---|
| Explorer filter keys | Compared the 32 distinct keys emitted by the current Explorer filter builder with the deployed function and its delegated cuisine parser. The two completeness keys and hotel positioning are the only missing handlers. This is a source comparison of the other handlers, not an end-to-end test of every filter combination. |
| Name ranking | The stale definition also lost the August name-ranking bonus. The November 27 partial-name migration handles that older scoring expression explicitly and restores name priority. The December production definition retains it. |
| Cards, totals and map | The card page and both map readers consume the same IDs. « Tout sélectionner » takes IDs from the map, so a selection or export made from the broad result can include extra records. |
| Dashboard | Six aggregate functions consume this search result. A dashboard passing an affected criterion can count the wrong population. Default dashboards without these criteria do not exercise the missing predicates. |
| Saved lists and partner reads | The dynamic-list resolver forwards saved criteria. Zero of the five saved dynamic lists contained any affected key at inspection time. Static lists use explicit IDs. The list table has no general audit trigger, and the audit log contains zero list-change entries since September 4. It does not establish historical list or export membership. The 15 configured partner selections use other criteria. The original filter contract restricts editorial completeness to callers with edit rights. |
| Other functions in the September deployment | A source review of the other twelve re-emitted definitions found no comparable missing feature. The separately defined badge and dashboard completeness readers survived. The filter function only reads data. Past user selections, sent exports or manual edits made using its results cannot be reconstructed from current list definitions. |

## Repair

The [migration](../../supabase/migrations/20261210070416_restore_explorer_filter_contract.sql)
restores the original predicates and editor gate on the installed function.
It preserves the function identity, privileges and execution settings and
leaves later cuisine, provider, thesaurus, ranking and visibility clauses in
place. The extraction tool now emits reference metadata for historical
definitions and no executable SQL. The
[regression test](../../Base%20de%20donn%C3%A9e%20DLL%20et%20API/tests/test_explorer_filter_contract.sql)
runs against the final catalog at the end of the fresh-install manifest.

On a private PostgreSQL 17 database initialized with the captured production
search function, the new test reproduced the failure before migration. All
five fixture records matched where three should have matched. After migration,
the editor, ordinary reader, card, total, map, and combined hotel criteria
checks passed. Reapplying the migration left the repaired body hash
(`2266edbb4ebeb04e0257c33ac8293bf7`) and function metadata unchanged.
The existing completeness, name-ranking, read-access and cuisine regressions
passed. An existing partial-name test inserts a fictitious commune and stops at
INSEE validation on both versions. All its original search assertions passed
when the rehearsal used a valid commune in a temporary copy. These were
targeted checks on the rehearsal catalog.

We also compared full result rows, including relevance, on live data in a
read-only transaction. Unfiltered published search (732 rows), a partial name
(8), a provider filter (723), and a cuisine filter (1) were identical before
and after the proposed change.

The repair was deployed as migration `20261210070416`. At 11:04 Réunion time
on 10 December, the installed function returned 400 records below the completeness
target and five hotels for the selected positioning. Both sets matched an
independent production query. The [repair capture](../../db-graph-out/EXPLORER_FILTER_REPAIR_CATALOG.json)
records the installed metadata at this intermediate stage.

At 11:19 Réunion time we installed the routine version guard and its initial
history. Deployment of the guard included a transactional probe that proved the
production migration connection could not replace an enrolled routine without
a declaration. The probe left no objects behind. The database initially enrolled
727 routines and imported 1,371 prior body fingerprints for 753 signatures.
The [rollout runbook](../SQL_ROLLOUT_RUNBOOK.md) describes the separate procedure
for an explicitly requested historical version.

## Final production rule for « Il manque · Photos »

Migration [20261210072731](../../supabase/migrations/20261210072731_explorer_zero_attached_photos.sql)
made this selection mean zero attached media rows classified as `photo`.
One attached photo excludes the record, including an unpublished photo.
Other media types do not satisfy the photo criterion. The separate completeness
score still measures whether the album reaches its editorial target.

At 11:27 Réunion time the 138 IDs returned by the photo criterion matched the
independently queried photo attachments across all 927 records. Adding both
incomplete buckets as in the screenshot returned the same 138 IDs, with zero
extra or missing records. All 138 were drafts. At 11:29 the signed-in production
Explorer displayed 138 results and 134 geolocated records on the map.

The final change passed the zero-photo, Explorer filter contract and completeness
tests on both supported function definitions. Each branch recorded one forward
replacement and an idempotent replay. The new fixtures also cover a non-photo-only
album, an unpublished photo, multiple selected fields, card totals, map markers
and ordinary reader access.
