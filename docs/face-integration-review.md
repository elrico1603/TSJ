# Local face integration review — 20 November 2026

Branch: `integration/clocking-permissions-face`. Local emulators and fictional data only. No merge, deployment or production Firebase access occurred. User Creation, Clocking and Permissions production implementations and emulator rules remain unchanged.

## Resolved automated blockers

The policy suite previously reused branch IDs left by other suites. The Clocking suite reused an existing idempotency receipt. Assertions correctly rejected those conflicting fixtures.

Six integration suites now use a randomly generated `demo-tsj-test-*` Firestore project per process. Auth fixtures use either that owned project or a dedicated emulator tenant. Migration tests retain their real Auth app project `demo-tsj-user-admin`, as required by the unchanged migration guard, and isolate accounts in a new tenant. A test-only adapter exposes the real tenant Auth app metadata expected by the service; it does not change the migration guard or simulate its outcome. The rules suite uses a new tenant in the emulator's configured staging project because password sign-in ignores API-key project routing. Its Firestore data remains in its own disposable project.

Owned project documents/accounts and tenants are removed after execution. The anonymous rules-test user is removed separately. No shared-project reset or deletion is performed. Assertions and business behavior were preserved.

## Emulator-only supervisor and employee access

`npm run local:face` prepares models, seeds the dedicated fixture, generates a random server-only encryption key and starts the preview on loopback port **3001**. It validates the running emulator hub and both exact emulator addresses. Port 3000 and the existing app remain untouched. No manual environment or PowerShell setup is needed while the existing emulators are running.

Open **http://localhost:3001**. Sign in as **face-supervisor@local.test**, password **LocalFaceTest123!**, then choose **Local Webcam Test**. This is a deliberately public test password for a fictional emulator account, never a production credential.

Only fixed UID `face-test-supervisor` with the matching test email can receive `tsj_face_admin=true` and `tsj_face_test_only=true` through the new fixture script. It accepts no account argument. Existing administrators receive no new claims. The supervisor has no Clocking, payroll or User Creation permissions. Its Employer Registration Edit permission is denied; the independent preview entry point avoids the locked editing flow.

The authorized `GET /api/face-profiles/:employeeId/test-employee` endpoint returns only ID, name, surname and preview status, and requires a biometric supervisor token, a `face-test-` ID and an explicit `faceTestFixture=true` marker. It rejects ordinary accounts, kiosks, archived employees and unmarked records. It does not grant direct Firestore access or expose PIN, pay or shift fields. The fixture is not inserted into the application's employee list.

Both UI and API require explicit local preview flags. The API additionally requires exact localhost Auth/Firestore emulator addresses, the staging project, rules acknowledgement and no conflicting project override. Production enabling is rejected. The local server's Clocking API remains blocked. HMR is disabled for this dedicated preview to avoid the existing app's websocket port.

Restarting `local:face` creates a new in-memory encryption key and removes only the marked webcam fixture's old template. Never use real employee data. The launcher refuses to overwrite an unmarked employee or mismatched supervisor identity.

## Verification results

- **14/14 automated suites pass** through `npm run test:integration`: Clocking mutations (6), history (6), branch manifest (2 groups), branch transfer (6), managed Clocking integration (11), server permissions (43), managed users (25), policy/lifecycle/migration (15), factory workflow (9), security rules (16), Firebase identity (14), production migration guard (3), face crypto (9), and face API/security assertions.
- Both previously failing suites pass without clearing shared fixtures. The isolated suite was rerun successfully, confirming repeatability.
- Face API tests cover supervisor and scoped kiosk authorization, unauthorized denial, supervised sample validation, duplicate enrollment, AES-GCM storage, match/mismatch, rate limits, missing encryption key, disabled account, archived employee, confirmed removal, sanitized fixture reads, unmarked fixture rejection, and direct Firestore template read/write and employee pay/shift-write denial.
- Full recursive snapshots of **every non-biometric Firestore document** are identical before/after enrollment, comparisons, failures and removal. This catches new or modified attendance, receipt, shift and payroll documents as well as changed employee fields.
- Local preview smoke test passes: real emulator password sign-in, supervisor-only fixture read, guest denial, compiled browser preview flags, all five model manifests and their weight shards, and blocked Clocking API.
- TypeScript, permission catalog synchronization and Git whitespace checks pass. Ordinary and camera-enabled Vite/server builds pass; standalone camera build passes.
- Standard build warnings remain: Windows `convert` is not ImageMagick, so icon regeneration warns while existing icons remain; Vite reports a large bundle. Neither fails the build.

For future checks, `npm run test:integration` supplies emulator environment settings itself. `node scripts/test-local-face-preview.mjs` checks the running port-3001 preview. Neither requires manual PowerShell variables. These commands were executed by the agent in this session.

## Attendance/payroll separation and repository audit

Face API writes are limited to creating/deleting encrypted records in `tsj_private_face_profiles`; active employee documents are read only. It imports no attendance/payroll writer. Browser messages require same origin, matching iframe source, nonce, model and valid sample shape. A match changes preview display state only and returns no attendance authorization token. Client liveness/challenge assertions are not trusted proof of camera provenance.

Permission catalog has no content difference from the existing branch baseline. Gemini AI Hub is the one manifest-generated permission; built-in permissions remain in permissionService.ts and are augmented by generated definitions. No permission was removed or restored.

Ordinary builds remove camera staging; preview builds require both local and face flags and install locked Human 3.3.6 with scripts disabled. `public/face-verification`, `face-pilot/dist`, dependencies, `.env*`, logs and `*.bak` are excluded. Existing local backups are preserved. Only source, lockfile, tests and documentation belong in the commit; no encryption keys, model binaries or generated build output.

## Exact manual acceptance checklist

These hardware/security tests remain required; automated success does not certify biometric accuracy or spoof resistance.

1. **PC baseline:** open localhost:3001 in Chrome/Edge, sign in with the fictional supervisor, choose Local Webcam Test, register a consenting tester and complete the straight/turn/straight challenge. Verify the same tester three times. Expect preview verification only, with no attendance/shift/payroll changes. Remove registration and confirm verification is unavailable until re-enrollment.
2. **Camera failures:** deny permission, revoke it mid-scan, unplug/reconnect the webcam, test no camera/wrong device, dark/backlit scenes, glasses and two faces. Expect refusal or a retry, never approval. Cancel, close and reopen ten times; the camera indicator must turn off after cancellation/unmount. Check no competing enrollment-photo stream remains active.
3. **Wrong person/spoofing:** attempt a different consenting adult, printed photograph, phone-screen image, recorded challenge video and virtual camera. Record aggregate pass/refusal only. Any spoof acceptance blocks attendance integration; RGB liveness models are not certified protection against replay or deepfakes.
4. **Message/session tampering:** wrong iframe origin/source/nonce/model, duplicate completion, expired/revoked token and disabled supervisor. Expect rejection and no new records. Ensure logout/locking closes access and camera use.
5. **Offline:** disconnect before model load, during capture and before API response; repeat with an already-loaded model and after reload. Expect service failure/no approval, no queued enrollment or clock action, no duplicate writes on reconnect. Offline biometric authorization is not implemented.
6. **Privacy:** inspect browser storage/cache and logs after enrollment, comparison, cancel and removal. No descriptors/images may persist there or in employee documents. Confirm only encrypted templates exist server-side and removal deletes them. Consent, retention, key rotation/recovery, deletion/backups, model licensing and POPIA review remain release gates.
7. **Android tablet:** use USB/ADB loopback forwarding to the PC's port 3001, keeping the URL localhost. Test Chrome front/rear cameras, portrait/landscape, touch controls, scrolling, background/resume, repeated scans and memory pressure. Do not expose emulator ports on the LAN.
8. **iPad Safari:** integrated preview is deliberately localhost-only; a separately authorized device-local/secure loopback setup is required. Until available, test only the standalone in-memory pilot on an approved secure device origin. Test portrait/landscape, front/rear camera, touch controls, background/resume and camera cleanup. LAN HTTP is not a supported camera context; do not relax the localhost security guard.
9. **Regression:** confirm existing PIN Clocking, permission denial, enrollment edits and historical hours remain unchanged under their own authorized fixtures. Preview success and failure must never create attendance receipts, change hours or update payroll.

## Readiness

Automated blockers are resolved. The integrated localhost PC preview and API are ready for manual webcam acceptance. Physical camera behavior, accuracy, spoof resistance, privacy/offline acceptance and tablets remain unverified. Attendance integration stays locked and is not approved for production. No merge or deployment is authorized.
