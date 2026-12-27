-- Final stage of the normal fresh-install manifest. The owned disposable CI
-- stack invokes this same file after its historical replay/mutation fixtures.
-- There is no runtime bypass and no removal/reinstallation of an active guard.
\set ON_ERROR_STOP on

\echo '== Install private routine version guard after all historical setup =='
\ir ../supabase/migrations/20261210071932_routine_definition_guard.sql

\echo '== Import historical body fingerprints without installing old definitions =='
\ir ../supabase/migrations/20261210071947_routine_definition_history_seed.sql

\echo '== Verify Explorer behavior with the routine version guard active =='
\ir tests/test_explorer_filter_contract.sql

\echo '== Missing Photos means zero attached photos, applied through the active guard =='
\ir ../supabase/migrations/20261210072731_explorer_zero_attached_photos.sql
\ir tests/test_explorer_zero_photos.sql

\echo '== GPS and optional visitor information, with the routine guard active =='
\ir ../supabase/migrations/20261210080000_object_main_gps.sql
\ir tests/test_object_main_gps.sql
\ir ../supabase/migrations/20261210082129_object_visitor_information.sql
\ir tests/test_object_visitor_information.sql

\echo '== Applicable visitor information and versioned completion history =='
\ir ../supabase/migrations/20261210082317_visitor_completion_v2.sql
\ir tests/test_visitor_completion_v2.sql

\echo '== Qualify narrowly witnessed unreleased Git sources under the active guard =='
\ir ../supabase/migrations/20261210082700_routine_guard_release_provenance.sql
\ir tests/test_routine_definition_guard.sql
\ir tests/test_routine_guard_git_provenance.sql

\echo '== Verify guarded AI prerequisite overlay preserves the final fresh-installed contract =='
\ir ../supabase/migrations/20261210082900_guarded_ai_closed_prerequisites.sql
\ir tests/test_ai_provider_boundary.sql

\echo '== PNA visitor completion v3, scoped contact applicability and immutable prior history =='
-- Keep both witnesses in this psql session to compare v2 non-PNA behavior with v3.
\ir tests/fixtures/pna_completion_before.sql
\ir ../supabase/migrations/20261210110000_pna_visitor_completion.sql
\ir tests/test_pna_visitor_completion.sql

\echo '== Stage additive R1 essential completion v4 without activating production captures =='
\ir ../supabase/migrations/20261210143749_essential_completion_v4.sql
\ir tests/test_essential_completion_v4_stage.sql
\ir ../supabase/migrations/20261210144708_essential_completion_v4_explorer.sql
\ir tests/test_essential_completion_v4.sql
\ir tests/test_essential_completion_v4_explorer.sql
\ir tests/test_essential_completion_v4_dashboard.sql

\echo '== Guarded list saves and duplication against concurrent edits =='
\ir ../supabase/migrations/20261223170000_checked_list_items.sql
\ir ../bertel-tourism-ui/tests/sql/checked-list-items.sql

\echo '== The record page says open or closed like the Explorer card =='
\ir ../supabase/migrations/20261225091000_deep_data_open_now.sql
\ir tests/test_deep_data_open_now.sql

\echo '== A period that names no day is unknown, not closed =='
\ir ../supabase/migrations/20261225120000_opening_unknown_without_days.sql
\ir tests/test_opening_unknown_without_days.sql

\echo '== The record page receives the days marked closed =='
\ir ../supabase/migrations/20261225121000_opening_closed_days.sql
\ir tests/test_opening_closed_days.sql

\echo '== A shared list is signed with its own organisation, or with nobody =='
\ir ../supabase/migrations/20261226090000_public_list_publisher.sql
\ir tests/test_public_list_publisher.sql

\echo '== French descriptions retain partner fields with or without a base =='
\ir ../supabase/migrations/20261228010000_french_description_fallback.sql
\ir tests/test_french_description.sql

DO $guard_final_state$
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_event_trigger
      WHERE evtname IN ('bertel_routine_guard_start','bertel_routine_guard_end','bertel_routine_guard_drop')
        AND evtenabled IN ('O','A')) <> 3 THEN
    RAISE EXCEPTION 'Fresh installation must finish with all three routine guard event triggers active';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM routine_guard.registry WHERE routine_oid IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM routine_guard.legacy_body_history) THEN
    RAISE EXCEPTION 'Fresh installation must finish with enrolled routines and historical fingerprints';
  END IF;
END
$guard_final_state$;
