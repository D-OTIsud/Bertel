-- French object descriptions can have a base text and just one translation, e.g. German.
-- Correct the value at the readers. The original picker remains the last resort even
-- for a missing base, so stripping JSON nulls cannot remove the translated field.
-- Two reviewed predecessors for some routines preserve production-only access checks
-- and the fresh-install definitions independently. No data, grants or helpers change.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog;

DO $french_descriptions$
DECLARE
  plan record;
  rule record;
  routine_oid oid;
  proposed text;
  saved_contract jsonb;
  picker text;
  suffix text;
  extra text;
  replacement text;
  changed integer := 0;
  whitespace constant text := $ws$E' \t\n\r\f\013\u00a0\u202f'$ws$;
BEGIN
  FOR plan IN
    SELECT v.* FROM (VALUES
      ('api.get_object_card(text,text[])', 'card',
       '8066687128a48fa46671e6cfee83bb464f15a613e4cc47f803148030752bb108',
       'b9869c13ef485b3769b21f4ac22a6c2c174ed6d190cac25134441e6724bb72c6'),
      ('api.get_object_cards_batch(text[],text[])', 'batch',
       '4694b896a332d69ce90fd57549b64576a9fa949f22efb7e32fc11b0012db9253',
       '316a48d63d976ab07822846fb232bbc11426dee848f7c528a41ec2964e984f0d'),
      ('api.get_object_jsonld(text,text)', 'pivot',
       '3077114e7f380c65a8cda9fcaf2069d2aa5bf8d4dfe4d4c5a8399ada7b06ef73',
       '91fd407958cc3ad095b2156b848f500d459bc8e96ac5704042499cfdf8ffbb46'),
      ('api.get_object_jsonld(text,text)', 'pivot',
       '83ed2577296f2bf476aaa864ee196f2ff2bf2b1cecd36bf72af4af50577877f9',
       '316fd9384b4ec7e5c6badb7f02a469d59d78a418bd97b6bd8a012337ed9a2062'),
      ('api.get_object_map_item(text,text[])', 'card',
       '20a5ac375b26271a3e7636438ee4747de76c6d2c407d214b49d8ae21e6476dce',
       '6f579315d766d6b3ac18932da300c8925e772bda9d3a466b21e33ad06cd8ed0f'),
      ('api.get_object_resource_adapted(text,text[])', 'adapted',
       '8b609cef676dab4e3414e9df7eb208990ac3c435b3a6140df65a8943e3ff280f',
       '187667c465b8b944084cb20d9733414816838c9cd4f40bb6250f016b422024c4'),
      ('api.get_object_resource(text,text[],text,jsonb)', 'full',
       '31a9ce2faf8bbf59a363c24cdf84a892de49bd9e1d5365f1240d4de9888f9bcf',
       '1fbd070880bda0c71d7b0db9229992f1caa61b396bbed016b891b4fae6cf25f9'),
      ('api.get_object_resource(text,text[],text,jsonb)', 'full',
       'f2c2ca0a6d0c74dda9206aac59020e47e41dc069e9d6e47ccf83e6b7a70311a1',
       '14b4c46178b6fad1836ea366c24d28a3aeb367a4c5972de4e4fd4f023dbcd6dc'),
      ('api.interop_object_core(text)', 'pivot',
       'bbb77d28e769c86175534d5763ed965f8ffa625aba509b613bd6914141829c75',
       '0be747a6dbd21d05e0fa0ec4ed001710493e24c50b39869dca79fbe8177e0b22'),
      ('api.interop_object_core(text)', 'pivot',
       '54c24ce01eeae87434d35df7306b04f1b9da5e8a8fea262ebc6ab5a11dd919a0',
       'c51e2b7e41327debf1cb420e500e7ccb9e4b3e74616fd3240817f469c59d5b0c')
    ) v(identity, kind, predecessor, target)
    JOIN LATERAL routine_guard.current_fingerprint(v.identity) f
      ON f.definition_sha256 = v.predecessor
  LOOP
    routine_oid := plan.identity::regprocedure;
    proposed := replace(pg_get_functiondef(routine_oid), chr(13), '');
    SELECT to_jsonb(p)-'prosrc' INTO STRICT saved_contract FROM pg_proc p WHERE oid=routine_oid;

    -- Each match is a complete picker call on the already selected description row.
    -- Only card and adapted readers have a second source for the SAME output slot.
    -- Keep it out of the individual fields in the full resource.
    FOR rule IN
      SELECT * FROM (VALUES
        ('card', 'd.description_chapo', 'api.pick_lang(p_lang_prefs)', 'd.description', 1),
        ('batch', 'b.description_chapo', 'lang.code', 'b.description', 1),
        ('pivot', 'd.description', '''fr''', NULL, 1),
        ('full', 'd.description', 'lang', NULL, 4),
        ('full', 'd.description_chapo', 'lang', NULL, 4),
        ('full', 'd.description_mobile', 'lang', NULL, 4),
        ('full', 'd.description_edition', 'lang', NULL, 4),
        ('full', 'd.description_adapted', 'lang', NULL, 4),
        ('full', 'd.description_offre_hors_zone', 'lang', NULL, 4),
        ('full', 'd.sanitary_measures', 'lang', NULL, 4),
        ('adapted', 'd.description_adapted', 'lang', 'd.description', 2),
        ('adapted', 'd.description_adapted', 'lang', 'd.description_chapo', 2),
        ('adapted', 'd.description', 'lang', NULL, 2),
        ('adapted', 'd.description_chapo', 'lang', NULL, 2)
      ) r(kind, field, lang, alternate, occurrences)
      WHERE r.kind = plan.kind
    LOOP
      picker := format($call$api.i18n_pick(%s_i18n, %s, 'fr')$call$, rule.field, rule.lang);
      suffix := '';
      extra := '';
      IF rule.alternate IS NOT NULL THEN
        IF plan.kind = 'adapted' THEN
          -- Disambiguate the long and short forms without changing their fallback chain.
          suffix := format($tail$,
      d.description_adapted,
      api.i18n_pick(%1$s_i18n, lang, 'fr')$tail$, rule.alternate);
          extra := format($alt$
            WHEN nullif(btrim(%1$s_i18n->>'fr', %2$s), '') IS NOT NULL THEN %1$s_i18n->>'fr'$alt$, rule.alternate, whitespace);
        END IF;
        extra := extra || format($base$
            WHEN nullif(btrim(api.strip_markdown(%1$s), %2$s), '') IS NOT NULL THEN %1$s$base$, rule.alternate, whitespace);
      END IF;

      -- Use the original Markdown as input to the existing renderer. Whitespace or
      -- an image alone is not a usable replacement for an available translation.
      replacement := format($pick$COALESCE(CASE WHEN lower(btrim(%1$s)) = 'fr'
            AND %2$s_i18n <> '{}'::jsonb
            AND nullif(btrim(%2$s_i18n->>'fr', %3$s), '') IS NULL
          THEN CASE
            WHEN nullif(btrim(api.strip_markdown(%2$s), %3$s), '') IS NOT NULL THEN %2$s%4$s
          END END, %5$s)$pick$, rule.lang, rule.field, whitespace, extra, picker);
      IF length(proposed)-length(replace(proposed, picker || suffix, ''))
         <> rule.occurrences * length(picker || suffix) THEN
        RAISE EXCEPTION 'Unexpected % projection in %', rule.field, plan.identity USING ERRCODE='55000';
      END IF;
      proposed := replace(proposed, picker || suffix, replacement || suffix);
    END LOOP;

    IF encode(sha256(convert_to(proposed, 'UTF8')), 'hex') IS DISTINCT FROM plan.target THEN
      RAISE EXCEPTION 'Unreviewed translation target for %', plan.identity USING ERRCODE='55000';
    END IF;
    PERFORM routine_guard.declare_change(plan.identity, plan.predecessor, plan.target, 'replace');
    EXECUTE proposed;
    IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=routine_oid) IS DISTINCT FROM saved_contract THEN
      RAISE EXCEPTION 'Unexpected metadata change for %', plan.identity USING ERRCODE='55000';
    END IF;
    changed := changed + 1;
  END LOOP;
  IF changed <> 7 THEN
    RAISE EXCEPTION 'Expected seven reviewed description readers, found %', changed USING ERRCODE='55000';
  END IF;
END
$french_descriptions$;
SET CONSTRAINTS routine_guard.routine_guard_final_target IMMEDIATE;
COMMIT;
