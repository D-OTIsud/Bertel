-- What the record page receives for a period: open days in weekday_slots, days only marked closed
-- in closed_days. A silent period confirms nothing, even after a season that named its days.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;

CREATE FUNCTION pg_temp.period_json(p_object text, p_start date, p_end date, p_days text)
RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  v_period uuid := gen_random_uuid();
  v_schedule uuid := gen_random_uuid();
  v_time uuid;
  v_day text;
BEGIN
  INSERT INTO object (id, object_type, name, status, business_timezone)
  VALUES (p_object, 'PNA', 'horaires ' || p_object, 'published', 'Indian/Reunion')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO opening_period (id, object_id, name, date_start, date_end, all_years, is_closure)
  VALUES (v_period, p_object, 'période', p_start, p_end, false, false);
  INSERT INTO opening_schedule (id, period_id, schedule_type_id)
  VALUES (v_schedule, v_period, (SELECT id FROM ref_code_opening_schedule_type ORDER BY code LIMIT 1));
  FOREACH v_day IN ARRAY string_to_array(COALESCE(p_days, ''), ',') LOOP
    v_time := gen_random_uuid();
    INSERT INTO opening_time_period (id, schedule_id, closed)
    VALUES (v_time, v_schedule, split_part(v_day, ':', 1) = 'closed');
    INSERT INTO opening_time_period_weekday (time_period_id, weekday_id)
    SELECT v_time, d.id FROM ref_code_weekday d
    WHERE COALESCE(d.dow_number, d.position) = split_part(v_day, ':', 2)::int;
  END LOOP;
  RETURN api.build_opening_period_json(v_period, p_object, p_start, p_end, 1)::jsonb;
END
$fn$;

DO $closed_days$
DECLARE
  c record;
  v_json jsonb;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('closed and open days', 'OPNDAY0000000001', NULL::date, NULL::date, 'closed:2,closed:1,open:3,open:4,closed:4',
      '["monday","tuesday"]'::jsonb, '{"wednesday":[],"thursday":[]}'::jsonb),
    ('Thursday marked closed (0005)', 'OPNDAY0000000005', NULL, NULL, 'closed:4', '["thursday"]', '{}'),
    ('past season (0006)', 'OPNDAY0000000006', '2026-01-01', '2026-03-31', 'open:4', '[]', '{"thursday":[]}'),
    ('silent current period (0006)', 'OPNDAY0000000006', '2026-06-01', '2026-09-30', NULL, '[]', '{}')
  ) AS expected(label, id, date_start, date_end, days, closed, slots) LOOP
    v_json := pg_temp.period_json(c.id, c.date_start, c.date_end, c.days);
    ASSERT v_json -> 'closed_days' = c.closed,
      format('%s: expected closed_days %s, got %s', c.label, c.closed, v_json -> 'closed_days');
    ASSERT v_json -> 'weekday_slots' = c.slots,
      format('%s: expected weekday_slots %s, got %s', c.label, c.slots, v_json -> 'weekday_slots');
  END LOOP;
END
$closed_days$;
ROLLBACK;
