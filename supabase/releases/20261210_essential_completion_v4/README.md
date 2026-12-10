# Essential completion v4 — staged R1 release

The scorer and versioned dashboard/Explorer APIs are additive. Existing live
v2/v3 views and RPCs retain their contracts. This release changes scoring only;
publication rights, lifecycle transitions and existing data gates are unchanged.

`20261210143749_essential_completion_v4.sql` stages the private scorer and its
capture routing. `20261210144708_essential_completion_v4_explorer.sql` installs
the versioned Explorer dependency used by v4 dashboard filters. Apply both before
using the new dashboard APIs. The staging migration leaves the activation table
empty, so `api.get_visitor_completion_model()` returns v3 until release activation.

The model RPC returns `model_version` and the authoritative `as_of` date in
Indian/Reunion. All v4 time-sensitive evidence uses the same server date.

## Reviewed activation

Capture and retain the actual result of
`internal.visitor_completion_archive_sha256_v4()` with the reviewed release
reference. It hashes every stored v1/v2/v3 completion observation, including its
metadata. Supply that exact reviewed literal to the private
`internal.activate_visitor_completion_v4(text,text)` during the final approved
deployment transaction. Do not query the hash inline to manufacture an expected
preimage. The activation helper is not executable by application or service roles.

The helper serializes with both-realm captures, verifies the archive hash, appends
the single activation receipt, captures the first current v4 observations in both
realms, and verifies that the old archive has not changed. A drift or different
existing receipt fails closed; an identical retry is a no-op. Activation is an
operator action and is not included in the staging migration or fresh manifest.
Activation also requires all five versioned Explorer dependency signatures and
the four scoped dashboard widget companions; an
incomplete staged installation fails closed before changing the model or history.

After activation, current Reunion-day calls emit v4 type average/complete-percent
and global average keys. Calls with another explicit date continue unrelated KPI
captures and emit no completion metrics. No v1/v2/v3 observation is rewritten by
the routed writer after activation. All historical metric keys remain readable;
the release does not reconstruct historical v4 values from current facts.

## Qualification

`preimages.json` contains complete read-only production routine preimages and
metadata captured before preparation. Candidate fingerprints were measured on a
blank synthetic PostgreSQL 17 database and checked by the actual installed guard
in a rollback rehearsal on an existing isolated, compatible v3 database. No
production data clone or production mutation was used.

Fresh installation keeps historical v2/v3 checks before the new guarded migration.
`test_essential_completion_v4.sql` uses only synthetic witnesses and rolls back its
activation, captures and fixtures. Explorer/dashboard contract probes follow the
facade migration. Final production preflight must recheck the literal predecessor
pins and preserved routine metadata immediately before deployment.

The additive `get_dashboard_type_breakdown_v4`, `get_dashboard_actualisation_v4`,
`get_dashboard_city_distribution_v4` and `get_dashboard_distinction_overview_v4`
retain the exact live response/metric formulas and only delegate membership to
the shared version-aware filter helper. Legacy versions remain unchanged.
