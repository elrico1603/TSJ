# Local TS Hub PC test
Isolated branch: `test/local-pc-firebase-emulators`.
Keep the emulator terminal running. Run `npm run local:test` in a second
terminal. Run `npm run local:seed` in a third terminal with the environment
variables TSJ_LOCAL_PC_TEST=true, FIREBASE_PROJECT_ID=timbersmith-staging,
FIRESTORE_EMULATOR_HOST=127.0.0.1:8085,
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099.
Visit http://localhost:3000.
Fake logins: admin@local.test / LocalTest123! and
limited@local.test / LocalTest123!.
Never use real employee credentials or data. This testing branch never
deploys to live, uses loopback-only API and both emulators. Storage is
redirected to a deliberately unstarted local emulator to prevent cloud writes.

## Payroll consistency acceptance - 26 November 2026

Branch: `integration/clocking-permissions-face`.
Implementation baseline: `88c2aebc080edec3496557b950243a56542421ab`.

Artisan Details now prominently displays net payable hours for the same selected
range as Labor Summary. Gross hours, calculated break deductions and explicitly
labelled decimal hours are shown separately. Daily history, the PDF print
template and the payroll CSV use the same shared payroll calculation. Minute
formatting carries correctly into the next hour.

The calculation was extracted unchanged from App.tsx and compared against the
baseline. Its existing daily deduction, zero clamp, history precedence and
active-shift behavior are preserved. No new break policy was introduced.
The synthetic October 29 example renders gross 11h 20m, breaks 1h 00m,
net payable 10h 20m and 10.33 decimal hours.

### Automated acceptance

The user confirmed successful execution directly in Windows PowerShell with the
isolated Firebase emulators running: **14/14 integration suites passed**.
Payroll regression, TypeScript/lint, application build and Git whitespace checks
also passed separately. This confirmation resolves the earlier acceptance block;
the agent's restricted environment had denied loopback access with EACCES.
No loopback retry was made during final review.

Integration coverage includes Clocking mutations/history/branch assignments and
transfers, managed Clocking, server permissions, managed users, policy/lifecycle,
factory workflow, security rules, Firebase identity, migration guards, face
cryptography and face API safeguards. Payroll tests cover manual flat/range and
overnight overrides, short/long shifts, missing/active clock-outs, multiple shifts
per day, legacy history, date filtering, non-mutation, Details and PDF template
rendering, CSV content and minute rounding.

### Final diff review

Clocking mutation and manual override handlers, User Creation/auth, permission
services, backend APIs, Firebase rules and dependency lockfile are unchanged.
The commit includes only payroll source, its regression suite, npm test entry
and this documentation. Generated models/build output, secrets, emulator data,
temporary terminal reports and backups are excluded. Existing commits are
preserved. No production records were changed or October 28 investigated.
No push, merge, deployment or production Firebase operation is authorized.

### Pending manual acceptance

Print/save the report as A4 PDF using fictional records. Check pagination,
clipping, legibility, prominent net hours, separate gross and applicable breaks,
decimal labels and matching day/range totals. Include short shifts, multiple
same-day shifts, overrides and missing/active clock-outs; verify the CSV download
opens with matching values. Automated template checks do not certify visual PDF
layout or the browser download interaction.

Webcam and tablet acceptance remain pending as documented in
`docs/face-integration-review.md`; automated success does not certify camera
behavior or biometric accuracy. Production attendance integration remains locked.
