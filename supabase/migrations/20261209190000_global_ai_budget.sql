BEGIN;

-- No seed: absence of approved financial configuration disables paid AI.
CREATE TABLE internal.ai_budget_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  daily_limit_microusd bigint NOT NULL CHECK (daily_limit_microusd > 0 AND daily_limit_microusd <= 9000000000000),
  timezone text NOT NULL,
  alert_fraction numeric NOT NULL CHECK (alert_fraction > 0 AND alert_fraction <= 1)
);
CREATE TABLE internal.ai_budget_model (
  provider text NOT NULL,
  model text NOT NULL,
  max_input_bytes integer NOT NULL CHECK (max_input_bytes > 0),
  max_images integer NOT NULL CHECK (max_images >= 0),
  max_output_tokens integer NOT NULL CHECK (max_output_tokens > 0),
  max_cost_microusd bigint NOT NULL CHECK (max_cost_microusd > 0 AND max_cost_microusd <= 9000000000000),
  -- An operator must certify this ceiling for the entire envelope, including images,
  -- output/reasoning, protocol overhead and every provider fee. Never infer it from chars.
  pricing_version text NOT NULL,
  valid_until timestamptz NOT NULL,
  -- Optional conservative STANDARD prices; cached input must never cost more.
  -- Certify usage.prompt_tokens includes ALL charged input including image tokens,
  -- completion_tokens includes ALL charged output/reasoning, and no extra fees.
  usage_complete boolean NOT NULL DEFAULT false,
  input_microusd_per_million numeric CHECK (input_microusd_per_million BETWEEN 0 AND 9000000000000),
  output_microusd_per_million numeric CHECK (output_microusd_per_million BETWEEN 0 AND 9000000000000),
  PRIMARY KEY(provider, model),
  CHECK (NOT usage_complete OR (input_microusd_per_million IS NOT NULL AND output_microusd_per_million IS NOT NULL))
);
CREATE TABLE internal.ai_budget_day (
  day date NOT NULL,
  timezone text NOT NULL,
  charged_microusd bigint NOT NULL DEFAULT 0 CHECK (charged_microusd >= 0),
  PRIMARY KEY(day, timezone)
);
CREATE TABLE internal.ai_budget_reservation (
  id uuid PRIMARY KEY,
  day date NOT NULL,
  timezone text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  reserved_microusd bigint NOT NULL,
  charged_microusd bigint NOT NULL,
  input_price numeric,
  output_price numeric,
  usage_complete boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reconciled_at timestamptz,
  input_tokens bigint,
  output_tokens bigint,
  CHECK (reserved_microusd > 0 AND charged_microusd BETWEEN 0 AND reserved_microusd),
  FOREIGN KEY(day, timezone) REFERENCES internal.ai_budget_day(day, timezone)
);

-- Changing the accounting timezone must not open another daily bucket. Once paid
-- admission has begun it is frozen; any transition requires a reviewed migration.
CREATE FUNCTION internal.guard_ai_budget_timezone()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog,pg_temp AS $$
BEGIN
  -- Configuration writes are rare; validate the catalog here, never while each
  -- physical request holds the global reservation lock.
  IF NEW.timezone IS NULL OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid AI budget timezone' USING ERRCODE='invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM internal.ai_budget_reservation WHERE timezone <> NEW.timezone) THEN
    RAISE EXCEPTION 'AI budget timezone is frozen after first reservation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER freeze_ai_budget_timezone BEFORE INSERT OR UPDATE ON internal.ai_budget_config
FOR EACH ROW EXECUTE FUNCTION internal.guard_ai_budget_timezone();
REVOKE ALL ON FUNCTION internal.guard_ai_budget_timezone() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION internal.guard_ai_budget_timezone() TO service_role;

CREATE FUNCTION api.reserve_ai_budget(p_id uuid,p_provider text,p_model text,p_input_bytes integer,p_images integer,p_output_tokens integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE c internal.ai_budget_config%ROWTYPE; m internal.ai_budget_model%ROWTYPE; d date; used bigint;
BEGIN
  -- Global serialization also protects configuration changes and simultaneous day rollover.
  SELECT * INTO c FROM internal.ai_budget_config WHERE singleton FOR UPDATE;
  IF NOT FOUND OR NOT c.enabled THEN RETURN jsonb_build_object('allowed',false,'reason','unavailable'); END IF;
  SELECT * INTO m FROM internal.ai_budget_model WHERE provider=p_provider AND model=p_model FOR SHARE;
  IF NOT FOUND OR m.valid_until <= clock_timestamp() OR p_input_bytes IS NULL OR p_images IS NULL OR p_output_tokens IS NULL
    OR p_input_bytes <= 0 OR p_input_bytes > m.max_input_bytes OR p_images < 0 OR p_images > m.max_images
    OR p_output_tokens <= 0 OR p_output_tokens > m.max_output_tokens THEN
    RETURN jsonb_build_object('allowed',false,'reason','unbounded');
  END IF;
  -- A replayed reservation NEVER authorizes another physical provider request.
  IF p_id IS NULL OR EXISTS (SELECT 1 FROM internal.ai_budget_reservation WHERE id=p_id) THEN
    RETURN jsonb_build_object('allowed',false,'reason','unavailable');
  END IF;
  d := (clock_timestamp() AT TIME ZONE c.timezone)::date;
  INSERT INTO internal.ai_budget_day(day,timezone) VALUES(d,c.timezone) ON CONFLICT DO NOTHING;
  SELECT charged_microusd INTO used FROM internal.ai_budget_day WHERE day=d AND timezone=c.timezone FOR UPDATE;
  IF used > c.daily_limit_microusd - m.max_cost_microusd THEN
    RETURN jsonb_build_object('allowed',false,'reason','exhausted');
  END IF;
  UPDATE internal.ai_budget_day SET charged_microusd=charged_microusd+m.max_cost_microusd WHERE day=d AND timezone=c.timezone;
  INSERT INTO internal.ai_budget_reservation(id,day,timezone,provider,model,reserved_microusd,charged_microusd,input_price,output_price,usage_complete)
    VALUES(p_id,d,c.timezone,p_provider,p_model,m.max_cost_microusd,m.max_cost_microusd,m.input_microusd_per_million,m.output_microusd_per_million,m.usage_complete);
  RETURN jsonb_build_object('allowed',true,'alert',used+m.max_cost_microusd >= c.daily_limit_microusd*c.alert_fraction);
END $$;

CREATE FUNCTION api.reconcile_ai_budget(p_id uuid,p_input_tokens bigint,p_output_tokens bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE r internal.ai_budget_reservation%ROWTYPE; actual bigint;
BEGIN
  -- Same order as admission: global lock, then ledger. Ambiguous requests never expire.
  PERFORM 1 FROM internal.ai_budget_config WHERE singleton FOR UPDATE;
  SELECT * INTO r FROM internal.ai_budget_reservation WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF r.reconciled_at IS NOT NULL THEN RETURN r.input_tokens=p_input_tokens AND r.output_tokens=p_output_tokens; END IF;
  IF NOT r.usage_complete OR p_input_tokens IS NULL OR p_output_tokens IS NULL OR p_input_tokens < 0 OR p_output_tokens < 0
     OR p_input_tokens > 1000000000 OR p_output_tokens > 1000000000 THEN RETURN false; END IF;
  actual := ceil((p_input_tokens*r.input_price+p_output_tokens*r.output_price)/1000000);
  IF actual > r.reserved_microusd THEN
    -- Bad certificate: retain the whole reservation and prevent any further paid call.
    UPDATE internal.ai_budget_config SET enabled=false WHERE singleton;
    RETURN false;
  END IF;
  UPDATE internal.ai_budget_day SET charged_microusd=charged_microusd-(r.reserved_microusd-actual) WHERE day=r.day AND timezone=r.timezone;
  UPDATE internal.ai_budget_reservation SET charged_microusd=actual,reconciled_at=clock_timestamp(),input_tokens=p_input_tokens,output_tokens=p_output_tokens WHERE id=p_id;
  RETURN true;
END $$;

ALTER TABLE internal.ai_budget_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.ai_budget_model ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.ai_budget_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.ai_budget_reservation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.ai_budget_config,internal.ai_budget_model,internal.ai_budget_day,internal.ai_budget_reservation FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON internal.ai_budget_config,internal.ai_budget_model,internal.ai_budget_day,internal.ai_budget_reservation TO service_role;
GRANT USAGE ON SCHEMA internal TO service_role;
REVOKE ALL ON FUNCTION api.reserve_ai_budget(uuid,text,text,integer,integer,integer),api.reconcile_ai_budget(uuid,bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION api.reserve_ai_budget(uuid,text,text,integer,integer,integer),api.reconcile_ai_budget(uuid,bigint,bigint) TO service_role;
COMMIT;
