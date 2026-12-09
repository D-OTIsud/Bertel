# Disposable Vault restoration witness

Run after the security migrations and transactional tests on the owned local Supabase CI stack:

```bash
VAULT_RESTORE_DISPOSABLE=true DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres bash tools/security/vault-restore.sh
```

The real supabase_vault extension encrypts a generated synthetic secret. Binary COPY files privately back up its ciphertext/metadata and provider binding. Both original rows are deleted and their absence confirmed in a committed transaction; both files are then restored and reread. Only static PASS/FAIL messages are emitted, never plaintext, ciphertext, or comparison hashes. Real role access, the legacy reader, closed readiness, unchanged budget/MFA policy, and destination rebinding refusal are checked. No provider is contacted. Fixture rows and temporary files are removed.

This is logical row restoration on the same instance/root key. It does not replace the operator's physical Supabase recovery rehearsal or prove key recovery/transfer to another project. It adds no prerequisite for running with AI closed; rehearse operator recovery before entrusting a first real provider key.
