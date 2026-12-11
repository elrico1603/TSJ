/**
 * Opt-in read-only production Firebase identity-link coverage audit.
 *
 * Run from a separately authorized workstation with ADC credentials:
 * TSJ_IDENTITY_AUDIT_PROJECT=timbersmithapp npx tsx scripts/audit-production-identity-links.ts --read-only
 *
 * NEVER run from CI or deployment pipelines.
 * NOTE: Firestore reads can incur billing costs. Review before execution.
 * This script only calls Firebase Auth listUsers and Firestore document get.
 * It outputs aggregate counts, never emails, UIDs, PINs, tokens or staff names.
 */
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';

if(process.argv.length<3||!process.argv.includes('--read-only')||
  process.env.TSJ_IDENTITY_AUDIT_PROJECT!=='timbersmithapp'||
  process.env.FIRESTORE_EMULATOR_HOST||process.env.FIREBASE_AUTH_EMULATOR_HOST)
  throw Error('Explicit --read-only and TSJ_IDENTITY_AUDIT_PROJECT=timbersmithapp required; disable emulators.');
const projectId='timbersmithapp';
const app=initializeApp({projectId},'read-only-production-identity-audit');
const auth=getAuth(app),db=getFirestore(app);
type Totals=Record<string,number>;
const totals:Totals={firebaseAccounts:0,disabledAccounts:0,missingLinks:0,
  invalidLinks:0,missingProfiles:0,inactiveProfiles:0,
  mismatchedProfiles:0,missingPermissionOverrides:0,mismatchedPermissionOverrides:0,
  missingBranchAssignment:0,missingOrMismatchedBranch:0,validLinkedAccounts:0};
const profilePath='artifacts/timbersmith-terminal-v1/private/users/active';
try {
  let page: string|undefined;
  let stop=false;
  while(!stop) {
    const batch=await auth.listUsers(250,page);
    if(totals.firebaseAccounts+batch.users.length>5000)
      throw Error('Identity audit limit exceeded. No additional records queried.');
    for(const u of batch.users) {
      totals.firebaseAccounts++;
      if(u.disabled){totals.disabledAccounts++;continue;}
      const link=await db.collection('authUserLinks').doc(u.uid).get();
      if(!link.exists){totals.missingLinks++;continue;}
      const l=link.data()||{};
      if(l.active!==true||l.uid!==u.uid||!l.profileId||
         typeof l.profileId!=='string'||l.profileId.includes('/')||
         String(l.email||'').toLowerCase()!==String(u.email||'').toLowerCase()) {
        totals.invalidLinks++;continue;
      }
      const [profile,override]=await Promise.all([
        db.collection(profilePath).doc(l.profileId).get(),
        db.collection('userPermissionOverrides').doc(l.profileId).get()
      ]);
      if(!profile.exists){totals.missingProfiles++;continue;}
      const p=profile.data()||{};
      if(p.active!==true||p.isApproved!==true||
         ['inactive','deleted','archived','suspended'].includes(String(p.status||'').toLowerCase())) {
        totals.inactiveProfiles++;continue;
      }
      if(p.firebaseUid!==u.uid||String(p.email||'').toLowerCase()!==String(u.email||'').toLowerCase()){
        totals.mismatchedProfiles++;continue;
      }
      if(!override.exists){totals.missingPermissionOverrides++;continue;}
      const o=override.data()||{};
      if(o.userId!==l.profileId||String(o.userEmail||'').toLowerCase()!==String(u.email||'').toLowerCase()){
        totals.mismatchedPermissionOverrides++;continue;
      }
      if(!o.branchId||typeof o.branchId!=='string'){
        totals.missingBranchAssignment++;continue;
      }
      if(p.branchId&&p.branchId!==o.branchId){
        totals.missingOrMismatchedBranch++;continue;
      }
      totals.validLinkedAccounts++;
    }
    page=batch.pageToken||undefined;
    stop=!page;
  }
  const safe={project:projectId,audit:'read-only Firebase Auth/Firestore identity coverage',
    inspectedAt:new Date().toISOString(),counts:totals,
    complete:totals.validLinkedAccounts+totals.disabledAccounts===totals.firebaseAccounts};
  process.stdout.write(JSON.stringify(safe,null,2)+'\n');
  if(!safe.complete)process.exitCode=2;
}finally{
  await deleteApp(app);
}
