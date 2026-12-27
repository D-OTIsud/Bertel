# Object Data Dictionary — Bertel V3

**Type:** Reference document  
**Status:** Canonical for V1 — reconciled against the **live** Supabase DB on 2026-06-04 (live-DB gaps from that audit were **closed** the same day — see Appendix F)  
**Sources (authority order):** fresh-apply manifest `Base de donnée DLL et API/ci_fresh_apply.sql` + `docs/SQL_ROLLOUT_RUNBOOK.md` → live Supabase DB (project `ryycrdhlkmzpxwwwwupy`, introspected 2026-06-04) → `schema_unified.sql`, migrations (`migration_permission_write_paths{,_b}.sql`, `migration_rls_read_gate_p03.sql`, `migration_object_status_lifecycle.sql`, `migration_object_act_rls.sql`, `migration_rls_ref_and_bak_cleanup.sql`, `migration_sustainability_v5.sql`, `migration_room_type_ref.sql`, `migration_tag_link_position.sql`), `api_views_functions.sql`, `rls_policies.sql`, `object_workspace_safe_write_rpcs.sql`, `object_workspace_gap_rpcs.sql`, `media_bucket.sql`, `seeds_data.sql`, `ui_whitelabel_branding.sql` → frontend `bertel-tourism-ui/src/types/domain.ts`, `src/services/object-workspace.ts`, `src/services/object-workspace-parser.ts`, `src/features/object-editor/section-config.ts`, `src/features/object-editor/sections/section-registry.tsx` → legacy `bertel-object-workspace-canonical-map.md`.  
**Purpose:** Single source of truth describing every data capacity an Object can hold, its supporting infrastructure (users, actors, security, performance), and how it maps to business logic, API functions, and UI panels.

**Coverage note:** This dictionary documents object-facing data plus the governance infrastructure that changes visibility, permissions, publication behavior, synchronization, and API payload shape. Repetitive physical implementations such as `ref_code_*` partitions and default partitions are documented through their canonical parent model unless a child table introduces distinct business semantics. For narrow junction tables, the focus is on business-significant columns and invariants rather than repeating generic audit timestamps on every row.

---

## 1. The Concept of an "Object"

An **Object** (`object` table) is the universal root entity in Bertel. It represents any tourism entity that the system can describe, publish, moderate, and relate to other entities. This includes physical establishments (hotels, restaurants, campsites), experiential products (guided activities, events), geographic references (itineraries, points of interest), and institutional structures (tourism offices).

Every Object has a `object_type` that determines which conditional data modules apply to it. The type is a hard classification—not a tag—and drives API filtering, conditional UI panels, and business rule enforcement.

**Object types (enum `object_type`):**

| Code | Meaning |
|------|---------|
| `HOT` | Hotel / classified accommodation |
| `HPA` | Open-air accommodation — hôtellerie de plein air (aires naturelles, camping à la ferme, insolite plein air; classified campsites use `CAMP`) |
| `HLO` | Holiday letting (gîtes, vacation rentals) |
| `CAMP` | Campsite (classified) |
| `RVA` | Résidence de vacances / résidence de tourisme (serviced holiday residence) |
| `RES` | Restaurant / food service |
| `ITI` | Itinerary / hiking trail |
| `FMA` | Fête / manifestation / event |
| `ACT` | Supervised commercial activity (guided tours, sports sessions) — shares the `object_act` facet with `ASC` |
| `LOI` | Leisure / attraction |
| `PCU` | Cultural heritage point |
| `PNA` | Natural site / outdoor area |
| `VIL` | Village / locality |
| `COM` | Commerce / retail |
| `PSV` | Service provider (transport, vehicle/equipment rental — NOT public services, see `SPU`) |
| `ASC` | Sports & cultural activity structure (school, club, centre) — shares the `object_act` facet with `ACT` |
| `SPU` | Public service & facility (free, non-commercial: toilets, drinking water, EV charging, picnic areas/kiosques, tourist info offices, free sports facilities, tourist parkings) — §53/§57, manifest 8u |
| `PRD` | Producer open to the public (agritourism, tasting, direct sale — plantations, distilleries, apiaries). Arbitration: production+welcome → PRD · meals → RES · resale only → COM · guided service → ACT — §57, manifest 8x |
| `ORG` | Organizational entity (tourism office, publisher) |

The `secondary_types` column (transitional, added Lot 1 2026-03-20) allows multi-belonging for pilot objects. It is non-canonical and opt-in only—no API filters it automatically. Replacement condition: if multi-belonging exceeds 50 objects with confirmed UI need, migrate to a junction table.

---

## 2. Data Capacities by Domain Panel

The panels below correspond directly to the workspace layers defined in `bertel-object-workspace-canonical-map.md`.

---

### Panel A1 — General Identity (`object` table)

**Concept:** The root identity record of any Object. Every other table cascades from this.

**Business Purpose:** Establishes the minimal facts needed to create, route, and control an entity: its type, name, operational timezone, publication status, and membership-driven visibility. These fields govern everything from editorial workflow to search indexing.

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `TEXT` | Yes | Structured identifier in format `{TYPE}{REGION}{SEQ}` (e.g., `HOTREU000V5014ZU`). Auto-generated by trigger on insert. |
| `object_type` | `object_type` (enum) | Yes | The hard type of this entity. Drives conditional modules, API filters, and UI panels. |
| `secondary_types` | `object_type[]` | No | Transitional: additional types for multi-belonging objects (Lot 1 pilot). Non-canonical; not filtered by any API. |
| `name` | `TEXT` | Yes | The canonical display name of the entity. Used in search, listings, and headers. |
| `name_i18n` | `JSONB` | No | Translated versions of the name: `{"fr": "...", "en": "...", "es": "..."}`. |
| `name_normalized` | `TEXT` (generated) | — | Unaccented lowercase name for case-insensitive search. Auto-maintained. |
| `name_search_vector` | `tsvector` (generated) | — | French full-text search vector over the name. Auto-maintained. |
| `business_timezone` | `TEXT` | Yes | IANA timezone for this entity (default: `Indian/Reunion`). Used when evaluating "open now" logic. Validated against `pg_timezone_names`. |
| `region_code` | `TEXT` | No | 3-character alphanumeric region identifier (e.g., `REU`). Used in ID generation. |
| `status` | `object_status` (enum) | Yes | Editorial lifecycle: `draft`, `published`, `archived`, `hidden`. Default: `draft`. |
| `updated_at_source` | `TIMESTAMPTZ` | No | Freshness timestamp coming from the upstream source system. Kept separate from business-edit timestamp `updated_at`. Incremental resource endpoints can paginate on this field when `p_use_source = true`. |
| `published_at` | `TIMESTAMPTZ` | No | Timestamp of first publication. Auto-set by trigger when `status` transitions to `published`. |
| `is_editing` | `BOOLEAN` | Yes | True when at least one `pending_change` with status `pending` exists for this object. Managed by database triggers. UI should show a "review in progress" indicator. |
| `commercial_visibility` | `TEXT` | Yes | Membership-driven visibility: `active`, `lapsed`, `suspended`. Controlled by `object_membership` triggers. Determines whether the object appears in commercial channels. |
| `cached_min_price` | `NUMERIC(10,2)` | No | Denormalized lowest active price from `object_price`. Updated by triggers. Used in listing cards to avoid expensive aggregations. |
| `cached_main_image_url` | `TEXT` | No | URL of the primary media item. Updated by triggers. Used in listing cards. |
| `cached_rating` | `NUMERIC(3,2)` | No | Aggregate review rating (0–5). Updated by triggers when `object_review` changes. |
| `cached_review_count` | `INTEGER` | No | Total count of published reviews. Updated by triggers. |
| `cached_is_open_now` | `BOOLEAN` | No | Whether the entity is currently open, evaluated against `opening_period`/`opening_schedule`. Updated by scheduled job. |
| `cached_amenity_codes` | `TEXT[]` | No | Denormalized array of amenity codes from `object_amenity`. Enables fast array-containment filter queries. |
| `cached_payment_codes` | `TEXT[]` | No | Denormalized array of accepted payment method codes. |
| `cached_environment_tags` | `TEXT[]` | No | Denormalized array of environment tag codes. |
| `cached_language_codes` | `TEXT[]` | No | Denormalized array of spoken language codes. |
| `cached_classification_codes` | `TEXT[]` | No | Denormalized array of composite distinction tokens encoded as `scheme_code:value_code`. Used by explorer filters and indexed with GIN. |
| `cached_taxonomy_codes` | `TEXT[]` | No | Denormalized array of composite taxonomy tokens encoded as `domain:code`, populated from assignable ancestor paths. Used by hierarchical explorer filters and indexed with GIN. |
| `current_version` | `INTEGER` | Yes | Monotonic version counter. Incremented on each versioned change. Avoids a `MAX()` scan on `object_version`. |
| `extra` | `JSONB` | No | Escape hatch for non-normalized metadata. Use sparingly; prefer adding a dedicated column. |
| `created_at` | `TIMESTAMPTZ` | Yes | Record creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | Yes | Business change timestamp. Updated only when non-cache fields change (see trigger `update_object_updated_at_business`). |
| `created_by` | `UUID` (FK → `auth.users`) | No | User who created the record. |
| `updated_by` | `UUID` (FK → `auth.users`) | No | User who last modified the record. |

---

### Panel A2 — Structuring Taxonomy (`object_taxonomy`, `object_classification`)

**Concept:** Two parallel classification systems:
- **Taxonomy** (`object_taxonomy` / `ref_code_taxonomy_closure`): Hierarchical classification for discovery filtering (e.g., accommodation sub-types, activity categories). Uses the `ref_code` partitioned table with closure table for ancestor queries.
- **Classification / Labels** (`object_classification` / `ref_classification_scheme` / `ref_classification_value`): Official quality marks, ratings, and certifications (e.g., star ratings, green labels, accessibility certifications).

**Business Purpose:** Taxonomy drives the explorer filter buckets and search relevance. Classifications surface as public badges and feed into visibility rules.

**`object_taxonomy` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `object_id` | `TEXT` (FK) | Yes | The object being classified. |
| `domain` | `TEXT` | Yes | The taxonomy domain registered in `ref_code_domain_registry` (e.g., `hot_type`, `act_category`, `retail_category`). |
| `ref_code_id` | `UUID` (FK → `ref_code`) | Yes | The assigned taxonomy node within that domain. |
| `source` | `TEXT` | No | Origin of the assignment (manual, import, synchronization, etc.). |
| `note` | `TEXT` | No | Internal note explaining the assignment or exception. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Yes | Audit timestamps. |

> **Invariant:** One taxonomy assignment per `(object_id, domain)`; the unique constraint prevents multiple concurrent assignments within the same domain.
>
> **API contract note:** Resource payloads expose `taxonomy` as a first-class block separate from `classifications`. Assignments are keyed by `(domain, ref_code_id)` and expanded through `ref_code_taxonomy_closure` to build full public paths for filtering and display.

**`object_classification` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | The classified object. |
| `scheme_id` | `UUID` (FK → `ref_classification_scheme`) | Yes | The classification scheme (e.g., "Hotel Stars", "Green Key", "Tourisme & Handicap"). |
| `value_id` | `UUID` (FK → `ref_classification_value`) | Yes | The specific value within the scheme (e.g., "3 stars", "label granted"). |
| `subvalue_ids` | `UUID[]` | No | Optional sub-values for multi-dimensional schemes (e.g., disability categories for Tourisme & Handicap). |
| `document_id` | `UUID` (FK → `ref_document`) | No | Supporting document or certificate. |
| `requested_at` | `DATE` | No | When certification was requested. |
| `awarded_at` | `DATE` | No | When certification was officially granted. |
| `valid_until` | `DATE` | No | Expiry date of the certification. |
| `status` | `TEXT` | No | Lifecycle: `requested`, `granted`, `suspended`, `expired`. |
| `source` | `TEXT` | No | Origin of the data (import source, manual entry, etc.). |
| `note` | `TEXT` | No | Internal note about this classification. |

---

### Panel A3 — Publication & Moderation (`pending_change`, `object_version`)

**Concept:** A content moderation queue and version history. Changes proposed by external users (or internal agents with limited rights) are staged as `pending_change` records before being applied. Every significant change is versioned in `object_version`.

**Business Purpose:** Allows an Office de Tourisme to review and approve changes before they affect published data. Essential for data quality governance.

**`pending_change` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | No | The object this change targets (may be null for non-object changes). |
| `target_table` | `TEXT` | Yes | Which table is being modified (e.g., `object_description`, `object_location`). |
| `target_pk` | `TEXT` | No | Primary key of the row being changed. |
| `action` | `TEXT` | Yes | Type of change: `insert`, `update`, or `delete`. |
| `payload` | `JSONB` | Yes | The proposed new values. |
| `submitted_by` | `UUID` (FK) | No | User who submitted the change. |
| `submitted_at` | `TIMESTAMPTZ` | Yes | Submission timestamp. |
| `status` | `TEXT` | Yes | Workflow state: `pending`, `approved`, `rejected`, `applied`. |
| `reviewed_by` | `UUID` (FK) | No | Moderator who reviewed the change. |
| `reviewed_at` | `TIMESTAMPTZ` | No | Review timestamp. |
| `review_note` | `TEXT` | No | Moderator's comment (reason for rejection, etc.). |
| `applied_at` | `TIMESTAMPTZ` | No | When the change was actually written to the target table. |
| `metadata` | `JSONB` | No | Additional context (client version, device, etc.). |

**`object_version` table (partitioned by `created_at`, monthly RANGE):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key (composite with `created_at`). |
| `object_id` | `TEXT` (FK) | Yes | The object being versioned. |
| `version_number` | `INTEGER` | Yes | Monotonic version counter (matches `object.current_version` at snapshot time). |
| `data` | `JSONB` | Yes | Full snapshot of the object state at this version. |
| `created_at` | `TIMESTAMPTZ` | Yes | When this version was created. Part of the composite PK and the partition key. |
| `created_by` | `UUID` (FK → `auth.users`) | No | User who triggered the version. |
| `change_reason` | `TEXT` | No | Human-readable reason for the change. |
| `change_type` | `TEXT` | Yes | `insert`, `update`, or `delete`. Default: `update`. |

> **Partitioning:** Monthly range partitions on `created_at`. Partitions are auto-created by `create_object_version_monthly_partition()` and a default partition catches inserts when the monthly partition is missing. Unique constraint on `(object_id, version_number, created_at)`.

---

### Panel A4 — Synchronization & External IDs (`object_external_id`, `object_origin`)

**Concept:** Tracks where an object came from and which external systems know it by what identifier.

**Business Purpose:** Enables bi-directional sync with source systems (e.g., SIT feeds, booking platforms). Prevents duplicate imports and enables re-sync without data loss.

**`object_external_id` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | The Bertel object. |
| `organization_object_id` | `TEXT` (FK) | Yes | The ORG that owns this external reference (the SIT publisher). |
| `source_system` | `TEXT` | Yes | Identifier of the external system (default: `default`). |
| `external_id` | `TEXT` | Yes | The ID in the external system. |
| `last_synced_at` | `TIMESTAMPTZ` | No | Timestamp of last successful sync with the external system. |

**`object_origin` table (1:1):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (PK/FK) | Yes | The object. |
| `source_system` | `TEXT` | No | Name of the originating system. |
| `source_object_id` | `TEXT` | No | ID in the source system at time of first import. |
| `import_batch_id` | `UUID` | No | Batch identifier for the import job that created this object. |
| `first_imported_at` | `TIMESTAMPTZ` | No | Timestamp of initial ingestion. |

---

### Panel A5 — Print Publications (`publication`, `publication_object`)

**Concept:** Manages the lifecycle of print guides, brochures, and annual directories. Tracks which objects are selected for each edition and where they are in the print production workflow.

**Business Purpose:** Tourism offices publish annual print guides. Each edition selects a set of objects, sends proofs to providers for validation (BAT — Bon à Tirer), and tracks page assignments. The proof-send action auto-creates a CRM interaction for provider follow-up.

**`publication` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `code` | `TEXT` | Yes | Unique code, normalized (`immutable_unaccent(lower(code))`). |
| `name` | `TEXT` | Yes | Publication title (e.g., "Guide Touristique 2026"). |
| `target_audience` | `TEXT` | No | Intended audience description. |
| `year` | `INTEGER` | No | Publication year (2000–2200). |
| `status` | `TEXT` | Yes | Lifecycle: `planning`, `proofing`, `at_press`, `published`. Default: `planning`. |
| `metadata` | `JSONB` | No | Additional production metadata. |
| `created_by` / `updated_by` | `UUID` (FK) | No | Audit trail. |

**`publication_object` table (junction):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `publication_id` | `UUID` (FK) | Yes | PK part 1. |
| `object_id` | `TEXT` (FK) | Yes | PK part 2. |
| `custom_print_text` | `TEXT` | No | Override description for this print edition. |
| `workflow_status` | `TEXT` | Yes | `selected`, `proof_sent`, `changes_requested`, `validated_bat`, `rejected`. Default: `selected`. |
| `page_number` | `INTEGER` | No | Assigned page in the publication. Must be > 0. |
| `proof_sent_at` | `TIMESTAMPTZ` | No | Auto-set by trigger when `workflow_status` transitions to `proof_sent`. |
| `validated_bat_at` | `TIMESTAMPTZ` | No | Auto-set by trigger when `workflow_status` transitions to `validated_bat`. |
| `metadata` | `JSONB` | No | Per-object production notes. |

> **Trigger:** `trg_publication_object_workflow_timestamps` auto-sets `proof_sent_at` and `validated_bat_at`. A second trigger `api.log_publication_proof_interaction` auto-creates a CRM interaction record when a proof is sent.

---

### Panel B1 — Location (`object_location`, `object_place`, `object_zone`)

**Concept:** A unified location model supporting both a single main GPS point and multiple named sub-locations ("places") within a complex site.

**Business Purpose:** Enables map rendering, geo-search (proximity, bounding box), address display, and commune-level statistics. Sub-places allow a hotel to have separate GPS points for its spa, pool, and restaurant.

**`object_place` table (sub-locations):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Parent object. |
| `label` | `TEXT` | No | Human-readable name for this place (e.g., "Main entrance", "Pool area"). |
| `slug` | `TEXT` | No | URL-safe identifier. |
| `is_primary` | `BOOLEAN` | No | True for the canonical sub-location. At most one primary per object (enforced by partial unique index). |
| `position` | `INTEGER` | No | Display order. |
| `effective_from` / `effective_to` | `DATE` | No | Date range during which this place is active (e.g., seasonal annex). |
| `extra` | `JSONB` | No | Extension field. |

**`object_location` table (unified address + GPS):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | No* | Links to the parent object (XOR with `place_id`). |
| `place_id` | `UUID` (FK) | No* | Links to a sub-place (XOR with `object_id`). |
| `address1` | `TEXT` | No | Street address line 1. |
| `address1_suite` | `TEXT` | No | Address line 1 complement. |
| `address2` | `TEXT` | No | Street address line 2 (building, floor, etc.). |
| `address3` | `TEXT` | No | Additional address information. |
| `postcode` | `VARCHAR(10)` | No | Postal code. |
| `city` | `TEXT` | No | City name. |
| `code_insee` | `VARCHAR(5)` | No | French INSEE municipality code. Used for statistical aggregations. |
| `lieu_dit` | `TEXT` | No | Named locality / hamlet. |
| `direction` | `TEXT` | No | Directions or access notes (free text). |
| `zone_touristique` | `TEXT` | No | Transitional (Lot 1): free-text tourist zone. Will be replaced by FK to `ref_zone_touristique` when normalized. |
| `latitude` | `DECIMAL(10,8)` | No | WGS84 latitude. Must be paired with longitude. |
| `longitude` | `DECIMAL(11,8)` | No | WGS84 longitude. Must be paired with latitude. |
| `altitude_m` | `INTEGER` | No | Altitude in meters. Relevant for trails, mountain sites. |
| `is_main_location` | `BOOLEAN` | No | True for the canonical location record. At most one main per object/place (enforced by partial unique index). |
| `geog2` | `GEOGRAPHY(POINT,4326)` (generated) | — | PostGIS geography point auto-computed from lat/lon. Powers proximity queries. |
| `city_search_vector` | `tsvector` (generated) | — | Full-text search vector over city name. |

**`object_zone` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Parent object. |
| `insee_commune` | `VARCHAR(5)` | Yes | INSEE code of a commune this object belongs to. An object can span multiple communes. |
| `position` | `INTEGER` | No | Display order. |

---

### Panel B2 — Descriptions & Languages (`object_description`, `object_place_description`, `object_private_description`)

**Concept:** Multi-context text descriptions of an object or its sub-places. Each description context serves a different channel or audience. All text fields support i18n via companion `_i18n` JSONB columns.

**Business Purpose:** Different distribution channels require different text lengths and styles (website, mobile, print, out-of-zone marketing). Internal notes enable collaboration between agents without polluting public data.

**`object_description` table (public, one canonical per object):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Parent object. |
| `org_object_id` | `TEXT` (FK) | No | If set, this is an org-specific override description (one per org per object). Null = canonical description. |
| `description` | `TEXT` | No | Full-length public description for web / online channels. |
| `description_chapo` | `TEXT` | No | Short introductory paragraph ("chapeau"). Used in listing previews. |
| `description_mobile` | `TEXT` | No | Shorter version optimized for mobile screen real estate. |
| `description_edition` | `TEXT` | No | Print-optimized description for brochures and guides. |
| `description_offre_hors_zone` | `TEXT` | No | Description for out-of-zone promotion campaigns. |
| `description_adapted` | `TEXT` | No | Accessible description (FALC / easy-read format). |
| `sanitary_measures` | `TEXT` | No | Health and safety protocol description (COVID-era field, now general sanitary info). |
| `visibility` | `TEXT` | No | Audience: `public`, `private`, `partners`. |
| `*_i18n` fields | `JSONB` | No | Translation objects for each text field above. Format: `{"fr": "...", "en": "..."}`. |
| `extra` | `JSONB` | No | Extension field. |

**`object_place_description` table (sub-place contexts):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `place_id` | `UUID` (FK) | Yes | Parent sub-place (`object_place`). |
| `description` | `TEXT` | No | Full-length public description. |
| `description_chapo` | `TEXT` | No | Short introductory paragraph. |
| `description_mobile` | `TEXT` | No | Mobile-optimized shorter text. |
| `description_edition` | `TEXT` | No | Print-optimized text. |
| `description_offre_hors_zone` | `TEXT` | No | Out-of-zone promotion context. |
| `description_adapted` | `TEXT` | No | Accessible description (FALC / easy-read format). |
| `sanitary_measures` | `TEXT` | No | Health and safety protocol. |
| `visibility` | `TEXT` | No | Audience: `public`, `private`, `partners`. |
| `*_i18n` fields | `JSONB` | No | Translations for the above texts (including `description_adapted_i18n`). |
| `position` | `INTEGER` | No | Display order. |
| `extra` | `JSONB` | No | Extension field. |

**`object_private_description` table (internal notes):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Target object. |
| `org_object_id` | `TEXT` (FK) | No | ORG that wrote this note (for multi-org scoping). |
| `body` | `TEXT` | Yes | Note content. |
| `audience` | `TEXT` | Yes | `private` (team only) or `partners`. |
| `language_id` | `UUID` (FK) | No | Language of the note. |
| `created_by_user_id` | `UUID` (FK) | No | Author of the note. |
| `category` | `TEXT` | Yes | Classification: `general`, `important`, `urgent`, `internal`, `followup`. |
| `is_pinned` | `BOOLEAN` | Yes | Pinned notes appear at the top of the internal notes list. |
| `is_archived` | `BOOLEAN` | Yes | Archived notes are hidden from the default view but remain visible when needed. |

---

### Panel B3 — Media (`media`, `media_tag`)

**Concept:** Rich media library for photos, videos, and documents. Each media item can be scoped to the entire object or to a specific sub-place.

**Business Purpose:** Powers the public gallery, listing thumbnails, print layouts, and partner feeds. Tracks usage rights, copyright credits, and content moderation visibility.

**`media` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | No* | Parent object (XOR with `place_id`). |
| `place_id` | `UUID` (FK) | No* | Sub-place scope for this media. |
| `org_object_id` | `TEXT` (FK) | No | Optional ORG context when the media is specific to an organization-level enrichment/override rather than purely canonical object media. |
| `media_type_id` | `UUID` (FK → `ref_code_media_type`) | Yes | Type of media (photo, video, PDF, etc.). |
| `title` | `TEXT` | No | Caption or title of the media. |
| `title_i18n` | `JSONB` | No | Translated titles. |
| `credit` | `TEXT` | No | Copyright / photographer credit line. |
| `url` | `TEXT` | Yes | Storage URL of the media asset. Must be non-empty. |
| `description` | `TEXT` | No | Longer description for alt-text and accessibility. |
| `description_i18n` | `JSONB` | No | Translated descriptions. |
| `analyse_data` | `JSONB` | No | AI analysis results (object detection, color palette, etc.). |
| `width` | `INTEGER` | No | Pixel width of the image. |
| `height` | `INTEGER` | No | Pixel height of the image. |
| `is_main` | `BOOLEAN` | No | True if this is the hero/primary image for the object. |
| `is_published` | `BOOLEAN` | Yes | Whether this media is included in public outputs. Default: `true`. |
| `position` | `INTEGER` | No | Sort order within the gallery. |
| `rights_expires_at` | `DATE` | No | Usage rights expiry date. UI should warn when approaching expiry. |
| `visibility` | `TEXT` | No | Distribution audience: `public`, `private`, `partners`. |
| `kind` | `TEXT` | No | Semantic role: `illustration`, `asset` (logo/icon), `logo`. |

**`media_tag` table (M:N):** Associates media items with classification tags (e.g., "exterior", "bedroom", "food").

---

### Panel B4 — Public Contacts (`contact_channel`)

**Concept:** Contact channels directly attached to the Object itself (as opposed to contacts attached to an Actor). These are the published contact details of the establishment.

**Business Purpose:** Populates the "Contact" section of public listings: phone numbers, email addresses, website URLs, social media profiles.

**`contact_channel` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Parent object. |
| `kind_id` | `UUID` (FK → `ref_code_contact_kind`) | Yes | Type of channel (phone, email, website, Facebook, etc.). |
| `value` | `TEXT` | Yes | The actual contact value (number, address, URL). Non-empty. Email format enforced by trigger. |
| `role_id` | `UUID` (FK → `ref_contact_role`) | No | Contextual role (e.g., "booking", "reception", "press"). |
| `is_public` | `BOOLEAN` | Yes | Whether to include in public exports. Default: `true`. |
| `is_primary` | `BOOLEAN` | No | Primary channel per kind. At most one primary per (object, kind). |
| `position` | `INTEGER` | No | Display order. |

---

### Panel C1 — Characteristics (`object_amenity`, `object_language`, `object_payment_method`, `object_environment_tag`)

**Concept:** Four M:N attribute sets that define what an object offers and how it operates. All are cached onto `object.cached_*` arrays for fast filtering.

**Business Purpose:** Powers the advanced filter panel in the Explorer. Tourists filter by "WiFi + pet-friendly + credit card accepted" and get instant results via array-containment queries on cached columns.

| Table | Ref table | What it stores |
|-------|-----------|----------------|
| `object_amenity` | `ref_amenity` | Equipment and services (WiFi, parking, pool, accessibility features) |
| `object_language` | `ref_language` + `ref_code_language_level` | Languages spoken by staff, with optional proficiency level |
| `object_payment_method` | `ref_code_payment_method` | Accepted payment methods (cash, Visa, PayPal, etc.) |
| `object_environment_tag` | `ref_code_environment_tag` | Environment descriptors (mountain, sea, forest, urban, etc.) |

---

### Panel C2 — Distinctions & Accessibility (`object_classification` with `is_distinction = true` schemes)

**Concept:** The same `object_classification` table used in Panel A2, but filtered to schemes flagged as distinctions (official labels, star ratings, accessibility certifications).

**Business Purpose:** Surface verified quality marks as public badges. Drives search filters like "Green Key certified", "Tourisme & Handicap", or "3-star hotel".

Key locked codes (V5 canonical, 2026-03-21):

| Code | Label |
|------|-------|
| `LBL_CLEF_VERTE` | Green Key |
| `LBL_ECO_LABEL_UE` | EU Ecolabel |
| `LBL_TOURISME_HANDICAP` | Tourisme & Handicap |
| `LBL_DESTINATION_EXCELLENCE` | Destination Excellence |
| `LBL_QUALITE_TOURISME` | Qualité Tourisme |
| `qualite_tourisme_reunion` | Qualité Tourisme Réunion |

> **Accessibility evidence model:** The platform now uses two parallel evidence paths for accessibility discovery. Official label evidence comes from `LBL_TOURISME_HANDICAP` classifications plus `subvalue_ids`, while amenity-derived evidence comes from accessibility amenities whose `ref_amenity.extra.disability_types` is populated. Adapted payloads expose both `accessibility_labels` and `accessibility_amenity_coverage`.

> **Label equivalence & coverage (added post-2026-05-26):** A scheme requirement can also be satisfied by *equivalent* evidence — `ref_classification_equivalent_action` / `ref_classification_equivalent_group` map a classification scheme to equivalent sustainability actions/groups, surfaced through views `v_object_classification_or_equivalent_scheme` (ranked label admission — exact granted = rank 0, equivalent evidence = rank 1) and `v_object_classification_coverage` (per-scheme action coverage %). Drives the `label_scheme_ranked` explorer filter (Appendix C). See §5.10.

---

### Panel C3 — Eco-responsibility (`object_sustainability_action`, `object_sustainability_action_label`)

**Concept:** Structured sustainability commitments. Each action links to a V5 vocabulary of categories, sub-categories, and specific measures.

**Business Purpose:** Enables operators to declare concrete eco-actions (renewable energy, waste reduction, biodiversity corridors), making them visible to eco-conscious travelers and usable in certification workflows.

**`object_sustainability_action` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | The object committing to this action. |
| `action_id` | `UUID` (FK → `ref_sustainability_action`) | Yes | The specific action from the V5 vocabulary. |
| `document_id` | `UUID` (FK → `ref_document`) | No | Supporting proof document. |
| `note` | `TEXT` | No | Free-text context or description. |

**`object_sustainability_action_label` table (M:N cross-reference):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_sustainability_action_id` | `UUID` (FK) | Yes | The sustainability action record. |
| `object_classification_id` | `UUID` (FK → `object_classification`) | Yes | The classification/label record that this action contributes to. |

> **Purpose:** Links a specific eco-action to a formal label or certification (e.g., a "solar panel" action supports a "Clef Verte" classification). Enables traceability between operational eco-commitments and official certifications.

---

### Panel C4 — Capacities & Policies (`object_capacity`, `object_group_policy`, `object_pet_policy`)

**Concept:** Quantitative capacities and commercial access policies.

**Business Purpose:** Capacity figures (total seats, parking spots, number of rooms) are used in filtering (e.g., "conference room for 50+"), booking availability calculations, and regulatory reporting.

**`object_capacity` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Parent object. |
| `metric_id` | `UUID` (FK → `ref_capacity_metric`) | Yes | The type of capacity (e.g., "total_seats", "parking_spaces", "nb_rooms"). |
| `value_integer` | `INTEGER` | No | The numeric capacity value. Must be ≥ 0. |
| `unit` | `VARCHAR(20)` | No | Auto-synced from `ref_capacity_metric.unit`. |
| `effective_from` / `effective_to` | `DATE` | No | Validity period for seasonal or changing capacity values. |

**`object_group_policy` table (1:1):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (PK/FK) | Yes | Parent object. |
| `min_size` | `INTEGER` | No | Minimum group size accepted. |
| `max_size` | `INTEGER` | No | Maximum group size accepted. |
| `group_only` | `BOOLEAN` | Yes | If true, the object only accepts groups (no individual visitors). |
| `notes` | `TEXT` | No | Conditions or additional info about the group policy. |

**`object_pet_policy` table (1:1):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (PK/FK) | Yes | Parent object. |
| `accepted` | `BOOLEAN` | Yes | Whether pets are accepted. (There is **no** `has_policy` column — the absence of a row means "no policy set".) |
| `conditions` | `TEXT` | No | Conditions (size limits, deposit, specific areas, etc.). |

---

### Panel C5 — Pricing (`object_price`, `object_price_period`, `object_discount`, `promotion`, `promotion_object`, `promotion_usage`)

**Concept:** A multi-layer pricing model: prices distinguish the beneficiary audience, tariff type and billing unit, with time-limited periods, group discounts and promotional codes.

**Business Purpose:** Powers the pricing section of listings, feeds the `cached_min_price` aggregate, and supports complex seasonal/age-based tariff structures required by tourism distribution standards.

**`object_price` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Parent object. |
| `kind_id` | `UUID` (FK → `ref_code_price_kind`) | Yes | Beneficiary audience — **Publics tarifaires**: adult, child, group, subscriber, person with a disability, etc. The editor asks “Pour qui ?”. |
| `unit_id` | `UUID` (FK → `ref_code_price_unit`) | No | Unit of the price (per person, per night, per group, etc.). |
| `amount` | `NUMERIC(12,2)` | No | Minimum or base price. Must be ≥ 0. |
| `amount_max` | `NUMERIC(12,2)` | No | Maximum price (for ranges). Must be ≥ `amount`. |
| `currency` | `CHAR(3)` | Yes | ISO 4217 currency code. Default: `EUR`. |
| `season_code` | `TEXT` | No | Optional season/period code from `season_type` — **Saisons et périodes**; distinct from the validity dates. |
| `indication_code` | `TEXT` | No | Tariff type from `price_type` — **Types de tarif**: principal, option, menu, pack, abonnement, taxe, caution or devis. Persisted as text, without an FK to the catalog. |
| `age_min_enfant` / `age_max_enfant` | `SMALLINT` | No | Age range for the "child" price tier. |
| `age_min_junior` / `age_max_junior` | `SMALLINT` | No | Age range for the "junior" price tier. |
| `valid_from` / `valid_to` | `DATE` | No | Validity dates for this price. |
| `conditions` | `TEXT` | No | Free-text conditions or notes. |
| `source` | `TEXT` | No | Origin of the price data (import, manual, API). |

The editor keeps three separate axes: **Publics tarifaires** (`price_kind`, “Pour qui ?”), **Types de tarif** (`price_type`, “Type de tarif”) and **Unités tarifaires** (`price_unit`, “Par”). A night is a billing unit, not a beneficiary. Half-board or a packaged stay belongs to the offer context; it is not a beneficiary category. The separate `package_type` catalog describes types of package, while the billing unit “par forfait” describes how a price is expressed. A disability beneficiary is not restricted to reduced mobility and does not imply an automatic reduction: the provider's conditions remain part of the listing.

Sources: [pricing editor](../../bertel-tourism-ui/src/features/object-editor/widgets/PricingLineEditModal.tsx#L293), [catalog loading and persisted fields](../../bertel-tourism-ui/src/services/object-workspace.ts#L2519), [three-axis seed definitions](<../../Base de donnée DLL et API/seeds_data.sql#L277>).

**`object_price_period` table:** Sub-table of `object_price` defining specific date+time windows when a price applies.

**`object_discount` table:** Group discount records attached to an object price. Supports percentage or fixed reductions with minimum/maximum group size, validity dates, and free-text conditions.

**`promotion` table (reusable promotional offer):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `code` | `TEXT` | No | Human-entered promotion code. Unique when present. |
| `name` / `name_i18n` | `TEXT` / `JSONB` | Yes / No | Public label for the promotion, with translations. |
| `description` / `description_i18n` | `TEXT` / `JSONB` | No | Marketing or operational explanation. |
| `type_id` | `UUID` (FK → `ref_code_promotion_type`) | No | Promotion family / taxonomy. |
| `discount_type` | `TEXT` | Yes | Mechanics: `percent`, `fixed_amount`, `free_item`. |
| `discount_value` | `NUMERIC(12,2)` | Yes | Discount magnitude. |
| `currency` | `TEXT` | No | Required when `discount_type = 'fixed_amount'`. |
| `valid_from` / `valid_to` | `TIMESTAMPTZ` | No | Active validity window. |
| `max_uses` / `max_uses_per_user` | `INTEGER` | No | Campaign-level and per-user caps. |
| `current_uses` | `INTEGER` | No | Running counter of uses. |
| `min_purchase_amount` | `NUMERIC(12,2)` | No | Basket threshold to activate the promotion. |
| `applicable_object_types` | `TEXT[]` | No | Restricts applicability by object type. |
| `season_id` | `UUID` (FK → `ref_code_season_type`) | No | Optional seasonal scoping. |
| `partner_org_id` | `TEXT` (FK → `object`) | No | ORG sponsoring or owning the offer. |
| `is_active` / `is_public` | `BOOLEAN` | Yes | Activation flag and public visibility flag. |

**`promotion_object` table (M:N):** Associates a promotion with one or more specific objects. Use this when the offer is narrower than an object type or partner-wide campaign.

**`promotion_usage` table:** Immutable usage journal capturing who used a promotion, on which object, when, and how much was saved. Admin-only by RLS; used for traceability and cap enforcement analytics.

> **Operational RPC:** `api.validate_promotion_code()` validates a code against active promotions, usage limits, scope, and object applicability.

---

### Panel C6 — Opening Hours (`opening_period`, `opening_schedule`, `opening_time_period`, `opening_time_period_weekday`, `opening_time_frame`)

**Concept:** A hierarchical 4-level opening structure: Period → Schedule → Time Period (with weekdays) → Time Frame (with hours).

**Business Purpose:** Handles the full complexity of tourism opening hours: seasonal windows, different schedules for high/low season, specific weekday patterns, multiple time slots per day, and closed exceptions.

| Level | Table | Describes |
|-------|-------|-----------|
| 1 | `opening_period` | Date range (e.g., "Summer: 01 June – 30 September"). May apply to `all_years`. |
| 2 | `opening_schedule` | Named schedule within a period (e.g., "High season weekday schedule"). References a `schedule_type`. |
| 3 | `opening_time_period` | A group of weekdays sharing the same hours. Can be marked `closed`. |
| 4 | `opening_time_frame` | Specific time slot(s) within a time period (e.g., 09:00–12:00, 14:00–18:00). |

---

### Panel D1 — Provider Relationship Tracking (`crm_interaction`, `crm_task`)

**Concept:** A relationship journal between the Office de Tourisme and its providers. **Not a sales pipeline**—interactions track operational and editorial relationship history.

**Business Purpose:** Enables agents to log calls, visits, follow-ups, and quality checks. Provides a timeline of all touchpoints for any given object. Tasks allow assigning and tracking follow-up actions.

**Current workspace UI reality (2026-04-13):** The backend model includes `crm_interaction` and `crm_task`, but the live object workspace does **not** yet expose those CRM records directly. The current parser populates the provider follow-up module primarily from `private_notes` / `object_private_description`, and hardcodes `interactionsUnavailableReason` and `tasksUnavailableReason` to indicate that CRM interactions/tasks are not yet available in the live workspace object module.

**`crm_interaction` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | The object this interaction concerns. |
| `actor_id` | `UUID` (FK → `actor`) | No | The provider contact involved. |
| `interaction_type` | enum | Yes | Channel: `call`, `email`, `meeting`, `visit`, `whatsapp`, `sms`, `note`, `other`. |
| `direction` | enum | Yes | `inbound`, `outbound`, `internal`. |
| `status` | enum | Yes | `planned`, `done`, `canceled`. |
| `subject` | `TEXT` | No | Auto-generated from topic/subtopic if blank. |
| `body` | `TEXT` | No | Full interaction notes. |
| `occurred_at` | `TIMESTAMPTZ` | No | When it happened. |
| `due_at` | `TIMESTAMPTZ` | No | For planned interactions: scheduled time. |
| `duration_min` | `INTEGER` | No | Duration in minutes (for calls, meetings). |
| `owner` | `UUID` (FK) | No | Agent responsible for this interaction. |
| `demand_topic_id` / `demand_subtopic_id` | `UUID` (FK) | No | Categorizes the subject of the demand/request. |
| `request_mood_id` / `response_mood_id` | `UUID` (FK) | No | Sentiment tags for quality monitoring. |
| `is_actionable` | `BOOLEAN` | Yes | Whether this interaction requires a follow-up action (creates a `crm_task`). |
| `first_response_at` / `resolved_at` | `TIMESTAMPTZ` | No | SLA tracking timestamps. |

**`crm_task` table:** Actionable tasks linked to interactions or objects, with `status`, `priority`, `due_at`, and `assignee` (owner).

> **Implementation note:** In the current frontend, private provider notes are operationally visible before full CRM timelines/tasks. Treat the D1 backend schema as implemented, but the D1 workspace UX as partially wired.

---

### Panel D2 — Relations & Attachments (`object_org_link`, `actor_object_role`, `object_relation`)

**Concept:** Three distinct relation types serving different purposes:
- `object_org_link`: Links an object to its institutional publisher (ORG).
- `actor_object_role`: Links a person/operator (ACTOR) to an object with a business role.
- `object_relation`: Object-to-object semantic relations (e.g., "based at site", "uses itinerary").

**Business Purpose:** Establishes editorial ownership, operational responsibility, and geographic/functional connections between objects.

**`object_org_link` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | The object being linked. |
| `org_object_id` | `TEXT` (FK) | Yes | The ORG (must be an object of type `ORG`). |
| `role_id` | `UUID` (FK → `ref_org_role`) | Yes | Role of the ORG in relation to the object (e.g., `publisher`, `partner`). |
| `is_primary` | `BOOLEAN` | No | At most one primary ORG per object (the SIT publisher). |
| `note` | `TEXT` | No | Internal context. |

**`actor_object_role` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `actor_id` | `UUID` (FK → `actor`) | Yes | The person or operator. |
| `object_id` | `TEXT` (FK) | Yes | The object they are connected to. |
| `role_id` | `UUID` (FK → `ref_actor_role`) | Yes | Their role (e.g., `operator`, `guide`, `manager`, `contact`). |
| `is_primary` | `BOOLEAN` | No | At most one primary actor per (object, role). |
| `valid_from` / `valid_to` | `DATE` | No | Role validity period (e.g., seasonal operator). |
| `visibility` | `TEXT` | Yes | `public`, `private`, `partners`. Controls public exposure. |
| `note` | `TEXT` | No | Context note. |

**`object_relation` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `source_object_id` | `TEXT` (FK) | Yes | The object initiating the relation. |
| `target_object_id` | `TEXT` (FK) | Yes | The object being related to. Cannot be the same as source. |
| `relation_type_id` | `UUID` (FK → `ref_object_relation_type`) | Yes | Semantic type of the relation (e.g., `based_at_site`, `uses_itinerary`, `child_of`). |
| `distance_m` | `NUMERIC(10,2)` | No | Physical distance in meters (relevant for proximity relations). |
| `note` | `TEXT` | No | Context. |
| `position` | `INTEGER` | No | Display order. |

---

### Panel D3 — Memberships (`object_membership`)

**Concept:** Tracks an object's (or an entire ORG's) subscription status with the Office de Tourisme, across campaigns and tiers.

**Business Purpose:** Membership status directly controls `object.commercial_visibility` via a database trigger. An object with a `paid` or `invoiced` membership is `active`; a `lapsed` membership sets the object to `lapsed`, removing it from commercial channels.

**`object_membership` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `org_object_id` | `TEXT` (FK) | Yes | The ORG that manages this membership (the Office de Tourisme). |
| `object_id` | `TEXT` (FK) | No | If set, the membership applies to a specific object. If null, applies to all objects under the ORG. |
| `campaign_id` | `UUID` (FK → `ref_code_membership_campaign`) | Yes | The membership campaign (annual subscription, special program, etc.). |
| `tier_id` | `UUID` (FK → `ref_code_membership_tier`) | Yes | Membership tier (basic, premium, gold, etc.). |
| `status` | `TEXT` | Yes | Lifecycle: `prospect`, `invoiced`, `paid`, `canceled`, `lapsed`. Triggers `commercial_visibility` update. |
| `starts_at` / `ends_at` | `DATE` | No | Validity dates. |
| `payment_date` | `DATE` | No | When payment was received. |
| `metadata` | `JSONB` | No | Additional billing or CRM metadata. |

---

### Panel D4 — Customer Reviews (`object_review`)

**Concept:** Imported review data from external platforms (TripAdvisor, Google, Booking.com, etc.). Read-only in the editorial sense—not written by Bertel users.

**Business Purpose:** Displays reputation signals to agents and contributes to `cached_rating` and `cached_review_count` for search ranking and listings.

**`object_review` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Reviewed object. |
| `source_id` | `UUID` (FK → `ref_review_source`) | Yes | Platform the review came from. |
| `external_id` | `TEXT` | No | Platform's ID for the review (deduplication). |
| `rating` | `NUMERIC(3,2)` | No | Numeric rating (0–5). |
| `rating_max` | `INTEGER` | No | Maximum rating on this platform (default: 5). |
| `title` / `content` | `TEXT` | No | Review text. |
| `author_name` / `author_avatar_url` | `TEXT` | No | Reviewer identity. |
| `review_date` / `visit_date` | `DATE` | No | When written / when the visit occurred. |
| `traveler_type` | `TEXT` | No | Traveler profile category (family, couple, solo, etc.). |
| `helpful_count` | `INTEGER` | No | Platform helpfulness votes. |
| `response` / `response_date` | `TEXT` / `DATE` | No | Owner's public response. |
| `is_published` | `BOOLEAN` | No | Whether to display this review in the UI. |
| `raw_data` | `JSONB` | No | Full original payload from the platform for auditability. |

---

### Panel D5 — Quality & Incidents (`audit_template`, `audit_criteria`, `audit_session`, `audit_result`, `incident_report`)

**Concept:** Structured quality audits against defined criteria templates, and a separate incident reporting system for field reports.

**Business Purpose:** Quality audits allow the Office de Tourisme to score and certify providers against official or internal criteria. Incidents capture real-world problems (trail closure, safety hazard, cleanliness issue) reported by agents or the public.

**`audit_template` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `code` | `TEXT` | No | Optional template code. |
| `name` | `TEXT` | Yes | Human-readable template name. |
| `scheme_id` | `UUID` (FK → `ref_classification_scheme`) | Yes | Classification scheme this template scores against. |
| `classification_value_id` | `UUID` (FK → `ref_classification_value`) | No | Specific classification value (e.g., star level) the template targets. |
| `passing_score_required` | `INTEGER` | Yes | Minimum total score required to pass. Default: `0`. |
| `is_active` | `BOOLEAN` | Yes | Whether this template is available for new audit sessions. Default: `true`. |
| `metadata` | `JSONB` | No | Extension data (scoring weights, methodology reference, etc.). |

**`audit_criteria` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `template_id` | `UUID` (FK → `audit_template`) | Yes | Parent template this criterion belongs to. |
| `code` | `TEXT` | Yes | Unique code within its template. |
| `question` | `TEXT` | Yes | The criterion text / question the auditor evaluates. |
| `max_points` | `INTEGER` | Yes | Maximum points awardable (CHECK `> 0`). |
| `is_mandatory` | `BOOLEAN` | Yes | Whether this criterion is mandatory. Default: `false`. |
| `position` | `INTEGER` | Yes | Display order within the template. Default: `0`. |
| `metadata` | `JSONB` | No | Extension data. |

> **Audit flow:** An `audit_session` references a template and an object. Each `audit_result` row scores one criterion within the session. Admin-only access via RLS.

**`audit_session` table (one audit execution):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Object being audited. |
| `template_id` | `UUID` (FK → `audit_template`) | Yes | Audit methodology used. |
| `auditor_id` | `UUID` (FK → `auth.users`) | No | Auditor who performed the visit or review. |
| `audit_date` | `DATE` | Yes | Audit date. Default: current date. |
| `total_score` | `INTEGER` | Yes | Aggregated score for the session. |
| `status` | `TEXT` | Yes | Lifecycle: `draft`, `completed`, `certified`, `failed`. |
| `certified_at` | `TIMESTAMPTZ` | No | When the audit led to certification. |
| `metadata` | `JSONB` | No | Session-specific audit context. |

**`audit_result` table (criterion scoring lines):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `session_id` | `UUID` (FK) | Yes | Parent audit session. |
| `criteria_id` | `UUID` (FK) | Yes | Criterion being scored. |
| `points_awarded` | `INTEGER` | Yes | Score given to this criterion. |
| `auditor_note` | `TEXT` | No | Qualitative justification or follow-up note. |

**`incident_report` table (key fields):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Object the incident concerns. |
| `category_id` | `UUID` (FK) | Yes | Incident category (safety, cleanliness, information, etc.). |
| `severity` | `TEXT` | Yes | `low`, `medium`, `critical`. |
| `status` | `TEXT` | Yes | `new`, `in_progress`, `resolved`, `rejected`. |
| `geom` | `GEOGRAPHY(POINT)` | No | GPS location of the incident. |
| `description` | `TEXT` | No | Incident description. |
| `reporter_email` / `reporter_name` | `TEXT` | No | Contact details of the reporter. |
| `media_urls` | `TEXT[]` | No | Photos or videos documenting the incident. |
| `crm_task_id` / `crm_interaction_id` | `UUID` (FK) | No | Auto-linked CRM artifacts (created by trigger on insert). |

---

### Panel D6 — Legal & Compliance (`object_legal`, `ref_legal_type`)

**Concept:** A unified legal record store for licenses, registrations, insurance certificates, and regulatory documents.

**Business Purpose:** Enables the Office de Tourisme to track compliance status for each object, receive alerts for expiring documents, and produce compliance reports. Visibility is restricted by type: some legal data is public (SIRET, tourist tax authorization), other data is internal only.

**`ref_legal_type` table:** Legal requirement catalog used to define which document or identifier is being tracked. Key governance fields are `code`, `name`, `category`, `is_required`, `is_public`, and `review_interval_days`, which together drive compliance dashboards, expiry monitoring cadence, and what may surface publicly. **Establishment identity:** only `siret` is required per object; `siren` is optional (derivable from the first 9 digits of SIRET) — do not store both as separate active rows.

**`object_legal` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Object the legal record belongs to. |
| `type_id` | `UUID` (FK → `ref_legal_type`) | Yes | Type of legal record (SIRET, insurance, accommodation license, etc.). |
| `value` | `JSONB` | Yes | Flexible storage: the actual value (number, text, structured data depending on type). |
| `document_id` | `UUID` (FK → `ref_document`) | No | Link to the physical document. |
| `valid_from` | `DATE` | Yes | Start of validity. Default: today. |
| `valid_to` | `DATE` | No | End of validity. Required if `validity_mode = 'fixed_end_date'`. |
| `validity_mode` | enum | Yes | `forever` (open-ended), `tacit_renewal` (valid unless revoked), `fixed_end_date` (requires `valid_to`). |
| `status` | `TEXT` | No | `active`, `expired`, `suspended`, `revoked`, `requested`. |
| `document_requested_at` / `document_delivered_at` | `TIMESTAMPTZ` | No | Document request/delivery tracking for compliance workflows. |
| `note` | `TEXT` | No | Internal compliance notes. |

**Legal projection views (read surfaces):**

| View | Purpose | Security |
|------|---------|----------|
| `v_active_legal_records` | Denormalized projection: `object_legal` ⋈ `object` ⋈ `ref_legal_type`. Exposes `object_name`/`object_type`, legal `type_code`/`type_name`/`category`, the record `value`, dates, `status`, request/delivery timestamps, and a computed `days_until_expiry` (`valid_to − CURRENT_DATE`, NULL when open-ended). Despite the name it is **not** filtered to `status='active'` — it is the flat reader the compliance surfaces build on. | `security_invoker = true` — runs with the **caller's** privileges, so the underlying `object_legal` RLS read gate (`can_read_extended`) applies (no RLS bypass). |
| `v_expiring_legal_records` | `v_active_legal_records` filtered to records expiring within the next 30 days (`valid_to` between `CURRENT_DATE` and `CURRENT_DATE + 30d`), ordered by `valid_to`. Drives expiry alerts / compliance dashboards. | Inherits `security_invoker` through its base view. |

---

## 3. Conditional Modules by Object Type

These panels only appear when the `object_type` matches.

---

### Module E1 — Itinerary (`ITI` type) — `object_iti`, `object_iti_stage`, `object_iti_stage_media`, `object_iti_section`, `object_iti_info`, `object_iti_profile`, `object_iti_practice`, `object_iti_associated_object`, `ref_iti_assoc_role`

**`object_iti` table (1:1):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `distance_km` | `DECIMAL(8,2)` | No | Total distance in kilometers. |
| `duration_min` | `INTEGER` | No | Estimated completion time in **minutes** (greenfield retype from `duration_hours`; `CHECK > 0`). |
| `difficulty_level` | `INTEGER (1–5)` | No | 1 = easy, 5 = expert. |
| `elevation_gain` | `INTEGER` | No | Total positive elevation (ascent) in metres. |
| `elevation_loss` | `INTEGER` | No | Total negative elevation (descent) in metres. |
| `is_loop` | `BOOLEAN` | No | Whether the trail returns to its starting point. |
| `geom` | `GEOGRAPHY(LINESTRING)` | No | Full trace geometry. Powers the map display and GPX export. |
| `cached_gpx` / `cached_kml` | `TEXT` | No | Pre-generated export formats. Auto-regenerated on geometry change. |
| `open_status` | `TEXT` | No | Current trail status: `open`, `closed`, `partially_closed`, `warning`. |
| `status_note` | `TEXT` | No | Human-readable note explaining the status (e.g., storm damage on section 3). |
| `status_document_id` | `UUID` (FK) | No | Official document backing the status change. |

> **Editor write model (2026-06-04, §28):** the **summary** fields above are saved by the editor via a **direct `object_iti` upsert** (`bertel-tourism-ui/src/services/object-workspace.ts` → `buildItineraryUpsertPayload`): `duration_min` (minutes), `elevation_gain` (ascent), `elevation_loss` (descent). **`geom` / `cached_gpx` stay read-only** — no editor write contract yet. `api.save_object_itinerary_nested(text, jsonb)` exists for nested rows (info, stages, sections, profile, associated objects) but **stages are not wired in the save dispatcher yet** (Phase 1 deferred — RPC delete-all-then-reinsert; see `lot1_mapping_decisions.md` §28). The explorer itinerary filter keeps its public contract in **hours** (`duration_min_h` / `duration_max_h`) and converts to minutes internally (`× 60`) in `api.get_filtered_object_ids`.

Additional ITI sub-tables:
- `object_iti_practice` (M:N): Sports practices applicable to this trail (hiking, mountain bike, horse riding, etc.)
- `object_iti_stage`: Named waypoints with coordinates and descriptions
- `object_iti_stage_media`: Photos attached to specific waypoints
- `object_iti_section`: Geometric sub-segments of the trace
- `object_iti_info`: Access instructions, ambiance, parking, required equipment, child-friendliness
- `object_iti_profile`: Elevation profile data points (position_m, elevation_m)
- `object_iti_associated_object`: Other objects associated to this trail by role (trailhead, viewpoint, parking, etc.)
- `ref_iti_assoc_role`: Controlled vocabulary for those association roles

---

### Module E2 — Supervised Activity (`ACT` type) — `object_act`

An ACT is a **commercial, supervised, bookable activity** (guided hike, surf lesson, kayak tour). It is distinct from: PNA (the physical site), ITI (the route), FMA (a dated event).

**`object_act` table (1:1):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `duration_min` | `INTEGER` | No | Session duration in minutes. Must be > 0. |
| `min_participants` | `SMALLINT` | No | Minimum group size required to run the activity. |
| `max_participants` | `SMALLINT` | No | Maximum group size. Must be ≥ `min_participants`. |
| `difficulty_level` | `SMALLINT (1–5)` | No | Physical difficulty of the activity. |
| `guide_required` | `BOOLEAN` | Yes | Whether a licensed guide is mandatory. Default: `true`. |
| `min_age` | `SMALLINT` | No | Minimum participant age. |
| `equipment_provided` | `BOOLEAN` | Yes | Whether the operator provides required equipment. Default: `false`. |

> **Invariant:** The operator of an ACT must be an ACTOR (`actor_object_role`), never an ORG. The meetup location is stored in `object_location`. Links to a physical site or trail are stored in `object_relation`.

> ✅ **Security gap closed (2026-06-04):** Earlier, unlike every other object-child table, `object_act` shipped with **RLS disabled** and zero policies (confirmed in both the live DB and `rls_policies.sql` — it was never added), so it was directly readable/writable through PostgREST by any role, bypassing the gates protecting its siblings. Fixed by **`migration_object_act_rls.sql`**: `ENABLE ROW LEVEL SECURITY` + `read_object_act` (`api.can_read_object`) + `canonical_write_object_act` (`api.user_can_write_object_canonical`, USING + WITH CHECK), keeping `anon`/`authenticated` EXECUTE on the write predicate (the P0.3 gotcha). Applied to live and folded into the fresh-apply manifest (step 8g) with a behavioral test (`tests/test_object_act_rls.sql`). See Appendix F.

---

### Module E3 — Event / Festival (`FMA` type) — `object_fma`, `object_fma_occurrence`

**`object_fma` table (1:1):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `event_start_date` / `event_end_date` | `DATE` | No | Primary date range of the event. |
| `event_start_time` / `event_end_time` | `TIME` | No | Daily start/end times. |
| `is_recurring` | `BOOLEAN` | No | Whether the event repeats (e.g., weekly market). |
| `recurrence_pattern` | `TEXT` | No | RRULE or text description of the recurrence. |

`object_fma_occurrence`: Individual dated instances for recurring events, each with a `start_at`, `end_at`, and optional `state` (canceled, postponed, etc.).

---

### Module E4 — Restaurant Menus (`RES` type) — `object_menu`, `object_menu_item`

**`object_menu` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `object_id` | `TEXT` (FK) | Yes | Parent restaurant. |
| `category_id` | `UUID` (FK → `ref_code_menu_category`) | No | Menu category (lunch, dinner, cocktail, etc.). |
| `name` | `TEXT` | Yes | Menu name (e.g., "Menu Gastronome", "Carte du jour"). |
| `description` | `TEXT` | No | Menu description. |
| `is_active` | `BOOLEAN` | Yes | Whether this menu is currently offered. |
| `visibility` | `TEXT` | No | `public`, `private`, `partners`. |
| `position` | `INTEGER` | No | Display order. |

**`object_menu_item` table:** Individual dishes/items, each with `name`, `description`, `price`, `currency`, `kind_id` (price kind), `unit_id`, optional `media_id`, and `is_available`.

Menu item sub-tables:
- `object_menu_item_dietary_tag` (M:N): Dietary tags (vegan, halal, organic, etc.)
- `object_menu_item_allergen` (M:N): Allergen declarations (dairy, gluten, nuts, etc.)
- `object_menu_item_cuisine_type` (M:N): Cuisine type tags (Creole, French, Chinese, etc.)
- `object_menu_item_media` (M:N): Photos of the dish

---

### Module E5 — Rooms / Accommodation Units (`HOT`, `HPA`, `HLO`, `CAMP` types) — `object_room_type`

**`object_room_type` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `code` | `TEXT` | Yes | Internal code for this room type. Unique per object. |
| `room_type_id` | `UUID` (FK → `ref_code` `room_type` domain) | No | Optional link to the canonical room-type vocabulary (added 2026-05-21, migration `room_type_ref`). |
| `name` | `TEXT` | Yes | Display name (e.g., "Superior Double", "Studio"). `name_i18n` for translations. |
| `description` | `TEXT` | No | Room description. `description_i18n` for translations. |
| `capacity_adults` / `capacity_children` / `capacity_total` | `INTEGER` | No | Occupancy caps. |
| `size_sqm` | `NUMERIC(6,2)` | No | Surface area in square meters. |
| `bed_config` | `TEXT` | No | Bed configuration description (e.g., "1 king bed or 2 twin beds"). `bed_config_i18n` stores translations. |
| `total_rooms` | `INTEGER` | No | Number of this room type available. Default: 1. |
| `floor_level` | `INTEGER` | No | Floor number. |
| `view_type_id` | `UUID` (FK) | No | View category (sea, garden, city, mountain, etc.). |
| `base_price` | `NUMERIC(12,2)` | No | Base nightly rate. |
| `currency` | `TEXT` | No | Currency of the base price. Default: `EUR`. |
| `is_accessible` | `BOOLEAN` | No | Whether this room type meets accessibility standards. |
| `is_published` | `BOOLEAN` | No | Whether visible in public outputs. |
| `position` | `INTEGER` | No | Display order among room types. Default: `0`. |
| `extra` | `JSONB` | No | Extension field for room-type-specific metadata. |

Sub-tables:
- `object_room_type_amenity` (M:N): In-room amenities
- `object_room_type_media` (M:N): Room photos

---

### Module E6 — MICE / Meeting Rooms (`HOT`, and others) — `object_meeting_room`, `meeting_room_equipment`

**`object_meeting_room` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `name` | `TEXT` | No | Room name. `name_i18n` for translations. |
| `area_m2` | `NUMERIC(8,2)` | No | Surface area in square meters. |
| `cap_theatre` | `INTEGER` | No | Theatre-style seating capacity. |
| `cap_u` | `INTEGER` | No | U-shape seating capacity. |
| `cap_classroom` | `INTEGER` | No | Classroom-style seating capacity. |
| `cap_boardroom` | `INTEGER` | No | Boardroom seating capacity. |

`meeting_room_equipment` (M:N): Audio/video and tech equipment available in the room (projector, videoconference, whiteboard, etc.).

---

## 4. Relational Complexities

### 4.1 Object-to-ORG (Publisher) Link

```
object  ──(object_org_link)──  object[ORG]
         role: publisher
```

An Object belongs to a single primary ORG publisher (the entity that manages its data, typically an Office de Tourisme). This is enforced by a partial unique index on `object_org_link(object_id) WHERE is_primary`. Multiple secondary ORG links are allowed for partnerships.

### 4.2 Object-to-ACTOR (Operator) Link

```
object  ──(actor_object_role)──  actor
         role: operator / guide / manager / contact
```

An ACTOR is a person or commercial operator—never an institutional ORG. The canonical ACT pattern explicitly requires an ACTOR as operator. An Actor has its own contact channels (`actor_channel`) and RGPD consent records (`actor_consent`).

### 4.3 Object-to-Object Relations

```
object (source) ──(object_relation)──  object (target)
                  relation_type: based_at_site
                               | uses_itinerary
                               | child_of
                               | ...
```

Typed semantic relations between objects. Used for: ACT → PNA site, ACT → ITI trail, FMA → LOI venue, etc.

### 4.4 Location Scope (Object vs. Place)

```
object_location.object_id   → main GPS/address of the object itself
object_location.place_id    → GPS/address of a named sub-place
```

The `chk_object_or_place` constraint ensures exactly one of these is set. A restaurant's kitchen, dining room, and terrace can each have their own `object_place` record with its own `object_location` and `object_place_description`.

### 4.5 Description Scope (Object vs. ORG)

```
object_description.org_object_id IS NULL   → canonical description for all contexts
object_description.org_object_id IS NOT NULL → org-specific override (one per org)
```

Allows an ORG to maintain a customized description of an object for their specific publication, without overwriting the canonical version.

### 4.6 Membership → Commercial Visibility Cascade

```
object_membership.status (paid/invoiced) → object.commercial_visibility = 'active'
object_membership.status (lapsed)         → object.commercial_visibility = 'lapsed'
```

This cascade is implemented as a database trigger (`trg_membership_status_transition`). It applies to both object-level memberships and ORG-wide memberships (which propagate to all objects linked to the ORG via `object_org_link`).

### 4.7 Pending Changes → `is_editing` Flag

```
pending_change (status=pending, object_id=X)  → object[X].is_editing = TRUE
pending_change (no more pending for object X)  → object[X].is_editing = FALSE
```

Managed by triggers on `pending_change` INSERT/UPDATE/DELETE. The `is_editing` flag enables the UI to display a moderation-in-progress indicator on the object card.

---

## 5. Supporting Entities

These tables are not part of the Object workspace panels but are critical infrastructure that Objects depend on.

---

### 5.1 — Actor Ecosystem (`actor`, `actor_channel`, `actor_consent`)

**Concept:** An Actor is a person or commercial operator — never an institutional ORG. Actors are the human counterparts linked to Objects via `actor_object_role` (Panel D2). They have their own contact channels and RGPD consent records.

**`actor` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `display_name` | `TEXT` | Yes | Full display name. |
| `first_name` | `TEXT` | No | Given name. |
| `last_name` | `TEXT` | No | Family name. |
| `gender` | `TEXT` | No | Gender indicator. |
| `extra` | `JSONB` | No | Extension data. |
| `display_name_normalized` | `TEXT` (generated) | — | `immutable_unaccent(lower(display_name))`. For search. |
| `first_name_normalized` | `TEXT` (generated) | — | Normalized first name (null-safe). |
| `last_name_normalized` | `TEXT` (generated) | — | Normalized last name (null-safe). |
| `created_by` / `updated_by` | `UUID` (FK → `auth.users`) | No | Audit trail. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Yes | Timestamps. |

**`actor_channel` table (actor's contact channels):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `actor_id` | `UUID` (FK → `actor`) | Yes | Parent actor. |
| `kind_id` | `UUID` (FK → `ref_code_contact_kind`) | Yes | Channel type (phone, email, etc.). |
| `value` | `TEXT` | Yes | Contact value. Non-empty (trimmed). Email format enforced by trigger when kind=email. |
| `is_primary` | `BOOLEAN` | No | At most one primary per (actor, kind). Partial unique index. |
| `role_id` | `UUID` (FK → `ref_contact_role`) | No | Contextual role. |
| `position` | `INTEGER` | No | Display order. Default: 0. |
| `extra` | `JSONB` | No | Extension data. |

> **Unique constraint:** `(actor_id, kind_id, value)` — an actor cannot have duplicate contact entries.

**`actor_consent` table (RGPD consent per channel):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `actor_id` | `UUID` (FK → `actor`) | Yes | PK part 1. |
| `channel` | `crm_consent_channel` (enum) | Yes | PK part 2. Channel: `email`, `phone`, `sms`, `whatsapp`, `postal`. |
| `consent_given` | `BOOLEAN` | Yes | Whether the actor has given consent for this channel. |
| `timestamp` | `TIMESTAMPTZ` | Yes | When consent was given or withdrawn. |
| `source` | `TEXT` | No | How consent was collected (form, verbal, etc.). |
| `document_id` | `UUID` (FK → `ref_document`) | No | Supporting proof document. |

---

### 5.2 — User & Organization (`app_user_profile`, `user_org_membership`, `ref_org_business_role`, `ref_org_admin_role`)

**Concept:** Application-level user identity and organizational membership. A user authenticates via Supabase Auth (`auth.users`) and has an `app_user_profile` for application-specific settings. Users belong to ORGs via `user_org_membership`.

**Business Purpose:** Drives the platform's multi-tenant model. A tourism agent sees only data for their ORG unless their ORG is configured for wider published-data visibility. Platform owners/super_admins see everything. The org membership system enforces "one active ORG per tourism_agent" while exempting owner/super_admin roles.

**`app_user_profile` table (1:1 with `auth.users`):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` (PK/FK → `auth.users`) | Yes | User ID from Supabase Auth. |
| `display_name` | `TEXT` | No | User's display name in the app. |
| `avatar_url` | `TEXT` | No | Profile picture URL. |
| `locale` | `TEXT` | Yes | UI locale. Default: `fr`. |
| `timezone` | `TEXT` | Yes | IANA timezone. Default: `Indian/Reunion`. |
| `role` | `TEXT` | No | Platform role: `owner`, `super_admin`, `tourism_agent`. Null = no special role. Role escalation to owner/super_admin restricted by trigger to existing owners only. |
| `actor_id` | `UUID` (FK → `actor`) | No | Optional 1:1 link to the human actor represented by this authenticated user. Partial unique index prevents one actor from being linked to multiple users. |
| `lang_prefs` | `TEXT[]` | Yes | Ordered list of preferred languages. Default: `['fr','en']`. Used for i18n fallback in API responses. |
| `preferences` | `JSONB` | Yes | User preferences (UI settings, notification prefs, etc.). Default: `{}`. GIN-indexed. |

**`user_org_membership` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `user_id` | `UUID` (FK → `auth.users`) | Yes | The user. |
| `org_object_id` | `TEXT` (FK → `object`) | Yes | The ORG object. Must be of `object_type = 'ORG'` (enforced by trigger `check_membership_org_type`). |
| `is_active` | `BOOLEAN` | Yes | Whether this membership is currently active. Default: `true`. |
| `invited_by` | `UUID` (FK → `auth.users`) | No | User who sent the invitation. |
| `invited_at` | `TIMESTAMPTZ` | No | Invitation timestamp. |
| `activated_at` | `TIMESTAMPTZ` | No | When the membership was activated. |
| `deactivated_at` | `TIMESTAMPTZ` | No | When the membership was deactivated. |

> **Constraint:** A `tourism_agent` can have only one active ORG membership at a time (enforced by trigger `enforce_single_active_org_membership` with `pg_advisory_xact_lock` for concurrency safety). `owner` and `super_admin` roles are exempt from this constraint.

**`ref_org_business_role` table:** Catalog of business roles within an ORG (e.g., editor, contributor, viewer). Fields: `id`, `code`, `name`, `description`, `position`.

**`ref_org_admin_role` table:** Catalog of administrative roles with hierarchical `rank` INTEGER for anti-self-elevation rules (an admin cannot assign a role with rank ≥ their own). Fields: `id`, `code`, `name`, `description`, `rank`.

---

### 5.3 — Reference Documents (`ref_document`)

**Concept:** A registry of supporting documents (certificates, permits, proof files) referenced by multiple entities: `object_classification`, `object_legal`, `actor_consent`, `object_sustainability_action`, `object_iti.status_document_id`.

**`ref_document` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `url` | `TEXT` | Yes | Storage URL or external reference. Non-null. |
| `title` | `TEXT` | No | Document title. `title_i18n` (JSONB) for translations. |
| `issuer` | `TEXT` | No | Issuing authority or organization. `issuer_i18n` (JSONB) for translations. |
| `description` | `TEXT` | No | Free-text description. `description_i18n` (JSONB) for translations. |
| `icon_url` | `TEXT` | No | Optional icon / asset URL. |
| `position` | `INTEGER` | No | Display order. |
| `valid_from` / `valid_to` | `DATE` | No | Document validity period. |
| `extra` | `JSONB` | No | Extension field. (There is **no** `metadata` column — it is `extra`.) |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Yes | Timestamps. |

---

### 5.4 — Reference Data Architecture (`ref_code`, `ref_code_domain_registry`)

**Concept:** A single partitioned lookup table (`ref_code`) holds all taxonomy nodes, vocabulary terms, and controlled values. Each "domain" (e.g., `contact_kind`, `payment_method`, `hot_type`, `act_category`) is a LIST partition.

**Business Purpose:** Avoids table sprawl for dozens of small lookup tables. One table, one set of RLS policies, one set of indexes. Domains are registered in `ref_code_domain_registry`, which describes their purpose, taxonomy status, activity state, ordering, and target object type when relevant.

**`ref_code` table (partitioned by `domain`, LIST):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `domain` | `TEXT` | Yes | Partition key. Determines which vocabulary set this code belongs to. |
| `code` | `TEXT` | Yes | Unique normalized code within its domain. CHECK: `code = immutable_unaccent(lower(code))`. |
| `name` | `TEXT` | Yes | Human-readable label. |
| `description` | `TEXT` | No | Longer description. |
| `position` | `INTEGER` | No | Display order. |
| `icon_url` | `TEXT` | No | Icon for UI display. |
| `is_active` | `BOOLEAN` | Yes | Whether this code is available for selection. Default: `true`. |
| `is_assignable` | `BOOLEAN` | Yes | Whether this node may be directly assigned to an object. `false` means the node is structural only (e.g., taxonomy parent/root). |
| `valid_from` / `valid_to` | `DATE` | No | Validity period (e.g., seasonal codes). |
| `parent_id` | `UUID` (self-ref) | No | Hierarchical parent for tree-structured domains (taxonomy). |
| `metadata` | `JSONB` | No | Domain-specific extra data. |
| `name_i18n` / `description_i18n` | `JSONB` | No | Translations. |
| `name_normalized` | `TEXT` (generated) | — | `immutable_unaccent(lower(name))`. STORED. |
| `dow_number` | `SMALLINT` | No | Weekday number (1–7). Only for `weekday` domain. |

All physical `ref_code_*` partitions inherit the same columns, indexes, and RLS posture as `ref_code`; only the active domain changes.

**Current implementation domains:** `contact_kind`, `media_type`, `media_tag`, `social_network`, `weekday`, `language_level`, `amenity_family`, `payment_method`, `environment_tag`, `price_kind`, `price_unit`, `meeting_equipment`, `opening_schedule_type`, `iti_practice`, `menu_category`, `dietary_tag`, `allergen`, `cuisine_type`, `season_type`, `promotion_type`, `room_type`, `view_type`, `membership_tier`, `membership_campaign`, `incident_category`, `accommodation_type`, `activity_type`, `tourism_type`, `transport_type`, `service_type`, `event_type`, `client_type`, `destination_type`, `document_type`, `insurance_type`, `feedback_type`, `partnership_type`, `assistance_type`, `booking_status`, `package_type`, `demand_topic`, `demand_subtopic`, `mood`, and the default catch-all `other`.

**`ref_code_domain_registry` table:** Metadata catalog describing each domain. Key fields are:
- `domain`: primary key
- `name` / `description`: human-readable metadata
- `object_type`: optional single backend object type this domain primarily targets
- `is_hierarchical`: whether the domain has parent/child structure
- `is_taxonomy`: whether the domain participates in object taxonomy logic
- `position`: display order
- `is_active`: lifecycle flag
- `name_i18n` / `description_i18n`: translated labels
- `metadata`: extension payload

**`ref_code_taxonomy_closure` table:** Pre-computed closure table for hierarchical domains. Stores `(ancestor_id, descendant_id, depth)` triples to enable efficient ancestor/descendant queries without recursive CTEs at query time.

---

### 5.5 — Whitelabel Branding (`app_branding_settings`)

**Concept:** Singleton configuration table for platform visual identity (brand name, logo, color palette, per-object-type map marker styles).

**`app_branding_settings` table (singleton, `setting_key = 'default'`):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `setting_key` | `TEXT` (PK) | Yes | Always `'default'`. Singleton pattern. |
| `brand_name` | `TEXT` | No | Platform name. Default: `'Tourism UI'`. |
| `logo_storage_path` | `TEXT` | No | Supabase Storage path for the logo. |
| `logo_public_url` | `TEXT` | No | Public URL. CHECK: must match `https?://` or `/storage/v1/object/public/`. |
| `logo_mime_type` | `TEXT` | No | Allowed: `image/png`, `image/jpeg`, `image/webp`, `image/svg+xml`. |
| `primary_color` | `TEXT` | No | Hex color. Default: `#0C7D75`. CHECK: `^#[0-9A-Fa-f]{6}$`. |
| `accent_color` | `TEXT` | No | Default: `#E4703C`. |
| `text_color` | `TEXT` | No | Default: `#2B1F18`. |
| `background_color` | `TEXT` | No | Default: `#F7F0E8`. |
| `surface_color` | `TEXT` | No | Default: `#FFFAF4`. |
| `marker_styles` | `JSONB` | No | Per-object-type map marker config: `{ "HOT": { color, icon, mode, customSvg }, ... }`. Default: `{}`. |
| `extra` | `JSONB` | No | Extension data. Default: `{}`. |

> **API functions:** `api.get_public_branding()` (anon-accessible, returns name + colors only), `api.get_app_branding()` (authenticated, returns full payload including marker styles), `api.upsert_app_branding(...)` (platform admin only, 12 parameters including `p_clear_logo`).

---

### 5.6 — Generic Tags (`ref_tag`, `tag_link`)

**Concept:** A lightweight tagging system for free-form or curated labels on any entity. The current contract is slug-based and polymorphic.

**`ref_tag` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `slug` | `TEXT` | Yes | Unique normalized tag identifier used by filters and API payloads. Replaces the older `code` wording. |
| `name` | `TEXT` | Yes | Display label. |
| `description` | `TEXT` | No | Tag description. |
| `color` | `TEXT` | No | UI accent color returned in object resource payloads. |
| `icon` | `TEXT` | No | UI icon identifier returned in object resource payloads. |
| `icon_url` | `TEXT` | No | Optional icon asset URL returned in object resource payloads. |
| `position` | `INTEGER` | No | Sort order for curated tag lists. |
| `created_by` / `updated_by` | `UUID` (FK → `auth.users`) | No | Audit authorship. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Yes | Audit timestamps. |
| `extra` | `JSONB` | No | Extensible metadata. |
| `name_normalized` / `description_normalized` | generated `TEXT` | — | Search-oriented normalized helpers. |

**`tag_link` table (polymorphic M:N):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `id` | `UUID` | Yes | Primary key. |
| `tag_id` | `UUID` (FK → `ref_tag`) | Yes | The tag. |
| `target_table` | `TEXT` | Yes | Polymorphic target table name (e.g., `object`, `media`). |
| `target_pk` | `TEXT` | Yes | Primary-key value of the tagged row. |
| `created_by` | `UUID` (FK → `auth.users`) | No | Audit author. |
| `created_at` | `TIMESTAMPTZ` | Yes | Link creation timestamp. |
| `position` | `INTEGER` | Yes | Display order of the tag on its target (added 2026-05-21, migration `tag_link_position`; written by `api.save_object_workspace_tags`). Default: `0`. |
| `extra` | `JSONB` | No | Extensible metadata on the link itself. |

> **API payload note:** `api.get_object_resource()` returns enriched object tags as `[{ slug, name, color, icon, icon_url }]`. Explorer tag filters also match `ref_tag.slug`, not a legacy `code`.

---

### 5.7 — Capacity Applicability (`ref_capacity_metric`, `ref_capacity_applicability`)

**Concept:** Determines which capacity metrics are relevant for which object types. Without this, the UI would show "number of rooms" for a restaurant or "total seats" for a campsite.

**`ref_capacity_metric` table:** Metric catalog used by `object_capacity`. Key fields are `code`, `name`, `unit`, `icon_url`, `position`, and `description`. Examples include room count, seating capacity, berth count, or parking spaces.

**`ref_capacity_applicability` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `metric_id` | `UUID` (FK → `ref_capacity_metric`) | Yes | PK part 1. |
| `object_type` | `object_type` (enum) | Yes | PK part 2. The object type this metric applies to. |

---

### 5.8 — Translation Backbone (`ref_language`, `i18n_translation`)

**Concept:** Bertel uses two complementary translation patterns:
- Inline `_i18n` JSONB columns on domain tables where translated content is part of the canonical row contract.
- A generic `i18n_translation` table for other translatable surfaces that need centralized storage.

**Business Purpose:** Keeps object-facing payloads multilingual without forcing every table into the same storage model. Also protects against dual source-of-truth problems between JSONB inline translations and generic translation rows.

**`ref_language` table:** Language catalog used by review imports, actor/private-note language markers, and generic translation rows. Key fields are `code`, `name`, `native_name`, `icon_url`, and `position`.

**`i18n_translation` table:**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `target_table` | `TEXT` | Yes | Table being translated. |
| `target_pk` | `TEXT` | Yes | Primary key of the target row. |
| `target_column` | `TEXT` | Yes | Column being translated. |
| `language_id` | `UUID` (FK → `ref_language`) | Yes | Target language. |
| `value_text` | `TEXT` | No* | Text translation payload. |
| `value_json` | `JSONB` | No* | Structured translation payload. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Yes | Audit timestamps. |

\* At least one of `value_text` or `value_json` must be present.

> **Governance guard:** Trigger `validate_i18n_translation_target()` blocks rows that would create a second translation source for tables already using dedicated `_i18n` JSONB columns.

---

### 5.9 — Access Scope, Role Assignment & Explicit Permissions (`user_org_business_role`, `user_org_admin_role`, `org_config`, `ref_permission`, `org_permission`, `user_permission`)

**Concept:** Access control is intentionally split into orthogonal layers:
- **Membership scope:** which ORG a user belongs to
- **Role labels:** business and admin roles attached to that membership
- **Explicit permissions:** grantable actions that do not automatically derive from role names

**Business Purpose:** Prevents role-title inflation from becoming a hidden permission system. A user may be an "editor" or local admin and still need an explicit permission such as `create_object` or `publish_object`.

**`user_org_business_role` / `user_org_admin_role` tables:** Assignment tables linking a membership to one active business role and one active admin role at most. Each row records `membership_id`, `role_id`, `is_active`, `assigned_by`, and `assigned_at`.

**`org_config` table (one row per ORG):**

| Field | Type | Required | Purpose |
|-------|------|----------|---------|
| `org_object_id` | `TEXT` (FK → `object`) | Yes | The ORG this config belongs to. Must point to `object_type = 'ORG'`. |
| `access_scope` | `TEXT` | Yes | Scope mode: `own_objects_only` or `all_published`. Controls whether members can read only their own ORG perimeter or all published external objects as well. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | Yes | Audit timestamps. |

**`ref_permission` table:** Permission catalog. Key columns are `code`, `name`, `category`, `description`, and `is_active`. Categories are check-constrained (`content`, `crm`, `team`, `media`) instead of ENUM-based to keep migration flexibility.

**`org_permission` table:** ORG-wide permission grants inherited by all active members of that ORG. Unique on `(org_object_id, permission_id)` and soft-revocable via `is_active`.

**`user_permission` table:** Direct user-level additive grants. Unique on `(user_id, permission_id)` and evaluated ahead of ORG grants by `api.user_has_permission()`.

> **Key invariants:** Admin rank does not bypass explicit permissions. `org_config.access_scope = 'all_published'` widens read scope only; it does not create write rights on external objects.
>
> **Operational surface:** These tables are administered via dedicated SECURITY DEFINER RPCs such as `api.rpc_upsert_membership()`, `api.rpc_deactivate_membership()`, `api.rpc_set_business_role()`, `api.rpc_set_admin_role()`, `api.rpc_revoke_admin_role()`, `api.rpc_grant_org_permission()`, `api.rpc_revoke_org_permission()`, `api.rpc_grant_user_permission()`, and `api.rpc_revoke_user_permission()`.

---

### 5.10 — Supplemental Reference Tables

These tables are smaller than the core object panels but are still architecturally important because they carry the controlled vocabularies that shape joins, filters, and business meaning.

| Table | Purpose | Key semantics |
|-------|---------|---------------|
| `ref_contact_role` | Context role for a contact channel | Labels such as reservation desk, management, reception. |
| `ref_amenity` | Canonical amenity catalog | Adds `family_id` and `scope` (`object`, `meeting_room`, `both`) so the same concept can be reused consistently. |
| `ref_review_source` | External review source registry | Names, icons, and base URLs for imported review platforms. |
| `ref_actor_role` | Controlled role list for `actor_object_role` | Defines semantic person-to-object relationships such as owner, manager, guide, chef. |
| `ref_object_relation_type` | Controlled relation list for `object_relation` | Defines typed object-to-object semantics such as child/parent, based_at_site, uses_itinerary. |
| `ref_iti_assoc_role` | Controlled relation list for itinerary-associated objects | Distinguishes trailhead, parking, viewpoint, service point, and similar route-linked objects. |
| `ref_sustainability_action_category` | Grouping layer for sustainability actions | Organizes the `ref_sustainability_action` catalog into business-friendly buckets. |
| `ref_sustainability_action` | Canonical sustainability action catalog (V5) | Carries `category_id`, `group_id` (→ `ref_sustainability_action_group`), `code`, `label`, `external_code`, `action_ui_priority`, `sort_order`. The atom assigned via `object_sustainability_action` (Panel C3). |
| `ref_sustainability_action_group` | Mid-level grouping within a category (added post-2026-05-26) | Buckets actions under a category for UI grouping. ⚠️ RLS is currently **disabled** on this table (see §8). |
| `ref_classification_scheme` / `ref_classification_value` | Classification / label vocabulary | Schemes (`is_distinction`, `selection`, `display_group`) and their values (`ordinal`, `parent_id`) consumed by `object_classification` (Panels A2 / C2). |
| `ref_classification_equivalent_action` / `ref_classification_equivalent_group` | Label ↔ action/group equivalence (added post-2026-05-26) | Power "or-equivalent" label search expansion — a classification scheme can be satisfied by equivalent sustainability actions/groups. Surfaced through views `v_object_classification_or_equivalent_scheme` (ranked admission) and `v_object_classification_coverage` (per-scheme coverage %). ⚠️ RLS currently **disabled** on both (see §8). |

---

## 6. Enum Catalog

All custom PostgreSQL ENUM types used in the schema.

| Enum | Values | Used by |
|------|--------|---------|
| `object_type` | `RES`, `PCU`, `PNA`, `ORG`, `ITI`, `VIL`, `HPA`, `ASC`, `COM`, `HOT`, `HLO`, `LOI`, `FMA`, `CAMP`, `PSV`, `RVA`, `ACT`, `SPU`, `PRD` | `object.object_type`, `ref_capacity_applicability.object_type` |
| `object_status` | `draft`, `published`, `archived`, `hidden` | `object.status` |
| `crm_interaction_type` | `call`, `email`, `meeting`, `visit`, `whatsapp`, `sms`, `note`, `other` | `crm_interaction.interaction_type` |
| `crm_direction` | `inbound`, `outbound`, `internal` | `crm_interaction.direction` |
| `crm_status` | `planned`, `done`, `canceled` | `crm_interaction.status` |
| `crm_task_status` | `todo`, `in_progress`, `done`, `canceled`, `blocked` | `crm_task.status` |
| `crm_task_priority` | `low`, `medium`, `high`, `urgent` | `crm_task.priority` |
| `crm_consent_channel` | `email`, `phone`, `sms`, `whatsapp`, `postal` | `actor_consent.channel` |
| `legal_validity_mode` | `forever`, `tacit_renewal`, `fixed_end_date` | `object_legal.validity_mode` |

**CHECK-constrained pseudo-enums** (not formal PostgreSQL types, but enforced by CHECK constraints):

| Field | Allowed values |
|-------|---------------|
| `object.commercial_visibility` | `active`, `lapsed`, `suspended` |
| `pending_change.action` | `insert`, `update`, `delete` |
| `object_description.visibility` | `public`, `private`, `partners` |
| `object_place_description.visibility` | `public`, `private`, `partners` |
| `media.visibility` | `public`, `private`, `partners` |
| `actor_object_role.visibility` | `public`, `private`, `partners` |
| `object_private_description.audience` | `private`, `partners` |
| `object_legal.status` | `active`, `expired`, `suspended`, `revoked`, `requested` |
| `object_classification.status` | `requested`, `granted`, `suspended`, `expired` |
| `pending_change.status` | `pending`, `approved`, `rejected`, `applied` |
| `audit_session.status` | `draft`, `completed`, `certified`, `failed` |
| `publication.status` | `planning`, `proofing`, `at_press`, `published` |
| `publication_object.workflow_status` | `selected`, `proof_sent`, `changes_requested`, `validated_bat`, `rejected` |
| `incident_report.severity` | `low`, `medium`, `critical` |
| `incident_report.status` | `new`, `in_progress`, `resolved`, `rejected` |
| `object_membership.status` | `prospect`, `invoiced`, `paid`, `canceled`, `lapsed` |
| `object_version.change_type` | `insert`, `update`, `delete` |
| `app_user_profile.role` | `owner`, `super_admin`, `tourism_agent` |
| `object_iti.open_status` | `open`, `closed`, `partially_closed`, `warning` |
| `object_private_description.category` | `general`, `important`, `urgent`, `internal`, `followup` |
| `media.kind` | `illustration`, `asset`, `logo` |
| `promotion.discount_type` | `percent`, `fixed_amount`, `free_item` |
| `ref_amenity.scope` | `object`, `meeting_room`, `both` |
| `org_config.access_scope` | `own_objects_only`, `all_published` |
| `ref_permission.category` | `content`, `crm`, `team`, `media` |

---

## 7. API Layer

The `api` schema exposes all data through PostgreSQL RPC functions, SECURITY DEFINER functions, and views consumed via Supabase/PostgREST. The frontend never queries tables directly for read operations — it calls RPCs.

---

### 7.1 — Explorer & Resource RPCs

| Function | Purpose | Key parameters |
|----------|---------|----------------|
| `api.list_object_resources_filtered_page()` | Primary explorer/search endpoint. Paginated, filterable list of object cards with geo, media, capacity data, and ranked-label metadata when requested. Delegates candidate resolution to `api.get_filtered_object_ids()`. | `p_cursor`, `p_lang_prefs[]`, `p_page_size`, `p_filters` (JSONB), `p_types[]`, `p_status[]`, `p_search`, `p_track_format`, `p_include_stages`, `p_stage_color`, `p_view` |
| `api.get_object_resource()` | Single object detail with block-composed payload sections (base, location, descriptions, contacts, media, pricing, legal, itinerary, render). | `p_object_id`, `p_lang_prefs[]`, `p_track_format`, `p_options` (JSONB: field/include shaping, org override, render/private toggles) |
| `api.get_object_with_deep_data()` | Single object with relational graph: parent objects, actors (with contacts), organizations (with contacts), and `open_now` (open or closed state of a published record, null when unknown). | `p_object_id`, `p_languages[]`, `p_options` |
| `api.get_objects_with_deep_data()` | Batch version (up to 100 IDs). | `p_object_ids[]`, `p_languages[]`, `p_include_media`, `p_filters` |
| `api.get_objects_by_type_with_deep_data()` | Paginated deep data by type. | `p_object_type`, `p_languages[]`, `p_include_media`, `p_filters`, `p_limit`, `p_offset` |
| `api.search_objects_with_deep_data()` | Full-text search with deep data. | `p_search_term`, `p_object_types[]`, `p_languages[]`, `p_include_media`, `p_filters`, `p_limit`, `p_offset` |
| `api.search_objects_by_label()` | Compatibility/specialized search by classification value UUID. Prefer `api.list_object_resources_filtered_page()` with `p_filters.label_scheme_ranked` for Explorer/search. Partial matches are sustainability-only and derive from equivalence/action-label mappings. | `p_label_value_id`, `p_include_partial`, `p_lang_prefs[]`, `p_limit`, `p_offset` |
| `api.list_objects_map_view()` | Map-optimized JSON surface returning `{ total, objects }`, where each object is built by `api.get_object_map_item()`. Spatial filters live inside `p_filters`, not top-level bbox args. | `p_types[]`, `p_status[]`, `p_filters`, `p_lang_prefs[]`, `p_limit`, `p_offset` |
| `api.list_objects_with_validated_changes_since()` | Objects with applied pending changes since a date. | `p_since` |

> **Related resource variants:** `api.list_object_resources_page()`, `api.list_object_resources_page_text()`, `api.list_object_resources_since_fast()`, `api.list_object_resources_since_fast_text()`, `api.list_object_resources_filtered_since_fast()`, `api.get_object_resources_batch()`, `api.get_object_card()`, and `api.get_object_cards_batch()` all reuse the same resource projection model for lighter payloads, incremental sync, or batched card rendering.
>
> **Filter contract note:** Explorer and map endpoints now concentrate most discovery semantics inside `p_filters JSONB`; spatial filters (`bbox`, `within_radius`), ranked label logic, accessibility filters, meeting-room filters, tags, and taxonomy/classification filters all live there. See Appendix C.
>
> **Resource payload note:** `api.get_object_resource()` returns a flat JSON document, but its contract is grouped by reusable `resource_block_*` functions. See Appendix D for the stable top-level keys per block.
>
> **Internal building blocks:** `api.get_filtered_object_ids()` resolves the explorer candidate set, `api.get_object_map_item()` builds the atomic map projection, and `api.get_parent_object_data()`, `api.get_actor_data()`, and `api.get_organization_data()` assemble deep-data subgraphs.

### 7.2 — Dashboard RPCs

| Function | Purpose | Returns |
|----------|---------|---------|
| `api.get_dashboard_scorecards()` | Top-level KPIs: total objects, published count/pct, pending changes, 30-day delta. | `DashboardScorecards` |
| `api.get_dashboard_type_breakdown()` | Count/published/draft/archived per object type. | `TypeBreakdownRow[]` |
| `api.get_dashboard_city_distribution()` | Object count per city with 30-day delta. | `CityRow[]` |
| `api.get_dashboard_actualisation()` | Staleness analysis: up-to-date / to-review / stale per type. | `ActualisationRow[]` |
| `api.get_dashboard_distinction_overview()` | Label/certification coverage stats per scheme. | `DistinctionSchemeRow[]` |
| `api.get_dashboard_city_options()` | Dedicated city option provider used by dashboard filter builders. | `TEXT[]` |
| `api.get_dashboard_lieu_dit_options()` | Dedicated lieu-dit option provider used by dashboard filter builders. | `TEXT[]` |
| `api.get_dashboard_filter_options()` | Preferred dashboard option surface returning the city + lieu-dit domains in one round trip. | `JSONB` object: `{ cities: text[], lieu_dits: text[] }` |

### 7.3 — Itinerary RPCs

| Function | Purpose |
|----------|---------|
| `api.export_itinerary_gpx()` | Returns cached GPX XML for an ITI object. |
| `api.export_itineraries_gpx_batch()` | Batch GPX export for multiple itinerary objects. |
| `api.get_itinerary_track_simplified()` | Simplified geometry (configurable tolerance) for map display. |
| `api.get_itinerary_track_geojson()` | Full GeoJSON FeatureCollection with track + stages. |

### 7.4 — Legal & Compliance RPCs

| Function | Purpose |
|----------|---------|
| `api.get_object_legal_data()` | All legal records for an object with type metadata. |
| `api.get_object_legal_compliance()` | Compliance summary: required/valid/expiring/missing counts and details. |
| `api.add_legal_record()` | Controlled insert surface for a new legal record. |
| `api.update_legal_record()` | Controlled update surface for an existing legal record. |
| `api.audit_legal_compliance()` | Cross-object legal audit rollup used for proactive compliance reviews. |
| `api.request_legal_document()` | Marks a legal record as `requested` with timestamp. |
| `api.deliver_legal_document()` | Marks a legal record as delivered with timestamp. |
| `api.get_pending_document_requests_api()` | Queue of requested-but-not-yet-delivered legal documents. |
| `api.get_expiring_legal_records_api()` | Records approaching expiry across all objects. |
| `api.get_object_legal_records()` | Base object-level legal record reader used by public/private legal projections. |
| `api.get_object_legal_records_by_visibility()` | Object-level legal reader constrained by visibility contract. |
| `api.get_object_public_legal_records()` | Public-only legal record surface. |
| `api.get_object_private_legal_records()` | Back-office/private legal record surface. |
| `api.check_object_legal_compliance()` | Object-level compliance evaluation helper. |
| `api.get_expiring_legal_records()` | Base expiring-record query reused by wrapper/API flows. |
| `api.get_pending_document_requests()` | Base requested-document queue reused by wrapper/API flows. |
| `api.generate_legal_expiry_notifications()` | Produces notification payloads for expiring records. |

### 7.5 — Write & Workflow RPCs

| Function | Purpose |
|----------|---------|
| `api.rpc_create_object()` | Secure object-creation surface. Forces `draft` status, sets `created_by`, and relies on permission + active ORG checks. |
| `api.rpc_publish_object()` | Publishes / unpublishes an object (`status` → `published` / `draft`) with validation. Gated by `user_can_publish_object`. |
| `api.rpc_set_object_status()` | Generic status setter (`draft` / `published` / `archived` / `hidden`) for the editor status-lifecycle (added 2026-06-03, migration `object_status_lifecycle`). Status transitions are enforced by `trg_guard_object_status_change`. |
| `api.rpc_write_org_description()` | The **only** writer of org-scoped `object_description` overlays (§20 enrichment). Server-derives `org_object_id` from the active ORG; gated by `edit_org_enrichment` + `user_can_write_enrichment`. |
| `api.can_write_object_private_notes()` | Checks if the current user can write private notes for an object. |
| `api.user_has_permission()` | Base permission helper used by RLS and workflow RPCs to resolve direct-user and ORG-inherited grants. |
| `api.current_user_org_id()` | Returns the active ORG object ID for the current authenticated user. |
| `api.user_can_create_object()` | Checks create permission (active org + `create_object` permission). |
| `api.user_can_publish_object()` | Checks publication permission plus publisher relationship of the active ORG on the target object. |
| `api.user_can_write_canonical()` | Checks whether the active ORG can edit canonical data as publisher with explicit permission (`edit_canonical_when_publisher`). |
| `api.user_can_write_object_canonical()` | **The single canonical-write predicate** = `is_object_owner OR user_can_write_canonical`. Used by the workspace gate (`internal.workspace_assert_can_write_object`) and every canonical write RLS policy. Additive — retains the legacy owner path. |
| `api.user_can_write_enrichment()` | Checks whether the active ORG can write ORG-level enrichment with explicit permission and object link. |

> **Workspace section writers** (SECURITY INVOKER, each gated by `internal.workspace_assert_can_write_object` → `user_can_write_object_canonical`): `api.save_object_commercial()`, `api.save_object_places()`, `api.save_object_openings()`, `api.save_object_relations()`, `api.save_object_itinerary_nested()`, `api.save_object_workspace_sustainability()`, `api.save_object_workspace_tags()`. These are the per-section save RPCs invoked by the full-page object editor. (Org-scoped descriptions instead go through `api.rpc_write_org_description()`; publication status through `api.rpc_publish_object()` / `api.rpc_set_object_status()`.)

### 7.6 — Accessibility RPCs

| Function | Purpose |
|----------|---------|
| `api.get_object_resource_adapted()` | Simplified object resource with FALC (easy-read) text prioritized, plus `accessibility_labels` and `accessibility_amenity_coverage`. |
| `api.get_object_cards_adapted_batch()` | Batch adapted card/resource surface for accessibility-friendly discovery flows. |

> **Discovery note:** Accessibility can now be evidenced either by official `LBL_TOURISME_HANDICAP` classifications/subvalues or by amenity-derived disability coverage from accessibility amenities. The adapted payload family exposes both signals explicitly.

### 7.7 — Branding RPCs

| Function | Access | Purpose |
|----------|--------|---------|
| `api.get_public_branding()` | `anon`, `authenticated` | Brand name + color palette (no marker styles). |
| `api.get_app_branding()` | `authenticated` | Full branding including marker styles and extra. |
| `api.upsert_app_branding()` | Platform admin | Update branding settings (12 parameters). |

### 7.8 — Open Status

| Function | Purpose |
|----------|---------|
| `api.refresh_open_status()` | Evaluates opening schedules against current time and updates `object.cached_is_open_now`. Called every 5 minutes by pg_cron. |

### 7.9 — Ancillary Operational RPCs

| Function | Purpose |
|----------|---------|
| `api.export_publication_indesign()` | Produces publication export payloads for print layout tooling. |
| `api.get_media_for_web()` | Media-focused web payload for galleries and frontend optimization. |
| `api.get_object_reviews()` | Review feed for an object, including source metadata and publication filtering. |
| `api.get_object_room_types()` | Accommodation-unit detail payload for room-level displays. |
| `api.search_restaurants_by_cuisine()` | Specialized discovery endpoint crossing restaurant objects and cuisine taxonomy. |
| `api.search_events_by_restaurant_cuisine()` | Domain-specific cross-search between events and restaurant cuisine context. |
| `api.validate_promotion_code()` | Validates a promotion code against activity window, caps, and object scope. |

### 7.10 — Access Administration RPCs

| Function | Purpose |
|----------|---------|
| `api.rpc_upsert_membership()` | Creates or reactivates a user membership in an ORG and assigns the initial business role. |
| `api.rpc_deactivate_membership()` | Deactivates a membership and cascades role deactivation. |
| `api.rpc_list_org_members()` | Lists an ORG's members with business/admin role codes and effective permission codes (added 2026-06-03, migration `sp4_team_admin`; powers the `/team` admin UI). |
| `api.rpc_set_business_role()` | Rotates the active business role for a membership. |
| `api.rpc_set_admin_role()` | Grants or changes an admin role with anti-elevation enforcement by rank. |
| `api.rpc_revoke_admin_role()` | Removes the active admin role from a membership. |
| `api.rpc_grant_org_permission()` | Grants or reactivates an ORG-level permission. |
| `api.rpc_revoke_org_permission()` | Soft-revokes an ORG-level permission. |
| `api.rpc_grant_user_permission()` | Grants or reactivates an additive user-level permission. |
| `api.rpc_revoke_user_permission()` | Soft-revokes an additive user-level permission. |

### 7.11 — Helper Families

Not every API function is a business endpoint. Several helper families shape payload semantics and should be considered part of the architecture contract:
- **i18n/text selection:** `api.i18n_pick()`, `api.i18n_pick_strict()`, `api.i18n_get_text()`, `api.i18n_get_text_strict()`, `api.pick_lang()`
- **Payload normalization and cursors:** `api.json_clean()`, `api.jsonb_prune_empty_top()`, `api.jsonb_pick_keys()`, `api.cursor_pack()`, `api.cursor_unpack()`, `api.norm_search()`, `api.b64url_encode()`, `api.b64url_decode()`
- **Opening-hour composition:** `api.build_opening_period_json()`, `api.get_opening_time_slots()`, `api.get_all_opening_time_slots()`, `api.get_opening_slots_by_day()`, `api.is_object_open_now()`
- **Itinerary geometry helpers:** `api.build_iti_track()` supports itinerary export and geometry projection functions.
- **Resource block assembly:** `api.resource_block_base()`, `api.resource_block_location()`, `api.resource_block_descriptions()`, `api.resource_block_contacts()`, `api.resource_block_media()`, `api.resource_block_pricing()`, `api.resource_block_legal()`, `api.resource_block_itinerary()`, `api.resource_block_misc()`, `api.resource_block_render()`, and `api.compose_object_resource_blocks()` define the stable grouping semantics of object resource payloads. See Appendix D.
- **Formatting helpers:** `api.render_format_currency()`, `api.render_format_percent()`, `api.render_format_date()`, `api.render_format_time()`, `api.render_format_date_range()`, `api.render_format_datetime_range()`

---

## 8. Security Model (Row-Level Security)

RLS is enabled on all application tables (the former exceptions were closed 2026-06-04 — see callout). Access is governed by a three-tier model with helper functions. As of the `p03_rls_read_gate` + `sp1_canonical_write_paths` migrations (2026-06-03), object-child **reads** go through `api.can_read_object()` and canonical **writes** through `api.user_can_write_object_canonical()` — see §8.3.

> ✅ **RLS-disabled gaps closed (2026-06-04):** the tables previously listed here as RLS-disabled have been fixed. `object_act` is now gated by `read_object_act` (`can_read_object`) + `canonical_write_object_act` (`user_can_write_object_canonical`) via **`migration_object_act_rls.sql`**; the 3 newer `ref_*` tables (`ref_classification_equivalent_action`, `ref_classification_equivalent_group`, `ref_sustainability_action_group`) now carry the standard pub-read / admin-write pair, and the 5 leftover `*_bak_20260519_082607z` backup tables were dropped — both via **`migration_rls_ref_and_bak_cleanup.sql`**. No table uses FORCE RLS. See Appendix F.

---

### 8.1 — Access Tiers

| Tier | Who | What they see |
|------|-----|---------------|
| **Public** | Anonymous / unauthenticated | Rows admitted by the object-level read gate: `object.status = 'published'`, and object-child rows where `api.can_read_object(object_id)` is true (parent published). Visibility-gated tables add a per-row filter (`visibility = 'public'`, `media.is_published`, `contact_channel.is_public`); public `ref_*` lookup data is openly readable. **No object-child table is `USING (true)` anymore.** |
| **Extended** | Authenticated users with org/actor link | All public data + draft/archived objects within their own org scope, plus optional cross-ORG published visibility when their active ORG has `org_config.access_scope = 'all_published'`. Evaluated by `api.can_read_extended(p_object_id)`. |
| **Admin** | `service_role`, `admin`, platform owner/super_admin | Full unrestricted access to all rows. |

### 8.2 — RLS Helper Functions

| Function | Purpose |
|----------|---------|
| `api.can_read_object(p_object_id)` | **Primary read gate** (since `p03_rls_read_gate`): true when the object is `published` **OR** `can_read_extended` is true. Used by every object-child SELECT policy. |
| `api.can_read_extended(p_object_id)` | The *extended* branch of the read gate: actor role on object, own-org membership, org-owned objects via `object_org_link`, or external published scope. |
| `api.user_can_write_object_canonical(p_object_id)` | **Primary write gate** (since `sp1_canonical_write_paths`): `is_object_owner OR user_can_write_canonical`. Backs the `object` UPDATE/DELETE and every `owner_*` / `canonical_*` child write policy. |
| `api.user_can_write_canonical(p_object_id)` | Publisher-ORG canonical edit with explicit `edit_canonical_when_publisher` (the additive permission branch). |
| `api.user_can_write_enrichment(p_object_id)` | Org-enrichment write (gates `rpc_write_org_description`). |
| `api.user_can_create_object()` | Gates the `object` INSERT policy (active ORG + `create_object`). |
| `api.user_can_publish_object(p_object_id)` | Gates `object.status` changes via `trg_guard_object_status_change` (publication is **not** covered by canonical-write). |
| `api.is_object_owner(p_object_id)` | Owner check (primary actor role, or admin/service_role). Now a *component* of `user_can_write_object_canonical`; standalone it backs only the legacy `workspace_*` policies. |
| `api.is_platform_owner()` | True for `service_role`, `admin`, or `app_user_profile.role = 'owner'`. |
| `api.is_platform_superuser()` | True for `service_role`, `admin`, or `app_user_profile.role IN ('owner','super_admin')`. |
| `api.is_platform_admin()` | True for `service_role`, `admin`, or `role admin/super_admin` in `raw_app_meta_data`. |
| `api.current_user_org_id()` | Active ORG for the current user via `user_org_membership`. |
| `api.user_has_permission(p_permission_code)` | Resolves explicit user-level and ORG-inherited action permissions. |
| `api.can_read_object_private_notes()` / `api.can_manage_object_private_note()` / `api.can_delete_object_private_note()` | Private-note read / manage (rank ≥ author) / delete (stricter rank or self) gates used by `object_private_description` policies. |

> **Not policy-level:** `api.current_user_email()`, `api.user_actor_ids()`, `api.current_user_business_role_code()`, `api.current_user_admin_role_code()`, `api.current_user_admin_rank()`, and `api.object_private_note_author_admin_rank()` are helpers called *transitively* inside the functions above — they do not appear directly in any RLS `USING` / `WITH CHECK` expression.

### 8.3 — Policy Patterns by Table Category

| Table category | Read policy | Write policy |
|----------------|------------|--------------|
| **Object core** (`object`) | Published = public; extended via `can_read_extended`; admin = all | UPDATE/DELETE via `user_can_write_object_canonical` (owner OR publisher-permission); INSERT via `user_can_create_object()` + self as `created_by`. Status changes additionally gated by `trg_guard_object_status_change` (`user_can_publish_object`). |
| **Object child tables** (location, classification, capacity, amenity, language, payment, environment, zone, opening_*, room-type / menu / iti grandchildren, …) | Gated via `api.can_read_object(object_id)` (published OR extended) — **not** `USING (true)` | `canonical_*` policy via `user_can_write_object_canonical`. A redundant legacy `workspace_*` policy using `is_object_owner` still co-exists on most tables (cleanup — decision log §24 SP-1b). |
| **Visibility-gated** (`object_description`, `media`, `contact_channel`) | Public where `object_description.visibility='public'` / `media.is_published` / `contact_channel.is_public`; extended via `can_read_extended` | Write via `user_can_write_object_canonical` (`object_description` restricts the write to the canonical, `org_object_id IS NULL`, branch) |
| **Private notes** (`object_private_description`) | Same-org only, via `can_read_object_private_notes` + `org_object_id = current_user_org_id` | Insert: same-org + self as author; Update/Delete: hierarchical admin rank (`can_manage` / `can_delete`) |
| **Legal records** (`object_legal`) | Extended via `can_read_extended` | Write via `user_can_write_object_canonical` |
| **Object relations & overlays** (`object_relation`, `object_place_description`, `object_origin`) | Gated via `can_read_object` | `object_relation` / `object_place_description` write via `user_can_write_object_canonical` (parent-resolved); `object_origin` is read-gated with admin-only write |
| **External IDs** (`object_external_id`) | Admin / service_role only | Admin / service_role only |
| **Reference tables** (`ref_*`) | Public read (`USING (true)`) | Admin write only (incl. the 3 formerly RLS-disabled `ref_*` tables, gated since 2026-06-04 — see callout) |
| **User profile** | Self (`id = auth.uid()`) or platform owner | Self or platform owner |
| **Org scope / permission governance** (`user_org_membership`, `user_org_business_role`, `user_org_admin_role`, `org_config`, `org_permission`, `user_permission`) | Member or superuser scoped | Superuser/admin-managed via the access-admin RPCs (§7.10) |
| **CRM** (`crm_interaction`, `crm_task`) | Admin only | Admin only |
| **Audit** (`audit.audit_log`) | Admin only | Insert by `service_role`/`postgres` (triggers) |
| **Publications** (`publication`, `publication_object`) | Admin only | Admin only |
| **Promotions** | `promotion`: public where `is_public AND is_active`; `promotion_object`: object-gated via `can_read_object`; `promotion_usage`: admin-only | Admin write |
| **Reviews** (`object_review`) | Published reviews only (`is_published`) | Admin only |
| `object_act` | Object-gated via `can_read_object` (published OR extended) — `read_object_act` | Canonical write via `user_can_write_object_canonical` — `canonical_write_object_act` (closed 2026-06-04, see Module E2) |

> **Dynamic RLS on partitions:** A `DO` block iterates over all `ref_code` partitions and applies the standard public-read / admin-write policy pair to each. The same pattern applies to `object_version` and `audit.audit_log` partitions.
>
> **Dual write-policy families:** Most object-child tables currently carry **both** a `canonical_*` write policy (predicate `user_can_write_object_canonical`) and a legacy `workspace_*` write policy (predicate `is_object_owner`). Because permissive policies are OR'd this is redundant but not incorrect; consolidation to one write policy per table is a tracked cleanup (decision log §24 SP-1b).

---

## 9. Performance Architecture

---

### 9.1 — Materialized Views

| View | Schema | Refresh | Purpose |
|------|--------|---------|---------|
| `internal.mv_ref_data_json` | `internal` | On ref-data change (no scheduled cron job) | Pre-joined reference data (amenities with families, languages, media types, contact kinds) as JSONB. Avoids repeated joins in API functions. Indexed on `(ref_type, id)` and `(ref_type, code)`. |
| `internal.mv_filtered_objects` | `internal` | Every 5 minutes (pg_cron) | Hot-path projection: published objects with main location, cached fields, and search vectors. Powers the list/map endpoints without touching the base tables. |

**Staleness targets:**
- Listing/filter endpoints: ≤ 10 minutes (via `mv_filtered_objects`)
- Open-now status: ≤ 5 minutes (via `refresh_open_status`)
- Detail endpoints: real-time (hit base tables directly)

### 9.2 — Indexing Strategy

| Index type | Tables | Purpose |
|------------|--------|---------|
| **GIN on tsvector** | `object.name_search_vector`, `object_location.city_search_vector` (each with a `WHERE status='published'` partial twin) | Full-text search in French. |
| **GIN trigram** (`pg_trgm`, `gin_trgm_ops`) | `object.name_normalized`; `object_description.description_normalized` / `description_chapo_normalized`; `actor.{display,first,last}_name_normalized`; `media.{title,description}_normalized` | Fuzzy / accent-insensitive substring search (`ILIKE`, `%`). |
| **GiST on geography / geometry** | `object_location.geog2` (geography); `object_iti.geom`, `object_iti_stage.geom`, `incident_report.geom` (PostGIS geometry) | Proximity (`ST_DWithin`), bounding-box, and track spatial queries. |
| **GIN on arrays** | the 6 `object.cached_*` arrays (amenity / payment / environment / language / classification / taxonomy codes); `object_classification.subvalue_ids` | Array-containment filters (`@>`). |
| **Keyset pagination** | `object(object_type, updated_at, id) WHERE status='published'` (partial; plus `object(updated_at, id) WHERE status='published'`) | Cursor-based pagination for list endpoints. |
| **Partial unique** | `object_org_link(object_id) WHERE is_primary`, `actor_object_role(object_id, role_id) WHERE is_primary`, `actor_channel(actor_id, kind_id) WHERE is_primary` | At-most-one-primary enforcement. |
| **GIN on JSONB** | `app_user_profile.preferences`, `media.analyse_data`, `object_description.description_i18n` (`jsonb_path_ops`) | JSONB containment queries. (There is **no** GIN on `object.extra`.) |
| **Composite** | `object_version(object_id, created_at DESC)`, `publication_object(workflow_status, publication_id)` | Common query patterns. |

### 9.3 — Partitioning Strategy

| Table | Scheme | Partition key | Maintenance |
|-------|--------|---------------|-------------|
| `ref_code` | LIST by `domain` | `domain TEXT` | Manual: one partition per domain (~45, see §5.4) plus a default catch-all. |
| `audit.audit_log` | RANGE by `created_at` | `created_at TIMESTAMPTZ` | Auto: `audit.maintain_partitions()` runs daily at 02:00 via pg_cron. Creates monthly partitions. |
| `object_version` | RANGE by `created_at` | `created_at TIMESTAMPTZ` | Auto: `create_object_version_monthly_partition()`. Pre-creates current + next month. Default partition as safety net. |

### 9.4 — Scheduled Jobs (pg_cron)

| Job | Schedule | Function |
|-----|----------|----------|
| `refresh-mv-filtered-objects` | Every 5 minutes | `REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_filtered_objects` |
| `refresh-open-status` | Every 5 minutes | `api.refresh_open_status()` |
| `maintain-partitions` | Daily at 02:00 | `audit.maintain_partitions()` |

### 9.5 — Cache Update Triggers

| Cached field | Source table | Trigger |
|--------------|-------------|---------|
| `object.cached_min_price` | `object_price` | `trg_update_cached_min_price`, AFTER INSERT/UPDATE/DELETE. |
| `object.cached_main_image_url` | `media` | `trg_update_cached_main_image`, AFTER INSERT/UPDATE/DELETE. Picks published `is_main` image, then first by position. |
| `object.cached_rating` / `cached_review_count` | `object_review` | `trg_update_cached_rating_metrics`, AFTER INSERT/UPDATE/DELETE. Aggregates published reviews. |
| `object.cached_is_open_now` | `opening_period` / `opening_schedule` | **Not a trigger** — refreshed by `api.refresh_open_status()` every 5 min (pg_cron, §9.4). |
| `cached_amenity_codes` / `cached_payment_codes` / `cached_environment_tags` / `cached_language_codes` | `object_amenity` / `object_payment_method` / `object_environment_tag` / `object_language` | One `trg_refresh_object_filter_caches_*` trigger per child table (AFTER INSERT/UPDATE/DELETE), all calling the shared `trg_refresh_object_filter_caches_from_child` function. |
| `object.cached_classification_codes` | `object_classification` | `trg_refresh_object_filter_caches_object_classification` (AFTER INSERT/UPDATE/DELETE, shared function). Stores composite tokens `scheme_code:value_code`. |
| `object.cached_taxonomy_codes` | `object_taxonomy` | `trg_refresh_object_filter_caches_object_taxonomy` (AFTER INSERT/UPDATE/DELETE, shared function). Stores composite tokens `domain:code` from assignable ancestor paths. |

---

## 10. Trigger Catalog

Key database triggers and their business effects.

| Trigger | Table(s) | Event | Purpose |
|---------|----------|-------|---------|
| `trg_before_insert_object_generate_id` | `object` | BEFORE INSERT | Auto-generates structured ID in `{TYPE}{REGION}{SEQ}` format (e.g., `HOTREU000V5014ZU`). |
| `trg_manage_object_published_at` | `object` | BEFORE UPDATE | Sets `published_at` on first transition to `status = 'published'`. |
| `trg_guard_object_status_change` | `object` | BEFORE UPDATE | Gates `object.status` transitions — only `service_role`/superuser or a caller passing `api.user_can_publish_object` may change status (added 2026-06-03, `object_status_lifecycle`). |
| `trg_validate_object_business_timezone` | `object` | BEFORE INSERT/UPDATE | Validates `business_timezone` against `pg_timezone_names`. |
| `update_object_updated_at` | `object` | BEFORE UPDATE | *(func `update_object_updated_at_business`)* Updates `updated_at` only when non-cache fields change (excludes `cached_*`). |
| `trg_increment_object_version` | `object` | BEFORE INSERT/UPDATE | Maintains the monotonic `current_version` counter ahead of snapshot persistence. |
| `trg_object_version` / `trg_object_version_delete` | `object` | AFTER INSERT/UPDATE  /  BEFORE DELETE | *(func `save_object_version`)* Snapshots object state into `object_version` for create/update and delete events. |
| `trg_auto_attach_object_to_creator_org` | `object` | AFTER INSERT | Creates the primary publisher link from the creator's active ORG when they have exactly one active ORG membership. |
| `trg_enforce_single_main_media` | `media` | BEFORE INSERT/UPDATE | Enforces at most one `is_main` media per object (added 2026-06-01, `add_enforce_single_main_media_trigger`). |
| `trg_membership_status_transition` | `object_membership` | AFTER INSERT/UPDATE | Cascades membership status to `object.commercial_visibility`. Propagates ORG-wide memberships to all linked objects. |
| `trg_pending_change_after_insert` / `_after_update` / `_after_delete` | `pending_change` | AFTER INSERT / UPDATE / DELETE | Set `object.is_editing = TRUE` when pending changes exist; `FALSE` when all resolved. |
| `trg_enforce_classification_single_selection` | `object_classification` | BEFORE INSERT/UPDATE | Enforces one value per single-selection scheme. |
| `trg_validate_object_taxonomy_assignment` | `object_taxonomy` | BEFORE INSERT/UPDATE | Validates the taxonomy assignment against the domain registry / assignability. |
| `trg_incident_report_after_insert` | `incident_report` | AFTER INSERT | *(func `create_crm_artifacts_from_incident`)* Auto-creates the linked CRM task / interaction. |
| `trg_contact_channel_email` | `contact_channel` | BEFORE INSERT/UPDATE | Validates email format when `kind_id` points to the `email` kind. |
| `trg_actor_channel_email` | `actor_channel` | BEFORE INSERT/UPDATE | Same email validation for actor contact channels. |
| `trg_publication_object_workflow_timestamps` | `publication_object` | BEFORE UPDATE | Auto-sets `proof_sent_at` and `validated_bat_at` on workflow status transitions. |
| `trg_publication_proof_interaction` | `publication_object` | AFTER UPDATE | *(func `api.log_publication_proof_interaction`)* Auto-creates a CRM interaction when `workflow_status` → `proof_sent`. |
| `check_membership_org_type` | `user_org_membership` | BEFORE INSERT/UPDATE | Ensures `org_object_id` points to an object with `object_type = 'ORG'`. |
| `enforce_single_active_org_membership` | `user_org_membership` | BEFORE INSERT/UPDATE | Ensures tourism agents have only one active ORG. Uses `pg_advisory_xact_lock`. |
| `check_org_config_org_type` | `org_config` | BEFORE INSERT/UPDATE | Ensures `org_object_id` points to an ORG object. |
| `check_org_permission_org_type` | `org_permission` | BEFORE INSERT/UPDATE | Ensures ORG-level permission grants attach only to ORG objects. |
| `enforce_app_user_profile_role_change` | `app_user_profile` | BEFORE INSERT/UPDATE | Prevents non-owner users from escalating to owner/super_admin role. |
| `trg_audit_<table>` → `audit.log_row_changes` | ~150 tables | AFTER UPDATE/DELETE | Writes before/after snapshots to `audit.audit_log` for auditability (one `trg_audit_<table>` per audited table). |

---

## Appendix A — Explorer Bucket ↔ Backend Type Mapping

The frontend groups the 19 backend `object_type` codes into 7 explorer "buckets" for user-facing navigation. This mapping is canonical in `bertel-tourism-ui/src/utils/facets.ts`.

| Explorer bucket | UI label | Backend `object_type` codes |
|----------------|----------|----------------------------|
| `HOT` | Hébergements | `HOT`, `HPA`, `HLO`, `CAMP`, `RVA` |
| `RES` | Restaurants | `RES` |
| `ACT` | Activités | `ACT`, `LOI` |
| `ITI` | Itinéraires | `ITI` |
| `EVT` | Événements | `FMA` |
| `VIS` | Visites | `PCU`, `PNA`, `VIL`, `PRD` |
| `SRV` | Services | `COM`, `PSV`, `ASC`, `SPU` |

> **Note:** `ORG` is not exposed in the explorer. It is an internal entity type for institutional publishers and is accessed only through the relationships and membership system.

---

## Appendix B — Workspace Module ↔ Panel Mapping

The Object Workspace exposes **two layers** that this dictionary maps onto its panels:

- **27 `WorkspaceModuleId` data modules** — the API-payload / data layer. Canonically typed as a union in `bertel-tourism-ui/src/services/object-workspace-parser.ts` (L8) and cross-referenced by `MODULE_KEY_MAP` in `src/features/object-editor/editor-state.ts`.
- **22 editor sections (`01`–`22`)** — the full-page editor UI layer. Declared in `src/features/object-editor/section-config.ts` (order, titles, per-archetype visibility) and bound to components in `src/features/object-editor/sections/section-registry.tsx` (`SECTION_COMPONENTS`). *(The legacy `object-drawer-sections.ts` cited by earlier revisions of this appendix no longer exists.)*

The two layers are **not 1:1**: one section can drive several modules (notably the archetype-conditional section `05`), and some modules (`legal`, `capacity-policies`) are surfaced inside other sections rather than as a standalone `01`–`22` entry.

**Layer 1 — the 27 data modules → dictionary panel / data domain:**

| Module ID | Panel / data domain | Per-type availability |
|-----------|---------------------|----------------------|
| `general-info` | A1 | All types |
| `taxonomy` | A2 (taxonomy part) | All types |
| `publication` | A3, A5 | All types |
| `sync-identifiers` | A4 | All types |
| `location` | B1 | All types |
| `descriptions` | B2 | All types |
| `media` | B3 | All types |
| `contacts` | B4 | All except `ITI` |
| `characteristics` | C1 | All types |
| `distinctions` | A2 (classification part), C2 | All types |
| `capacity-policies` | C4 | All except `ITI`, `COM` |
| `pricing` | C5 | All except `ITI` |
| `openings` | C6 | All types |
| `provider-follow-up` | B2 (private notes surface), D1 (planned CRM surface) | Visible for all except `ITI`, `COM`; current live payload exposes private notes, while CRM interactions/tasks remain unavailable placeholders |
| `relationships` | D2 | All types |
| `memberships` | D3 | Visible only when `resource.modules.memberships.campaignOptions.length > 0` |
| `legal` | D6 | All except `ITI`, `COM` |
| `tags` | Object tags (`tag_link` where `target_table='object'`, `ref_tag`) | All types |
| `sustainability` | C3 | All types |
| `distribution` | `object.commercial_visibility` + distribution channels | All types |
| `provider` | Provider identity via D2 (`actor_object_role`, `object_org_link`) | All types |
| `itinerary` | E1 | `ITI` |
| `activity` | E2 | `ACT` |
| `event` | E3 | `FMA` |
| `menus` | E4 | `RES` |
| `rooms` | E5 | Accommodation types (`HOT`, `HPA`, `HLO`, `CAMP`, `RVA`) |
| `meeting-rooms` | E6 | Accommodation types (esp. `HOT`) |

**Layer 2 — the 22 editor sections → module(s):** titles from `section-config.ts`; sections `05` and `16` route by editor archetype (see `section-config.ts` for the exact per-archetype rules).

| § | Editor section (FR) | Module(s) driven |
|---|---------------------|------------------|
| 01 | Identité & taxonomie | `general-info`, `taxonomy` |
| 02 | Localisation | `location` |
| 03 | Contacts | `contacts` |
| 04 | Descriptions | `descriptions` |
| 05 | Caractéristiques / sous-modules de type | archetype-conditional: `rooms`+`meeting-rooms`, `menus`, `activity`, `event`, or `itinerary` (+ `characteristics`) |
| 06 | Médias | `media` |
| 07 | Capacité & cadre | `characteristics` (+ `capacity-policies`) |
| 08 | Classifications | `distinctions` |
| 09 | Tags & étiquettes | `tags` |
| 10 | Accessibilité | `distinctions`, `characteristics` |
| 11 | Démarche durable | `sustainability` |
| 12 | Paiements & langues | `characteristics` |
| 13 | Tarifs & extras | `pricing` |
| 14 | Périodes d'ouverture | `openings` |
| 15 | Liens vers fiches | `relationships` |
| 16 | Lieux & étapes (ITI) / Sous-lieux | `descriptions`, `itinerary` (conditional) |
| 17 | Rattachements | `memberships` |
| 18 | Fournisseur | `provider` |
| 19 | Suivi prestataire | `provider-follow-up` |
| 20 | Distribution | `distribution` |
| 21 | Publication | `publication` |
| 22 | Identifiants externes | `sync-identifiers` |

> Conditional modules E1–E6 (itinerary, activity, event, menus, rooms, meeting rooms) render only when `object_type` matches; in the editor they surface through section `05` (and `16` for ITI stages/places). The full ITI sub-object matrix + payload contract is a **deferred** dictionary pass (see Module E1 write-reality note).

---

## Appendix C — Explorer Filter JSON Contract

`api.get_filtered_object_ids()` is the canonical discovery/filter kernel for explorer, map, dashboard, and several adapted/public listing surfaces. Most modern filtering now lives inside `p_filters JSONB`.

| Filter key | Expected shape | Semantics |
|------------|----------------|-----------|
| `commercial_visibility_any` | `TEXT[]` | Any-match against `object.commercial_visibility`. |
| `amenities_any` | `TEXT[]` | Any-match against cached amenity codes. |
| `amenities_all` | `TEXT[]` | All listed amenity codes must be present. |
| `amenity_families_any` | `TEXT[]` | Any-match against accessibility/feature families via live join on `ref_code_amenity_family.code`. |
| `payment_methods_any` | `TEXT[]` | Any-match against cached payment method codes. |
| `environment_tags_any` | `TEXT[]` | Any-match against cached environment tag codes. |
| `languages_any` | `TEXT[]` | Any-match against cached language codes. |
| `city_any` | `TEXT[]` | Exact match against normalized main-location city values. |
| `lieu_dit_any` | `TEXT[]` | Exact match against normalized main-location lieu-dit values. |
| `media_types_any` | `TEXT[]` | Requires at least one related media item with a matching media type code. |
| `classifications_any` | `[{ scheme_code, value_code }]` | Normalized internally to composite cache tokens `scheme_code:value_code`. |
| `taxonomy_any` | `[{ domain, code }]` | Normalized internally to composite cache tokens `domain:code`, matched against cached taxonomy ancestor paths. |
| `tags_any` | `TEXT[]` | Matches object tags by `ref_tag.slug`, not by a legacy tag code field. |
| `pet_accepted` | `BOOLEAN` | Filters on `object_pet_policy.accepted`. |
| `open_now` | `BOOLEAN` | Uses `object.cached_is_open_now`; current implementation only has meaningful effect for `true`. |
| `label_scheme_ranked` | `TEXT` | Requested classification scheme code for ranked admission. Exact granted classification is rank 0; evidence-only matches are rank 1. Cards include `label_match` metadata when this filter is present. |
| `disability_types_any` | `TEXT[]` | Amenity-derived accessibility match using canonical disability types such as `motor`, `hearing`, `visual`, `cognitive`. |
| `label_disability_types_any` | `TEXT[]` | Label-derived accessibility match using `LBL_TOURISME_HANDICAP` `subvalue_ids`. |
| `sustainability_any` | `BOOLEAN` | Requires at least one declared sustainability action or granted sustainability label. |
| `sustainability_categories_any` | `TEXT[]` | Any-match against `ref_sustainability_action_category.code` through declared object sustainability actions. |
| `sustainability_actions_any` | `TEXT[]` | Any-match against `ref_sustainability_action.code` through declared object sustainability actions. |
| `meeting_room` | `OBJECT` | Nested contract: `equipment_any[]`, `equipment_all[]`, `min_count`, `min_area_m2`, `min_cap_theatre`, `min_cap_u`, `min_cap_classroom`, `min_cap_boardroom`. |
| `capacity_filters` | `[{ code, min?, max? }]` | Capacity thresholds resolved via `ref_capacity_metric.code` and matched against `object_capacity`. |
| `itinerary` | `OBJECT` | Nested contract: `practices_any[]`, `is_loop`, `difficulty_min`, `difficulty_max`, `distance_min_km`, `distance_max_km`, `duration_min_h`, `duration_max_h`. |
| `within_radius` | `{ lat, lon, radius_m }` | Geography radius filter applied to the main location point. |
| `bbox` | `[minLon, minLat, maxLon, maxLat]` | Main-location bounding-box filter. |

> **Important:** `p_search`, `p_types`, and `p_status` remain first-class parameters of `api.get_filtered_object_ids()`. The table above covers only the JSON filter object.

> **Ranked label search:** `api.list_object_resources_filtered_page()` is the preferred public surface. Send `p_filters.label_scheme_ranked = "LBL_TOURISME_HANDICAP"`, `"LBL_CLEF_VERTE"`, `"LBL_ECO_LABEL_UE"`, etc. Results are ordered with all rank 0 certified/granted labels first, then rank 1 evidence-only matches. Each returned card/resource carries `label_match: { scheme_code, rank, source, evidence_count }`; `source = "certified_label"` for rank 0, `"accessibility_amenity"` for Tourisme & Handicap amenity evidence, and `"sustainability_action"` for sustainability action/group evidence. For T&H family chips, send both `label_disability_types_any` and `disability_types_any`; the ranked predicate combines certified subfamilies OR compatible amenities.

---

## Appendix D — Resource Payload Contract (`api.get_object_resource()`)

`api.get_object_resource()` returns a flat top-level JSON payload, but its contract is intentionally organized by reusable `resource_block_*` functions. The grouped keys below reflect the current stable block decomposition.

| Block | Top-level keys | Notes |
|-------|----------------|-------|
| `base` | `id`, `type`, `status`, `is_editing`, `name`, `region_code`, `created_at`, `updated_at`, `updated_at_source`, `published_at`, `commercial_visibility`, `current_membership` | Root identity, workflow, and freshness contract. |
| `location` | `address`, `location`, `opening_times`, `places` | Main address, geo coordinates, opening-hour payloads, and related place rows. |
| `descriptions` | `description`, `descriptions`, `private_note`, `private_notes` | Public/canonical descriptions plus private note surfaces. |
| `contacts` | `external_ids`, `contacts`, `languages`, `actors` | Contact channels, languages, external identifiers, and actor relations. |
| `media` | `media`, `meeting_rooms` | Media gallery plus meeting-room payloads. Media rows can be canonical or ORG-scoped via `media.org_object_id`. |
| `pricing` | `capacity`, `amenities`, `environment_tags`, `payment_methods`, `prices`, `discounts`, `group_policies`, `classifications`, `taxonomy`, `tags`, `menus`, `cuisine_types`, `dietary_tags`, `allergens`, `associated_restaurants_cuisine_types` | Taxonomy and classifications are separate blocks. Tags are enriched objects exposing `slug`, `name`, `color`, `icon`, and `icon_url`. |
| `legal` | `legal_records`, `pet_policy`, `origins`, `org_links` | Legal/compliance payloads plus origin and organization-link metadata. |
| `itinerary` | `itinerary_details`, `itinerary`, `outgoing_relations`, `incoming_relations`, `fma`, `fma_occurrences`, `sustainability_labels`, `sustainability_actions`, `sustainability_action_labels` | Route/event relationship graph plus sustainability evidence. |
| `render` | `render` | Display-ready formatted lines and rendering helpers for UI clients. |
| `misc` | Any unclaimed top-level keys preserved by `api.resource_block_misc()` | Forward-compatibility bucket for payload keys not yet assigned to a named block. |

> **Notes:** `taxonomy` is a first-class payload member, not a subtype of `classifications`. The API also serializes some schema-singular concepts as arrays (`origins`, `group_policies`) for forward-compatible client contracts.

---

## Appendix E — Known Intentional Asymmetries

Some differences between storage shape and API shape are deliberate and should be documented rather than “corrected” in clients:

| Topic | Current behavior | Why it matters |
|-------|------------------|----------------|
| `secondary_types` | Transitional, non-canonical, opt-in column on `object`. No API automatically filters on it. | Clients must not treat it as the authoritative type model. |
| Taxonomy vs. classifications | Both rely on reference vocabularies, but the API exposes `taxonomy` separately from `classifications`. | Explorer, rendering, and indexing logic should not merge them conceptually. |
| Singular tables serialized as arrays | `object_origin` and `object_group_policy` are 1:1 in current DDL, yet payloads may serialize `origins` and `group_policies` as arrays. | Client code should tolerate future expansion to 1:N without breaking shape assumptions. |
| Cache token encoding | `cached_classification_codes` stores `scheme_code:value_code`; `cached_taxonomy_codes` stores `domain:code`. | Search, indexing, and filter builders must emit/expect composite tokens rather than raw single codes. |

---

## Appendix F — Known Gaps (live-DB audit 2026-06-04)

Live-database deviations found during the 2026-06-04 reconciliation. Unlike Appendix E, these were **not** intentional. **All three were closed on 2026-06-04** by two migrations folded into the fresh-apply manifest (steps 8g/8h), applied to live and CI-gated. Retained here for traceability:

| Gap | Detail | Resolution (2026-06-04) |
|-----|--------|-------------------------|
| `object_act` RLS disabled | The only object-child table with **no** RLS and zero policies (confirmed in live + `rls_policies.sql`). Was directly readable/writable via PostgREST by any role, bypassing the parent's publication gate. | ✅ **Closed** — `migration_object_act_rls.sql`: `ENABLE ROW LEVEL SECURITY` + `read_object_act` (`can_read_object`) + `canonical_write_object_act` (`user_can_write_object_canonical`, USING + WITH CHECK); `anon`/`authenticated` keep EXECUTE on the write predicate (P0.3 gotcha). Verified by `tests/test_object_act_rls.sql`. |
| 3 `ref_*` tables RLS disabled | `ref_classification_equivalent_action`, `ref_classification_equivalent_group`, `ref_sustainability_action_group` had RLS off → **unguarded writes** by `anon`/`authenticated` (reads match other public `ref_*`). | ✅ **Closed** — `migration_rls_ref_and_bak_cleanup.sql`: RLS enabled with the standard `pub_*_read USING(true)` + admin-write pair, matching sibling `ref_*` tables. |
| Leftover backup tables | 5 `*_bak_20260519_082607z` tables (the `opening_*` family) remained in `public` with RLS off. | ✅ **Closed** — `migration_rls_ref_and_bak_cleanup.sql`: dropped (verified 0 inbound FKs / 0 view deps before drop; no-op on a fresh DB). |

---

*Document audited & updated **2026-06-04** against the **live** Supabase database (project `ryycrdhlkmzpxwwwwupy`) — columns, enums, functions, triggers, RLS policies, indexes, partitions, materialized views, and cron jobs introspected directly. Prior baseline (2026-04-13 / 2026-05-26) from `schema_unified.sql`, `api_views_functions.sql`, `rls_policies.sql`, `seeds_data.sql`, `ui_whitelabel_branding.sql`, `migration_sustainability_v5.sql`, `bertel-object-workspace-canonical-map.md`, `domain.ts`, and `bertel-tourism-ui/src/`. Update this file when schema, invariants, API functions, or workspace mapping change.*
