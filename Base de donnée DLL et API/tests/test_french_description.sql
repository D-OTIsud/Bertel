-- French readers prefer usable base text without removing existing partner keys.
-- Disposable PostgreSQL fixture. Run with psql as the test database owner.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

INSERT INTO public.object (id, object_type, name, status, is_test)
SELECT 'HOTRUNFRCASE000' || n, 'HOT', 'French reader fixture ' || n, 'published', false
FROM generate_series(1,7) n;
INSERT INTO public.object_location (object_id, code_insee, city, is_main_location, latitude, longitude)
SELECT 'HOTRUNFRCASE000' || n, '97422', 'Le Tampon', true, -21.28, 55.52
FROM generate_series(1,7) n;

INSERT INTO public.object_description (
  object_id, visibility, description, description_i18n, description_chapo, description_chapo_i18n,
  description_adapted, description_adapted_i18n, description_mobile, description_mobile_i18n,
  description_edition, description_edition_i18n, description_offre_hors_zone, description_offre_hors_zone_i18n,
  sanitary_measures, sanitary_measures_i18n
) VALUES (
  'HOTRUNFRCASE0001', 'public', '**Texte**', '{"de":"Text"}', '**Accroche**', '{"de":"Titel"}',
  '**Facile**', '{"de":"Einfach"}', '**Court**', '{"de":"Kurz"}', '**Papier**', '{"de":"Druck"}',
  'Zone', '{"de":"Gebiet"}', 'Mesures', '{"de":"Regeln"}'
);
INSERT INTO public.object_description (
  object_id, visibility, description, description_i18n, description_chapo, description_chapo_i18n,
  description_adapted, description_adapted_i18n, description_mobile_i18n
)
SELECT 'HOTRUNFRCASE000' || n, 'public', base, labels, intro, titles, base, labels, labels
FROM (VALUES
  (2, 'Base', '{"fr":"Traduit","de":"Text"}'::jsonb, 'Base', '{"fr":"Titre","de":"Titel"}'::jsonb),
  (3, NULL, '{"de":"Text"}', NULL, '{"de":"Titel"}'),
  (4, 'Longue', NULL, NULL, '{"de":"Titel"}'),
  (5, NULL, NULL, NULL, NULL),
  (6, E'\t\u00a0', '{"de":"Text"}', E'\t\u00a0', '{"de":"Titel"}'),
  (7, 'Base', '{"fr":"\t\u00a0","de":"Text"}', 'Base', '{"fr":"\t\u00a0","de":"Titel"}')
) t(n, base, labels, intro, titles);

SET LOCAL ROLE service_role;
DO $test$
DECLARE
  t record;
  oid_text text;
  resource jsonb;
  row_data jsonb;
  adapted jsonb;
  expected jsonb;
  lang text;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    -- Main text, card text, adapted text and detailed introduction.
    (1, 'Texte',   'Accroche', 'Facile',  'Accroche'),
    (2, 'Traduit', 'Titre',    'Traduit', 'Titre'),
    (3, 'Text',    'Titel',    'Text',    'Titel'),
    (4, 'Longue',  'Longue',   'Longue',  'Titel'),
    (5, NULL,      NULL,       NULL,      NULL),
    (6, 'Text',    'Titel',    'Text',    'Titel'),
    (7, 'Base',    'Base',     'Base',    'Base')
  ) AS cases(n, body, card, easy, intro) LOOP
    oid_text := 'HOTRUNFRCASE000' || t.n;
    resource := api.get_object_resource(oid_text, ARRAY['fr'], 'none', '{"fields":["description","descriptions"]}')::jsonb;
    adapted := api.get_object_resource_adapted(oid_text, ARRAY['fr']);
    ASSERT resource IS NOT NULL AND jsonb_array_length(resource->'descriptions') = 1, 'missing detail row';
    FOREACH row_data IN ARRAY ARRAY[resource, resource#>'{descriptions,0}'] LOOP
      ASSERT (row_data->>'description') IS NOT DISTINCT FROM t.body, oid_text || ': detail text';
      ASSERT (row_data->>'description_chapo') IS NOT DISTINCT FROM t.intro, oid_text || ': detail introduction';
      IF t.n = 1 THEN
        expected := '{"description_md":"**Texte**","description_chapo_md":"**Accroche**",
          "description_adapted":"Facile","description_adapted_md":"**Facile**",
          "description_mobile":"Court","description_mobile_md":"**Court**",
          "description_edition":"Papier","description_edition_md":"**Papier**",
          "description_offre_hors_zone":"Zone","sanitary_measures":"Mesures"}';
        ASSERT row_data @> expected, 'plain text, Markdown and supplementary fields';
      ELSIF t.n = 3 THEN
        ASSERT row_data @> '{"description_mobile":"Text","description_mobile_md":"Text"}',
          'a translation without a base must survive null stripping';
      END IF;
    END LOOP;
    FOREACH row_data IN ARRAY ARRAY[
      api.get_object_card(oid_text, ARRAY['fr']),
      api.get_object_cards_batch(ARRAY[oid_text], ARRAY['fr'])::jsonb->0,
      api.get_object_map_item(oid_text, ARRAY['fr'])
    ] LOOP
      ASSERT row_data->>'id' = oid_text AND (row_data->>'description') IS NOT DISTINCT FROM t.card,
        oid_text || ': card, batch or map';
    END LOOP;
    ASSERT adapted->>'id' = oid_text AND (adapted->>'description') IS NOT DISTINCT FROM t.easy,
      oid_text || ': adapted text';
    IF t.n = 1 THEN
      ASSERT adapted @> '{"description_md":"**Facile**","description_chapo":"Facile","description_chapo_md":"**Facile**"}',
        'adapted plain text and Markdown';
    END IF;
    FOREACH row_data IN ARRAY ARRAY[api.get_object_jsonld(oid_text), api.interop_object_core(oid_text)] LOOP
      ASSERT row_data IS NOT NULL AND (row_data->>'description') IS NOT DISTINCT FROM t.body,
        oid_text || ': JSON-LD or interop';
    END LOOP;
  END LOOP;

  -- German is present. English still uses the former last-resort translation.
  oid_text := 'HOTRUNFRCASE0001';
  FOREACH lang IN ARRAY ARRAY['de','en'] LOOP
    resource := api.get_object_resource(oid_text, ARRAY[lang], 'none', '{"fields":["description"]}')::jsonb;
    ASSERT resource @> '{"description":"Text","description_chapo":"Titel","description_adapted":"Einfach",
      "description_mobile":"Kurz","description_edition":"Druck","description_offre_hors_zone":"Gebiet",
      "sanitary_measures":"Regeln"}', lang || ': foreign detail resolution changed';
    ASSERT api.get_object_card(oid_text, ARRAY[lang])->>'description' = 'Titel', lang || ': card';
    ASSERT api.get_object_cards_batch(ARRAY[oid_text], ARRAY[lang])::jsonb#>>'{0,description}' = 'Titel', lang || ': batch';
    ASSERT api.get_object_map_item(oid_text, ARRAY[lang])->>'description' = 'Titel', lang || ': map';
    ASSERT api.get_object_resource_adapted(oid_text, ARRAY[lang])->>'description' = 'Einfach', lang || ': adapted';
  END LOOP;
END
$test$;
ROLLBACK;
