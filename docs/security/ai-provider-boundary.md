# AI provider boundary

The server is closed unless `BERTEL_AI_MODE` is exactly `admin_test` or `open`.
`admin_test` permits only the active-provider connection test after verified identity,
platform superadmin authorization and strict AAL2. Translation and extraction remain
closed even when a provider is active. `open` permits those authorized draft routes.
Neither mode bypasses the independent monetary budget configuration.

The sole built-in destination is exactly `https://api.openai.com/v1`.
Compatible providers (OpenRouter, Groq, Together, Moonshot, hosted Ollama/vLLM and
other Chat Completions implementations) remain possible through explicit deployment
approval in BOTH `BERTEL_AI_APPROVED_BASE_URLS` (JSON array of exact HTTPS base URLs)
and the service-only `public.ai_approved_destination` table. Approval changes are
operator work outside the settings UI. HTTP, userinfo, queries, fragments, encoded or
ambiguous paths, and alternate OpenAI base paths are rejected. All three physical
provider request paths use `redirect: error`; arbitrary settings headers are discarded.
Do not add real keys to environment files or test fixtures.

Migration `20261209090200_ai_provider_boundary.sql` depends on the strict MFA migration.
It does not bind legacy Vault credentials automatically. Existing credentials require
human replacement/re-entry for their reviewed destination. A destination/API-kind
change clears an old binding; a new key gets a new destination-bound Vault secret.
The old local Vault secret is removed when replaced through the settings RPC.
Revocation/rotation at the external provider remains a human action.

The test route, translation and every extraction attempt (including the repair attempt)
reserve budget for the complete serialized UTF-8 request and exact model, image count
and output limit immediately before their physical fetch. Missing/expired cost
certification, unavailable accounting or exhausted budget prevent that fetch.
Provider bodies, raw network errors and arbitrary headers never enter route errors.

Local validation uses mocked network requests and synthetic key placeholders only.
No production deployment, external credential validation or external key revocation
is performed by this change.

The new image reads credentials only through `api.get_budgeted_ai_provider_secret()`.
The legacy `api.get_active_ai_provider_secret()` keeps its signature but returns no
rows, so rolling back to a binary without monetary admission cannot retrieve a key.
Availability uses only `api.ai_service_ready(text[])` metadata and never decrypts
Vault values. It remains false before budget tables/configuration are ready, in
admin_test/closed modes, or when the required alert endpoint is absent. Readiness is
advisory; every actual provider call still performs its own monetary reservation.
Both extraction (including its single repair) and translation bound provider JSON
to 512 KiB and require an injected transport; neither falls back to global fetch.
