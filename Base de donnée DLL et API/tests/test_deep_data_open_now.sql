-- The record page must say the same as the Explorer card: open, closed, or nothing when the
-- hours are unknown. A record that is no longer published keeps its last computed state in
-- the cache, so it must say nothing. Synthetic data is discarded at the end.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);

INSERT INTO public.object(id,object_type,name,status,is_test) VALUES
  ('HOTRUN999999ON01','HOT','Qzopennow open','published',false),
  ('HOTRUN999999ON02','HOT','Qzopennow closed','published',false),
  ('HOTRUN999999ON03','HOT','Qzopennow unknown','published',false),
  ('HOTRUN999999ON04','HOT','Qzopennow archived','archived',false);
UPDATE public.object SET cached_is_open_now = CASE id
    WHEN 'HOTRUN999999ON02' THEN false
    WHEN 'HOTRUN999999ON03' THEN NULL
    ELSE true END
WHERE id BETWEEN 'HOTRUN999999ON01' AND 'HOTRUN999999ON04';

DO $open_now$
DECLARE
  expected constant jsonb := '{"HOTRUN999999ON01":true,"HOTRUN999999ON02":false,
                               "HOTRUN999999ON03":null,"HOTRUN999999ON04":null}';
  record_id text;
  page jsonb;
BEGIN
  FOR record_id IN SELECT jsonb_object_keys(expected) LOOP
    page := api.get_object_with_deep_data(record_id,ARRAY['fr'],'{}'::jsonb)::jsonb;
    ASSERT page->'open_now' IS NOT DISTINCT FROM expected->record_id,
      format('%s: expected open_now %s, got %s',record_id,expected->record_id,page->'open_now');
    ASSERT page ?& ARRAY['object','parent_objects','actors','organizations'],
      format('%s: the other parts of the page must stay',record_id);
  END LOOP;
END
$open_now$;
ROLLBACK;
