# TimberSmith production Firestore security cutover — audit and release gates

**Status: NO-GO for production.** This document records read-only source findings at PR #8 base commit `be25c9271215d6400cc4c89fe1847cf4d7abdaca`. It is not a production ruleset, does not authorize deployment, and does not claim complete collection/path coverage or a successful emulator test of a new production candidate.

## Verified source findings

1. **Published production rules** — Owner-provided Firebase Console screenshot shows `(default)` database rules `match /{document=**} { allow read, write: if true; }`. These rules expose data to unauthenticated client requests and must be replaced through a tested, separately approved security cutover.
2. **Emulator candidate is intentionally narrow** — `tests/managed-users/firestore.emulator.rules` says `NOT a production ruleset`; it validates linked non-anonymous users through `authUserLinks/{uid}`, `artifacts/timbersmith-terminal-v1/private/users/active/{profileId}`, and `userPermissionOverrides/{profileId}`. It permits constrained profile, override, notification policy and self-inbox reads, denies client writes, and denies all unmatched business paths.
3. **Existing browser notification write depends on public rules** — `src/services/notificationService.ts` writes via the Firebase browser SDK to `artifacts/timbersmith-terminal-v1/public/notifications/items/{id}`. A default-deny production ruleset will block this write until explicitly authorized or replaced with a protected backend path. Audit other callers and reads before migration; do not simply grant universal write access.
4. **Existing frontend uses the browser Firestore SDK** — `src/firebase.ts` exports `db`; `src/App.tsx` imports it. A restrictive rules deployment can break legitimate live reads, listeners and Clocking writes unless every path, auth context and query is mapped and tested.
5. **Server identity gating** — `server/firebaseIdentityService.ts` requires a verified non-anonymous Firebase token, matching canonical UID/email link, and an active approved user profile. Production link coverage has not been validated. Do not activate new managed-user/Clocking server routes before read-only coverage verification.
6. **Managed Clocking is opt-in** — `server/managedClockingRouter.ts` states the router is not wired to live UI and requires `TSJ_CLOCKING_API_ENABLED` and `TSJ_CLOCKING_RULES_VERIFIED`. Do not turn on flags, migrate accounts or assign live branches without a separate approved cutover.
7. **Offline replay is not yet production ready** — `src/services/clockJournal.ts` identifies its journal as not wired to production Clocking. Preserve the production-disable gate.
8. **Named Clock Registry is distinct** — `config/firestore.clock-registry.rules` targets `tsj-clock-registry` and denies browser reads/writes; never confuse this with the `(default)` ruleset.

## Required engineering acceptance

- [ ] Inventory all browser and server Firestore operations, including `get`, `list`, `onSnapshot`, transactions/batches, and employee/attendance/Payroll/notification/module paths; record roles and whether path is client- or server-owned.
- [ ] Read-only production identity/link/profile coverage audit, reporting counts and mismatches without exporting PII.
- [ ] Implement production least-privilege rules for `(default)` in a **separate**, clearly named file; prohibit catch-all public access. Where existing browser writes should be server-only, migrate clients to authenticated, permission-checked endpoints.
- [ ] Verify all protected server routes use Firebase Admin SDK and enforce canonical identity, role and branch access; check mutation authorization and replay safety.
- [ ] Test live-compatible admin, supervisor, worker, guest, anonymous and legacy user paths against isolated Auth/Firestore emulators; verify both allowed and denied behavior and query/listener compatibility.
- [ ] Verify all morning-tea, lunch, afternoon-tea, three returns, final clock-out, stale-snapshot rejection, Payroll and historical shift preservation with isolated test data.
- [ ] Document staging rollout, production rule revision backup, recovery/rollback, monitoring, owner approval and abort criteria. A Netlify rollback **does not** revert Firebase rules or data.
- [ ] Keep production Offline Sync and Facial Recognition off until separate acceptance.

## Production gate

**DO NOT MERGE PR #8, PUBLISH FIRESTORE RULES, CHANGE PRODUCTION AUTH/DATA, RUN MIGRATIONS, OR ENABLE EXPERIMENTAL FLAGS.** A reviewer must confirm all requirements above, review an actual production candidate and approve a staged cutover. This audit has no production side effects.
