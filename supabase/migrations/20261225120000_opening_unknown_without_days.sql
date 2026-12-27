-- Unknown is not closed. When the period in force names no day and is not a closure, the Explorer
-- cache and the single-record answer say NULL instead of FALSE; so do records whose periods say
-- nothing about today (only a past closure, only silent seasons). Confirmed closures stay FALSE:
-- closure periods, days marked closed, and seasons that name their days.
--
-- Function bodies only: no signature, grant or data change. The 15-minute refresh rewrites the
-- cache (IS DISTINCT FROM covers NULL) without touching updated_at.
--
-- Accepted predecessors, pinned as full definition fingerprints (body and attributes), rehearsed
-- locally: the October priority rule (20261026104513) and the fresh-install bodies (that rule is
-- not in the fresh-install manifest). Anything else is refused. The October values matched
-- production when checked on 2026-12-27.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $unknown_guard$
DECLARE
  r record;
  v_current text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('internal.compute_open_status(timestamp with time zone)',
      '5e344550e4611139d47140ca913b25070c4aa89bb3fc8bd2985ab097229993ae', -- October rule
      '1633d35b5c2ffef270a158b32087b300f0ed628bf6b77e0884deec2ec7e2e443', -- fresh install
      '0a4f3ff08bb5d20c8821cfbe55c9ad76bdc88824d7b51cb8d1567f692738132f'),
    ('api.is_object_open_now(text)',
      'd99e03150d1514612024513d71c233159194a70e52e3b2daa461d0842b730751',
      'ae14d8fb23c47c4cee732db3d105fb8bc9aea45a491752c7a56f01b330e90888',
      '7bf01c34f290f1d0277a3dfdfd37f74fc5a85299f1e7a7d0259c43b8eb2ad9f8')
  ) AS t(identity, october, fresh, target) LOOP
    SELECT f.definition_sha256 INTO v_current FROM routine_guard.current_fingerprint(r.identity) f;
    IF v_current = r.october THEN
      PERFORM routine_guard.declare_change(r.identity, r.october, r.target, 'replace');
    ELSIF v_current = r.fresh THEN
      PERFORM routine_guard.declare_change(r.identity, r.fresh, r.target, 'replace');
    ELSE
      RAISE EXCEPTION 'Unsupported predecessor for %: %', r.identity, v_current USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$unknown_guard$;

CREATE OR REPLACE FUNCTION internal.compute_open_status(p_at timestamp with time zone)
 RETURNS TABLE(object_id text, is_open boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
BEGIN
  IF p_at IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  -- <open-status-core>
  WITH tz_local AS MATERIALIZED (
    SELECT z.tz, ln.local_date, ln.local_time, ln.local_isodow
    FROM (SELECT DISTINCT o.business_timezone AS tz FROM object o WHERE o.status = 'published') z
    CROSS JOIN LATERAL api.get_local_time_for_timezone(z.tz, p_at) ln
  ),
  obj AS MATERIALIZED (
    SELECT o.id, t.local_date, t.local_time, t.local_isodow
    FROM object o
    JOIN tz_local t ON t.tz IS NOT DISTINCT FROM o.business_timezone
    WHERE o.status = 'published'
  ),
  eligible_obj AS MATERIALIZED (
    SELECT obj.*
    FROM obj
    WHERE EXISTS (SELECT 1 FROM opening_period p WHERE p.object_id = obj.id)
  ),
  active AS (
    SELECT p.object_id, p.id AS period_id, p.is_closure,
      rank() OVER (
        PARTITION BY p.object_id
        ORDER BY api.opening_period_rank(p.is_closure, p.all_years, p.date_start, p.date_end) DESC,
                 api.opening_period_width(p.all_years, p.date_start, p.date_end) ASC
      ) AS pos
    FROM eligible_obj obj
    JOIN opening_period p ON p.object_id = obj.id
    WHERE api.is_opening_period_active_on_date(p.all_years, p.date_start, p.date_end, obj.local_date)
  ),
  winner AS (
    SELECT a.object_id, a.period_id, a.is_closure FROM active a WHERE a.pos = 1
  ),
  winner_state AS (
    SELECT w.object_id, bool_or(w.is_closure) AS is_closed,
      -- A day marked open or closed: the period says which days it covers.
      bool_or(EXISTS (
        SELECT 1
        FROM opening_schedule s
        JOIN opening_time_period tp ON tp.schedule_id = s.id
        JOIN opening_time_period_weekday tpw ON tpw.time_period_id = tp.id
        WHERE s.period_id = w.period_id
      )) AS names_a_day,
      bool_or(EXISTS (
        SELECT 1
        FROM opening_schedule s
        JOIN opening_time_period tp ON tp.schedule_id = s.id
        JOIN opening_time_period_weekday tpw ON tpw.time_period_id = tp.id
        JOIN ref_code_weekday wd ON wd.id = tpw.weekday_id
        WHERE s.period_id = w.period_id
          AND tp.closed = FALSE
          AND COALESCE(wd.dow_number, CASE wd.code
            WHEN 'monday' THEN 1 WHEN 'tuesday' THEN 2 WHEN 'wednesday' THEN 3
            WHEN 'thursday' THEN 4 WHEN 'friday' THEN 5 WHEN 'saturday' THEN 6
            WHEN 'sunday' THEN 7 ELSE NULL END) = obj.local_isodow
          AND (
            NOT EXISTS (SELECT 1 FROM opening_time_frame tf0 WHERE tf0.time_period_id = tp.id)
            OR EXISTS (
              SELECT 1 FROM opening_time_frame tf
              WHERE tf.time_period_id = tp.id
                AND (tf.start_time IS NULL OR tf.start_time <= obj.local_time)
                AND (tf.end_time IS NULL OR tf.end_time > obj.local_time)
            )
          )
      )) AS is_open
    FROM winner w
    JOIN obj ON obj.id = w.object_id
    GROUP BY w.object_id
  )
  SELECT obj.id AS object_id,
    CASE
      WHEN NOT EXISTS (SELECT 1 FROM opening_period p2 WHERE p2.object_id = obj.id)
        THEN NULL::boolean
      WHEN state.is_closed THEN FALSE
      WHEN state.names_a_day THEN COALESCE(state.is_open, FALSE)
      -- The period in force names no day: the hours are unknown.
      WHEN state.object_id IS NOT NULL THEN NULL::boolean
      -- Between periods: closed only when a season names its days.
      WHEN EXISTS (
        SELECT 1
        FROM opening_period p3
        JOIN opening_schedule s3 ON s3.period_id = p3.id
        JOIN opening_time_period tp3 ON tp3.schedule_id = s3.id
        JOIN opening_time_period_weekday tpw3 ON tpw3.time_period_id = tp3.id
        WHERE p3.object_id = obj.id AND p3.is_closure IS NOT TRUE
      ) THEN FALSE
      ELSE NULL::boolean
    END AS is_open
  FROM obj
  LEFT JOIN winner_state state ON state.object_id = obj.id;
  -- </open-status-core>
END;
$function$;

CREATE OR REPLACE FUNCTION api.is_object_open_now(p_object_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'api', 'extensions', 'auth', 'audit', 'crm', 'ref'
AS $function$
  -- <object-open-now-core>
  WITH obj AS MATERIALIZED (
    SELECT ln.local_date, ln.local_time, ln.local_isodow
    FROM api.get_object_local_now(p_object_id) ln
  ),
  active AS (
    SELECT p.id AS period_id, p.is_closure,
      rank() OVER (
        ORDER BY api.opening_period_rank(p.is_closure, p.all_years, p.date_start, p.date_end) DESC,
                 api.opening_period_width(p.all_years, p.date_start, p.date_end) ASC
      ) AS pos
    FROM obj
    JOIN opening_period p ON p.object_id = p_object_id
    WHERE api.is_opening_period_active_on_date(p.all_years, p.date_start, p.date_end, obj.local_date)
  ),
  winner AS (
    SELECT a.period_id, a.is_closure FROM active a WHERE a.pos = 1
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM winner w WHERE w.is_closure) THEN FALSE
    WHEN EXISTS (
      SELECT 1
      FROM winner w
      JOIN opening_schedule s ON s.period_id = w.period_id
      JOIN opening_time_period tp ON tp.schedule_id = s.id
      JOIN opening_time_period_weekday tpw ON tpw.time_period_id = tp.id
    ) THEN EXISTS (
      SELECT 1
      FROM obj
      JOIN winner w ON TRUE
      JOIN opening_schedule s ON s.period_id = w.period_id
      JOIN opening_time_period tp ON tp.schedule_id = s.id
      JOIN opening_time_period_weekday tpw ON tpw.time_period_id = tp.id
      JOIN ref_code_weekday wd ON wd.id = tpw.weekday_id
      WHERE tp.closed = FALSE
        AND COALESCE(wd.dow_number, CASE wd.code
          WHEN 'monday' THEN 1 WHEN 'tuesday' THEN 2 WHEN 'wednesday' THEN 3
          WHEN 'thursday' THEN 4 WHEN 'friday' THEN 5 WHEN 'saturday' THEN 6
          WHEN 'sunday' THEN 7 ELSE NULL END) = obj.local_isodow
        AND (
          NOT EXISTS (SELECT 1 FROM opening_time_frame tf0 WHERE tf0.time_period_id = tp.id)
          OR EXISTS (
            SELECT 1 FROM opening_time_frame tf
            WHERE tf.time_period_id = tp.id
              AND (tf.start_time IS NULL OR tf.start_time <= obj.local_time)
              AND (tf.end_time IS NULL OR tf.end_time > obj.local_time)
          )
        )
    )
    WHEN EXISTS (SELECT 1 FROM winner) THEN NULL
    WHEN EXISTS (
      SELECT 1
      FROM opening_period p
      JOIN opening_schedule s ON s.period_id = p.id
      JOIN opening_time_period tp ON tp.schedule_id = s.id
      JOIN opening_time_period_weekday tpw ON tpw.time_period_id = tp.id
      WHERE p.object_id = p_object_id AND p.is_closure IS NOT TRUE
    ) THEN FALSE
    ELSE NULL
  END;
  -- </object-open-now-core>
$function$;

COMMIT;
