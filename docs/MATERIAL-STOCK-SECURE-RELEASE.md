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
   Current Preview disables direct Email Frans because no verified sender/backend is connected.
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

## Identity implementation added on 17 December

- A separate named Firebase Auth app (`src/services/materialStockAuth.ts`)
  signs in Materials users with Firebase Email/Password **without replacing**
  the anonymous/default Firebase session used by existing TS Hub modules.
- No self-registration or password migration. Named Firebase accounts must be
  provisioned by the Firebase administrator, have verified email addresses,
  and match one approved canonical active TS Hub user.
- A second deliberate administrator binding is mandatory in:
  `artifacts/timbersmith-terminal-v1/private/materialStock/authBindings/{firebaseUid}`
  with `{appUserId, email, active:true, firebaseUid}`.
- Use the checked-in `scripts/provision-material-account.ts` dry run on
  trusted infrastructure with authorized Google Application Default Credentials,
  then rerun with `--apply` plus the explicit operator acknowledgment.
  No passwords, secret keys, or users are created by that script.
- The backend resolves TS Hub users with `userLookupService`, validates
  enrollment bindings, then checks canonical `userPermissionOverrides`
  through the existing server permission resolver. Local/browser-only sessions
  cannot authorize backend writes.
- **Permissions are not granted automatically**. Separately grant the named
  user's Material Stock View/Create/Process/Print/Export permissions through
  the existing Users/Roles & Permissions UI. Administrator-only historical Edit
  still requires the exact Edit permission on that named user.
- No user data is copied from browser localStorage into Firestore automatically.

## Backend mail implementation added on 17 December

- Sending is **manual after a submitted count**, using the Email Frans action.
  Printing remains an alternative. No message sends on Submit.
- It requires `Export` + `View` permission and an approved Firebase identity.
- The backend uses a specifically configured sender's existing authorized
  Google OAuth refresh credential in the backend credential store, and always
  addresses `frans@tsjoinery.co.za`. No Purchase Order permissions are used
  to authorize Material email.
- Required backend settings: `TSJ_MATERIAL_EMAIL_ENABLED=true`,
  `TSJ_MATERIAL_EMAIL_VERIFIED=I_VERIFIED_MATERIAL_EMAIL_SENDER`,
  `TSJ_MATERIAL_SENDER_USER_ID=<existing approved OAuth sender user ID>`,
  `TSJ_MATERIAL_SENDER_EMAIL=<matching authorized Google mailbox>`.
- The sender must already have consented to the Workspace Gmail send scope
  through the existing backend OAuth service. Neither a mock Gmail token nor a
  browser-side action counts as successful real delivery.
- The backend records a single `emailReceipts/{month}` claim transaction and
  marks sent only when Gmail returns an actual message ID. Failed/ambiguous
  attempts are not automatically repeated; administrator reconciliation is
  required before another send to avoid duplicates.

## Cloud Run and Netlify operations (not completed by source commits)

1. Use a staging backend first; preserve currently running production revision.
2. Verify the actual Cloud Run service identity, Firestore admin ADC, IAM,
   secret names, CORS allowlist, Auth provider and Firestore security rules.
3. Provision and verify two separate Firebase Auth identities; enroll the
   exact canonical user IDs using the checked-in dry-run-first script.
4. Give each user their explicit access via the app. Test View, Create, Process,
   Print, Export and historical Edit denial on separate devices.
5. Verify server rejects an anonymous token, unverified email, missing UID
   binding, inactive user, wrong branch, missing permission and duplicate
   month submissions.
6. Confirm the sender's OAuth credential belongs to the configured mailbox;
   send an approved test report once and check actual Gmail ID plus receipt.
7. Set backend flags only after those gates; set frontend
   `VITE_MATERIAL_STOCK_API_BASE_URL` to the **verified** backend.
8. Only then merge approved changes into `main`; confirm the Netlify deploy
   and live app do not regress Clocking/Payroll/Purchase Orders.
9. Keep previous Netlify and Cloud Run revisions ready for rollback.

Preview backend origin may be configured with
`TSJ_MATERIAL_PREVIEW_ORIGIN=https://deploy-preview-9--timbersmith-terminal.netlify.app`
**only after confirming that is the actual Preview origin**. CORS never uses
a dynamic wildcard. It is a host example, not a confirmed Netlify link.

**No Firebase Auth accounts, Firebase security rules, Gmail credentials, Cloud
Run settings or Netlify production deployments have been changed by these
GitHub-only source commits.** This document is an execution checklist, not
evidence that those controls are verified.

## Preview protection (17 December)
The web client deliberately ignores `VITE_MATERIAL_STOCK_API_BASE_URL` on
Netlify deploy-preview and branch-preview hosts unless the operator explicitly
sets `VITE_MATERIAL_PREVIEW_BACKEND_ALLOWED=I_VERIFIED_ISOLATED_STAGING`.
Localhost also ignores remote backend URLs by default. The Preview otherwise
stays localStorage-only, even if Netlify inherits an API URL from production.
Do not set that staging override against production Firestore.

## Direct email only — 17 December 2026
- Email Frans must send a report directly through the authenticated Materials
  API endpoint `POST /api/material-stock/counts/:month/email`. It must not open
  Outlook, `mailto:`, a local mail account or a separate email composer.
- Sidwell's workstation does **not** need an email account configured.
- A server-owned, approved Google Workspace sender and valid OAuth credential
  are required; this must be verified in Cloud Run/Google Workspace before
  allowing the email feature to be released.
- UI email controls appear only when the secured API is configured. No Preview
  email button masquerades as a real send.
- CI includes a regression check to reject any Outlook/mailto behavior.
