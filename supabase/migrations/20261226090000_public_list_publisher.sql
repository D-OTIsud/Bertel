-- Audit 3.11: a shared list is signed with its own organisation, or with nobody. The public read
-- gains `publisher` {name, website} when the list's organisation is published outside the sandbox;
-- website is its public website channel. Anonymous visitors already read both directly. Otherwise
-- `publisher` is null. Function body only: signature, attributes and grants are unchanged.
--
-- Predecessor and target are pinned as full definition fingerprints rehearsed locally
-- (tools/sql/rehearse_public_list_publisher.cjs). The predecessor body equals the production
-- capture of 2026-11-06; the installed definition was NOT re-read for this change. Drift is refused.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

SELECT routine_guard.declare_change('api.get_public_list_by_token(text)',
  '386eaddacdb43dfb1600d22a1b485dd442bfddadb2e43367872d55acf0aa1b3a',
  '90ffc4e4a372ce6e808ad8fddbaad25c73f6918a5ac696793ae7b862e423b269', 'replace');

CREATE OR REPLACE FUNCTION api.get_public_list_by_token(p_token text)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, api, auth AS $$
DECLARE
  v_list  object_list;
  v_ids   text[];
  v_cards jsonb;
  v_items jsonb;
  v_publisher jsonb;
BEGIN
  IF p_token IS NULL OR length(p_token) < 16 THEN RETURN NULL; END IF;
  SELECT * INTO v_list FROM object_list
  WHERE share_token = p_token
    AND share_enabled = true
    AND (share_expires_at IS NULL OR share_expires_at > now());
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT array_agg(object_id ORDER BY pos)
    INTO v_ids
  FROM api.list_effective_object_ids(v_list.id, true);   -- published-only, TOUJOURS

  v_cards := COALESCE(
    api.get_object_cards_batch(COALESCE(v_ids, ARRAY[]::text[]), ARRAY[v_list.lang]::text[])::jsonb,
    '[]'::jsonb);

  WITH e AS (SELECT * FROM api.list_effective_object_ids(v_list.id, true)),
       c AS (SELECT (elem->>'id') AS oid, elem AS card
             FROM jsonb_array_elements(v_cards) elem),
       ct AS (SELECT * FROM api.list_item_contacts(COALESCE(v_ids, ARRAY[]::text[])))
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'object_id', e.object_id, 'position', e.pos,
           'note_fr', e.note_fr, 'note_en', e.note_en, 'card', c.card,
           'contacts', COALESCE(ct.contacts, '{}'::jsonb)
         ) ORDER BY e.pos), '[]'::jsonb)
    INTO v_items
  FROM e
  LEFT JOIN c  ON c.oid = e.object_id
  LEFT JOIN ct ON ct.object_id = e.object_id;

  -- Identité publiable de l'organisme de la liste : uniquement ce qu'un visiteur anonyme lit déjà
  -- (fiche ORG publiée hors bac à sable, site web déclaré public). Sinon NULL. Aucun identifiant.
  SELECT jsonb_build_object(
           'name', o.name,
           'website', (SELECT cc.value
                         FROM contact_channel cc
                         JOIN ref_code_contact_kind k ON k.id = cc.kind_id
                        WHERE cc.object_id = o.id
                          AND cc.is_public IS TRUE
                          AND lower(k.code) = 'website'
                        ORDER BY cc.is_primary DESC NULLS LAST, cc.position NULLS LAST, cc.created_at
                        LIMIT 1))
    INTO v_publisher
  FROM object o
  WHERE o.id = v_list.org_object_id
    AND o.object_type = 'ORG'
    AND o.status = 'published'
    AND o.is_test = false;

  -- NB : pas de recipient_label, created_by, org_object_id, filters, share_token.
  RETURN json_build_object(
    'name', v_list.name, 'name_en', v_list.name_en,
    'intro_fr', v_list.intro_fr, 'intro_en', v_list.intro_en,
    'template', v_list.template, 'accent', v_list.accent, 'lang', v_list.lang,
    'cover_url', v_list.cover_url, 'show_map', v_list.show_map,
    'items', v_items,
    'publisher', v_publisher
  );
END; $$;

COMMIT;
