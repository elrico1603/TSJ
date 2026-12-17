# Material Stock secure release checklist (17 December 2026)

## Delivered on isolated branch
- Material catalogue and monthly locked stock snapshots.
- Historical correction audit and explicit permission categories.
- View/Print and manually prepared Email Frans reports in Netlify Preview.
- Authenticated, branch-scoped backend API (feature-flagged OFF).
- Deny-first user/device permission guard and tests.
- Atomic catalogue creation with deterministic material/size/unit ID.

## CRITICAL: Not yet safe to enable
1. **Identity blocker:** The existing frontend initializes Firebase using
   `auth.signInAnonymously()` in `src/App.tsx`. Its separate local
   `authManager` session is NOT equivalent to a verified Firebase Auth user.
   The new stock API rejects anonymous tokens and requires a
   server-provisioned signed `tsj_app_user_id` claim. This identity link is
   NOT implemented or verified for Sidwell/Frans.
2. **Rules blocker:** There are no verified Firestore production rules for the
   new branch-scoped Materials collections. Client direct writes must fail,
   server Admin SDK is the only authorized writer.
3. **Email blocker:** No approved stock-count mail transport and delivery
   receipt exists. The existing Gmail sender is permissioned for Purchase
   Orders only and MUST NOT be reused as Materials authorization.
   Current Preview 'Email Frans' merely opens a user-controlled draft.
4. **Distribution blocker:** Netlify publishes a static React frontend.
   The secure API separately requires a verified Cloud Run backend deployment
   with origin/CORS, Firebase ADC and restricted environment flags.
5. **No confirmed Netlify production deployment.** The preview workflow is
   tested on PR #9 only. No production merge or backend enablement permitted
   until the gates pass.

## Required end-to-end acceptance
- Distinct verified identities for Sidwell, Frans and an authorized editor.
- Explicit user permissions: View, Create, Process, Edit (admin/superuser
  corrections only), Print, Export/Email; device and branch constraints.
- Denied/anonymous/wrong-branch user fails all server reads/writes.
- Both Sidwell and Frans see the exact same catalogue and submitted report
  on separate physical devices without relying on localStorage.
- Concurrent duplicate catalogue additions create only one item.
- Duplicate count submissions create only one locked snapshot and audit event.
- Older counts remain immutable; append-only corrections show actor,
  server timestamp, old/new values, and reason.
- Email retries cannot create duplicate counts. Status is never 'sent' until
  the provider confirms acceptance and a delivery receipt is stored.
- Preview never writes to production. No changes to Payroll, Clocking,
  Purchase Orders or existing Inventory; validated rollback snapshot exists.

## Safe flags (do not enable early)
- Backend: `TSJ_MATERIAL_STOCK_ENABLED=true`
- Backend: `TSJ_MATERIAL_IDENTITY_RULES_VERIFIED=I_VERIFIED_MATERIAL_IDENTITY_AND_RULES`
- Frontend: `VITE_MATERIAL_STOCK_API_BASE_URL=<verified secure backend origin>`

Only enable after authenticating real TS Hub accounts in Firebase, verified
Firestore rules, approved email transport and cross-device tests. These are
verification steps, **not** confirmation that those gates have passed.
