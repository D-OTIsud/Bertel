-- A period in force that names no day, without being a closure, leaves the hours unknown: the
-- Explorer cache says NULL (no pill), never "closed". Confirmed closures stay FALSE.
-- compute_open_status is read at fixed instants (Thursday 2 July 2026 in Réunion);
-- is_object_open_now reads the clock, so its periods follow today's weekday.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;

-- One period with its days. p_days = 'open:4,closed:1' names ISO weekdays, NULL names none;
-- p_frame = '18:00-24:00' gives every named day that time frame.
CREATE FUNCTION pg_temp.add_period(p_object text, p_start date, p_end date, p_days text,
  p_closure boolean DEFAULT false, p_frame text DEFAULT NULL, p_zone text DEFAULT 'Indian/Reunion')
RETURNS uuid LANGUAGE plpgsql AS $fn$
DECLARE
  v_period uuid := gen_random_uuid();
  v_schedule uuid := gen_random_uuid();
  v_time uuid;
  v_day text;
BEGIN
  INSERT INTO object (id, object_type, name, status, business_timezone)
  VALUES (p_object, 'PNA', 'horaires ' || p_object, 'published', p_zone)
  ON CONFLICT (id) DO NOTHING;
  IF p_object LIKE '%NONE' THEN RETURN NULL; END IF;
  INSERT INTO opening_period (id, object_id, name, date_start, date_end, all_years, is_closure)
  VALUES (v_period, p_object, 'période', p_start, p_end, false, p_closure);
  INSERT INTO opening_schedule (id, period_id, schedule_type_id)
  VALUES (v_schedule, v_period, (SELECT id FROM ref_code_opening_schedule_type ORDER BY code LIMIT 1));
  FOREACH v_day IN ARRAY string_to_array(COALESCE(p_days, ''), ',') LOOP
    v_time := gen_random_uuid();
    INSERT INTO opening_time_period (id, schedule_id, closed)
    VALUES (v_time, v_schedule, split_part(v_day, ':', 1) = 'closed');
    INSERT INTO opening_time_period_weekday (time_period_id, weekday_id)
    SELECT v_time, d.id FROM ref_code_weekday d
    WHERE COALESCE(d.dow_number, d.position) = split_part(v_day, ':', 2)::int;
    IF p_frame IS NOT NULL THEN
      INSERT INTO opening_time_frame (time_period_id, start_time, end_time)
      VALUES (v_time, split_part(p_frame, '-', 1)::time, split_part(p_frame, '-', 2)::time);
    END IF;
  END LOOP;
  RETURN v_period;
END
$fn$;

DO $unknown$
DECLARE
  thursday_noon constant timestamptz := '2026-07-02 12:00:00+04';
  today int := EXTRACT(ISODOW FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Indian/Reunion'))::int;
  other int;
  c record;
  v_rows bigint;
  v_actual boolean;
BEGIN
  other := today % 7 + 1;

  -- ---------- Explorer engine, fixed instant (Thursday = 4) ----------
  PERFORM pg_temp.add_period('OPNUNK000000NONE', NULL, NULL, NULL);                          -- no period
  PERFORM pg_temp.add_period('OPNUNK0000000002', NULL, NULL, 'open:4');                      -- open today
  PERFORM pg_temp.add_period('OPNUNK0000000003', NULL, NULL, 'open:5');                      -- another day
  PERFORM pg_temp.add_period('OPNUNK0000000004', NULL, NULL, NULL);                          -- no day
  PERFORM pg_temp.add_period('OPNUNK0000000005', NULL, NULL, 'closed:4');                    -- marked closed
  PERFORM pg_temp.add_period('OPNUNK0000000006', '2026-01-01', '2026-03-31', 'open:4');      -- past season…
  PERFORM pg_temp.add_period('OPNUNK0000000006', '2026-06-01', '2026-09-30', NULL);          -- …current one silent
  PERFORM pg_temp.add_period('OPNUNK0000000007', NULL, NULL, 'open:4');                      -- base with days…
  PERFORM pg_temp.add_period('OPNUNK0000000007', '2026-07-01', '2026-07-05', NULL);          -- …silent exception
  PERFORM pg_temp.add_period('OPNUNK0000000008', NULL, NULL, 'open:4');
  PERFORM pg_temp.add_period('OPNUNK0000000008', '2026-07-01', '2026-07-05', NULL, true);    -- closure over base
  PERFORM pg_temp.add_period('OPNUNK0000000009', '2026-01-01', '2026-03-31', 'open:4');      -- between seasons
  PERFORM pg_temp.add_period('OPNUNK0000000010', '2026-01-01', '2026-01-31', NULL, true);    -- past closure only
  PERFORM pg_temp.add_period('OPNUNK0000000011', '2026-07-01', '2026-07-05', NULL, true);    -- closure only
  PERFORM pg_temp.add_period('OPNUNK0000000012', '2026-09-01', '2026-09-30', NULL);          -- future, silent

  FOR c IN SELECT * FROM (VALUES
    ('OPNUNK000000NONE', thursday_noon, NULL::boolean, 'no period'),
    ('OPNUNK0000000002', thursday_noon, true,  'open today without hours'),
    ('OPNUNK0000000003', thursday_noon, false, 'open another day'),
    ('OPNUNK0000000004', thursday_noon, NULL,  'period in force names no day'),
    ('OPNUNK0000000005', thursday_noon, false, 'Thursday marked closed'),
    ('OPNUNK0000000006', thursday_noon, NULL,  'past season with days, current one silent'),
    ('OPNUNK0000000007', thursday_noon, NULL,  'silent exception over a base period'),
    ('OPNUNK0000000008', thursday_noon, false, 'closure over a base period'),
    ('OPNUNK0000000009', thursday_noon, false, 'between seasons that name days'),
    ('OPNUNK0000000010', thursday_noon, NULL,  'only a past closure'),
    ('OPNUNK0000000011', thursday_noon, false, 'only a closure in force'),
    ('OPNUNK0000000012', thursday_noon, NULL,  'future silent season')
  ) AS expected(id, at, value, label) LOOP
    SELECT count(*), bool_or(s.is_open) INTO v_rows, v_actual
    FROM internal.compute_open_status(c.at) s WHERE s.object_id = c.id;
    ASSERT v_rows = 1, format('compute_open_status, %s: expected one row, got %s', c.label, v_rows);
    ASSERT v_actual IS NOT DISTINCT FROM c.value,
      format('compute_open_status, %s: expected %s, got %s', c.label, c.value, v_actual);
  END LOOP;

  -- ---------- Night sessions: two frames around midnight, in the record's own timezone ----------
  BEGIN
    PERFORM pg_temp.add_period('OPNUNK0000000040', NULL, NULL, 'open:4', false, '18:00-02:00');
    RAISE EXCEPTION 'a frame crossing midnight must be refused by chk_time_frame_range';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM pg_temp.add_period('OPNUNK0000000041', NULL, NULL, 'open:4', false, '18:00-24:00');
  PERFORM pg_temp.add_period('OPNUNK0000000042', NULL, NULL, 'open:4', false, '18:00-24:00');
  PERFORM pg_temp.add_period('OPNUNK0000000042', NULL, NULL, 'open:5', false, '00:00-02:00');
  PERFORM pg_temp.add_period('OPNUNK0000000043', NULL, NULL, 'open:4', false, NULL, 'Pacific/Tahiti');
  FOR c IN SELECT * FROM (VALUES
    ('OPNUNK0000000041', '2026-07-02 23:30:00+04'::timestamptz, true,  'Thursday 23:30, frame to 24:00'),
    ('OPNUNK0000000041', '2026-07-03 00:30:00+04', false, 'Friday 00:30, Thursday-only evening'),
    ('OPNUNK0000000042', '2026-07-03 00:30:00+04', true,  'Friday 00:30, night continued from Thursday'),
    ('OPNUNK0000000042', '2026-07-03 02:00:00+04', false, 'Friday 02:00, end excluded'),
    ('OPNUNK0000000002', '2026-07-02 21:00:00+00', false, '21:00 UTC is already Friday in Réunion'),
    ('OPNUNK0000000043', '2026-07-02 21:00:00+00', true,  '21:00 UTC is still Thursday in Tahiti')
  ) AS expected(id, at, value, label) LOOP
    SELECT count(*), bool_or(s.is_open) INTO v_rows, v_actual
    FROM internal.compute_open_status(c.at) s WHERE s.object_id = c.id;
    ASSERT v_rows = 1 AND v_actual IS NOT DISTINCT FROM c.value,
      format('%s: expected %s, got %s (%s rows)', c.label, c.value, v_actual, v_rows);
  END LOOP;

  -- ---------- The cache the record page and the cards read ----------
  -- The refresh reads the clock: the 0006 scenario is rebuilt around today.
  PERFORM pg_temp.add_period('OPNUNK0000000016', CURRENT_DATE - 90, CURRENT_DATE - 30, 'open:' || today);
  PERFORM pg_temp.add_period('OPNUNK0000000016', CURRENT_DATE - 10, CURRENT_DATE + 30, NULL);
  UPDATE object SET cached_is_open_now = false WHERE id = 'OPNUNK0000000004';
  UPDATE object SET cached_is_open_now = true WHERE id = 'OPNUNK0000000016';
  PERFORM api.refresh_open_status();
  FOR c IN SELECT * FROM (VALUES
    ('OPNUNK0000000004', 'silent period'),
    ('OPNUNK0000000016', 'past season with days, current one silent')
  ) AS expected(id, label) LOOP
    SELECT count(*), bool_or(cached_is_open_now) INTO v_rows, v_actual FROM object WHERE id = c.id;
    ASSERT v_rows = 1 AND v_actual IS NULL,
      format('cache, %s: expected one row holding NULL, got %s row(s) and %s', c.label, v_rows, v_actual);
  END LOOP;

  -- ---------- Single-record answer, same rule ----------
  PERFORM pg_temp.add_period('OPNUNK0000000021', NULL, NULL, 'open:' || today);
  PERFORM pg_temp.add_period('OPNUNK0000000022', NULL, NULL, 'open:' || other);
  PERFORM pg_temp.add_period('OPNUNK0000000023', NULL, NULL, NULL);
  PERFORM pg_temp.add_period('OPNUNK0000000024', NULL, NULL, 'closed:' || today);
  PERFORM pg_temp.add_period('OPNUNK0000000025', CURRENT_DATE - 30, CURRENT_DATE - 20, NULL, true);
  FOR c IN SELECT * FROM (VALUES
    ('OPNUNK0000000021', true),
    ('OPNUNK0000000022', false),
    ('OPNUNK0000000023', NULL),
    ('OPNUNK0000000024', false),
    ('OPNUNK0000000025', NULL),
    ('OPNUNK000000NONE', NULL)
  ) AS expected(id, value) LOOP
    -- The function also answers NULL for a record that does not exist.
    ASSERT EXISTS (SELECT 1 FROM object WHERE id = c.id), format('missing fixture %s', c.id);
    v_actual := api.is_object_open_now(c.id);
    ASSERT v_actual IS NOT DISTINCT FROM c.value,
      format('is_object_open_now %s: expected %s, got %s', c.id, c.value, v_actual);
  END LOOP;
END
$unknown$;
ROLLBACK;
