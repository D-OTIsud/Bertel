# Functions — output, access path & object types served

_For every function: what it **returns** (output), **how to reach it**, and **which object types** its data touches. Object types are derived from detected reads/writes → facet applicability + object/common-child membership; `ALL` = touches `object` or a common child (so serves every type). `—` under types = not object-scoped (ref / rbac / admin / infra) or no table touch detected. Reads/writes are regex-inferred (false negatives possible — see SURFACE_COVERAGE.md)._

## schema `api`

### `api._covered_days(p_all_years boolean, p_s date, p_e date)`
- **returns:** `integer[]`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/_covered_days`
- **object types served:** —
- _4) Validation anti-chevauchement (même rang : croisement partiel interdit, imbrication tolérée)._

### `api.ack_list_email_client(p_user_id uuid, p_list_id uuid, p_operation_id uuid, p_result_token text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/ack_list_email_client`
- **object types served:** —

### `api.actor_portal_floor_modules()`
- **returns:** `text[]`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/actor_portal_floor_modules`
- **object types served:** —
- _4.1 Le plancher dur : modules JAMAIS montrés/acceptés côté acteur, quelle que soit la_

### `api.add_legal_record(p_object_id text, p_type_code text, p_value jsonb, p_document_id uuid DEFAULT NULL::uuid, p_valid_from date DEFAULT CURRENT_DATE, p_valid_to date DEFAULT NULL::date, p_validity_mode public.legal_validity_mode DEFAULT 'fixed_end_date'::public.legal_validity_mode, p_status text DEFAULT 'active'::text, p_document_requested_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_document_delivered_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_note text DEFAULT NULL::text)`
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/add_legal_record`
- **object types served:** **all object types**
- _Function to add a legal record_

### `api.admit_ai_request(p_user_id uuid, p_route text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/admit_ai_request`
- **object types served:** —
- _Service-only atomic 12/60s sliding AI request admission per verified user and route. No provider text/key stored. Local CPU leases remain separate._

### `api.appeal_portal_photo_analysis(p_request_id uuid, p_body text, p_client_id uuid)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/appeal_portal_photo_analysis`
- **object types served:** **all object types**

### `api.appeal_portal_photo_review(p_object_id text, p_document_id uuid, p_change_id uuid, p_body text, p_client_id uuid)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/appeal_portal_photo_review`
- **object types served:** **all object types**

### `api.approve_fiche_submission(p_submission_id uuid, p_review_note text DEFAULT NULL::text, p_include_manual boolean DEFAULT false)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/approve_fiche_submission`
- **object types served:** **all object types**
- _18a/D9 — approuve une soumission entière. p_include_manual=FALSE (défaut) SAUTE les changements sans writer et les laisse pending : la soumission reste ouverte tant que l'office n'a pas attesté les avoir reportés. Ne pose pas le statut agrégé (trigger §8)._

### `api.approve_pending_change(p_id uuid, p_review_note text DEFAULT NULL::text, p_applied_manually boolean DEFAULT false)` _(DEFINER, dyn-SQL)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/approve_pending_change`
- **object types served:** **all object types**
- _P2.1 §120 + 18a/D9 — approuve : re-dispatch whitelisté (SEPT writers, miroir de submit_actor_fiche), OU approbation ATTESTÉE (p_applied_manually) d'un changement sans writer, qui pose status=approved (jamais applied) et estampille metadata.applied_manually/attested_by/attested_at. Le 3e paramètre a un DÉFAUT : l'appel historique à deux arguments est inchangé._

### `api.assert_facet_applicable()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _4. Generic applicability trigger_

### `api.assert_no_period_overlap(p_periods jsonb)`
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/assert_no_period_overlap`
- **object types served:** —

### `api.assert_object_type_change_consistent()` _(dyn-SQL)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _5. Guard on object.object_type changes_

### `api.assert_staging_batch_integrity(p_batch_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/assert_staging_batch_integrity`
- **object types served:** —

### `api.attach_crm_document_upload(p_upload_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée à authenticated ; rattache l’intention et revérifie les droits courants, y compris au replay.
- **object types served:** **all object types**

### `api.audit_legal_compliance(p_object_types text[] DEFAULT NULL::text[], p_include_expired boolean DEFAULT false)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/audit_legal_compliance`
- **object types served:** **all object types**
- _Function to audit legal compliance across all objects_

### `api.auto_attach_object_to_creator_org()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.auto_populate_interaction_subject()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.avatar_upload_allowed(p_user_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —
- _This read prevents NEW route requests while an existing durable user operation_

### `api.b64url_decode(p text)`
- **returns:** `bytea`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/b64url_decode`
- **object types served:** —

### `api.b64url_encode(p bytea)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/b64url_encode`
- **object types served:** —

### `api.before_insert_object_generate_id()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Génération d'ID si absent_

### `api.begin_avatar_upload(p_upload_id uuid, p_user_id uuid, p_storage_path text, p_sha256 text, p_size_bytes bigint)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —

### `api.begin_list_email(p_user_id uuid, p_list_id uuid, p_operation_id uuid, p_attempt_token uuid, p_fingerprint text, p_recipient_fingerprint text)`
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** **all object types**

### `api.build_iti_track(p_object_id text, p_format text DEFAULT 'kml'::text, p_include_stages boolean DEFAULT true, p_stage_color text DEFAULT 'red'::text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/build_iti_track`
- **object types served:** **all object types**

### `api.build_opening_period_json(p_period_id uuid, p_object_id text, p_date_start date, p_date_end date)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/build_opening_period_json`
- **object types served:** —
- _5) Read path: emit the period type code (+ all_years) so the editor round-trips._

### `api.build_opening_period_json(p_period_id uuid, p_object_id text, p_date_start date, p_date_end date, p_order integer DEFAULT 1)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/build_opening_period_json`
- **object types served:** **all object types**
- _5) Read path: emit the period type code (+ all_years) so the editor round-trips._

### `api.can_delete_object_private_note(p_note_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_delete_object_private_note`
- **object types served:** **all object types**
- _Suppression : réservée au rang admin le plus élevé de l'ORG (org_admin) ou au superuser plateforme._

### `api.can_manage_object_private_note(p_note_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_manage_object_private_note`
- **object types served:** **all object types**
- _Auteur, supérieur hiérarchique direct dans la même ORG, ou superuser plateforme._

### `api.can_read_actor_contacts(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_read_actor_contacts`
- **object types served:** —
- _SOURCE AUTORITAIRE (§208) de la règle « qui voit les coordonnées complètes d'un acteur » : superuser plateforme (lu dans app_user_profile.role — délibérément PAS api.is_platform_superuser(), dont le premier bras dirait TRUE à une clé service_role) OU membre d'une ORG publisher de la fiche (api.current_user_crm_object_ids). FALSE hors contexte HTTP et en service-role (auth.uid() NULL) : un export de PII est imputable à une personne. Forme PAR FICHE, appelée par api.export_actor_capabilities et par l'éditeur. DEUX autres formulations existent (tâche 7, 2026-08-08, mise à jour depuis « UNE seule ») : la forme ensembliste du périmètre dans api.export_actor_contacts (duplication délibérée §204), et le bras superuser de la cascade prestataire→fiche de api.list_selection_emails (migration_selection_emails.sql, §211 plié au régime §208) — faire évoluer les TROIS ensemble._

### `api.can_read_exact_legal_document_metadata(p_document_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_read_exact_legal_document_metadata`
- **object types served:** **all object types**
- _A policy must not traverse ref_document as the caller: it would recurse into_

### `api.can_read_extended(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_read_extended`
- **object types served:** —
- _Boolean per-row predicate kept as the single gate used by api.can_read_object -> the ~40_

### `api.can_read_object(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_read_object`
- **object types served:** **all object types**
- _1) Single source of truth for "is this object's data readable by the current caller"._

### `api.can_read_object_for_correction(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_read_object_for_correction`
- **object types served:** **all object types**

### `api.can_read_object_private_notes(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_read_object_private_notes`
- **object types served:** —
- _Retourne TRUE si l'utilisateur courant peut consulter les notes privées_

### `api.can_write_object_private_notes(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/can_write_object_private_notes`
- **object types served:** —
- _Retourne TRUE si l'utilisateur courant peut écrire une note privée_

### `api.cancel_portal_photo_upload(p_object_id text, p_document_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/cancel_portal_photo_upload`
- **object types served:** **all object types**

### `api.capture_metric_snapshots(p_date date DEFAULT CURRENT_DATE)` _(DEFINER)_
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/capture_metric_snapshots`
- **object types served:** —
- _Capture current real and test KPI stocks independently. p_date labels a current capture, not a historical reconstruction._

### `api.check_membership_org_type()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _Trigger : garantit que org_object_id pointe vers un objet de type 'ORG'._

### `api.check_object_legal_compliance(p_object_id text)`
- **returns:** `TABLE(type_code text, type_name text, is_required boolean, has_record boolean, is_valid boolean, status text, valid_to date, days_until_expiry integer)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/check_object_legal_compliance`
- **object types served:** **all object types**
- _Function to check if an object has all required legal records_

### `api.check_org_branding_org_type()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _Garde type ORG (miroir de api.check_org_config_org_type — table à part, message dédié)._

### `api.check_org_config_org_type()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _Trigger : garantit que org_object_id pointe vers un objet de type 'ORG'._

### `api.check_org_permission_org_type()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _Trigger : garantit que org_object_id pointe vers un objet de type 'ORG'._

### `api.check_org_smtp_org_type()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.claim_unmailed_notifications(p_limit integer DEFAULT 20)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/claim_unmailed_notifications`
- **object types served:** **all object types**
- _Outbox e-mail : crm_task_assigned et fiche_submission_reviewed (TTL 10 min, SKIP LOCKED, 5 tentatives). Contenu joint en DB, creator_email/creator_name issus de crm_task.created_by pour les assignations uniquement. Réservée au drain Next en service_role._

### `api.commit_staging_to_public(p_batch_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/commit_staging_to_public`
- **object types served:** **all object types**

### `api.complete_avatar_upload(p_upload_id uuid, p_user_id uuid, p_storage_path text, p_sha256 text, p_size_bytes bigint)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —

### `api.complete_list_email(p_user_id uuid, p_list_id uuid, p_operation_id uuid, p_attempt_token uuid, p_outcome text, p_tracking_updated boolean DEFAULT false, p_rejection_code text DEFAULT NULL::text, p_result_token text DEFAULT NULL::text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/complete_list_email`
- **object types served:** —

### `api.complete_portal_photo_upload(p_user_id uuid, p_document_id uuid, p_sha256 text, p_title text, p_width integer, p_height integer)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/complete_portal_photo_upload`
- **object types served:** **all object types**

### `api.compose_object_resource_blocks(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/compose_object_resource_blocks`
- **object types served:** —

### `api.configure_sandbox_discovery_user(p_user_id uuid DEFAULT NULL::uuid)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/configure_sandbox_discovery_user`
- **object types served:** **all object types**

### `api.confirm_crm_document_upload(p_upload_id uuid, p_user_id uuid, p_storage_path text, p_sha256 text, p_size_bytes bigint, p_mime_type text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée à service_role ; confirmation serveur du reçu d’upload.
- **object types served:** —
- _Only the trusted uploader can acknowledge the exact prepared bytes and locator._

### `api.count_notifications_blocked_no_smtp()` _(DEFINER)_
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/count_notifications_blocked_no_smtp`
- **object types served:** **all object types**

### `api.create_crm_artifacts_from_incident()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _7.6  api.create_crm_artifacts_from_incident — corps schema_unified traduit_

### `api.create_list(p_kind text, p_name text, p_from_object_ids text[] DEFAULT NULL::text[], p_filters jsonb DEFAULT NULL::jsonb, p_filters_url text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/create_list`
- **object types served:** **all object types**
- _Création d'une liste : tout membre connecté d'une ORG (lecteurs compris). Items statiques admis published ET du bon corpus de test (§2/§4 revue architecte)._

### `api.create_membership_campaign(p_anchor_object_id text, p_name text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/create_membership_campaign`
- **object types served:** —

### `api.create_membership_tier(p_anchor_object_id text, p_name text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/create_membership_tier`
- **object types served:** —

### `api.create_partner_selection(p_name text, p_buckets jsonb, p_org_object_id text DEFAULT NULL::text, p_explorer_state jsonb DEFAULT NULL::jsonb, p_commune_insee text[] DEFAULT NULL::text[])` _(DEFINER)_
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `authenticated`.
- **Effective EXECUTE:** {"anon": false, "authenticated": true, "service_role": false}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/create_partner_selection`
- **object types served:** **all object types**

### `api.create_tag(p_anchor_object_id text, p_name text, p_color text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/create_tag`
- **object types served:** —
- _§09: dedup-guarded GLOBAL tag creation. Gated per-object. Dedup on ref_tag.name_normalized; slug inline; gen_random_uuid; created_by set. Color is a HEX #rrggbb (global per tag); defaults to #64748b._

### `api.crm_user_label(p_user uuid, p_display_name text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/crm_user_label`
- **object types served:** —
- _Libellé affichable d'un utilisateur : display_name, à défaut « Utilisateur xxxxxxxx ». Source unique du repli — les sérialiseurs de tâche et de notification l'appellent tous._

### `api.current_user_active_org()` _(DEFINER)_
- **returns:** `TABLE(org_id text, org_name text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_active_org`
- **object types served:** **all object types**
- _Retourne l'ORG active de l'utilisateur courant (id + nom), pour le libellé_

### `api.current_user_actor_id()` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_actor_id`
- **object types served:** **all object types**
- _Current authenticated actor profile binding; demotion or unlink removes portal identity immediately._

### `api.current_user_admin_rank()` _(DEFINER)_
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_admin_rank`
- **object types served:** **all object types**
- _Retourne le rang admin actif du user courant dans son ORG active (NULL si aucun)._

### `api.current_user_admin_role_code()` _(DEFINER)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_admin_role_code`
- **object types served:** **all object types**
- _Retourne le code du rôle admin actif du user courant (NULL si pas de rôle admin)._

### `api.current_user_business_role_code()` _(DEFINER)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_business_role_code`
- **object types served:** **all object types**
- _Retourne le code du rôle métier actif du user courant (NULL si aucun)._

### `api.current_user_can_edit_objects()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_can_edit_objects`
- **object types served:** —
- _Capability check : "le user courant peut-il éditer des objets ?"_

### `api.current_user_can_manage_actor_portal()`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_can_manage_actor_portal`
- **object types served:** —
- _Permission dédiée au bloc CRM Accès portail. Superutilisateur plateforme ou permission explicite ; aucun rôle métier ne la reçoit par défaut. Les gardes CRM par acteur restent requises._

### `api.current_user_can_write_crm_notes()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_can_write_crm_notes`
- **object types served:** —
- _Sonde d'interface : l'utilisateur courant peut-il écrire des notes CRM ? Reproduit la garde de api.user_can_write_crm_actor (write_crm_notes OU rang admin d'ORG OU superuser) SANS son arme de périmètre. Source de vérité UNIQUE — le front ne doit jamais re-transcrire cette chaîne de OR. Chantier 2026-08-28, manifeste 17c._

### `api.current_user_crm_actor_ids()` _(DEFINER)_
- **returns:** `SETOF uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_crm_actor_ids`
- **object types served:** **all object types**
- _Prospects without object links remain scoped to the active CRM organisation._

### `api.current_user_crm_object_ids()` _(DEFINER)_
- **returns:** `SETOF text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_crm_object_ids`
- **object types served:** **all object types**
- _7. Helpers d'autorisation (style current_user_extended_object_ids, §35)_

### `api.current_user_email()`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_email`
- **object types served:** —
- _Email courant (JWT claims)_

### `api.current_user_extended_object_ids()` _(DEFINER)_
- **returns:** `SETOF text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_extended_object_ids`
- **object types served:** **all object types**
- _Set form of api.can_read_extended: the current user's extended-readable object ids, computed once (RLS-bypassed). Used by the object SELECT policy as a hashed-set membership test to avoid per-row predicate evaluation. Keep byte-equivalent to can_read_extended's 4 paths._

### `api.current_user_is_org_admin()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_is_org_admin`
- **object types served:** —
- _1. Admin-gate helper — single source for the §22 front gate (mirrors the write gate exactly)._

### `api.current_user_org_id()` _(DEFINER)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_org_id`
- **object types served:** **all object types**
- _Retourne l'org_object_id actif du user courant (NULL si aucun membership actif)._

### `api.current_user_portal_object_ids()` _(DEFINER)_
- **returns:** `SETOF text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_portal_object_ids`
- **object types served:** **all object types**
- _18a portail acteur — fiches du portail : liens actor_object_role NON expirés de MON actor_id, hors ORG._

### `api.current_user_readable_object_ids()` _(DEFINER)_
- **returns:** `SETOF text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_readable_object_ids`
- **object types served:** **all object types**
- _1) "Objects visible to me" = published ∪ my extended scope. Single source of truth for the_

### `api.current_user_test_realm()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/current_user_test_realm`
- **object types served:** **all object types**
- _Realm de lecture du user courant : true = bac a sable, false = production (jamais NULL). service_role et anon renvoient false — l'API partenaire ne voit donc jamais le corpus de test. Garde a double sens : o.is_test = (SELECT api.current_user_test_realm())._

### `api.cursor_pack(p jsonb)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/cursor_pack`
- **object types served:** —

### `api.cursor_unpack(p text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/cursor_unpack`
- **object types served:** —

### `api.delete_actor_channel(p_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/delete_actor_channel`
- **object types served:** —
- _Suppression d'un canal (gate par l'acteur de la ligne, mêmes erreurs P0002/42501)._

### `api.delete_ai_provider(p_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/delete_ai_provider`
- **object types served:** —

### `api.delete_crm_interaction(p_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/delete_crm_interaction`
- **object types served:** **all object types**
- _Suppression d'une interaction (même gate d'écriture ; arme objet si contexte, sinon arme_

### `api.delete_list(p_list_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/delete_list`
- **object types served:** **all object types**
- _12. Suppression — verrou AVANT décision (§5 revue architecte)_

### `api.delete_org_smtp(p_org_object_id text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/delete_org_smtp`
- **object types served:** **all object types**

### `api.deliver_legal_document(p_legal_id uuid, p_document_id uuid, p_delivered_at timestamp with time zone DEFAULT now(), p_new_status text DEFAULT 'active'::text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/deliver_legal_document`
- **object types served:** **all object types**
- _Function to mark a document as delivered_

### `api.disable_cache_triggers()` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/disable_cache_triggers`
- **object types served:** —

### `api.duplicate_list(p_list_id uuid)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/duplicate_list`
- **object types served:** **all object types**
- _Duplication indépendante dans l'ORG active de l'appelant : nouveau_

### `api.enable_cache_triggers()` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/enable_cache_triggers`
- **object types served:** —

### `api.enforce_actor_channel_email_shape()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.enforce_app_user_profile_role_change()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Garde d'écriture d'app_user_profile : `role` (historique) ET, depuis 18a, `actor_id` — le lien qui PORTE la portée du portail acteur. Attribution réservée au service_role (route /api/crm/actor-access) ou à un owner agissant sur un AUTRE profil ; l'effacement (NULL) reste libre pour le déliage RGPD et la cascade FK._

### `api.enforce_contact_email_shape()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Email shape enforcement (object + actor)_

### `api.enforce_single_active_org_membership()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _Trigger : contrainte "1 user tourism_agent = 1 ORG active"._

### `api.ensure_list_share_link(p_list_id uuid)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/ensure_list_share_link`
- **object types served:** **all object types**
- _16. Lien de partage — verrou AVANT décision, jamais un touch de l'horloge_

### `api.export_actor_capabilities(p_object_ids text[])` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/export_actor_capabilities`
- **object types served:** **all object types**
- _Préflight ERGONOMIQUE (§208 R2) de la modale d'export : deux booléens agrégés sur la sélection réelle — l'offre de colonnes acteur suit la consultation effective, pas un proxy « membre d'une ORG ». N'est JAMAIS une garde : api.export_actor_contacts refait tous les contrôles fiche par fiche et c'est lui seul qui journalise. Appelle api.can_read_actor_contacts (source autoritaire) plutôt que de la retranscrire ; chaque bras est intersecté avec le périmètre lisible de l'appelant (§36) — aucun oracle d'existence sur un id non lu. PLAFOND DUR de 500 ids après dédoublonnage (BATCH_TOO_LARGE, SQLSTATE 22023), identique à celui de api.export_actor_contacts : la garde appelée est SECURITY DEFINER donc non inlinable, et le pire cas (sélection intégralement refusée, le cas d'un appelant hostile) coûte 2 évaluations par id — le plafond est ce qui borne réellement ce fan-out, pas l'ordre des bras du OR._

### `api.export_actor_contacts(p_object_ids text[], p_reason text, p_format text DEFAULT 'xlsx'::text, p_export_run_id uuid DEFAULT NULL::uuid, p_batch_index integer DEFAULT 1, p_batch_count integer DEFAULT 1)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/export_actor_contacts`
- **object types served:** **all object types**
- _Export JOURNALISÉ des coordonnées d'acteur (§208), seule voie autorisée : autorise-une-fois (§36 — la liste d'ids du client n'est jamais de confiance, elle est réduite fiche par fiche au périmètre de l'appelant), finalité validée serveur (5–500 car.), format xlsx|csv, dédoublonnage serveur, plafond dur de 500 ids par appel, puis écriture d'une ligne dans public.actor_contact_export_log DANS LA MÊME TRANSACTION que la lecture. Sélection mixte : sert l'autorisé et NOMME le refusé (denied_object_ids) ; tout-refusé ⇒ FORBIDDEN (42501) et — limite assumée — aucune ligne de journal. Pas de GRANT à service_role : un export de PII est imputable à une personne. Le bras de périmètre est la forme ensembliste de api.can_read_actor_contacts (duplication délibérée §204) : faire évoluer les deux ensemble._

### `api.export_itineraries_gpx_batch(p_object_ids text[], p_include_stages boolean DEFAULT true)`
- **returns:** `TABLE(object_id text, name text, gpx_data text, file_size integer)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/export_itineraries_gpx_batch`
- **object types served:** **all object types**
- _Batch GPX export for multiple itineraries_

### `api.export_itinerary_gpx(p_object_id text, p_include_stages boolean DEFAULT true, p_include_metadata boolean DEFAULT true)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/export_itinerary_gpx`
- **object types served:** **all object types**
- _Export full GPX with metadata and stages_

### `api.export_publication_indesign(p_publication_id uuid, p_min_width integer DEFAULT 1600, p_min_height integer DEFAULT 1200)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/export_publication_indesign`
- **object types served:** **all object types**
- _Publication export for print workflows (InDesign-ready)_

### `api.facet_applicability_violations()` _(dyn-SQL)_
- **returns:** `TABLE(facet_table text, object_id text, object_type public.object_type)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/facet_applicability_violations`
- **object types served:** **all object types**
- _6. Violations report (ops/CI; legacy rows are NOT auto-deleted)_

### `api.finish_portal_photo_analysis(p_request_id uuid, p_claim_id uuid, p_outcome jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/finish_portal_photo_analysis`
- **object types served:** **all object types**

### `api.generate_legal_expiry_notifications(p_days_ahead integer DEFAULT 30, p_object_types text[] DEFAULT NULL::text[])`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/generate_legal_expiry_notifications`
- **object types served:** **all object types**
- _Function to generate legal expiry notifications_

### `api.generate_object_id(p_object_type text, p_region_code text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/generate_object_id`
- **object types served:** —
- _generate_object_id (HOTAQU000V5014ZU-like)_

### `api.get_active_ai_provider_secret()` _(DEFINER)_
- **returns:** `TABLE(id uuid, label text, api_kind text, base_url text, model text, max_output_tokens integer, extra jsonb, api_key text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_active_ai_provider_secret`
- **object types served:** —

### `api.get_active_object_documents(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_active_object_documents`
- **object types served:** **all object types**

### `api.get_active_partner_selection_definition(p_selection_id text)`
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `service_role`.
- **Effective EXECUTE:** {"anon": false, "authenticated": false, "service_role": true}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_active_partner_selection_definition`
- **object types served:** **all object types**

### `api.get_actor_data(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_actor_data`
- **object types served:** **all object types**
- _Helper: Get enriched actor data with contacts_

### `api.get_actor_section_visibility(p_org_object_id text, p_object_type text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_actor_section_visibility`
- **object types served:** **all object types**
- _4.3 Lecture de la matrice pour /settings (org + type explicites). Membres actifs de_

### `api.get_all_opening_time_slots(p_period_id uuid)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_all_opening_time_slots`
- **object types served:** —
- _Optimized function to get all opening time slots for a period_

### `api.get_app_branding()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_app_branding`
- **object types served:** **all object types**
- _Payload branding authentifié — résout la surcharge ORG selon le membership actif, champ par champ, fallback plateforme. markerStyles/extra plateforme. Clé orgObjectId = ORG résolue (NULL si aucun membership)._

### `api.get_dashboard_actualisation(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_threshold_days integer DEFAULT 90)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_actualisation`
- **object types served:** **all object types**
- _Dashboard §10: per-type freshness breakdown against a configurable threshold._

### `api.get_dashboard_city_distribution(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_limit integer DEFAULT 20)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_city_distribution`
- **object types served:** **all object types**
- _Dashboard §2b: top cities by object count within the filtered pool._

### `api.get_dashboard_city_options()` _(DEFINER)_
- **returns:** `text[]`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_city_options`
- **object types served:** **all object types**
- _Returns a sorted TEXT[] of distinct cities present in object_location_

### `api.get_dashboard_completeness(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date, p_below_limit integer DEFAULT 10)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_completeness`
- **object types served:** **all object types**
- _Dashboard Qualité: remplissage « perçu visiteur » par type. Lit internal.v_object_essentials_

### `api.get_dashboard_crm_activity()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_crm_activity`
- **object types served:** —
- _CRM age, topics, flow and net processing time in the caller real/test realm._

### `api.get_dashboard_crm_open()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_crm_open`
- **object types served:** **all object types**
- _Open CRM counters in the caller real/test realm, independent of object facets. Provider RPC uses the same base realm._

### `api.get_dashboard_distinction_overview(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_distinction_overview`
- **object types served:** **all object types**
- _Dashboard §5: overview of objects carrying at least one granted qualification,_

### `api.get_dashboard_filter_options()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_filter_options`
- **object types served:** **all object types**
- _Returns { cities: text[], lieu_dits: text[] } as jsonb — sorted, btrim-cleaned,_

### `api.get_dashboard_lieu_dit_options()` _(DEFINER)_
- **returns:** `text[]`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_lieu_dit_options`
- **object types served:** **all object types**
- _Returns a sorted TEXT[] of distinct lieux-dits (btrim-cleaned, non-null/non-empty)_

### `api.get_dashboard_provider_crm_activity()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_provider_crm_activity`
- **object types served:** —

### `api.get_dashboard_provider_crm_open()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_provider_crm_open`
- **object types served:** **all object types**

### `api.get_dashboard_provider_team_activity()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_provider_team_activity`
- **object types served:** **all object types**

### `api.get_dashboard_scorecards(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_scorecards`
- **object types served:** **all object types**
- _Dashboard §1: hero scorecard aggregates for the filtered object pool._

### `api.get_dashboard_team_activity()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_team_activity`
- **object types served:** **all object types**
- _Twelve weeks of author activity on tourism objects in the caller real/test realm; unchanged editor-day formulas._

### `api.get_dashboard_type_breakdown(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_updated_at_from date DEFAULT NULL::date, p_updated_at_to date DEFAULT NULL::date)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_dashboard_type_breakdown`
- **object types served:** **all object types**
- _Dashboard §2a: object count broken down by object_type within the filtered pool._

### `api.get_expiring_legal_records(p_days_ahead integer DEFAULT 30, p_object_id text DEFAULT NULL::text, p_type_codes text[] DEFAULT NULL::text[])`
- **returns:** `TABLE(legal_id uuid, object_id text, object_name text, object_type text, legal_type_code text, legal_type_name text, value jsonb, valid_to date, days_until_expiry integer, status text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_expiring_legal_records`
- **object types served:** **all object types**
- _Function to get expiring legal records_

### `api.get_expiring_legal_records_api(p_days_ahead integer DEFAULT 30, p_object_types text[] DEFAULT NULL::text[], p_legal_types text[] DEFAULT NULL::text[])`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_expiring_legal_records_api`
- **object types served:** **all object types**
- _Function to get expiring legal records in API format_

### `api.get_filtered_object_ids(p_filters jsonb, p_types object_type[], p_status object_status[], p_search text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `TABLE(object_id text, label_rank integer, label_match jsonb, relevance real)`
- **EXECUTE grants:** `PUBLIC`, `postgres`.
- **Effective EXECUTE:** {"anon": true, "authenticated": true, "service_role": true}.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_filtered_object_ids`
- **object types served:** **all object types**
- _1) api.get_filtered_object_ids (corps complet §157+§162+§173) ---- Recherche de noms partiels dès deux caractères, y compris le dernier mot incomplet (27 novembre 2026)._

- **Relevé ciblé du 10 décembre 2026 :** [contrat des filtres](EXPLORER_FILTER_REPAIR.md), [empreintes de production](EXPLORER_ZERO_PHOTOS_CATALOG.json).

### `api.get_gallery_write_receipt(p_object_id text, p_request_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_gallery_write_receipt`
- **object types served:** **all object types**

### `api.get_ingestor_metrics()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_ingestor_metrics`
- **object types served:** —

### `api.get_ingestor_scheduler_health()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_ingestor_scheduler_health`
- **object types served:** —

### `api.get_itinerary_track_geojson(p_object_id text, p_simplify boolean DEFAULT false, p_tolerance double precision DEFAULT 0.0001)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_itinerary_track_geojson`
- **object types served:** `ITI`
- _Get track with stages as GeoJSON FeatureCollection_

### `api.get_itinerary_track_simplified(p_object_id text, p_tolerance double precision DEFAULT 0.0001)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_itinerary_track_simplified`
- **object types served:** `ITI`
- _Simplified track for map display (lightweight GeoJSON)_

### `api.get_legal_object_document_file(p_object_id text, p_document_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_legal_object_document_file`
- **object types served:** **all object types**
- _Only SectionLegal and its legal-document modal request this existing legal_

### `api.get_list(p_list_id uuid)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_list`
- **object types served:** —
- _8. Détail public (authenticated) — inchangé en surface, corps factorisé_

### `api.get_list_email_context(p_user_id uuid, p_list_id uuid)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_list_email_context`
- **object types served:** —

### `api.get_local_now_for_timezone(p_business_timezone text)`
- **returns:** `TABLE(local_date date, local_time time without time zone, local_isodow integer, business_timezone text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_local_now_for_timezone`
- **object types served:** —

### `api.get_local_time_for_timezone(p_business_timezone text, p_at timestamp with time zone)`
- **returns:** `TABLE(local_date date, local_time time without time zone, local_isodow integer, business_timezone text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_local_time_for_timezone`
- **object types served:** —
- _§157 — variante paramétrée du résolveur d'heure locale : même validation_

### `api.get_media_for_web(p_object_id text, p_preferred_tags text[] DEFAULT ARRAY['facade'::text, 'interieur'::text, 'cuisine'::text, 'paysage'::text], p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 20)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_media_for_web`
- **object types served:** **all object types**
- _Get filtered media for web display (excludes internal/sensitive)_

### `api.get_metric_snapshot_series(p_metric_key text, p_scope text DEFAULT 'global'::text, p_scope_key text DEFAULT ''::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_grain text DEFAULT 'month'::text)` _(DEFINER)_
- **returns:** `TABLE(bucket date, value numeric, denominator integer)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_metric_snapshot_series`
- **object types served:** —

### `api.get_metric_snapshot_series_with_bounds(p_metric_key text, p_scope text DEFAULT 'global'::text, p_scope_key text DEFAULT ''::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_grain text DEFAULT 'month'::text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_metric_snapshot_series_with_bounds`
- **object types served:** —
- _Realm-scoped metric series plus exact first/last source snapshot dates. Weekly buckets never define history duration; legacy tabular reader stays compatible._

### `api.get_metric_snapshot_yoy(p_metric_key text, p_scope text DEFAULT 'global'::text, p_scope_key text DEFAULT ''::text, p_years integer DEFAULT 3)` _(DEFINER)_
- **returns:** `TABLE(yr integer, mon integer, value numeric)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_metric_snapshot_yoy`
- **object types served:** —

### `api.get_my_actor_profile()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_my_actor_profile`
- **object types served:** **all object types**
- _18a — profil de LA persona acteur courante (current_user_actor_id()), lecture seule v1. Ne constitue PAS une 5e formulation du périmètre PII can_read_actor_contacts : il ne lit jamais qu'UN acteur, le sien._

### `api.get_my_portal_photo_workspace(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_my_portal_photo_workspace`
- **object types served:** —

### `api.get_object_amenity_codes_compact(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_amenity_codes_compact`
- **object types served:** **all object types**
- _Compact amenity code array for cards, maps and LCP/list payloads. Uses canonical cached_amenity_codes, never legacy wheelchair_access._

### `api.get_object_badges_compact(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_badges_compact`
- **object types served:** **all object types**
- _Compact badges from official classifications, sustainability actions and canonical acc_* accessibility amenities._

### `api.get_object_card(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_card`
- **object types served:** **all object types**
- _Lightweight card read model (single + batch)_

### `api.get_object_cards_adapted_batch(p_ids text[], p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_cards_adapted_batch`
- **object types served:** —
- _Batch wrapper for get_object_resource_adapted. Returns adapted/FALC resources for multiple objects, preserving input order._

### `api.get_object_cards_batch(p_ids text[], p_lang_prefs text[] DEFAULT ARRAY['fr'::text])` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_cards_batch`
- **object types served:** **all object types**
- _2) cards_batch -> SECURITY DEFINER + authorize-once. Body is byte-identical to the step-5_

### `api.get_object_document_file(p_object_id text, p_document_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_document_file`
- **object types served:** —

### `api.get_object_environment_tags_compact(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_environment_tags_compact`
- **object types served:** **all object types**
- _Compact environment tag payload for cards, maps and LCP/list payloads._

### `api.get_object_i18n_all(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_i18n_all`
- **object types served:** **all object types**
- _Partner i18n=all block (audit API C-5): object_description free-text family as {field:{lang:plain text}} (strip_markdown per language, public-visibility only, published-gated). service_role-only._

### `api.get_object_interop(p_object_id text, p_profile text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_interop`
- **object types served:** **all object types**
- _Partner interop serializer (audit API I4 §137): datatourisme (JSON-LD) / apidae / tourinsoft (bespoke JSON) document for a PUBLISHED object; @type/class from the nearest mapped taxonomy ancestor (closure depth ASC), then the object_type fallback in ref_interop_crosswalk (table-driven), core via api.interop_object_core (public-only). service_role-only; unmapped/unpublished/unknown-profile => NULL. Core-fields subset — validate field-level conformance against the target importer before production sync._

### `api.get_object_jsonld(p_object_id text, p_profile text DEFAULT 'jsonld'::text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_jsonld`
- **object types served:** **all object types**
- _Partner JSON-LD serializer (audit API I4): schema.org output for a PUBLISHED object, @type from ref_interop_crosswalk (table-driven), public-only contacts/media/web-channels, plain-text description (strip_markdown). service_role-only; unmapped/unpublished => NULL. §136._

### `api.get_object_legal_compliance(p_object_id text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_legal_compliance`
- **object types served:** **all object types**
- _Function to get legal compliance in API format_

### `api.get_object_legal_data(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_legal_data`
- **object types served:** **all object types**
- _Function to get legal data in API format_

### `api.get_object_legal_records(p_object_id text)`
- **returns:** `TABLE(legal_id uuid, type_code text, type_name text, type_category text, type_is_public boolean, value jsonb, document_id uuid, valid_from date, valid_to date, validity_mode text, status text, document_requested_at timestamp with time zone, document_delivered_at timestamp with time zone, note text, days_until_expiry integer)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_legal_records`
- **object types served:** **all object types**
- _Function to get all legal records for an object_

### `api.get_object_legal_records_by_visibility(p_object_id text, p_is_public boolean DEFAULT NULL::boolean)`
- **returns:** `TABLE(legal_id uuid, type_code text, type_name text, type_category text, type_is_public boolean, value jsonb, document_id uuid, valid_from date, valid_to date, validity_mode text, status text, document_requested_at timestamp with time zone, document_delivered_at timestamp with time zone, note text, days_until_expiry integer)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_legal_records_by_visibility`
- **object types served:** **all object types**
- _Function to get legal records filtered by visibility_

### `api.get_object_local_now(p_object_id text)`
- **returns:** `TABLE(local_date date, local_time time without time zone, local_isodow integer, business_timezone text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_local_now`
- **object types served:** **all object types**

### `api.get_object_map_item(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_map_item`
- **object types served:** **all object types**
- _Lightweight map view API - returns minimal object data_

### `api.get_object_private_legal_records(p_object_id text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_private_legal_records`
- **object types served:** **all object types**
- _Function to get private legal records only (for parent org)_

### `api.get_object_public_legal_records(p_object_id text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_public_legal_records`
- **object types served:** **all object types**
- _Function to get public legal records only_

### `api.get_object_resource(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_track_format text DEFAULT 'none'::text, p_options jsonb DEFAULT '{}'::jsonb)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_resource`
- **object types served:** **all object types**
- _Migration: Markdown D2 -- sub-place description (object_place_description)_

### `api.get_object_resource_adapted(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_resource_adapted`
- **object types served:** **all object types**
- _FALC/Accessibility-friendly resource read model. Returns a simplified JSON with_

### `api.get_object_resources_batch(p_ids text[], p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_track_format text DEFAULT 'none'::text, p_options jsonb DEFAULT '{}'::jsonb)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_resources_batch`
- **object types served:** —
- _Batch wrapper for get_object_resource (performance optimization)_

### `api.get_object_reviews(p_object_id text, p_limit integer DEFAULT 10, p_offset integer DEFAULT 0, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_reviews`
- **object types served:** **all object types**
- _Get object reviews with aggregates (external imports)_

### `api.get_object_room_types(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_room_types`
- **object types served:** **all object types**
- _Get room types for accommodations_

### `api.get_object_tags_compact(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_tags_compact`
- **object types served:** —
- _Compact object tag payload for cards, maps and LCP/list payloads. Ordered by tag_link.position (§09 per-object priority)._

### `api.get_object_taxonomy_compact(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_taxonomy_compact`
- **object types served:** **all object types**
- _Compact taxonomy payload for cards, maps and other LCP/list payloads._

### `api.get_object_version_snapshot(p_object_id text, p_version_number integer)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_version_snapshot`
- **object types served:** **all object types**
- _(2) Single-version snapshot (the full data jsonb) for the detailed diff._

### `api.get_object_versions(p_object_id text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)` _(DEFINER)_
- **returns:** `TABLE(version_number integer, created_at timestamp with time zone, created_by_name text, change_type text, change_reason text, changed_fields text[])`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_versions`
- **object types served:** **all object types**
- _(1) Timeline + per-version changed_fields. The cache/meta ignore-list is the SAME set_

### `api.get_object_with_deep_data(p_object_id text, p_languages text[] DEFAULT ARRAY['fr'::text], p_options jsonb DEFAULT '{}'::jsonb)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_with_deep_data`
- **object types served:** —

### `api.get_object_workspace_permissions(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_object_workspace_permissions`
- **object types served:** —
- _Agrège en un appel les 9 sondes de permission de l'éditeur pour un objet, dont la permission juridique dédiée. SECURITY INVOKER volontairement ; chaque sonde échoue fermée et indépendamment._

### `api.get_objects_by_type_with_deep_data(p_object_type text, p_languages text[] DEFAULT ARRAY['fr'::text], p_include_media text DEFAULT 'none'::text, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_objects_by_type_with_deep_data`
- **object types served:** **all object types**
- _Enhanced API function: Get objects by type with deep data_

### `api.get_objects_interop_batch(p_object_ids text[], p_profile text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_objects_interop_batch`
- **object types served:** **all object types**
- _Partner batch interop serializer (audit API I4 §153): {"<object_id>": <profile document>} for up to 200 PUBLISHED ids, wrapping get_object_jsonld (profile 'jsonld') / get_object_interop (datatourisme/apidae/tourinsoft). Unpublished/unknown/unmapped ids are absent. service_role-only. Measured 200 docs = 88 ms._

### `api.get_objects_with_deep_data(p_object_ids text[], p_languages text[] DEFAULT ARRAY['fr'::text], p_include_media text DEFAULT 'none'::text, p_filters jsonb DEFAULT '{}'::jsonb)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_objects_with_deep_data`
- **object types served:** **all object types**
- _Enhanced API function: Get multiple objects with deep data_

### `api.get_opening_slots_by_day(p_period_id uuid)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_opening_slots_by_day`
- **object types served:** —
- _Optimized: get ALL opening time frames per weekday as arrays (unbounded)_

### `api.get_opening_time_slots(p_period_id uuid, p_weekday_code text, p_slot_number integer DEFAULT 1)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_opening_time_slots`
- **object types served:** —
- _Helper function to extract opening time slots for a specific day (legacy)_

### `api.get_org_branding(p_org_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_org_branding`
- **object types served:** **all object types**
- _4) Lecture admin (éditeur de branding) : ligne brute (NULL = hérite) + payload résolu._

### `api.get_org_smtp(p_org_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_org_smtp`
- **object types served:** **all object types**

### `api.get_org_smtp_secret(p_org_object_id text)` _(DEFINER)_
- **returns:** `TABLE(host text, port integer, secure boolean, from_email text, from_name text, username text, password text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_org_smtp_secret`
- **object types served:** **all object types**

### `api.get_organization_data(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_organization_data`
- **object types served:** **all object types**
- _Helper: Get enriched organization data_

### `api.get_parent_object_data(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_parent_object_data`
- **object types served:** **all object types**
- _Helper: Get enriched parent object data_

### `api.get_partner_object_with_vocabulary(p_object_id text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_format text DEFAULT ''::text, p_variant text DEFAULT 'legacy-v1'::text, p_i18n_all boolean DEFAULT false)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_partner_object_with_vocabulary`
- **object types served:** **all object types**
- _Published real object, optional pivot and vocabulary release from one statement snapshot; service_role only._

### `api.get_partner_selection(p_selection_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `authenticated`.
- **Effective EXECUTE:** {"anon": false, "authenticated": true, "service_role": false}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_partner_selection`
- **object types served:** **all object types**

### `api.get_pending_document_requests(p_object_id text DEFAULT NULL::text, p_type_codes text[] DEFAULT NULL::text[])`
- **returns:** `TABLE(legal_id uuid, object_id text, object_name text, object_type text, legal_type_code text, legal_type_name text, value jsonb, document_requested_at timestamp with time zone, days_since_requested integer, note text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_pending_document_requests`
- **object types served:** **all object types**
- _Function to get pending document requests_

### `api.get_pending_document_requests_api(p_object_id text DEFAULT NULL::text, p_type_codes text[] DEFAULT NULL::text[])`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_pending_document_requests_api`
- **object types served:** —
- _Function to get pending document requests in API format_

### `api.get_portal_photo_analysis(p_request_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_portal_photo_analysis`
- **object types served:** **all object types**

### `api.get_portal_photo_review(p_change_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_portal_photo_review`
- **object types served:** **all object types**

### `api.get_portal_section_visibility(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_portal_section_visibility`
- **object types served:** **all object types**
- _4.4 Variante portail : résout l'ORG publisher (primaire d'abord) et le type depuis la_

### `api.get_public_branding()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_public_branding`
- **object types served:** —
- _Returns public-safe brand settings for anonymous contexts such as the login page, including the runtime-driven institutional operator attribution (operatorName/territory/islandTagline from extra)._

### `api.get_public_list_by_token(p_token text)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_public_list_by_token`
- **object types served:** **all object types**
- _7. RPC PUBLIQUE (anon) : lecture par token_

### `api.get_public_trail(p_slug text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_public_trail`
- **object types served:** **all object types**

### `api.get_ref_catalog(p_catalog_key text)` _(DEFINER, dyn-SQL)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_ref_catalog`
- **object types served:** —

### `api.get_sandbox_discovery_user()` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_sandbox_discovery_user`
- **object types served:** **all object types**

### `api.get_smtp_config()` _(DEFINER)_
- **returns:** `TABLE(enabled boolean, host text, port integer, secure boolean, from_email text, from_name text, auth_mode text, username text, has_password boolean, updated_at timestamp with time zone, manual_max_per_minute integer, manual_max_per_24h integer)`
- **access:** Exécution directe réservée au rôle `authenticated`.
- **object types served:** —

### `api.get_smtp_config_secret()` _(DEFINER)_
- **returns:** `TABLE(enabled boolean, host text, port integer, secure boolean, from_email text, from_name text, auth_mode text, username text, password text)`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —

### `api.get_trail(p_trail_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/get_trail`
- **object types served:** **all object types**

### `api.guard_object_initial_publication()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.guard_object_is_test()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _This is an invariant, not another authorization decision. Even privileged_

### `api.guard_object_status_change()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _8) Status guard: status changes require publish_object (rpc_publish_object), not edit_canonical._

### `api.handle_auth_user_profile_created()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.handle_membership_status_transition()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.i18n_get_text(p_target_table text, p_target_pk text, p_target_column text, p_lang_code text DEFAULT 'fr'::text, p_fallback_lang text DEFAULT 'fr'::text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/i18n_get_text`
- **object types served:** —
- _I18N Helper: Get translation from EAV i18n_translation table with fallback_

### `api.i18n_get_text_strict(p_target_table text, p_target_pk text, p_target_column text, p_lang_code text DEFAULT 'fr'::text, p_fallback_lang text DEFAULT 'fr'::text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/i18n_get_text_strict`
- **object types served:** —
- _I18N Helper (strict): EAV i18n without "any language" fallback_

### `api.i18n_pick(p_i18n_data jsonb, p_lang_code text DEFAULT 'fr'::text, p_fallback_lang text DEFAULT 'fr'::text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/i18n_pick`
- **object types served:** —
- _I18N Helper: Pick translation from JSONB with fallback_

### `api.i18n_pick_strict(p_i18n_data jsonb, p_lang_code text DEFAULT 'fr'::text, p_fallback_lang text DEFAULT 'fr'::text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/i18n_pick_strict`
- **object types served:** —
- _I18N Helper (strict): Pick translation from JSONB without "any language" fallback_

### `api.interop_object_core(p_object_id text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/interop_object_core`
- **object types served:** **all object types**
- _Shared interop core reader (audit API I4 §137): flat gated core of a PUBLISHED object (public-only) for the profile serializers._

### `api.is_actor_persona()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_actor_persona`
- **object types served:** —
- _18a portail acteur — TRUE si le profil courant est role=actor. Fail-closed (§204)._

### `api.is_object_open_now(p_object_id text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_object_open_now`
- **object types served:** **all object types**

### `api.is_object_owner(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_object_owner`
- **object types served:** —
- _Legacy name retained for technical/platform authority only. Canonical staff writes use current explicit publisher permissions._

### `api.is_opening_period_active_on_date(p_all_years boolean, p_date_start date, p_date_end date, p_local_date date)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_opening_period_active_on_date`
- **object types served:** —
- _Batch refresh cached_is_open_now for all objects._

### `api.is_opening_period_active_today(p_all_years boolean, p_date_start date, p_date_end date)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_opening_period_active_today`
- **object types served:** —

### `api.is_platform_admin()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_platform_admin`
- **object types served:** —
- _Platform branding authority: authenticated owner/super_admin from app_user_profile, or the existing service_role/admin technical identity. Auth metadata never grants authority; missing auth context returns false._

### `api.is_platform_owner()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_platform_owner`
- **object types served:** —
- _Vérifie si l'utilisateur courant est owner plateforme (ou admin/service)_

### `api.is_platform_superuser()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_platform_superuser`
- **object types served:** —
- _Helper : autorité plateforme (owner OU super_admin)_

### `api.is_ref_code_taxonomy_domain(p_domain text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/is_ref_code_taxonomy_domain`
- **object types served:** —

### `api.json_clean(p jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/json_clean`
- **object types served:** —
- _Clean JSON by removing newlines and extra whitespace_

### `api.jsonb_pick_keys(p_payload jsonb, p_keys text[])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/jsonb_pick_keys`
- **object types served:** —
- _Object resource block helpers (decomposition layer)_

### `api.jsonb_prune_empty_top(p jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/jsonb_prune_empty_top`
- **object types served:** —
- _JSON Helper: Prune empty top-level keys (arrays/objects)_

### `api.link_actor_to_object(p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/link_actor_to_object`
- **object types served:** **all object types**
- _Missing role_code inherits the actor's default role, then falls back to operator_

### `api.list_actor_crm(p_actor_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_actor_crm`
- **object types served:** **all object types**
- _Fiche acteur (navigation acteur → objets → interactions tous contextes) : identité, objets_

### `api.list_actor_support(p_actor_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_actor_support`
- **object types served:** **all object types**

### `api.list_ai_providers()` _(DEFINER)_
- **returns:** `TABLE(id uuid, label text, api_kind text, base_url text, model text, max_output_tokens integer, is_active boolean, extra jsonb, has_key boolean, created_at timestamp with time zone, updated_at timestamp with time zone)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_ai_providers`
- **object types served:** —

### `api.list_catalog(p_domain text, p_lang text DEFAULT 'fr'::text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_catalog`
- **object types served:** —
- _── Un référentiel, forme uniforme {code,name,icon_url,parent_code,domain} ───────_

### `api.list_crm_assignees()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_crm_assignees`
- **object types served:** **all object types**
- _Assignataires possibles d'une tâche (demande PO 2026-06-12) : membres ACTIFS DISTINCTS des_

### `api.list_crm_directory(p_topic_code text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_search text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_crm_directory`
- **object types served:** **all object types**

### `api.list_crm_directory_linked(p_topic_code text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_search text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_crm_directory_linked`
- **object types served:** **all object types**

### `api.list_crm_status_events(p_interaction_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_crm_status_events`
- **object types served:** **all object types**
- _Journal des transitions de statut d'une demande CRM, ordonné du plus ancien au plus récent (manifeste 17g). Alimente l'encart « depuis quand » du sélecteur de statut. Périmètre §61 : la lisibilité du journal SUIT celle de son interaction (arme objet, à défaut arme acteur, à défaut la sonde d'écriture de notes). N'émet aucune coordonnée — seulement un libellé d'utilisateur via api.crm_user_label._

### `api.list_crm_tasks()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_crm_tasks`
- **object types served:** **all object types**
- _7. LECTURES DE TÂCHE — clés `assignees[]`, `created_by_id`, `created_by_name`_

### `api.list_crm_timeline(p_object_id text DEFAULT NULL::text, p_topic_code text DEFAULT NULL::text, p_interaction_type text DEFAULT NULL::text, p_sentiment_code text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_crm_timeline`
- **object types served:** **all object types**
- _7.4  api.list_crm_timeline — corps 8z traduit : un filtre devient une FAMILLE_

### `api.list_deleted_objects_since(p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 500)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_deleted_objects_since`
- **object types served:** —
- _Flux tombstone partenaire (§108/C-4) : suppressions définitives depuis object_deletion_log, projeté {object_id,type,deleted_at} (jamais report/performed_by/object_name). service_role-only._

### `api.list_effective_object_ids(p_list_id uuid, p_published_only boolean)` _(DEFINER)_
- **returns:** `TABLE(object_id text, pos integer, note_fr text, note_en text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_effective_object_ids`
- **object types served:** **all object types**
- _Ensemble effectif d'une liste (statique = items curatés ; dynamique = résolution vive des filtres). published_only=TRUE exige désormais status = published ET is_test = current_user_test_realm() (§2, 2e revue architecte) — published seul n'est pas lisibilité. Périmètre/signature/ACL et branche dynamique inchangés depuis migration_object_list.sql._

### `api.list_email_measurements(p_from timestamp with time zone, p_until timestamp with time zone)`
- **returns:** `TABLE(minute_start timestamp with time zone, user_id uuid, org_object_id text, admitted bigint, started bigint, accepted bigint, rejected bigint, uncertain bigint, conflicts bigint)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_email_measurements`
- **object types served:** —

### `api.list_featured_lists()` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_featured_lists`
- **object types served:** **all object types**
- _À la une de l'organisation active : visible à TOUT membre ACTIF de l'ORG._

### `api.list_is_archived(p_is_featured boolean, p_last_activity_at timestamp with time zone)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_is_archived`
- **object types served:** —

### `api.list_item_contacts(p_ids text[])` _(DEFINER)_
- **returns:** `TABLE(object_id text, contacts jsonb)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_item_contacts`
- **object types served:** **all object types**
- _5b. Contacts publics des items (téléphone / site web)_

### `api.list_list_proposals()` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_list_proposals`
- **object types served:** **all object types**
- _Propositions en attente de l'organisation active : réservé aux admins DE_

### `api.list_my_lists()` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_my_lists`
- **object types served:** **all object types**
- _`status = 'shared'` records editorial history, not whether a live capability_

### `api.list_my_notifications(p_limit integer DEFAULT 50)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_my_notifications`
- **object types served:** **all object types**
- _Boîte de réception de l'appelant UNIQUEMENT (recipient_id = auth.uid(), jamais un paramètre). Renvoie {items[], unread_count}. Les propositions de listes sont rendues seulement aux reviewers encore éligibles dans leur ORG active (ou superuser) et tant qu'elles sont pending/non archivées. Anon ⇒ boîte vide._

### `api.list_my_portal_fiches()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_my_portal_fiches`
- **object types served:** **all object types**
- _18a — accueil du portail : les fiches de la portée acteur, avec la soumission ouverte (le cas échéant), la dernière résolue, et les canaux PUBLICS de l'office publisher (office_email/office_phone, D11) — jamais un canal interne._

### `api.list_my_portal_messages(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_my_portal_messages`
- **object types served:** **all object types**

### `api.list_my_portal_photos(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_my_portal_photos`
- **object types served:** —

### `api.list_my_submissions(p_limit integer DEFAULT 20, p_object_id text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_my_submissions`
- **object types served:** **all object types**
- _18a — historique des soumissions de l'acteur COURANT (auto-scopé, jamais de paramètre destinataire). p_object_id filtre STRICTEMENT (révision 2026-09-02) — sans lui un acteur multi-fiches verrait la soumission ouverte d'UNE fiche apparaître sous une AUTRE. section = metadata.section (le module id stable), field = le libellé lisible (D12)._

### `api.list_object_contact_suggestions(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_contact_suggestions`
- **object types served:** **all object types**
- _Suggestions de contacts pour l'authoring d'un acteur (demande PO 2026-06-12). Le caller_

### `api.list_object_crm(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_crm`
- **object types served:** **all object types**
- _Vue CRM d'un objet : interactions + tâches + répartition des sujets + acteurs liés_

### `api.list_object_markers(p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_filters jsonb DEFAULT '{}'::jsonb, p_search text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_markers`
- **object types served:** **all object types**
- _Explorer map markers: lightweight {id,type,name,image,open_now,location{lat,lon,city}} for ALL matching geolocated objects in one call. Authorize-once SECURITY DEFINER (§36): filtered set ∩ current_user_readable_object_ids() then object_location read RLS-free. Replaces the per-page card fetch as the map data source; avoids the per-row can_read_object scalar (§35) and per-row enrichment (cf. list_objects_map_view). See decision log §125._

### `api.list_object_resources_filtered_page(p_cursor text DEFAULT NULL::text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_page_size integer DEFAULT 50, p_filters jsonb DEFAULT '{}'::jsonb, p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_include_stages boolean DEFAULT NULL::boolean, p_stage_color text DEFAULT NULL::text, p_view text DEFAULT 'card'::text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_resources_filtered_page`
- **object types served:** **all object types**
- _2) api.list_object_resources_filtered_page (tri label_rank + meta.label_rank_counts)_

### `api.list_object_resources_filtered_since_fast(p_since timestamp with time zone, p_cursor text DEFAULT NULL::text, p_use_source boolean DEFAULT false, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 50, p_filters jsonb DEFAULT '{}'::jsonb, p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_include_stages boolean DEFAULT NULL::boolean, p_stage_color text DEFAULT NULL::text, p_view text DEFAULT 'card'::text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_resources_filtered_since_fast`
- **object types served:** **all object types**

### `api.list_object_resources_page(p_cursor text DEFAULT NULL::text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_page_size integer DEFAULT 50, p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_include_stages boolean DEFAULT NULL::boolean, p_stage_color text DEFAULT NULL::text, p_omit_empty boolean DEFAULT NULL::boolean, p_view text DEFAULT 'card'::text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_resources_page`
- **object types served:** **all object types**

### `api.list_object_resources_page_text(p_cursor text DEFAULT NULL::text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_page_size integer DEFAULT 50, p_types text[] DEFAULT NULL::text[], p_status text[] DEFAULT ARRAY['published'::text], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_include_stages boolean DEFAULT NULL::boolean, p_stage_color text DEFAULT NULL::text, p_omit_empty boolean DEFAULT NULL::boolean, p_view text DEFAULT 'card'::text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_resources_page_text`
- **object types served:** —

### `api.list_object_resources_since_fast(p_since timestamp with time zone, p_cursor text DEFAULT NULL::text, p_use_source boolean DEFAULT false, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 50, p_types public.object_type[] DEFAULT NULL::public.object_type[], p_status public.object_status[] DEFAULT ARRAY['published'::public.object_status], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_include_stages boolean DEFAULT NULL::boolean, p_stage_color text DEFAULT NULL::text, p_view text DEFAULT 'card'::text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_resources_since_fast`
- **object types served:** **all object types**

### `api.list_object_resources_since_fast_text(p_since timestamp with time zone, p_cursor text DEFAULT NULL::text, p_use_source boolean DEFAULT false, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 50, p_types text[] DEFAULT NULL::text[], p_status text[] DEFAULT ARRAY['published'::text], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_include_stages boolean DEFAULT NULL::boolean, p_stage_color text DEFAULT NULL::text, p_view text DEFAULT 'card'::text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_resources_since_fast_text`
- **object types served:** —

### `api.list_object_verifier_ids(p_object_id text)` _(DEFINER)_
- **returns:** `SETOF uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_object_verifier_ids`
- **object types served:** **all object types**
- _4.2 Les vérificateurs d'une fiche (D3) : membres ACTIFS d'une ORG publisher de l'objet_

### `api.list_objects_map_view(p_types text[] DEFAULT NULL::text[], p_status text[] DEFAULT ARRAY['published'::text], p_filters jsonb DEFAULT '{}'::jsonb, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 500, p_offset integer DEFAULT 0)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_objects_map_view`
- **object types served:** **all object types**

### `api.list_objects_with_validated_changes_since(p_since timestamp with time zone)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_objects_with_validated_changes_since`
- **object types served:** **all object types**
- _Returns a JSON array of object IDs that have had validated modifications (approved or applied) since the specified date. Uses applied_at timestamp if available, otherwise reviewed_at._

### `api.list_org_smtp_status()` _(DEFINER)_
- **returns:** `TABLE(org_object_id text, org_name text, host text, port integer, from_email text, is_enabled boolean, has_password boolean, last_test_at timestamp with time zone, last_test_ok boolean)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_org_smtp_status`
- **object types served:** **all object types**

### `api.list_partner_keys()` _(DEFINER)_
- **returns:** `TABLE(id uuid, label text, key_prefix text, scopes text[], is_active boolean, expires_at timestamp with time zone, revoked_at timestamp with time zone, last_used_at timestamp with time zone, created_at timestamp with time zone)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_partner_keys`
- **object types served:** —
- _Liste les clés (métadonnées seulement — JAMAIS le hash ni la clé)._

### `api.list_partner_objects_with_selection_ids(p_cursor text DEFAULT NULL::text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_page_size integer DEFAULT 50, p_types text[] DEFAULT NULL::text[], p_status text[] DEFAULT ARRAY['published'::text], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_view text DEFAULT 'card'::text, p_format text DEFAULT ''::text, p_variant text DEFAULT 'legacy-v1'::text, p_taxonomy_codes text[] DEFAULT NULL::text[], p_include_equivalent_predecessors boolean DEFAULT false)`
- **returns:** `jsonb`
- **Effective EXECUTE:** service_role only; anon and authenticated denied. STABLE SECURITY INVOKER.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_partner_objects_with_selection_ids`
- **object types served:** —
- _Opt-in general partner page: unchanged legacy page plus root selection_ids strings from active dynamic definitions. Service-role only; no work added to historical readers._

### `api.list_partner_objects_with_vocabulary(p_cursor text DEFAULT NULL::text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_page_size integer DEFAULT 50, p_types text[] DEFAULT NULL::text[], p_status text[] DEFAULT ARRAY['published'::text], p_search text DEFAULT NULL::text, p_track_format text DEFAULT 'none'::text, p_view text DEFAULT 'card'::text, p_format text DEFAULT ''::text, p_variant text DEFAULT 'legacy-v1'::text, p_taxonomy_codes text[] DEFAULT NULL::text[], p_include_equivalent_predecessors boolean DEFAULT false)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_partner_objects_with_vocabulary`
- **object types served:** **all object types**
- _Published real object page and vocabulary release from one snapshot; opt-in exact-equivalence taxonomy filters._

### `api.list_partner_selection_objects_with_vocabulary(p_buckets jsonb, p_selection_id text, p_definition_hash text, p_partner_key_id text, p_cursor text DEFAULT NULL::text, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_page_size integer DEFAULT 50, p_track_format text DEFAULT 'none'::text, p_view text DEFAULT 'card'::text, p_format text DEFAULT ''::text, p_variant text DEFAULT 'legacy-v1'::text, p_commune_insee text[] DEFAULT NULL::text[])`
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `service_role`; `anon` and `authenticated` denied (live catalogue 9 November 2026).
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_partner_selection_objects_with_vocabulary`
- **object types served:** **all object types**
- _Server-registry selection: union before keyset pagination, real published objects only, public serializers and vocabulary from one statement snapshot. Cursor bound to definition, partner and representation. Service-role only._

### `api.list_partner_selections(p_org_object_id text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `authenticated`.
- **Effective EXECUTE:** {"anon": false, "authenticated": true, "service_role": false}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_partner_selections`
- **object types served:** **all object types**

### `api.list_pending_changes(p_status text DEFAULT 'pending'::text, p_object_id text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)` _(DEFINER)_
- **returns:** `TABLE(id uuid, object_id text, object_name text, target_table text, target_pk text, action text, status text, field_label text, before_value text, after_value text, submitted_by uuid, submitter_label text, submitted_at timestamp with time zone, reviewed_by uuid, reviewer_label text, reviewed_at timestamp with time zone, review_note text, applied_at timestamp with time zone, submission_id uuid, submission_note text, actor_label text, manual_apply boolean)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_pending_changes`
- **object types served:** **all object types**
- _P2.1 §120 + 18a/D9 — file de modération. Ajoute submission_id / submission_note / actor_label / manual_apply. Jointures soumission et acteur LEFT : une ligne sans soumission (§120/§122) doit rester listée._

### `api.list_portal_message_documents(p_interaction_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_portal_message_documents`
- **object types served:** **all object types**

### `api.list_public_trails(p_status_code text DEFAULT NULL::text, p_simplify boolean DEFAULT true, p_tolerance numeric DEFAULT 0.0001, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)` _(DEFINER)_
- **returns:** `TABLE(id uuid, slug text, name text, status_code text, status_label text, not_guaranteed boolean, manager_labels text[], source_label text, source_website text, last_update timestamp with time zone, length_m numeric, geom jsonb)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_public_trails`
- **object types served:** **all object types**

### `api.list_ref_catalogs()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_ref_catalogs`
- **object types served:** —

### `api.list_ref_code_domains()`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_ref_code_domains`
- **object types served:** —
- _Phase 7.5 — domaines ref_code éditables (non structurels) + compteurs, pour le maître de l'éditeur de référentiels._

### `api.list_reference_bundle(p_domains text[] DEFAULT NULL::text[], p_lang text DEFAULT 'fr'::text)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_reference_bundle`
- **object types served:** —
- _Plusieurs référentiels publics en un appel. p_domains NULL = tous. Audit API I1._

### `api.list_selection_emails(p_reason text, p_object_ids text[] DEFAULT NULL::text[], p_list_id uuid DEFAULT NULL::uuid)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_selection_emails`
- **object types served:** **all object types**
- _Export des e-mails d'une sélection Explorer (p_object_ids) OU d'une liste (p_list_id). Authorize-once SECURITY DEFINER : garde éditeur (§205) puis périmètre ORG publisher (= périmètre CRM — `readable` ne suffit pas pour une donnée partners). Cascade prestataire operator → fiche. Rend des lignes brutes ; dédoublonnage et formatage côté client. §211. RÉGIME §208 (tâche 7, 2026-08-08) : p_reason PREMIER paramètre, obligatoire (5–500 car., sinon PT400/REASON_REQUIRED) ; VOLATILE (écrit) ; journal public.actor_contact_export_log dans la MÊME transaction, UNIQUEMENT quand le bras acteur émet au moins une adresse (une sélection entièrement résolue par les adresses de fiche n'a rien à journaliser) ; AUCUNE valeur de coordonnée dans le journal ; bras superuser ALIGNÉ sur api.can_read_actor_contacts (jamais api.is_platform_superuser()) ; PAS de GRANT à service_role. Troisième formulation du périmètre « qui voit les coordonnées d'un acteur » (§208) — évolue avec api.can_read_actor_contacts et la forme ensembliste de api.export_actor_contacts._

### `api.list_trail_sync_runs(p_source_code text DEFAULT NULL::text, p_limit integer DEFAULT 20)` _(DEFINER)_
- **returns:** `TABLE(id uuid, source_code text, trigger text, dry_run boolean, status text, started_at timestamp with time zone, finished_at timestamp with time zone, http_status integer, error text, layer_last_edit_date timestamp with time zone, counts jsonb, report jsonb)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_trail_sync_runs`
- **object types served:** —

### `api.list_trails(p_status_code text DEFAULT NULL::text, p_presence text DEFAULT NULL::text, p_visibility text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)` _(DEFINER)_
- **returns:** `TABLE(id uuid, slug text, name text, origin text, visibility text, public_status_code text, public_status_flags jsonb, manager_codes text[], source_count integer, presence_summary jsonb, archived_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, total_count bigint)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/list_trails`
- **object types served:** **all object types**

### `api.lock_object_private_description_system_fields()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Notes privées : les champs de portée et d'auteur restent immuables même si_

### `api.log_crm_interaction_status_event()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Trigger AFTER INSERT OR UPDATE OF status sur crm_interaction : écrit une ligne de crm_interaction_status_event par transition RÉELLE (un UPDATE qui ne touche pas au statut n'écrit rien). from_status NULL = création. Manifeste 17g._

### `api.log_publication_proof_interaction()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _7.7  api.log_publication_proof_interaction — corps schema_unified traduit_

### `api.manage_object_published_at()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Mise à jour published_at_

### `api.mark_all_notifications_read()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/mark_all_notifications_read`
- **object types served:** —

### `api.mark_list_sent(p_list_id uuid, p_sender_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/mark_list_sent`
- **object types served:** **all object types**
- _Suivi serveur après acceptation SMTP (route /api/lists/send), service_role UNIQUEMENT. Remplace api.mark_list_sent(uuid) (grantée à authenticated), révoquée : un client ne peut plus se déclarer « envoyé » sans preuve. p_sender_id est vérifié contre internal.list_sender_authorized — existence du profil ET adhésion active exigées AVANT tout bras propriétaire/featured._

### `api.mark_notification_read(p_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/mark_notification_read`
- **object types served:** —

### `api.mark_notifications_emailed(p_sent uuid[], p_failed jsonb DEFAULT '[]'::jsonb)` _(DEFINER)_
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/mark_notifications_emailed`
- **object types served:** —
- _Acquittement du drain e-mail (17m + 18a §8, les DEUX espèces). Succès = email_sent_at ; échec = email_error + email_attempts+1 + claim levé (re-réclamable jusqu'à 5 tentatives). Service_role only._

### `api.norm_search(p text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/norm_search`
- **object types served:** —

### `api.notification_relay_org(p_task_id uuid, p_recipient_id uuid)` _(DEFINER)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/notification_relay_org`
- **object types served:** **all object types**

### `api.notify_task_assignees(p_task_id uuid, p_new_assignees uuid[], p_actor uuid)` _(DEFINER)_
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/notify_task_assignees`
- **object types served:** —
- _Crée une notification crm_task_assigned par NOUVEL assigné, en excluant l'auteur de l'action (règle produit : on ne se notifie pas de sa propre auto-assignation). Appelée UNIQUEMENT depuis api.save_crm_task, dans la même transaction que le save._

### `api.object_expected_is_test(p_object_id text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/object_expected_is_test`
- **object types served:** **all object types**
- _An ORG follows its own configuration. Other objects follow their primary_

### `api.object_missing_essentials(p_object_ids text[])` _(DEFINER)_
- **returns:** `TABLE(object_id text, missing text[])`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/object_missing_essentials`
- **object types served:** —
- _§204 — essentiels manquants pour un ENSEMBLE d'objets (jamais par ligne). Rend 0 ligne si_

### `api.object_private_note_author_admin_rank(p_note_id uuid)` _(DEFINER)_
- **returns:** `integer`
- **access:** PostgreSQL owner-only direct execution. Used internally by `api.can_manage_object_private_note(uuid)`.
- **object types served:** **all object types**
- _Retourne le rang admin de l'auteur de la note dans l'ORG de la note (NULL si aucun)._

### `api.opening_period_rank(p_is_closure boolean, p_all_years boolean, p_date_start date, p_date_end date)`
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/opening_period_rank`
- **object types served:** —
- _2) Rang de priorité (closure 4 > fixe 3 > cyclique 2 > base 1)._

### `api.opening_period_width(p_all_years boolean, p_date_start date, p_date_end date)`
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/opening_period_width`
- **object types served:** —
- _3) Largeur de fenêtre en "jours" (à rang égal, la plus étroite gagne)._

### `api.partner_admit(p_key_hash text, p_limit integer DEFAULT 120, p_window_seconds integer DEFAULT 60)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/partner_admit`
- **object types served:** —
- _Service-role partner authentication and fixed-window quota in one RPC. Auth fails closed; quota errors alone fail open. No identity cache._

### `api.partner_authenticate(p_key_hash text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/partner_authenticate`
- **object types served:** —
- _Le route passe le SHA-256 hex (calculé en Node) — la clé brute ne touche jamais la DB._

### `api.partner_log_call(p_key_id uuid, p_path text, p_status integer)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/partner_log_call`
- **object types served:** —

### `api.partner_rate_check(p_key_id uuid, p_limit integer DEFAULT 120, p_window_seconds integer DEFAULT 60)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/partner_rate_check`
- **object types served:** —
- _Incrémente le compteur de la fenêtre courante et rend le verdict. service_role-only._

### `api.periods_partial_overlap(p_all_years boolean, a_s date, a_e date, b_s date, b_e date)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/periods_partial_overlap`
- **object types served:** —

### `api.phonetic_document(p_text text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/phonetic_document`
- **object types served:** —
- _§198 — texte normalisé → codes dmetaphone dédupliqués, séparés par des espaces. SOURCE UNIQUE de la transformation phonétique : utilisée pour construire object.search_document_phonetic ET pour interroger. Deux implémentations divergeraient en silence. Entrée attendue déjà en minuscules sans accents._

### `api.pick_lang(p_lang_prefs text[] DEFAULT ARRAY['fr'::text])`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/pick_lang`
- **object types served:** —

### `api.portal_message_document(p_document_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/portal_message_document`
- **object types served:** **all object types**

### `api.portal_message_upload_context(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/portal_message_upload_context`
- **object types served:** **all object types**
- _Final function declarations, with SQL dependencies ordered before callers._

### `api.portal_photo_failed_approval(p_claim_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/portal_photo_failed_approval`
- **object types served:** **all object types**

### `api.portal_photo_preview(p_document_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/portal_photo_preview`
- **object types served:** **all object types**

### `api.portal_photo_upload_context(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/portal_photo_upload_context`
- **object types served:** **all object types**

### `api.prepare_crm_document_upload(p_upload_id uuid, p_parent_kind text, p_parent_id uuid, p_title text, p_mime_type text, p_extension text, p_size_bytes bigint, p_sha256 text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée à authenticated ; prépare une intention privée sous les droits CRM courants.
- **object types served:** —

### `api.prepare_list_email(p_user_id uuid, p_list_id uuid, p_operation_id uuid, p_fingerprint text, p_recipient_fingerprint text, p_expected_generation bigint, p_confirm_resend boolean DEFAULT false, p_confirmed_previous_operation_ids uuid[] DEFAULT '{}'::uuid[])`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/prepare_list_email`
- **object types served:** **all object types**

### `api.prepare_partner_selection_preview(p_buckets jsonb, p_org_object_id text DEFAULT NULL::text, p_commune_insee text[] DEFAULT NULL::text[], p_name text DEFAULT 'Aperçu'::text)` _(DEFINER)_
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `authenticated`.
- **Effective EXECUTE:** {"anon": false, "authenticated": true, "service_role": false}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/prepare_partner_selection_preview`
- **object types served:** —

### `api.prepare_portal_photo_approval(p_id uuid, p_batch boolean, p_claim_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/prepare_portal_photo_approval`
- **object types served:** **all object types**
- _Each claim owns a distinct public Storage key. Existing media URLs are untouched._

### `api.prevent_duplicate_actor_email()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _Duplicate-email detection must not reveal or depend on the other realm's actor identities._

### `api.public_catalog_domains()` _(DEFINER)_
- **returns:** `text[]`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/public_catalog_domains`
- **object types served:** —
- _Liste des domaines de référentiel exposés publiquement par api.list_catalog (whitelist default-deny). Audit API I1._

### `api.publish_portal_photo_additions(p_object_id text, p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/publish_portal_photo_additions`
- **object types served:** **all object types**

### `api.purge_expired_staging_batches(p_limit integer DEFAULT 500)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/purge_expired_staging_batches`
- **object types served:** —

### `api.purge_staging_batch(p_batch_id text, p_force boolean DEFAULT false)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/purge_staging_batch`
- **object types served:** —

### `api.recompute_audit_session_score()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.reconcile_portal_photo_order(p_object_id text, p_expected jsonb, p_media_ids jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/reconcile_portal_photo_order`
- **object types served:** **all object types**

### `api.record_org_smtp_test(p_org_object_id text, p_ok boolean, p_error text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/record_org_smtp_test`
- **object types served:** **all object types**

### `api.ref_code_domain_is_editable(p_domain text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/ref_code_domain_is_editable`
- **object types served:** —
- _Un domaine ref_code est-il éditable par l'admin (non structurel) ?_

### `api.ref_code_usage_count(p_domain text, p_id uuid)` _(DEFINER)_
- **returns:** `integer`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/ref_code_usage_count`
- **object types served:** —
- _Phase 7.5 — nombre de références d'UNE valeur ref_code (super-admin). Garde de suppression._

### `api.ref_code_usage_counts(p_domain text)` _(DEFINER, dyn-SQL)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/ref_code_usage_counts`
- **object types served:** —
- _Phase 7.5 — carte {ref_code.id -> N références} d'un domaine (super-admin). Scan catalogue-dirigé des colonnes uuid *_id non-FK-ailleurs ; correct par unicité UUID. Alimente « utilisé par N fiches » + la garde delete-at-0._

### `api.refresh_object_filter_caches(p_object_id text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/refresh_object_filter_caches`
- **object types served:** **all object types**
- _2) Extend the cache-refresh function to also build search_document_

### `api.refresh_object_taxonomy_cache_for_domain(p_domain text)`
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/refresh_object_taxonomy_cache_for_domain`
- **object types served:** **all object types**

### `api.refresh_open_status()`
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/refresh_open_status`
- **object types served:** **all object types**
- _5) Moteur de statut : la période active la PLUS SPÉCIFIQUE gagne ; une fermeture active force fermé._

### `api.refresh_ref_code_taxonomy_closure(p_domain text)`
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/refresh_ref_code_taxonomy_closure`
- **object types served:** —

### `api.reject_fiche_submission(p_submission_id uuid, p_review_note text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/reject_fiche_submission`
- **object types served:** **all object types**
- _18a/D9 — refuse une soumission entière. Motif OBLIGATOIRE (le prestataire doit savoir pourquoi) ; ne touche que les lignes encore pending._

### `api.reject_pending_change(p_id uuid, p_review_note text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/reject_pending_change`
- **object types served:** **all object types**
- _P2.1 §120 — Refuse une suggestion (note obligatoire). Aucun re-dispatch._

### `api.render_format_currency(p_amount numeric, p_currency text, p_locale text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/render_format_currency`
- **object types served:** —
- _Rendering helpers (currency, percent, dates, datetimes)_

### `api.render_format_date(p_date date, p_locale text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/render_format_date`
- **object types served:** —

### `api.render_format_date_range(p_start date, p_end date, p_locale text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/render_format_date_range`
- **object types served:** —

### `api.render_format_datetime_range(p_start timestamp with time zone, p_end timestamp with time zone, p_locale text, p_timezone text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/render_format_datetime_range`
- **object types served:** —

### `api.render_format_percent(p_percent numeric, p_locale text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/render_format_percent`
- **object types served:** —

### `api.render_format_time(p_time time without time zone, p_locale text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/render_format_time`
- **object types served:** —

### `api.reorder_portal_photos(p_object_id text, p_media_ids jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/reorder_portal_photos`
- **object types served:** **all object types**

### `api.request_legal_document(p_legal_id uuid, p_requested_at timestamp with time zone DEFAULT now())`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/request_legal_document`
- **object types served:** **all object types**
- _Function to request a document for a legal record_

### `api.request_list_feature(p_list_id uuid)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/request_list_feature`
- **object types served:** **all object types**
- _Proposal lifecycle: create recipients in the same transaction as the first_

### `api.reserve_portal_photo_analysis(p_object_id text, p_document_id uuid, p_request_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/reserve_portal_photo_analysis`
- **object types served:** **all object types**

### `api.reserve_portal_photo_upload(p_object_id text, p_upload_id uuid, p_replace_media_id uuid DEFAULT NULL::uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/reserve_portal_photo_upload`
- **object types served:** **all object types**

### `api.resolve_list_object_ids(p_buckets jsonb, p_published_only boolean DEFAULT true, p_limit integer DEFAULT 200)` _(DEFINER)_
- **returns:** `SETOF text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resolve_list_object_ids`
- **object types served:** —
- _4. Résolveur dynamique (wrapper du leaf de filtre)_

### `api.resolve_staging_dependencies(p_batch_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resolve_staging_dependencies`
- **object types served:** —

### `api.resource_block_base(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_base`
- **object types served:** —

### `api.resource_block_contacts(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_contacts`
- **object types served:** —

### `api.resource_block_descriptions(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_descriptions`
- **object types served:** —

### `api.resource_block_itinerary(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_itinerary`
- **object types served:** —

### `api.resource_block_legal(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_legal`
- **object types served:** —

### `api.resource_block_location(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_location`
- **object types served:** —

### `api.resource_block_media(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_media`
- **object types served:** —

### `api.resource_block_misc(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_misc`
- **object types served:** —

### `api.resource_block_pricing(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_pricing`
- **object types served:** —

### `api.resource_block_render(p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/resource_block_render`
- **object types served:** —

### `api.restore_list(p_list_id uuid)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/restore_list`
- **object types served:** **all object types**
- _Réactivation explicite d'une liste personnelle ARCHIVÉE. NO-OP sur une_

### `api.retry_failed_media_downloads(p_limit integer DEFAULT 200)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/retry_failed_media_downloads`
- **object types served:** —

### `api.review_list_feature(p_list_id uuid, p_accept boolean)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/review_list_feature`
- **object types served:** **all object types**
- _Admin DE CETTE ORG : accepte (met à la une) ou refuse (retire la_

### `api.rollback_staging_batch_compensate(p_batch_id text, p_force boolean DEFAULT false)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rollback_staging_batch_compensate`
- **object types served:** **all object types**

### `api.rpc_attach_invite_membership(p_target_user_id uuid, p_org_object_id text, p_business_role_code text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_attach_invite_membership`
- **object types served:** —

### `api.rpc_create_object(p_object_type text, p_name text, p_region_code text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_create_object`
- **object types served:** **all object types**
- _F1. api.rpc_create_object(p_object_type, p_name, p_region_code)_

### `api.rpc_create_org(p_name text, p_region_code text DEFAULT 'RUN'::text, p_access_scope text DEFAULT 'own_objects_only'::text)` _(DEFINER)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_create_org`
- **object types served:** **all object types**
- _Crée une organisation (objet ORG published + org_config) en une transaction. Superadmin plateforme uniquement — voie UNIQUE de création d'ORG (jamais rpc_create_object ni le dialog B1)._

### `api.rpc_deactivate_membership(p_membership_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_deactivate_membership`
- **object types served:** **all object types**
- _rpc_deactivate_membership_

### `api.rpc_delete_object(p_object_id text, p_confirm_name text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Next.js route — `POST /api/objects/delete` (wraps `api.rpc_delete_object`, runs as the caller)
- **object types served:** **all object types**
- _Suppression définitive d'une fiche (§108) : superuser-only, établissements, archived requis, confirmation par nom. Journalise dans object_deletion_log, supprime l'objet (CASCADE) + les ref_document orphelinés, et retourne les URLs Storage (media + documents) à supprimer côté serveur._

### `api.rpc_delete_object_external_id(p_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_delete_object_external_id`
- **object types served:** **all object types**
- _3. Delete one external identifier owned by the current user's ORG (admin-only, non-canonical)._

### `api.rpc_delete_ref_code(p_domain text, p_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_delete_ref_code`
- **object types served:** —
- _Phase 7.5 — suppression définitive d'une valeur ref_code, UNIQUEMENT à 0 référence (sinon 23503) ; super-admin + domaine éditable (fail-closed)._

### `api.rpc_delete_ref_row(p_catalog_key text, p_key jsonb)` _(DEFINER, dyn-SQL)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_delete_ref_row`
- **object types served:** —

### `api.rpc_gdpr_ack_cleanup_attempt(p_operation_id uuid, p_task_id uuid, p_attempt_id uuid, p_success boolean, p_effect_issued boolean, p_error text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —
- _p_effect_issued distingue un refus prouvé sans effet (tâche relançable) d'un envoi provider dont_

### `api.rpc_gdpr_ack_cleanup_task(p_operation_id uuid, p_task_id uuid, p_success boolean, p_error text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** —
- _L'identité 4 arguments reste pour les préalables 19a, mais ne peut plus muter sans tentative._

### `api.rpc_gdpr_claim_cleanup_task(p_operation_id uuid, p_task_id uuid, p_attempt_id uuid, p_expected_action text, p_expected_metadata jsonb, p_target_key text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —

### `api.rpc_gdpr_erase_subject(p_subject_kind text, p_subject_id text, p_mode text DEFAULT 'anonymize'::text, p_reason text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** **all object types**
- _Effacement/anonymisation RGPD Art. 17 d'un sujet, atomique et journalisé. Les documents CRM du sujet sont inventoriés avec leurs reçus de provenance ; un reçu ne donne aucun droit de suppression et tout document encore utilisé est conservé. Réservé au propriétaire jusqu'à la qualification globale de l'activation._

### `api.rpc_gdpr_find_start_request(p_request_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `authenticated`.
- **object types served:** —
- _Recherche seule d'une demande START connue par son auteur courant ; absence ne permet jamais un nouveau START automatique. Propriétaire seul._

### `api.rpc_gdpr_get_cleanup_status(p_operation_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —
- _5. Lecture et acquittement (corps durcis existants)_

### `api.rpc_gdpr_refuse_cleanup_task(p_operation_id uuid, p_task_id uuid, p_expected_action text, p_expected_metadata jsonb, p_error text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —
- _Refus d'une référence externe ou invalide, qui n'a aucune cible à réclamer. Sans attemptId,_

### `api.rpc_gdpr_start_erasure(p_request_id uuid, p_subject_kind text, p_subject_id text, p_mode text DEFAULT 'anonymize'::text, p_reason text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `authenticated`.
- **object types served:** —
- _START idempotent par demande/auteur/snapshot, lie la demande au vrai journal 19a atomiquement. Propriétaire seul ; aucune activation._

### `api.rpc_grant_user_permission(p_target_user_id uuid, p_permission_code text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_grant_user_permission`
- **object types served:** **all object types**
- _D3. rpc_grant_user_permission_

### `api.rpc_issue_partner_key(p_label text, p_scopes text[] DEFAULT '{}'::text[], p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_issue_partner_key`
- **object types served:** —
- _Émet une clé : renvoie la clé BRUTE UNE SEULE FOIS (jamais re-consultable)._

### `api.rpc_list_org_members(p_org_object_id text)` _(DEFINER)_
- **returns:** `TABLE(membership_id uuid, user_id uuid, email text, display_name text, is_active boolean, business_role_code text, admin_role_code text, permission_codes text[], last_seen_at timestamp with time zone, role_permission_codes text[], is_platform_superuser boolean)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_list_org_members`
- **object types served:** **all object types**

### `api.rpc_list_orgs()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_list_orgs`
- **object types served:** **all object types**
- _Liste des organisations (ORG) avec périmètre d'accès et effectif actif. Superadmin plateforme uniquement._

### `api.rpc_list_role_permissions(p_org_object_id text)` _(DEFINER)_
- **returns:** `TABLE(role_code text, permission_code text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_list_role_permissions`
- **object types served:** **all object types**
- _Lecture de la matrice pour l'écran /team. SECURITY DEFINER + prédicat d'appartenance :_

### `api.rpc_publish_object(p_object_id text, p_publish boolean DEFAULT true)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_publish_object`
- **object types served:** —
- _F2. api.rpc_publish_object(p_object_id, p_publish)_

### `api.rpc_reorder_ref_code(p_domain text, p_ids uuid[])` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_reorder_ref_code`
- **object types served:** —
- _RÉORDONNE : position = rang (1-based) dans le tableau d'ids fourni._

### `api.rpc_reorder_ref_rows(p_catalog_key text, p_keys jsonb)` _(DEFINER, dyn-SQL)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_reorder_ref_rows`
- **object types served:** —
- _Réordonnancement. Sans cette RPC, absorber RefCodeEditor ferait disparaître les flèches_

### `api.rpc_reset_test_data()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_reset_test_data`
- **object types served:** **all object types**
- _Vide et resseme le corpus du bac a sable. Superuser plateforme uniquement, et refuse de s'executer si l'ORG cible n'est pas is_test_org. Sans argument : la cible est constante et ne peut pas etre pointee sur une organisation de production._

### `api.rpc_restore_object_version(p_object_id text, p_version_number integer)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_restore_object_version`
- **object types served:** **all object types**
- _(3) Restore: apply ONLY writable canonical columns from the snapshot. EXCLUDES id, current_version,_

### `api.rpc_revoke_admin_role(p_membership_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_revoke_admin_role`
- **object types served:** **all object types**
- _rpc_revoke_admin_role_

### `api.rpc_revoke_partner_key(p_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_revoke_partner_key`
- **object types served:** —
- _Révoque une clé (effet immédiat : partner_authenticate la refusera)._

### `api.rpc_revoke_user_permission(p_target_user_id uuid, p_permission_code text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_revoke_user_permission`
- **object types served:** **all object types**
- _D4. rpc_revoke_user_permission_

### `api.rpc_set_actor_section_visibility(p_org_object_id text, p_object_type text, p_module_id text, p_visible boolean)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_set_actor_section_visibility`
- **object types served:** **all object types**
- _4.5 Écriture de la matrice : rang admin ≥ 30 sur l'ORG (même seuil que_

### `api.rpc_set_admin_role(p_membership_id uuid, p_role_code text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_set_admin_role`
- **object types served:** **all object types**
- _rpc_set_admin_role_

### `api.rpc_set_business_role(p_membership_id uuid, p_role_code text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_set_business_role`
- **object types served:** **all object types**
- _rpc_set_business_role_

### `api.rpc_set_object_status(p_object_id text, p_status text)` _(DEFINER)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_set_object_status`
- **object types served:** **all object types**

### `api.rpc_set_ref_code_active(p_id uuid, p_domain text, p_active boolean)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_set_ref_code_active`
- **object types served:** —
- _(DÉS)ACTIVE une valeur ref_code._

### `api.rpc_set_role_permission(p_org_object_id text, p_role_code text, p_permission_code text, p_granted boolean)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_set_role_permission`
- **object types served:** **all object types**
- _4. Écriture de la matrice — rang ≥ 30, comme toute écriture de permission._

### `api.rpc_upsert_membership(p_target_user_id uuid, p_org_object_id text, p_business_role_code text)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_upsert_membership`
- **object types served:** —
- _rpc_upsert_membership_

### `api.rpc_upsert_object_external_id(p_object_id text, p_source_system text, p_external_id text, p_last_synced_at timestamp with time zone DEFAULT NULL::timestamp with time zone)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_upsert_object_external_id`
- **object types served:** **all object types**
- _2. Upsert one external identifier on the CURRENT USER'S ORG (server-derived org; admin-only;_

### `api.rpc_upsert_ref_code(p_domain text, p_name text, p_id uuid DEFAULT NULL::uuid, p_code text DEFAULT NULL::text, p_name_i18n jsonb DEFAULT NULL::jsonb, p_position integer DEFAULT NULL::integer)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_upsert_ref_code`
- **object types served:** —
- _CRÉE (p_id NULL) ou ÉDITE (p_id fourni) une valeur ref_code d'un domaine éditable._

### `api.rpc_upsert_ref_row(p_catalog_key text, p_key jsonb, p_values jsonb)` _(DEFINER, dyn-SQL)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_upsert_ref_row`
- **object types served:** —

### `api.rpc_write_org_description(p_object_id text, p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/rpc_write_org_description`
- **object types served:** **all object types**
- _Écrit/supprime la SURCOUCHE de description propre à l'ORG active de l'utilisateur._

### `api.run_staging_dedup(p_batch_id text, p_distance_meters integer DEFAULT 50, p_name_similarity real DEFAULT 0.45)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/run_staging_dedup`
- **object types served:** —

### `api.save_actor_channel(p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_actor_channel`
- **object types served:** —
- _Upsert canal de contact. INSERT : actor_id + kind_code + value requis ; UPDATE partiel_

### `api.save_actor_document(p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_actor_document`
- **object types served:** **all object types**

### `api.save_crm_actor(p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_crm_actor`
- **object types served:** **all object types**
- _INSERT now accepts a missing object_id. default_role_id preserves the intended_

### `api.save_crm_interaction(p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_crm_interaction`
- **object types served:** **all object types**
- _Upsert interaction (id présent = UPDATE partiel ; topic/sentiment par code, clé présente_

### `api.save_crm_task(p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_crm_task`
- **object types served:** **all object types**
- _6. api.save_crm_task — contrat `assignee_ids`_

### `api.save_object_commercial(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_commercial`
- **object types served:** **all object types**

### `api.save_object_gallery(p_object_id text, p_payload jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_gallery`
- **object types served:** **all object types**

### `api.save_object_itinerary_nested(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_itinerary_nested`
- **object types served:** **all object types**

### `api.save_object_openings(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_openings`
- **object types served:** **all object types**
- _4) Write path: resolve period_type_code -> id and persist it (mirrors schedule_type)._

### `api.save_object_places(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_places`
- **object types served:** **all object types**

### `api.save_object_relations(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_relations`
- **object types served:** **all object types**
- _⚠ BODY SYNC: this function body must stay byte-identical to the copy in migration_actor_links_editor.sql (8r re-applies it after this file on fresh installs). Edit BOTH or fresh ≠ live._

### `api.save_object_rooms(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_rooms`
- **object types served:** **all object types**

### `api.save_object_workspace_sustainability(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_workspace_sustainability`
- **object types served:** **all object types**

### `api.save_object_workspace_tags(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/save_object_workspace_tags`
- **object types served:** —

### `api.search_actors(p_query text)` _(DEFINER)_
- **returns:** `TABLE(id uuid, display_name text, first_name text, last_name text, gender text, email text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/search_actors`
- **object types served:** **all object types**

### `api.search_events_by_restaurant_cuisine(p_cuisine_types text[], p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/search_events_by_restaurant_cuisine`
- **object types served:** **all object types**

### `api.search_objects_by_label(p_label_value_id uuid, p_include_partial boolean DEFAULT true, p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/search_objects_by_label`
- **object types served:** **all object types**
- _Search objects by label with partial action matches_

### `api.search_objects_by_name(p_term text, p_limit integer DEFAULT 8)` _(DEFINER)_
- **returns:** `TABLE(id text, name text, object_type public.object_type, status public.object_status, city text, image_url text)`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/search_objects_by_name`
- **object types served:** **all object types**
- _Concordances de noms partielles pour les clients historiques et la navigation globale. Délègue à la surcharge à trois paramètres sans filtre de statut, dans le périmètre autorisé du lecteur._

### `api.search_objects_with_deep_data(p_search_term text, p_object_types text[] DEFAULT NULL::text[], p_languages text[] DEFAULT ARRAY['fr'::text], p_include_media text DEFAULT 'none'::text, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/search_objects_with_deep_data`
- **object types served:** **all object types**
- _Enhanced API function: Search objects with deep data_

### `api.search_restaurants_by_cuisine(p_cuisine_types text[], p_lang_prefs text[] DEFAULT ARRAY['fr'::text], p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/search_restaurants_by_cuisine`
- **object types served:** **all object types**

### `api.seed_beta_partner_selections(p_org_object_id text)`
- **returns:** `integer`
- **EXECUTE grants:** `postgres`, `service_role`.
- **Effective EXECUTE:** {"anon": false, "authenticated": false, "service_role": true}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/seed_beta_partner_selections`
- **object types served:** **all object types**

### `api.send_portal_message(p_object_id text, p_subject text, p_body text, p_attachments jsonb DEFAULT '[]'::jsonb, p_reply_to text DEFAULT NULL::text, p_client_id uuid DEFAULT NULL::uuid)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/send_portal_message`
- **object types served:** **all object types**

### `api.set_active_ai_provider(p_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/set_active_ai_provider`
- **object types served:** —

### `api.set_itinerary_track(p_object_id text, p_payload jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/set_itinerary_track`
- **object types served:** `ITI`
- _§111 Section 06 ITI editor — ingest the imported GPX/KML trace (client-parsed_

### `api.set_list_featured(p_list_id uuid, p_featured boolean)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/set_list_featured`
- **object types served:** **all object types**
- _Admin DE CETTE ORG : met directement SA PROPRE liste à la une (AUCUNE_

### `api.set_list_items(p_list_id uuid, p_items jsonb)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/set_list_items`
- **object types served:** **all object types**
- _11. Items statiques — verrou, reconcile non-destructif, cible normalisée UNIQUE_

### `api.set_partner_selection_state(p_selection_id text, p_expected_revision integer, p_state text)` _(DEFINER)_
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `authenticated`.
- **Effective EXECUTE:** {"anon": false, "authenticated": true, "service_role": false}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/set_partner_selection_state`
- **object types served:** **all object types**

### `api.set_provider_only_preference(p_enabled boolean)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/set_provider_only_preference`
- **object types served:** —
- _Fusion atomique d'UNE clé ; ne remplace jamais les autres préférences._

### `api.set_publication_workflow_timestamps()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.set_tag_color(p_anchor_object_id text, p_tag_id uuid, p_color text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/set_tag_color`
- **object types served:** —
- _§09: set a tag's GLOBAL color (ref_tag.color, HEX #rrggbb), gated per-object. Color is global per tag (D3). SECURITY DEFINER._

### `api.share_list(p_list_id uuid, p_enable boolean DEFAULT true, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/share_list`
- **object types served:** **all object types**
- _13. Partage (réglages) — verrou AVANT décision (§5 revue architecte)_

### `api.start_portal_photo_analysis(p_request_id uuid, p_claim_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/start_portal_photo_analysis`
- **object types served:** **all object types**

### `api.strip_markdown(md text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/strip_markdown`
- **object types served:** —
- _Plain-text derivation for Markdown-canonical description columns (manifest 14w)._

### `api.strip_markdown_i18n(p_i18n jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/strip_markdown_i18n`
- **object types served:** —
- _{lang: markdown} -> {lang: plain text}. Empty/whitespace values dropped, keys lowercased,_

### `api.submit_actor_fiche(p_object_id text, p_changes jsonb, p_note text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/submit_actor_fiche`
- **object types served:** **all object types**
- _18a — « Soumettre pour vérification » du portail : soumission + N pending_change + tâche multi-assignée + notifications, en UNE transaction. Whitelist writers = DEUX entrées (save_object_commercial, save_object_openings), les SEULES que le portail émet — sous-ensemble STRICT d'approve_pending_change (§120), jamais un sur-ensemble sous peine de fiche bloquée à vie. Les cinq autres writers ont été retirés le 2026-09-04 : le plancher dur se contrôle sur metadata.section, le ré-dispatch se décide sur metadata.rpc, et rien ne couplait les deux clés._

### `api.submit_pending_change(p_object_id text, p_target_table text, p_target_pk text, p_action text, p_payload jsonb, p_metadata jsonb DEFAULT NULL::jsonb)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/submit_pending_change`
- **object types served:** **all object types**
- _Dépose une suggestion dans la file de modération (équipes internes). 18a : FERMÉE aux personas du portail acteur — elles ont leur propre porte, api.submit_actor_fiche, seule à appliquer le plancher de modules, la matrice de masquage, la whitelist de writers, le plafond de 40 changements et le verrou « une seule vérification ouverte »._

### `api.suppress_sandbox_notification_emails(p_notification_ids uuid[])` _(DEFINER)_
- **returns:** `uuid[]`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/suppress_sandbox_notification_emails`
- **object types served:** —
- _Service-only final check before SMTP: terminates discovery/test notification email, retaining in-app events and durable provenance._

### `api.sync_app_user_profile_from_auth_user(p_user_id uuid, p_email text, p_raw_user_meta_data jsonb DEFAULT '{}'::jsonb, p_raw_app_meta_data jsonb DEFAULT '{}'::jsonb)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/sync_app_user_profile_from_auth_user`
- **object types served:** —

### `api.sync_classification_from_audit_session()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.sync_object_is_test(p_object_id text)`
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/sync_object_is_test`
- **object types served:** **all object types**

### `api.tg_object_list_touch()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Tenue à jour de updated_at_

### `api.thesaurus_admin(p_action text, p_payload jsonb DEFAULT '{}'::jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_admin`
- **object types served:** —
- _Thesaurus editorial actions, gated platform superuser, optimistic revisions and atomic publisher-role release._

### `api.thesaurus_expand_taxonomy_codes(p_codes text[])` _(DEFINER)_
- **returns:** `text[]`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_expand_taxonomy_codes`
- **object types served:** —

### `api.thesaurus_generation()` _(DEFINER)_
- **returns:** `bigint`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_generation`
- **object types served:** —
- _These helpers deliberately expose only the generation, never private editorial data._

### `api.thesaurus_object_release()`
- **returns:** `bigint`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_object_release`
- **object types served:** —

### `api.thesaurus_public(p_action text, p_release_id bigint DEFAULT NULL::bigint, p_params jsonb DEFAULT '{}'::jsonb)`
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_public`
- **object types served:** —
- _Partner-only immutable thesaurus release reader. No direct editorial table access._

### `api.thesaurus_reference_snapshot(p_domains text[] DEFAULT NULL::text[])` _(dyn-SQL)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_reference_snapshot`
- **object types served:** —
- _Reference values and vocabulary generation from one statement snapshot; fixed reference allowlist, invoker RLS._

### `api.thesaurus_reference_statuses()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_reference_statuses`
- **object types served:** —
- _Public-reference status only: no editorial documents or native-to-concept IDs._

### `api.thesaurus_taxonomy_matches(p_cached text[], p_selected text[], p_filters jsonb)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/thesaurus_taxonomy_matches`
- **object types served:** —

### `api.to_base36(n bigint)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/to_base36`
- **object types served:** —
- _to_base36_

### `api.trail_create_manual(p_name text, p_visibility text DEFAULT 'private'::text, p_description_md text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_create_manual`
- **object types served:** —

### `api.trail_force_status(p_trail_id uuid, p_forced_status_code text, p_reason text, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_force_status`
- **object types served:** —

### `api.trail_link_source_record(p_source_record_id uuid, p_trail_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_link_source_record`
- **object types served:** —

### `api.trail_revoke_override(p_override_id uuid, p_note text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_revoke_override`
- **object types served:** —

### `api.trail_set_visibility(p_trail_id uuid, p_visibility text)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_set_visibility`
- **object types served:** —

### `api.trail_sync_apply_service(p_sync_run_id uuid, p_features jsonb, p_options jsonb DEFAULT '{}'::jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_sync_apply_service`
- **object types served:** —

### `api.trail_sync_begin(p_source_code text, p_trigger text, p_dry_run boolean DEFAULT false, p_requested_by uuid DEFAULT NULL::uuid)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_sync_begin`
- **object types served:** —

### `api.trail_sync_finalize(p_sync_run_id uuid, p_status text, p_report jsonb DEFAULT NULL::jsonb, p_http_status integer DEFAULT NULL::integer, p_error text DEFAULT NULL::text, p_layer_last_edit_date timestamp with time zone DEFAULT NULL::timestamp with time zone)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_sync_finalize`
- **object types served:** —

### `api.trail_update_editorial(p_trail_id uuid, p_name text DEFAULT NULL::text, p_description_md text DEFAULT NULL::text, p_editorial_geom_geojson jsonb DEFAULT NULL::jsonb)` _(DEFINER)_
- **returns:** `void`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/trail_update_editorial`
- **object types served:** —

### `api.trg_object_deletion_log_is_test()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _Le tombstone herite du realm de la fiche AU MOMENT de sa suppression._

### `api.trg_object_org_link_is_test()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.trg_org_config_is_test()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _A config insert, flag change, key move or deletion re-derives every affected_

### `api.trg_refresh_caches_from_menu_item_link()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** `RES`
- _For menu-item child link tables (dietary_tag / allergen / cuisine_type): resolve object_id via menu_item → menu._

### `api.trg_refresh_caches_from_object_menu_item()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** `RES`
- _§109 search_document sources not covered by the generic (object_id-direct) trigger above._

### `api.trg_refresh_caches_from_tag_link()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _tag_link is polymorphic; object_id is target_pk when target_table = 'object'._

### `api.trg_refresh_object_filter_caches_from_child()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.trg_refresh_ref_code_taxonomy_closure()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.unlink_crm_actor_document(p_actor_id uuid, p_document_id uuid)` _(DEFINER)_
- **returns:** `text`
- **access:** Exécution directe réservée au rôle `authenticated`, avec contrôle des droits CRM courants. La référence documentaire et le fichier restent conservés.
- **object types served:** **all object types**

### `api.unlink_crm_task_document(p_task_id uuid, p_document_id uuid)` _(DEFINER)_
- **returns:** `text`
- **access:** Exécution directe réservée au rôle `authenticated`, avec contrôle des droits CRM courants. La référence documentaire et le fichier restent conservés.
- **object types served:** **all object types**

### `api.update_legal_record(p_legal_id uuid, p_value jsonb DEFAULT NULL::jsonb, p_document_id uuid DEFAULT NULL::uuid, p_valid_from date DEFAULT NULL::date, p_valid_to date DEFAULT NULL::date, p_validity_mode public.legal_validity_mode DEFAULT NULL::public.legal_validity_mode, p_status text DEFAULT NULL::text, p_document_requested_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_document_delivered_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_note text DEFAULT NULL::text)`
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/update_legal_record`
- **object types served:** **all object types**
- _Function to update a legal record_

### `api.update_list(p_list_id uuid, p_patch jsonb)` _(DEFINER)_
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/update_list`
- **object types served:** **all object types**
- _10. Mise à jour des métadonnées — verrou + bump SEULEMENT sur diff réel_

### `api.update_partner_selection(p_selection_id text, p_expected_revision integer, p_name text, p_buckets jsonb, p_explorer_state jsonb DEFAULT NULL::jsonb, p_commune_insee text[] DEFAULT NULL::text[])` _(DEFINER)_
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `authenticated`.
- **Effective EXECUTE:** {"anon": false, "authenticated": true, "service_role": false}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** PostgREST RPC — `POST /rest/v1/rpc/update_partner_selection`
- **object types served:** **all object types**

### `api.update_portal_photo_proposal_texts(p_object_id text, p_document_id uuid, p_expected jsonb, p_title text, p_description text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/update_portal_photo_proposal_texts`
- **object types served:** —

### `api.update_portal_photo_texts(p_object_id text, p_media_id uuid, p_expected jsonb, p_title text, p_description text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/update_portal_photo_texts`
- **object types served:** —

### `api.upsert_ai_provider(p_id uuid, p_label text, p_api_kind text, p_base_url text, p_model text, p_max_output_tokens integer, p_is_active boolean, p_extra jsonb DEFAULT '{}'::jsonb, p_api_key text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/upsert_ai_provider`
- **object types served:** —

### `api.upsert_app_branding(p_brand_name text DEFAULT NULL::text, p_logo_storage_path text DEFAULT NULL::text, p_logo_public_url text DEFAULT NULL::text, p_logo_mime_type text DEFAULT NULL::text, p_primary_color text DEFAULT NULL::text, p_accent_color text DEFAULT NULL::text, p_text_color text DEFAULT NULL::text, p_background_color text DEFAULT NULL::text, p_surface_color text DEFAULT NULL::text, p_marker_styles jsonb DEFAULT NULL::jsonb, p_extra jsonb DEFAULT NULL::jsonb, p_clear_logo boolean DEFAULT false)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/upsert_app_branding`
- **object types served:** —
- _Creates or updates the global branding/theme settings used by the UI. Restricted to platform admins._

### `api.upsert_org_branding(p_org_object_id text, p_brand_name text DEFAULT NULL::text, p_logo_storage_path text DEFAULT NULL::text, p_logo_public_url text DEFAULT NULL::text, p_logo_mime_type text DEFAULT NULL::text, p_primary_color text DEFAULT NULL::text, p_accent_color text DEFAULT NULL::text, p_text_color text DEFAULT NULL::text, p_background_color text DEFAULT NULL::text, p_surface_color text DEFAULT NULL::text, p_reset boolean DEFAULT false)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/upsert_org_branding`
- **object types served:** **all object types**
- _5) Écriture : contrat FULL-STATE PUT — chaque appel remplace la ligne entière (NULL = hérite)._

### `api.upsert_org_smtp(p_org_object_id text, p_host text, p_port integer, p_secure boolean, p_from_email text, p_from_name text DEFAULT NULL::text, p_username text DEFAULT NULL::text, p_password text DEFAULT NULL::text, p_is_enabled boolean DEFAULT false, p_clear_password boolean DEFAULT false)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/upsert_org_smtp`
- **object types served:** **all object types**

### `api.upsert_smtp_config(p_enabled boolean, p_host text, p_port integer, p_secure boolean, p_from_email text, p_from_name text, p_auth_mode text, p_username text DEFAULT NULL::text, p_password text DEFAULT NULL::text)` _(DEFINER)_
- **returns:** `void`
- **access:** Exécution directe réservée au rôle `authenticated`.
- **object types served:** —

### `api.upsert_smtp_config(p_enabled boolean, p_host text, p_port integer, p_secure boolean, p_from_email text, p_from_name text, p_auth_mode text, p_username text, p_password text, p_manual_max_per_minute integer, p_manual_max_per_24h integer)` _(DEFINER)_
- **returns:** `void`
- **access:** Exécution directe réservée au rôle `authenticated`.
- **object types served:** —
- _All eleven args are required: no ambiguous overlap with the unchanged legacy overload._

### `api.user_actor_ids()`
- **returns:** `SETOF uuid`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_actor_ids`
- **object types served:** —
- _Compatibility identity helper: current actor profile binding only; email never grants scope._

### `api.user_can_assign_crm(p_user uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_assign_crm`
- **object types served:** **all object types**
- _Assignabilité d'une tâche (demande PO 2026-06-12) : p_user est assignable ssi il partage_

### `api.user_can_attach_object_document(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_attach_object_document`
- **object types served:** **all object types**

### `api.user_can_create_object()` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_create_object`
- **object types served:** —
- _Phase 5 — api.user_can_create_object()_

### `api.user_can_manage_list_feature_action(p_list_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_manage_list_feature_action`
- **object types served:** **all object types**
- _Capacité PRÉCISE affichée en carte : l'admin (ou superuser) peut-il faire_

### `api.user_can_manage_object_legal(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_manage_object_legal`
- **object types served:** **all object types**
- _Preserve the existing dedicated legal permission/publisher contract. Pin its_

### `api.user_can_manage_org_branding(p_org_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_manage_org_branding`
- **object types served:** **all object types**
- _3) Gouvernance : superuser plateforme OU admin (rang >= 30) actif de CETTE ORG._

### `api.user_can_manage_org_smtp(p_org_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_manage_org_smtp`
- **object types served:** **all object types**
- _Qui règle le relais SMTP d'une ORG : superadmin plateforme, ou admin ACTIF de rang >= 30 de_

### `api.user_can_moderate_object(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_moderate_object`
- **object types served:** —
- _P2.1 §120 — TRUE si l'appelant peut modérer les suggestions de cet objet (superuser OU validate_changes + membre ORG publisher)._

### `api.user_can_publish_object(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_publish_object`
- **object types served:** **all object types**
- _E2. api.user_can_publish_object(p_object_id text)_

### `api.user_can_read_crm(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_read_crm`
- **object types served:** —

### `api.user_can_read_crm_actor(p_actor_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_read_crm_actor`
- **object types served:** —

### `api.user_can_read_list(p_list_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_read_list`
- **object types served:** **all object types**
- _Lecture : propriétaire actif, membre actif pour une liste à la une, admin de_

### `api.user_can_use_list(p_list_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_use_list`
- **object types served:** **all object types**
- _Utilisation (dupliquer, obtenir/générer le lien de partage) : propriétaire_

### `api.user_can_write_canonical(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_write_canonical`
- **object types served:** **all object types**
- _E3. api.user_can_write_canonical(p_object_id text)_

### `api.user_can_write_crm(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_write_crm`
- **object types served:** —
- _1. Écriture CRM sur un ÉTABLISSEMENT._

### `api.user_can_write_crm_actor(p_actor_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_write_crm_actor`
- **object types served:** —
- _2. Écriture CRM sur un ACTEUR._

### `api.user_can_write_crm_task(p_task_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_write_crm_task`
- **object types served:** **all object types**
- _true si l'appelant peut écrire la tâche (même prédicat que save_crm_task : user_can_write_crm sur son object). Gate des routes /api/task-document (17i)._

### `api.user_can_write_enrichment(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_write_enrichment`
- **object types served:** **all object types**
- _E4. api.user_can_write_enrichment(p_object_id text)_

### `api.user_can_write_list(p_list_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_write_list`
- **object types served:** **all object types**
- _Écriture d'une liste : son créateur, ou un admin d'ORG (rang >= 30) si le créateur n'est plus membre actif (reprise d'orpheline), ou le superuser plateforme. Le bras « n'importe quel rôle admin » a été retiré le 2026-08-31 (17k)._

### `api.user_can_write_object_canonical(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_can_write_object_canonical`
- **object types served:** —
- _user_can_write_object_canonical: defined in migration_permission_write_paths.sql (SP-1), \ir'd_

### `api.user_has_permission(p_permission_code text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_has_permission`
- **object types served:** **all object types**
- _Droits effectifs : exception individuelle OU rôle métier de l'ORG (§227). Le chemin org_permission a été retiré le 2026-08-31 — il accordait sans regarder le rôle._

### `api.user_is_list_org_admin(p_list_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/user_is_list_org_admin`
- **object types served:** **all object types**
- _« Est admin de l'ORG de cette liste » (rang >= 30 DANS CETTE ORG, ou_

### `api.validate_audit_result_points()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.validate_object_business_timezone()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.validate_object_hotel_positioning()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.validate_object_taxonomy_assignment()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `api.validate_promotion_code(p_code text, p_object_id text DEFAULT NULL::text)`
- **returns:** `json`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/validate_promotion_code`
- **object types served:** **all object types**
- _Validate promotion code for an object_

### `api.validate_ref_code_taxonomy_hierarchy()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.watchdog_mark_stale_batches(p_stale_minutes integer DEFAULT 30, p_limit integer DEFAULT 200)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/watchdog_mark_stale_batches`
- **object types served:** —

### `api.withdraw_portal_photo(p_object_id text, p_media_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/withdraw_portal_photo`
- **object types served:** **all object types**

## schema `audit`

### `audit.attach_missing_triggers()` _(DEFINER, dyn-SQL)_
- **returns:** `void`
- **access:** audit schema — SQL-callable; reached via api/internal wrappers, not PostgREST
- **object types served:** —
- _Attach audit triggers (invoked at end of script to include late-created tables)._

### `audit.create_monthly_partition(partition_date timestamp with time zone)` _(dyn-SQL)_
- **returns:** `text`
- **access:** audit schema — SQL-callable; reached via api/internal wrappers, not PostgREST
- **object types served:** —
- _16e (§146): born-gated + self-repairing — partitions do NOT inherit RLS/policies from the_

### `audit.drop_old_partitions(months_to_keep integer DEFAULT 12)` _(dyn-SQL)_
- **returns:** `text`
- **access:** audit schema — SQL-callable; reached via api/internal wrappers, not PostgREST
- **object types served:** —

### `audit.ensure_future_partitions(months_ahead integer DEFAULT 3)`
- **returns:** `text`
- **access:** audit schema — SQL-callable; reached via api/internal wrappers, not PostgREST
- **object types served:** —

### `audit.get_month_partition_name(partition_date timestamp with time zone)`
- **returns:** `text`
- **access:** audit schema — SQL-callable; reached via api/internal wrappers, not PostgREST
- **object types served:** —

### `audit.log_row_changes()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `audit.maintain_partitions()`
- **returns:** `text`
- **access:** audit schema — SQL-callable; reached via api/internal wrappers, not PostgREST
- **object types served:** —
- _16e (§146): the daily cron entrypoint maintains BOTH partitioned parents — audit.audit_log AND_

### `audit.redact_subject(p_table text, p_match_key text, p_match_val text, p_pii_cols text[])` _(DEFINER)_
- **returns:** `integer`
- **access:** audit schema — SQL-callable; reached via api/internal wrappers, not PostgREST
- **object types served:** —
- _2. audit.redact_subject : correspondance after_data (19a)_

## schema `internal`

### `internal.actor_in_current_realm(p_actor_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.admit_manual_list_email(p_user_id uuid, p_operation_id uuid)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** Exécution directe réservée au rôle `service_role`.
- **object types served:** —

### `internal.avatar_subject_lock(p_user_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** —
- _One shared formula, taken before active-state reads. RC is required because an_

### `internal.backfill_list_feature_notifications()` _(DEFINER)_
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Historical pending proposals become visible immediately after deployment._

### `internal.bertel_realtime_channel_allowed(p_topic text, p_extension text, p_write boolean)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.build_list_detail_json(p_list_id uuid)` _(DEFINER)_
- **returns:** `json`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _7. Assemblage du détail (interne — jamais exposé à PostgREST)_

### `internal.capture_dashboard_realm_snapshots(p_date date, p_is_test boolean)`
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Explicit realm argument for the scheduled writer: no JWT impersonation, no_

### `internal.compute_open_status(p_at timestamp with time zone)`
- **returns:** `TABLE(object_id text, is_open boolean)`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.crm_backfill_assignees_from_owner()`
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Reprise des assignations depuis crm_task.owner (16w) : une ligne par owner non nul, SANS provenance (assigned_by et assigned_at à NULL — voir §A). Idempotente. Nommée pour que tests/test_crm_task_multi_assignee.sql éprouve LA règle et non une copie._

### `internal.crm_document_upload_actor(p_parent_kind text, p_parent_id uuid)`
- **returns:** `uuid`
- **access:** Helper interne SECURITY INVOKER, exécution directe réservée au propriétaire PostgreSQL.
- **object types served:** **all object types**
- _Reuse the current CRM predicates and the trusted sandbox exclusion of CRM unlink._

### `internal.crm_row_in_current_realm(p_object_id text, p_actor_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.cuisine_filter_codes(p_filters jsonb)`
- **returns:** `text[]`
- **EXECUTE grants:** `postgres`, `service_role`.
- **Effective EXECUTE:** {"anon": false, "authenticated": false, "service_role": true}.
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.dashboard_crm_interactions()`
- **returns:** `SETOF public.crm_interaction`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.dashboard_object_ids()`
- **returns:** `TABLE(object_id text)`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.gallery_arm_photo_reservation(p_object_id text, p_document_id uuid, p_replace_media_id uuid)`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.gallery_assert_photo_capacity(p_object_id text, p_previous_usage integer, p_previous_published integer)`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.gallery_bind_photo_proposal()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `internal.gallery_capture_photo_proposal_usage()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `internal.gallery_photo_reservations(p_object_id text)`
- **returns:** `TABLE(document_id uuid, replace_media_id uuid)`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.gallery_photo_usage(p_object_id text)`
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.gallery_published_photo_count(p_object_id text)`
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.gdpr_assert_no_avatar_upload(p_user_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** —

### `internal.gdpr_cleanup_lock_target(p_target_key text)`
- **returns:** `void`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** —
- _Claims et ACK d'une même cible se sérialisent ici, toujours avant les verrous de lignes._

### `internal.gdpr_document_is_referenced(p_document_id uuid)`
- **returns:** `boolean`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** **all object types**
- _Vrai si un document reste utilisé hors du sujet effacé. Réservé à api.rpc_gdpr_erase_subject._

### `internal.gdpr_enqueue_avatar_inventory(p_operation_id uuid, p_user_id uuid)` _(DEFINER)_
- **returns:** `integer`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** —

### `internal.gdpr_start_actor_identity()` _(DEFINER)_
- **returns:** `text`
- **access:** Exécution directe réservée au propriétaire PostgreSQL ; aucun droit EXECUTE pour les rôles API dans la capture 212.
- **object types served:** —

### `internal.get_active_object_documents_unfiltered_20260908(p_object_id text)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Returns active private Bertel attachment documents for one object. Authorization is object-scoped through user_can_write_object_canonical; unauthorized callers receive {authorized:false,documents:[]}._

### `internal.grant_test_org_permissions()`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Donne aux membres NOMMES du bac a sable les droits d'un EDITEUR au sens de §227 : jeu complet (12) sur le role `editor`, + ce role aux membres qui n'en ont aucun. Le role `contributor` reste a 7 — le compte decouverte partage de codex/public-sandbox-entry le porte, et son test exige qu'il n'ait PAS write_crm_notes. N'ECRASE JAMAIS un role existant — le visiteur decouverte DOIT rester `contributor`, sans quoi api.get_sandbox_discovery_user() leve UNSAFE_SANDBOX_IDENTITY et l'Espace de test devient indisponible. Desactive au passage toute ligne org_permission (table RETIREE par §227, dont la migration refuse de s'appliquer s'il en reste une active)._

### `internal.guard_actor_object_realm()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _A caller allowed to edit a production object must not attach a sandbox actor by UUID._

### `internal.guard_notification_external_email()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `internal.list_grid_summary(p_list_id uuid)` _(DEFINER)_
- **returns:** `TABLE(item_count integer, type_breakdown jsonb, cover_image text)`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _6. Résumé de grille (compte/répartition/couverture) — résolu UNE FOIS_

### `internal.list_sender_authorized(p_list_id uuid, p_user_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Vérifie que p_sender_id (fourni par la route serveur, PAS déduit d'un JWT —_

### `internal.lock_object_realm_sources(p_org_ids text[])`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Source transitions serialize by organization before touching derived object_

### `internal.lock_profile_insert_for_membership()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _A missing profile has no row for the membership writer to lock. Use its_

### `internal.measure_list_email(p_user_id uuid, p_org_object_id text, p_event text)`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.notification_has_sandbox_context(p_recipient_id uuid, p_created_by uuid, p_task_id uuid, p_payload jsonb)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.notify_list_feature_reviewers(p_list_id uuid)` _(DEFINER)_
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Deliver to the same population allowed to review a list: active rank-30+_

### `internal.object_document_matches_object(p_document_id uuid, p_object_id text)`
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.object_in_current_realm(p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.org_admin_rank(p_user_id uuid, p_org_object_id text)` _(DEFINER)_
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Rang admin de p_user_id DANS CETTE ORG PRÉCISE (jamais agrégé toutes ORG_

### `internal.org_is_admin(p_user_id uuid, p_org_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _p_user_id est-il admin (rang >= 30) DE CETTE ORG PRÉCISE ? Implique déjà_

### `internal.org_membership_active(p_user_id uuid, p_org_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Le créateur (ou tout p_user_id) est-il ACTIVEMENT membre de cette ORG ?_

### `internal.partner_selection_can_manage(p_org_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **EXECUTE grants:** `postgres`.
- **Effective EXECUTE:** {"anon": false, "authenticated": false, "service_role": false}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.partner_selection_document(p_row internal.partner_selection)`
- **returns:** `jsonb`
- **EXECUTE grants:** `postgres`, `service_role`.
- **Effective EXECUTE:** {"anon": false, "authenticated": false, "service_role": true}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.partner_selection_memberships(p_object_ids text[])`
- **returns:** `jsonb`
- **Effective EXECUTE:** service_role only; anon and authenticated denied. STABLE SECURITY INVOKER.
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Private active-selection membership for at most 200 page objects. Shared filter engine per relevant branch, canonical global search gate, published real objects only; errors fail closed._

### `internal.partner_selection_validate(p_org_object_id text, p_name text, p_buckets jsonb, p_explorer_state jsonb, p_commune_insee text[])` _(DEFINER)_
- **returns:** `void`
- **EXECUTE grants:** `postgres`, `service_role`.
- **Effective EXECUTE:** {"anon": false, "authenticated": false, "service_role": true}.
- **Result scope:** organization-owned selection configuration; not an object resource serializer.
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.pending_change_notification_is_open(p_object_id text, p_submitter_id uuid)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.photo_analysis_assert_owner(p_object_id text, p_document_id uuid)` _(DEFINER)_
- **returns:** `uuid`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.photo_analysis_envelope(p_id uuid)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.photo_analysis_json(p_id uuid)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.photo_analysis_local_day(p_at timestamp with time zone)`
- **returns:** `date`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.photo_analysis_reset_at(p_day date)`
- **returns:** `timestamp with time zone`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.photo_assessment_valid(p_value jsonb)`
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.portal_photo_actor_writes_enabled()`
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.portal_photo_appeal_document(p_interaction_id uuid)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.portal_photo_assert_actor(p_object_id text)` _(DEFINER)_
- **returns:** `uuid`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.portal_photo_assert_writes_open()`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.portal_photo_order_snapshot(p_object_id text)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.portal_photo_text_snapshot(p_title text, p_description text, p_title_i18n jsonb, p_description_i18n jsonb, p_revision text)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.portal_photo_workspace_json(p_object_id text, p_actor_id uuid)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.portal_photos_json(p_object_id text)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.portal_submission_module(p_target_table text, p_rpc text, p_payload jsonb)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _The browser sends an editor module as data. Only the module bound to the_

### `internal.provider_crm_interactions()`
- **returns:** `SETOF public.crm_interaction`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.provider_object_ids()`
- **returns:** `TABLE(object_id text)`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Helpers privés : accessibles uniquement depuis les RPC autorisées ci-dessous._

### `internal.purge_expired_lists()` _(DEFINER)_
- **returns:** `integer`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Purge annuelle des listes NON mises à la une, inactives depuis 1 an (last_activity_at). Cascade object_list_item (FK ON DELETE CASCADE) : les items disparaissent, jamais les fiches touristiques/media. Inaccessible à tout client (REVOKE ALL FROM PUBLIC, aucun GRANT posé) ; exécutée par le cron quotidien purge-expired-lists (voir docs/listes-cycle-vie.md)._

### `internal.recompute_trail_status(p_trail_id uuid)`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.ref_catalog_access(p_catalog_key text)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Accès EFFECTIF : DÉRIVÉ d'abord, registre ensuite. Les dérivés ne peuvent pas être_

### `internal.ref_catalog_cast_expr(p_columns jsonb, p_name text, p_src text)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Valeur castée au type découvert, réutilisée par l'INSERT, le SET et le WHERE._

### `internal.ref_catalog_label_column(p_catalog_key text)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Cascade de libellé. Une déclaration par table serait la RÈGLE et non l'exception_

### `internal.ref_catalog_readonly_reason(p_catalog_key text)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.ref_catalog_row_count(p_table text)` _(dyn-SQL)_
- **returns:** `bigint`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.resolve_fiche_submission(p_submission_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _18a §8 — statut agrégé d'une soumission dont plus aucune ligne n'est pending : approved (tout applied/approved), rejected (tout rejected), partial (mélange) ; ferme la tâche et notifie l'acteur (payload SANS nom, RGPD). Appelée par le trigger trg_fiche_submission_resolve, jamais directement._

### `internal.resolve_list_object_ids(p_buckets jsonb, p_published_only boolean DEFAULT true, p_limit integer DEFAULT 200)` _(DEFINER)_
- **returns:** `SETOF text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Moteur de résolution des listes dynamiques (plafond 2001). NON exposé : joignable uniquement depuis un SECURITY DEFINER qui a déjà appliqué sa propre garde. Le contrat public api.resolve_list_object_ids reste plafonné à 200. §211_

### `internal.seed_test_corpus(p_per_type integer DEFAULT 15)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Chaque fiche est rattachee a l'ORG de test comme ORG PRIMAIRE : c'est CE lien_

### `internal.seed_test_crm()`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _CRM du corpus de test : interactions variees (types, sens, 6 statuts, sujets/sous-sujets coherents, sentiments, 8 mois d'historique), taches (4 statuts, 4 priorites, moitie en retard, multi-assignees) et prospects (acteurs rattaches a l'ORG, e-mails en .test). Cloisonne PAR CONSTRUCTION : current_user_crm_object_ids part de l'ORG._

### `internal.seed_test_facets(p_id text, p_type text, p_i integer, p_src text DEFAULT NULL::text)`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Profondeur PAR TYPE du corpus de test : object_iti (+etapes, pratiques, profil, trace), object_fma (+occurrences), object_act, types de chambre, salles de reunion, carte. Suit ref_facet_applicability a la lettre — 7 types n'ont aucune facette. Idempotent (purge avant reecriture)._

### `internal.seed_test_media(p_id text, p_type text, p_i integer)`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Medias du corpus de test : 3-5 photos par fiche (une principale), etiquettes, et les liens de facette (etapes ITI, chambres, plats). Emprunte un vivier BORNE de 24 URLs publiques reelles — la chaine seulement, jamais un octet ; ne touche JAMAIS au stockage. Idempotent._

### `internal.stamp_actor_test_realm()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `internal.sync_pending_change_notifications(p_object_id text, p_submitter_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.test_actor_name(p_type text, p_i integer)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Noms d'acteurs FICTIFS. Jamais tires du corpus reel : c'est la ligne rouge de_

### `internal.test_corpus_id(p_type text, p_i integer)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Id conforme a chk_object_id_shape (3 lettres + 3 alphanum + 10 alphanum) :_

### `internal.test_corpus_name(p_type text, p_i integer)`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Un nom credible par type. Volontairement realiste : un corpus intitule_

### `internal.test_org_id()`
- **returns:** `text`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —
- _Id de l'ORG bac a sable. Source unique pour le seed, la remise a zero et les tests._

### `internal.tg_pending_change_notifications()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `internal.tg_remove_list_feature_notifications()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Deleting a list through its RPC, retention purge, or an administrative SQL_

### `internal.trail_expire_overrides()`
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.trail_recompute_status_self_trigger()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `internal.trail_recompute_status_trigger()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `internal.trail_sync_apply(p_sync_run_id uuid, p_features jsonb, p_options jsonb DEFAULT '{}'::jsonb)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.update_portal_photo_texts(p_object_id text, p_id uuid, p_private boolean, p_expected jsonb, p_title text, p_description text)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.upsert_org_membership(p_target_user_id uuid, p_org_object_id text, p_business_role_code text, p_invitation boolean)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.user_can_moderate_pending_object(p_user_id uuid, p_object_id text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _Recipient form of api.user_can_moderate_object. No JWT substitution: the_

### `internal.validate_portal_photo_additions(p_object_id text, p_payload jsonb, p_user_id uuid)` _(DEFINER)_
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**

### `internal.workspace_assert_can_write_object(p_object_id text)` _(DEFINER)_
- **returns:** `void`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** **all object types**
- _2) Workspace gate (was: is_object_owner only)._

### `internal.workspace_jsonb_array(p_value jsonb)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.workspace_jsonb_object(p_value jsonb)`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.workspace_result(p_success boolean DEFAULT true, p_changed_counts jsonb DEFAULT '{}'::jsonb, p_skipped_fields text[] DEFAULT ARRAY[]::text[], p_warnings text[] DEFAULT ARRAY[]::text[])`
- **returns:** `jsonb`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

### `internal.workspace_uuid(p_value text)`
- **returns:** `uuid`
- **access:** internal — SQL-callable by other functions/triggers; **not** PostgREST-exposed
- **object types served:** —

## schema `public`

### `public.create_object_version_monthly_partition(partition_date timestamp with time zone)` _(dyn-SQL)_
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/create_object_version_monthly_partition` (public schema, if exposed) / SQL-callable
- **object types served:** —
- _1) object_version partition creator — born-gated + self-repairing_

### `public.enforce_classification_single_selection()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.enforce_single_main_media()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.ensure_object_version_partitions(months_ahead integer DEFAULT 3)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/ensure_object_version_partitions` (public schema, if exposed) / SQL-callable
- **object types served:** —
- _16e (§146): monthly horizon for object_version — called by audit.maintain_partitions() (daily_

### `public.fiche_submission_after_review()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _18a §8 — trigger de résolution sur pending_change. SECURITY DEFINER : la résolution doit tourner quel que soit le chemin qui a tranché la ligne (unitaire, groupé, correctif service_role)._

### `public.immutable_unaccent(text)`
- **returns:** `text`
- **access:** PostgREST RPC — `POST /rest/v1/rpc/immutable_unaccent` (public schema, if exposed) / SQL-callable
- **object types served:** —
- _immutable_unaccent_

### `public.increment_object_version()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.pending_change_after_delete()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.pending_change_after_insert()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.pending_change_after_update()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.propagate_capacity_unit_change()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.ref_language_set_position()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.regenerate_iti_track_cache()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.save_object_version()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.seed_org_role_permission()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**
- _2bis. Semer AUSSI les ORG créées plus tard._

### `public.sync_object_capacity_unit()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.update_object_cached_main_image()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.update_object_cached_min_price()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.update_object_cached_rating_metrics()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `public.update_object_updated_at_business()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.update_updated_at_column()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.validate_i18n_translation_target()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.validate_media_dimensions()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `public.validate_org_object_type()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

## schema `storage_reservation_api`

### `storage_reservation_api.claim(receipt uuid, b jsonb, owner_secret text, attempt uuid)`
- **returns:** `jsonb`
- **access:** storage_reservation_api.claim
- **object types served:** —

### `storage_reservation_api.inspect(receipt uuid, b jsonb, owner_secret text)`
- **returns:** `jsonb`
- **access:** storage_reservation_api.inspect
- **object types served:** —

### `storage_reservation_api.reserve(b jsonb, owner_hash text)`
- **returns:** `jsonb`
- **access:** storage_reservation_api.reserve
- **object types served:** —

## schema `storage_reservation_private`

### `storage_reservation_private.deny_erasure()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `storage_reservation_private.guard_namespace()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `storage_reservation_private.guard_reservation()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `storage_reservation_private.require_admission(b jsonb, require_active boolean)`
- **returns:** `void`
- **access:** storage_reservation_private.require_admission
- **object types served:** —

### `storage_reservation_private.valid_binding(b jsonb)`
- **returns:** `boolean`
- **access:** storage_reservation_private.valid_binding
- **object types served:** —

## schema `thesaurus`

### `thesaurus.activate(p_revision_ids uuid[], p_bootstrap_domains text[], p_key text, p_expected bigint DEFAULT NULL::bigint, p_versions jsonb DEFAULT '{}'::jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** thesaurus.activate
- **object types served:** **all object types**

### `thesaurus.admin_dispatch(p_action text, p_payload jsonb DEFAULT '{}'::jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** thesaurus.admin_dispatch
- **object types served:** —

### `thesaurus.apply_prepared_objects(p_stage jsonb, p_live_ids text[])` _(DEFINER)_
- **returns:** `void`
- **access:** thesaurus.apply_prepared_objects
- **object types served:** **all object types**

### `thesaurus.apply_source(p_id uuid, p_doc jsonb)` _(dyn-SQL)_
- **returns:** `void`
- **access:** thesaurus.apply_source
- **object types served:** —

### `thesaurus.assert_current_authority()` _(DEFINER)_
- **returns:** `void`
- **access:** thesaurus.assert_current_authority
- **object types served:** —

### `thesaurus.assert_preparation_contract()`
- **returns:** `void`
- **access:** thesaurus.assert_preparation_contract
- **object types served:** —

### `thesaurus.concept_document(p_id uuid, p_include_source_fingerprint boolean)`
- **returns:** `jsonb`
- **access:** thesaurus.concept_document
- **object types served:** —
- _Editorial callers retain their semantic conflict fingerprint. Immutable public_

### `thesaurus.concept_document(p_id uuid)`
- **returns:** `jsonb`
- **access:** thesaurus.concept_document
- **object types served:** —
- _Editorial callers retain their semantic conflict fingerprint. Immutable public_

### `thesaurus.current_actor()` _(DEFINER)_
- **returns:** `uuid`
- **access:** thesaurus.current_actor
- **object types served:** —
- _Supabase owns auth; delegate the actor lookup without granting its schema to the publisher._

### `thesaurus.ensure_parent_dependencies()`
- **returns:** `void`
- **access:** thesaurus.ensure_parent_dependencies
- **object types served:** —

### `thesaurus.filter_public_catalog(p_domain text, p_catalog jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** thesaurus.filter_public_catalog
- **object types served:** —

### `thesaurus.guard_assignment()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.guard_classification_subvalues()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.guard_immutable()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.guard_ownership_transfer()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** **all object types**

### `thesaurus.guard_prepared_truncate()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.guard_source()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.is_ancestor(p_parent uuid, p_child uuid)`
- **returns:** `boolean`
- **access:** thesaurus.is_ancestor
- **object types served:** —

### `thesaurus.is_governed(p_domain text)` _(DEFINER)_
- **returns:** `boolean`
- **access:** thesaurus.is_governed
- **object types served:** —

### `thesaurus.legacy_list_catalog(p_domain text, p_lang text DEFAULT 'fr'::text)`
- **returns:** `jsonb`
- **access:** thesaurus.legacy_list_catalog
- **object types served:** —
- _Un référentiel public résolu i18n, forme {code,name,icon_url,parent_code,domain}. Audit API I1._

### `thesaurus.localized_document(p_doc jsonb, p_lang text)`
- **returns:** `jsonb`
- **access:** thesaurus.localized_document
- **object types served:** —

### `thesaurus.object_ids_for_row(p_table oid, p_row jsonb, p_visited oid[] DEFAULT '{}'::oid[], p_depth integer DEFAULT 0)` _(DEFINER, dyn-SQL)_
- **returns:** `text[]`
- **access:** thesaurus.object_ids_for_row
- **object types served:** **all object types**

### `thesaurus.owns_preparation_lock(p_key integer, p_exclusive boolean DEFAULT true)`
- **returns:** `boolean`
- **access:** thesaurus.owns_preparation_lock
- **object types served:** —

### `thesaurus.preparation_contract_registry()`
- **returns:** `jsonb`
- **access:** thesaurus.preparation_contract_registry
- **object types served:** —

### `thesaurus.preparation_owned_tables()`
- **returns:** `TABLE(table_oid oid)`
- **access:** thesaurus.preparation_owned_tables
- **object types served:** —

### `thesaurus.preparation_plain_key_columns(p_table oid)`
- **returns:** `text[]`
- **access:** thesaurus.preparation_plain_key_columns
- **object types served:** —

### `thesaurus.preparation_projection_dependencies()`
- **returns:** `TABLE(table_oid oid)`
- **access:** thesaurus.preparation_projection_dependencies
- **object types served:** —
- _The immutable registry is source-controlled SQL, not editable application data._

### `thesaurus.preparation_sources()`
- **returns:** `TABLE(table_oid oid)`
- **access:** thesaurus.preparation_sources
- **object types served:** —

### `thesaurus.prepare_affected_objects(p_object_ids text[])` _(DEFINER)_
- **returns:** `jsonb`
- **access:** thesaurus.prepare_affected_objects
- **object types served:** **all object types**
- _Both the MVCC snapshot and the nine-column objects are captured by this ONE_

### `thesaurus.preview(p_ids uuid[])` _(DEFINER)_
- **returns:** `jsonb`
- **access:** thesaurus.preview
- **object types served:** —

### `thesaurus.prune_mutation_journal(p_limit integer DEFAULT 10000)` _(DEFINER)_
- **returns:** `integer`
- **access:** thesaurus.prune_mutation_journal
- **object types served:** —
- _Private maintenance: nonblocking transaction shared K2, bounded deletion of snapshot-visible owner receipts; never locks the K1 editor fence._

### `thesaurus.public_dispatch(p_action text, p_release_id bigint DEFAULT NULL::bigint, p_params jsonb DEFAULT '{}'::jsonb)` _(DEFINER)_
- **returns:** `jsonb`
- **access:** thesaurus.public_dispatch
- **object types served:** —

### `thesaurus.publication_documents()`
- **returns:** `TABLE(concept_id uuid, domain text, is_public boolean, document jsonb)`
- **access:** thesaurus.publication_documents
- **object types served:** —
- _Keep a full renderer as an independent oracle and for a first publication._

### `thesaurus.publication_documents(p_concepts uuid[])`
- **returns:** `TABLE(concept_id uuid, domain text, is_public boolean, document jsonb)`
- **access:** thesaurus.publication_documents
- **object types served:** —
- _Render a release in one relational pass. Native rows and semantic arrays are_

### `thesaurus.record_owner_mutation()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.refresh_affected_object(p_object_id text)` _(DEFINER)_
- **returns:** `void`
- **access:** thesaurus.refresh_affected_object
- **object types served:** **all object types**

### `thesaurus.refresh_affected_objects(p_object_ids text[])` _(DEFINER)_
- **returns:** `void`
- **access:** thesaurus.refresh_affected_objects
- **object types served:** **all object types**

### `thesaurus.refresh_object_filter_caches(p_object_id text)` _(DEFINER)_
- **returns:** `void`
- **access:** thesaurus.refresh_object_filter_caches
- **object types served:** **all object types**

### `thesaurus.remember_ownership()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.requalification()` _(DEFINER)_
- **returns:** `jsonb`
- **access:** thesaurus.requalification
- **object types served:** **all object types**

### `thesaurus.row_has_historical_reference(p_table oid, p_row jsonb, p_visited oid[] DEFAULT '{}'::oid[], p_depth integer DEFAULT 0)` _(DEFINER, dyn-SQL)_
- **returns:** `boolean`
- **access:** thesaurus.row_has_historical_reference
- **object types served:** —

### `thesaurus.source_descendant_ids(p_concepts uuid[])`
- **returns:** `uuid[]`
- **access:** thesaurus.source_descendant_ids
- **object types served:** —
- _Natural source parents include typed standalone structures as well as ref_code_

### `thesaurus.source_fingerprint(p_concept uuid)`
- **returns:** `text`
- **access:** thesaurus.source_fingerprint
- **object types served:** —

### `thesaurus.source_write_gate()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `thesaurus.sync_sources(p_domains text[] DEFAULT NULL::text[])`
- **returns:** `integer`
- **access:** thesaurus.sync_sources
- **object types served:** —

### `thesaurus.take_source_gate()`
- **returns:** `void`
- **access:** thesaurus.take_source_gate
- **object types served:** —

### `thesaurus.take_writer_gate()`
- **returns:** `void`
- **access:** thesaurus.take_writer_gate
- **object types served:** —

### `thesaurus.usage_objects(p_concepts uuid[])` _(DEFINER)_
- **returns:** `TABLE(object_id text)`
- **access:** thesaurus.usage_objects
- **object types served:** **all object types**

### `thesaurus.validate_document(p_concept uuid, p_doc jsonb)`
- **returns:** `jsonb`
- **access:** thesaurus.validate_document
- **object types served:** —

### `thesaurus.write_fence()`
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —

### `api.search_objects_by_name(p_term text, p_limit integer, p_status public.object_status[])` _(DEFINER)_
- **returns:** `TABLE(id text, name text, object_type public.object_type, status public.object_status, city text, image_url text)` — SECURITY DEFINER
- **access:** PostgREST RPC — `POST /rest/v1/rpc/search_objects_by_name` avec `p_term`, `p_limit`, `p_status` explicites.
- **reads:** `public.object`, `public.object_location`.
- Concordances de noms partiels (2 caractères minimum), insensibles aux accents/casse, espaces de saisie normalisés. Statuts filtrés avant LIMIT : NULL/{} = tous les statuts accessibles ; lecteurs published seul ; éditeurs published + draft/hidden/archived de leur périmètre étendu. Realm réel/test conservé. Surcharge sans DEFAULT pour lever toute ambiguïté PostgREST avec la signature historique.
- Capture ciblée : [NAME_SEARCH_CATALOG.json](NAME_SEARCH_CATALOG.json).

## schema `routine_guard`

### `routine_guard.after_ddl()` _(DEFINER)_
- **returns:** `event_trigger`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.assert_final_target()` _(DEFINER)_
- **returns:** `trigger`
- **access:** trigger function — fires from a table trigger, not callable directly
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.assert_plan(p_plan bigint, p_previous_sha256 text, p_current_identity text, p_current_definition text, p_current_body text, p_previous_body text DEFAULT NULL::text)`
- **returns:** `void`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.before_ddl()` _(DEFINER)_
- **returns:** `event_trigger`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.body_text(p_oid oid)`
- **returns:** `text`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.current_fingerprint(p_identity text)`
- **returns:** `TABLE(identity text, definition_sha256 text, body_sha256 text)`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.current_state()`
- **returns:** `TABLE(routine_oid oid, identity text, definition_sha256 text, body_sha256 text, definition text)`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.declare_change(p_identity text, p_expected_sha256 text, p_target_sha256 text, p_operation text DEFAULT 'replace'::text, p_target_identity text DEFAULT NULL::text, p_rollback_request text DEFAULT NULL::text)`
- **returns:** `void`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.definition_text(p_oid oid)`
- **returns:** `text`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.fingerprint_oid(p_oid oid)`
- **returns:** `TABLE(routine_oid oid, identity text, definition_sha256 text, body_sha256 text, definition text)`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.managed_namespace(p_namespace oid)`
- **returns:** `boolean`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._

### `routine_guard.on_drop()` _(DEFINER)_
- **returns:** `event_trigger`
- **access:** private PostgreSQL deployment helper; no application-role access
- **object types served:** —
- _Private deployment/version helper. Application roles have neither schema access nor EXECUTE. See ROUTINE_VERSION_GUARD.md._
