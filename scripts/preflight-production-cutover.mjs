/**
 * TimberSmith managed-identity / Clocking production cutover readiness.
 * READ ONLY. No user data is printed. No Firebase, employee or rule writes.
 *
 * PowerShell:
 * $env:TSJ_IDENTITY_AUDIT_PROJECT = 'timbersmithapp'
 * node scripts/preflight-production-cutover.mjs --read-only
 *
 * A passing report is necessary, NOT sufficient, for a production release:
 * Firestore rule tightening, other legacy direct reads/writes, backup and
 * approved rollback remain separate mandatory review gates.
 */
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';

const PROJECT='timbersmithapp';
if(process.argv.length!==3||process.argv[2]!=='--read-only'||
   process.env.TSJ_IDENTITY_AUDIT_PROJECT!==PROJECT||
   process.env.FIRESTORE_EMULATOR_HOST||process.env.FIREBASE_AUTH_EMULATOR_HOST||
   (process.env.GOOGLE_CLOUD_PROJECT&&process.env.GOOGLE_CLOUD_PROJECT!==PROJECT)||
   (process.env.GCLOUD_PROJECT&&process.env.GCLOUD_PROJECT!==PROJECT))
  throw Error('STOP: explicit production read-only audit only; emulators forbidden.');

const app=initializeApp({projectId:PROJECT},'tsj-cutover-readonly');
const auth=getAuth(app),db=getFirestore(app);
const ROOT='artifacts/timbersmith-terminal-v1';
const PROFILES=ROOT+'/private/users/active';
const EMPLOYEES=ROOT+'/public/data/employees';
const ASSIGNMENTS=ROOT+'/private/clocking/employee_branches';
const MIRROR=ROOT+'/public/branches/items';
const norm=v=>typeof v==='string'?v.trim().toLowerCase():'';
const ids=new Set(['BR-001','BR-002']);
const summary={
  firebaseAuthAccounts:0,disabledAuthAccounts:0,
  authAccountsWithoutEmail:0,authAccountsWithoutProviderData:0,
  authAccountsWithoutVerifiedManagedIdentity:0,
  verifiedManagedIdentities:0,duplicateProfileEmailGroups:0,
  employees:0,activeClockingAssignments:0,
  missingEmployeeAssignments:0,orphanAssignments:0,
  invalidOrConflictingEmployeeBranches:0,
  canonicalBranchesMissingOrInactive:0
};
try{
  // Fetch snapshots once. No document mutations, local archives or identities
  // are printed. Bound all reads to prevent accidental unbounded audit cost.
  const [profiles,links,overrides,employees,assignments,rootBranches,mirrorBranches]=await Promise.all([
    db.collection(PROFILES).get(),
    db.collection('authUserLinks').get(),
    db.collection('userPermissionOverrides').get(),
    db.collection(EMPLOYEES).get(),
    db.collection(ASSIGNMENTS).get(),
    db.collection('branches').get(),
    db.collection(MIRROR).get()
  ]);
  for(const snap of [profiles,links,overrides,employees,assignments])
    if(snap.size>5000)throw Error('STOP: audit size limit exceeded.');
  const byLink=new Map(links.docs.map(d=>[d.id,d.data()]));
  const byProfile=new Map(profiles.docs.map(d=>[d.id,d.data()]));
  const byOverride=new Map(overrides.docs.map(d=>[d.id,d.data()]));
  const emails=new Map();
  for(const profile of profiles.docs){
    const mail=norm(profile.data().email);
    if(mail)emails.set(mail,(emails.get(mail)||0)+1);
  }
  summary.duplicateProfileEmailGroups=[...emails.values()].filter(n=>n>1).length;

  let pageToken;
  do{
    const page=await auth.listUsers(250,pageToken);
    if(summary.firebaseAuthAccounts+page.users.length>5000)throw Error('STOP: Auth audit size limit exceeded.');
    for(const user of page.users){
      summary.firebaseAuthAccounts++;
      if(user.disabled){summary.disabledAuthAccounts++;continue;}
      if(!user.email)summary.authAccountsWithoutEmail++;
      if(!user.providerData.length)summary.authAccountsWithoutProviderData++;
      const link=byLink.get(user.uid);
      const profile=typeof link?.profileId==='string'?byProfile.get(link.profileId):undefined;
      const override=typeof link?.profileId==='string'?byOverride.get(link.profileId):undefined;
      const verified=!!(user.email&&link&&profile&&override&&
        link.uid===user.uid&&link.active===true&&norm(link.email)===norm(user.email)&&
        profile.firebaseUid===user.uid&&norm(profile.email)===norm(user.email)&&
        profile.active===true&&profile.isApproved===true&&
        !['deleted','archived','suspended','inactive'].includes(norm(profile.status))&&
        override.userId===link.profileId&&norm(override.userEmail)===norm(user.email)&&
        typeof profile.roleId==='string'&&profile.roleId.length>0&&
        ids.has(profile.branchId)&&override.branchId===profile.branchId);
      if(verified)summary.verifiedManagedIdentities++;
      else summary.authAccountsWithoutVerifiedManagedIdentity++;
    }
    pageToken=page.pageToken;
  }while(pageToken);

  summary.employees=employees.size;
  const mapping=new Map(assignments.docs.map(d=>[d.id,d.data()]));
  for(const doc of employees.docs){
    const d=doc.data(),a=mapping.get(doc.id);
    if(!a||a.active!==true||a.employeeId!==doc.id){
      summary.missingEmployeeAssignments++;
      continue;
    }
    if(!ids.has(a.branchId)||(d.branchId&&d.branchId!==a.branchId))
      summary.invalidOrConflictingEmployeeBranches++;
    else summary.activeClockingAssignments++;
  }
  summary.orphanAssignments=assignments.docs.filter(doc=>!employees.docs.some(e=>e.id===doc.id)).length;
  for(const [id,name] of [['BR-001','Brandfort'],['BR-002','Bloemfontein']]){
    for(const snap of [rootBranches,mirrorBranches]){
      const d=snap.docs.find(x=>x.id===id)?.data();
      if(!d||d.status!=='active'||d.branchName!==name)
        summary.canonicalBranchesMissingOrInactive++;
    }
  }
  const blocked=summary.authAccountsWithoutVerifiedManagedIdentity>0||
    summary.authAccountsWithoutEmail>0||
    summary.authAccountsWithoutProviderData>0||
    summary.duplicateProfileEmailGroups>0||
    summary.missingEmployeeAssignments>0||
    summary.orphanAssignments>0||
    summary.invalidOrConflictingEmployeeBranches>0||
    summary.canonicalBranchesMissingOrInactive>0||
    summary.employees===0;
  console.log(JSON.stringify({
    project:PROJECT,mode:'READ_ONLY',cutover:blocked?'BLOCKED':'IDENTITY_AND_BRANCH_PREFLIGHT_PASS',
    counts:summary,
    furtherRequired:['Verify safe Firestore rules and ALL legacy client paths',
      'Confirm backups, rollback and separate explicit production release approval',
      'Review unclassified Firebase Auth accounts: no-email/provider is not proof of kiosk purpose'],
    changedDocuments:0
  },null,2));
  if(blocked)process.exitCode=2;
}finally{await deleteApp(app);}
