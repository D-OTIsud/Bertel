-- Audit 3.11: a shared list is signed with the public identity of ITS organisation, or nobody.
-- The fields it returns are exactly those an anonymous visitor can already read directly:
-- the name of a published organisation and its public website. Synthetic data, rolled back.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  a text := 'ORGPUB0000000001';  -- published: a public website, a private primary one
  b text := 'ORGPUB0000000002';  -- published: no public website
  d text := 'ORGPUB0000000003';  -- draft
  t text := 'ORGPUB0000000004';  -- sandbox organisation
  web uuid;
  token text;
  j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims','{}',true);
  INSERT INTO object(id,object_type,name,status) VALUES
    (a,'ORG','Office fictif des Deux Rivières','published'),
    (b,'ORG','Comptoir fictif du Littoral','published'),
    (d,'ORG','Organisme fictif en brouillon','draft'),
    (t,'ORG','Organisme fictif du bac à sable','published');
  INSERT INTO org_config(org_object_id,is_test_org) VALUES (t,true);
  UPDATE object SET is_test = true WHERE id = t;  -- the full schema's trigger has done it already
  SELECT id INTO STRICT web FROM ref_code_contact_kind WHERE lower(code) = 'website';
  INSERT INTO contact_channel(object_id,kind_id,value,is_public,is_primary) VALUES
    (a,web,'https://interne.deux-rivieres.example',false,true),
    (a,web,'https://deux-rivieres.example',true,false),
    (b,web,'https://interne.littoral.example',false,true),
    (d,web,'https://brouillon.example',true,true),
    (t,web,'https://essai.example',true,true);
  INSERT INTO object_list(org_object_id,created_by,kind,name,share_token,share_enabled,share_expires_at)
  SELECT org, gen_random_uuid(), 'static', 'Balade fictive', tok, enabled, expires
  FROM (VALUES
    (a,'publisher-a-0000000001',true,NULL::timestamptz),
    (b,'publisher-b-0000000001',true,NULL),
    (d,'publisher-d-0000000001',true,NULL),
    (t,'publisher-t-0000000001',true,NULL),
    (a,'publisher-expired-000001',true,now() - interval '1 day'),
    (a,'publisher-disabled-00001',false,NULL)) AS l(org,tok,enabled,expires);

  PERFORM set_config('request.jwt.claims','{"role":"anon"}',true);
  SET LOCAL ROLE anon;
  -- What the visitor already reads directly bounds what the list may show.
  ASSERT (SELECT array_agg(id ORDER BY id) FROM object WHERE id IN (a,b,d,t)) = ARRAY[a,b],
    'direct anonymous reads: published organisations outside the sandbox only';
  ASSERT (SELECT array_agg(value) FROM contact_channel WHERE object_id IN (a,b,d,t))
    = ARRAY['https://deux-rivieres.example'],
    'direct anonymous reads: the public website of a published organisation only';

  j := api.get_public_list_by_token('publisher-a-0000000001')::jsonb;
  ASSERT j->'publisher' = jsonb_build_object(
      'name','Office fictif des Deux Rivières','website','https://deux-rivieres.example'),
    format('first organisation, got %s', j->'publisher');
  ASSERT position(a IN j::text) = 0 AND position('interne.' IN j::text) = 0,
    'no organisation identifier and no private value';

  j := api.get_public_list_by_token('publisher-b-0000000001')::jsonb;
  ASSERT j->'publisher' = jsonb_build_object('name','Comptoir fictif du Littoral','website',NULL),
    format('second organisation, got %s', j->'publisher');

  FOREACH token IN ARRAY ARRAY['publisher-d-0000000001','publisher-t-0000000001'] LOOP
    j := api.get_public_list_by_token(token)::jsonb;
    ASSERT j->>'name' = 'Balade fictive', 'the list stays readable';
    ASSERT jsonb_typeof(j->'publisher') = 'null',
      format('organisation not public, got %s', j->'publisher');
  END LOOP;

  ASSERT api.get_public_list_by_token('publisher-expired-000001') IS NULL, 'expired link';
  ASSERT api.get_public_list_by_token('publisher-disabled-00001') IS NULL, 'disabled link';
  ASSERT api.get_public_list_by_token('publisher-unknown-000001') IS NULL, 'unknown link';
  RESET ROLE;
END $$;
ROLLBACK;
