/**
 * Janah incident: read-only, bounded status/identity diagnosis.
 * This does NOT repair, delete, archive, migrate or change user data.
 * Prints booleans only; no email, UID, password, PIN or profile contents.
 * Run: TSJ_JANAH_REPAIR_PROJECT=timbersmithapp node scripts/check-janah-profile-status.mjs
 */
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const project = 'timbersmithapp';
if (process.argv.length !== 2 ||
    process.env.TSJ_JANAH_REPAIR_PROJECT !== project ||
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||
    (process.env.GOOGLE_CLOUD_PROJECT && process.env.GOOGLE_CLOUD_PROJECT !== project) ||
    (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== project)) {
  throw new Error('Explicit production project and no emulator required.');
}
const app = initializeApp({ projectId: project }, 'janah-status-readonly');
const auth = getAuth(app);
const db = getFirestore(app);
const uid = 'i8WKGeBgxIOjZ9nQU7U0EnIrmjr1';
const email = 'janah@tsjoinery.co.za';
const collection = 'artifacts/timbersmith-terminal-v1/private/users/active';
const ids = ['usr-manager-janah', '1781770439358'];
const norm = v => typeof v === 'string' ? v.trim().toLowerCase() : '';
try {
  const [account, ...snapshots] = await Promise.all([
    auth.getUser(uid),
    ...ids.map(id => db.collection(collection).doc(id).get())
  ]);
  const results = snapshots.map((s,i) => {
    const d=s.data() || {};
    return {
      profile: i === 0 ? 'canonical' : 'legacy-duplicate',
      exists: s.exists,
      emailMatchesExpected: norm(d.email) === email,
      activeValue: d.active === true ? 'true' : d.active === false ? 'false' : 'missing-or-other',
      approvedValue: d.isApproved === true ? 'true' : d.isApproved === false ? 'false' : 'missing-or-other',
      firebaseUidStatus: d.firebaseUid == null ? 'absent' : d.firebaseUid === uid ? 'matches' : 'DIFFERENT',
      rolePresent: typeof d.roleId === 'string' && d.roleId.length > 0,
      branchPresent: typeof d.branchId === 'string' && d.branchId.length > 0
    };
  });
  const matches = await db.collection(collection).where('email','==',email).get();
  console.log(JSON.stringify({
    project,
    audit:'READ ONLY Janah profile status diagnosis',
    authEmailMatches: norm(account.email) === email,
    authDisabled: account.disabled,
    exactEmailProfileCount:matches.size,
    profiles:results,
    nextAction:'DO NOT run --apply; verify which existing data may safely be retained.',
    changedDocuments:0
  },null,2));
} finally {
  await deleteApp(app);
}
