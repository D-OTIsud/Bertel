-- The record page receives the days marked closed (closed_days was always empty), so a week that
-- is closed on purpose no longer looks like missing hours. Additive: same signature and keys.
--
-- The installed definition captured on 2026-12-27 differs from the fresh predecessor
-- only by two blank lines. Pin each full definition separately.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $closed_days_guard$
DECLARE
  identity constant text := 'api.build_opening_period_json(uuid,text,date,date,integer)';
  fresh constant text := '9a65dacb26df5d6a9fd54b3ffc5ff8ccc5653b7f604ea8ba0e39a097e3bc38d6';
  installed constant text := 'cabe90431e9ac9e373b390ea8a63c8307a42052a3508d090973dfcd44648232d';
  v_current text;
  target constant text := '17b09b18f24fd7a289490b6999c57216572c25fda0d8708f65cf55424189b7e0';
BEGIN
  SELECT f.definition_sha256 INTO v_current FROM routine_guard.current_fingerprint(identity) f;
  IF v_current = fresh THEN
    PERFORM routine_guard.declare_change(identity, fresh, target, 'replace');
  ELSIF v_current = installed THEN
    PERFORM routine_guard.declare_change(identity, installed, target, 'replace');
  ELSE
    RAISE EXCEPTION 'Unsupported predecessor for %', identity USING ERRCODE = '55000';
  END IF;
END
$closed_days_guard$;

CREATE OR REPLACE FUNCTION api.build_opening_period_json(p_period_id uuid, p_object_id text, p_date_start date, p_date_end date, p_order integer DEFAULT 1)
 RETURNS json
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
DECLARE
  v_weekday_slots JSONB;
  v_period_type_code TEXT;
  v_all_years BOOLEAN;
  v_is_closure BOOLEAN;
BEGIN
  v_weekday_slots := api.get_opening_slots_by_day(p_period_id);

  SELECT rc.code, op.all_years, op.is_closure
    INTO v_period_type_code, v_all_years, v_is_closure
    FROM public.opening_period op
    LEFT JOIN public.ref_code_opening_period_type rc ON rc.id = op.period_type_id
    WHERE op.id = p_period_id;

  RETURN json_build_object(
    'id', p_period_id::text,
    'order', p_order,
    'object_id', p_object_id,
    'date_start', p_date_start,
    'date_end', p_date_end,
    'all_years', v_all_years,
    'is_closure', v_is_closure,
    'period_type_code', v_period_type_code,
    -- Days only marked closed; a day with open hours stays in weekday_slots.
    'closed_days', COALESCE((
      SELECT json_agg(d.code ORDER BY d.position)
      FROM public.ref_code_weekday d
      WHERE EXISTS (
          SELECT 1 FROM public.opening_schedule s
          JOIN public.opening_time_period tp ON tp.schedule_id = s.id
          JOIN public.opening_time_period_weekday tpw ON tpw.time_period_id = tp.id
          WHERE s.period_id = p_period_id AND tpw.weekday_id = d.id AND tp.closed)
        AND NOT EXISTS (
          SELECT 1 FROM public.opening_schedule s
          JOIN public.opening_time_period tp ON tp.schedule_id = s.id
          JOIN public.opening_time_period_weekday tpw ON tpw.time_period_id = tp.id
          WHERE s.period_id = p_period_id AND tpw.weekday_id = d.id AND NOT tp.closed)
    ), '[]'::json),
    'weekday_slots', COALESCE(v_weekday_slots, '{}'::jsonb)::json
  );
END;
$function$;

COMMIT;
