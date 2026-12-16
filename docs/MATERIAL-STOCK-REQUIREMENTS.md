# Material Stock — approved owner requirements (2026-12-15)

## Scope
Independent **MATERIAL** entry under Management Hub. No Clocking, Payroll,
Peter, Janah account settings, existing Inventory or Purchase Orders changes.
Dedicated branch `feature/material-stock-sidwell-preview` from `main`.
PR #8 remains Draft and excluded. Do not merge to main or deploy production
until owner has tested and approved preview and production safety checks pass.

## First setup
- Start with a **completely blank list**. No preloaded samples; example wood
  names and board sizes are NOT a catalogue or source of truth.
- Frans types descriptions, sizes (including thickness in mm), units, and
  can save the initial list.
- **+ Add** adds new materials, including any new wood Sidwell discovers.
- Each material and dimension combination is distinct.
- Sidwell sees the complete list immediately on opening MATERIAL, description
  and dimensions on left, QTY on right; fast mobile numeric entry.

## Stock counts
- First count has editable **New Stock Take Amount** only.
- Next count shows **Previous Stock Take Amount** as read-only and
  **New Stock Take Amount** as a separate editable field.
- Each submitted count is a new immutable monthly snapshot. The previous
  quantity is never overwritten or removed. Counts are not the same as
  Purchase Orders or stock issuing.
- Show historical counts and previous months.
- Count summary compares previous against current, and flags low stock.
  **Do not claim that the difference is 'purchased' or 'used'** without
  independent inward/outward stock movement evidence.
- Do not sum quantities from different units as if comparable.

## Submission
- Show confirmation modal: **"Are you sure you want to submit?"**
  and **"If you submit you won't be able to change the values later."**
- Exactly **Yes** and **No** actions. No: return to editable count.
- Yes: server validates and locks the snapshot.
- Then server sends a stock-count summary email automatically to
  **frans@tsjoinery.co.za**, with verified delivery status and safe retry.
  No 'sent' banner if email delivery was not confirmed.
- A rejected/failed email must remain visible and independently retryable;
  never drop a submitted count or create a second count on retry.

## Permission and audit
- Sidwell can count, view records and add newly received wood; cannot change
  already submitted or old counts.
- Only explicitly authorized Administrators/Super Users can correct historical
  quantities. **Role string in the browser is not an authorization boundary**:
  enforce authorization server-side against verified identity + effective
  permissions.
- Corrections are append-only audit events (old amount, new amount, reason,
  user's verified full display name, server timestamp); original submitted
  snapshot stays unchanged.
- Show "Edited by: [Full Name] · [date and time]" beside corrected history.
- No hard deletion of historical records.
- Initial catalogue setup and changes must also be auditable.

## Implementation gates
1. Initial isolated preview: React UI only, local-browser demo data,
   no real email, no Firebase mutations, no production access.
2. Secured server persistence: Firebase Auth identity-link verification,
   branch/company scope, role/permission enforcement, server transaction,
   append-only history and idempotent submission.
3. Approved automatic mail transport, verified sender authentication and
   delivery receipt (cannot reuse PO-only sender authorization blindly).
4. Isolated integration tests (including concurrent submissions, duplicates,
   unauthorized edits, crash/retry delivery and month rollovers).
5. Owner preview and acceptance.
6. Separate approved production release only after safety gates.

Current PR #9 is an **isolated preview foundation, not a fully secured
production module**. Do not represent localStorage locking as a security
boundary. A completed Github CI build is not proof of email delivery.

## Existing Users, Roles & Permissions integration (2026-12-16)

Material Stock is registered in the central module registry and permission
category **KANBAN** under the functional permission module **Material Stock**.
It is presented beneath **Management Hub** only on isolated preview hosts.

Permission actions (all denied by default until a named user's effective
permissions are explicitly granted):
- **View**: may see the Material Stock navigation entry and read counts.
- **Create**: may add materials to the catalogue.
- **Process**: may enter and submit a monthly stock count.
- **Edit**: may correct submitted historical values **only if additionally an
  Administrator or Super User**. The UI is not an authorization boundary.

A user can receive a different set of functional permissions, device
entitlements and branch assignments via the existing user permissions UI.
Do not infer entitlement from the username, role label or membership alone.
Frans needs View + Create as a catalogue manager; Sidwell needs View +
Create + Process for adding newly discovered items and submitting counts.
The owner must explicitly authorize actual user accounts in-app: no silent
permission changes or bulk grants.

**Security gate remains blocked:** This preview has browser-only data.
No trusted backend permissions enforcement, Firestore persistence or real
email has been shipped. Do not merge or deploy to production until
server-authoritative identity resolution, branch scope, immutable transactional
snapshots, audit and verified mail transport are implemented and tested.
