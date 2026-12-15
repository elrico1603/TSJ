/**
 * One-account emergency repair: Janah's legacy duplicate active USER PROFILE only.
 * Run from an authorized PC with ADC. Never changes employee, clocking,
 * payroll, Firebase Auth, role assignment or permission documents.
 *
 * node scripts/repair-janah-duplicate.mjs --check
 * node scripts/repair-janah-duplicate.mjs --apply
 *
 * The --apply operation first saves both complete profile documents in a
 * local, user-private backup outside this repository. Do not upload that file.
 */
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECT = 'timbersmithapp';
const COLLECTION = 'artifacts/timbersmith-terminal-v1/private/users/active';
const EMAIL = 'janah@tsjoinery.co.za';
const UID = 'i8WKGeBgxIOjZ9nQU7U0EnIrmjr1';
const CANONICAL = 'usr-manager-janah';
const DUPLICATE = '1781770439358';
const mode=process.argv[2];
if(process.argv.length!==3 || !['--check','--apply'].includes(mode) ||
   process.env.TSJ_JANAH_REPAIR_PROJECT!==PROJECT ||
   process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST ||
   (process.env.GOOGLE_CLOUD_PROJECT && process.env.GOOGLE_CLOUD_PROJECT!==PROJECT) ||
   (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT!==PROJECT))
  throw Error('Explicit TSJ_JANAH_REPAIR_PROJECT=timbersmithapp and --check/--apply required; emulators forbidden.');

const app=initializeApp({projectId:PROJECT},'janah-duplicate-emergency-repair');
const db=getFirestore(app),auth=getAuth(app);
const normalized=v=>typeof v==='string'?v.trim().toLowerCase():'';
function checkProfiles(snapshot, account) {
  if(account.uid!==UID || account.disabled || normalized(account.email)!==EMAIL)
    throw Error('Auth identity does not match the approved Janah account.');
  const matching=snapshot.docs.filter(d=>normalized(d.data().email)===EMAIL);
  if(matching.length!==2 || !matching.some(d=>d.id===CANONICAL) ||
     !matching.some(d=>d.id===DUPLICATE))
    throw Error('STOP: expected exactly two Janah profiles with the approved IDs.');
  const main=matching.find(d=>d.id===CANONICAL);
  const old=matching.find(d=>d.id===DUPLICATE);
  if(!main.exists || !old.exists || main.data().active!==true ||
     (old.data().active !== true && old.data().active !== undefined && old.data().active !== null) ||
     old.data().isApproved !== true || main.data().isApproved!==true ||
     (main.data().firebaseUid && main.data().firebaseUid!==UID) ||
     (old.data().firebaseUid && old.data().firebaseUid!==UID))
    throw Error('STOP: profile status or Firebase UID requires manual review.');
  for(const field of ['pin','password','passwordHash']) {
    const a=main.data()[field],b=old.data()[field];
    if(a!==undefined && b!==undefined && String(a)!==String(b))
      throw Error('STOP: profile credentials differ; manual review required.');
  }
  return {main,old};
}
try{
  const account=await auth.getUser(UID);
  const all=await db.collection(COLLECTION).get();
  const checked=checkProfiles(all,account);
  if(mode==='--check'){
    console.log(JSON.stringify({
      project:PROJECT,mode:'read-only',matchingJanahProfiles:2,
      canonicalProfile:CANONICAL,duplicateProfile:DUPLICATE,
      backupRequired:true,readyForControlledRepair:true,
      note:'No data was changed. Only the previously identified legacy duplicate USER PROFILE is eligible.'
    },null,2));
  }else{
    // Back up both complete user profiles, including any sensitive legacy
    // credentials. Never write these secrets to GitHub, console or Firestore.
    const backupDir=join(homedir(),'TSJ-Secure-Backups');
    await mkdir(backupDir,{recursive:true,mode:0o700});
    const filename=join(backupDir,'janah-profiles-'+Date.now()+'.json');
    const backup={
      project:PROJECT,collection:COLLECTION,createdAt:new Date().toISOString(),
      profiles:[
        {id:checked.main.id,data:checked.main.data()},
        {id:checked.old.id,data:checked.old.data()}
      ]
    };
    await writeFile(filename,JSON.stringify(backup,null,2),{encoding:'utf8',mode:0o600,flag:'wx'});
    let removed=false;
    try{
      await db.runTransaction(async tx=>{
        const mainRef=db.collection(COLLECTION).doc(CANONICAL);
        const oldRef=db.collection(COLLECTION).doc(DUPLICATE);
        const [currentMain,currentOld]=await Promise.all([tx.get(mainRef),tx.get(oldRef)]);
        if(!currentMain.exists||!currentOld.exists ||
           normalized(currentMain.data()?.email)!==EMAIL ||
           normalized(currentOld.data()?.email)!==EMAIL ||
           currentMain.data()?.active!==true ||
           (currentOld.data()?.active !== true && currentOld.data()?.active !== undefined && currentOld.data()?.active !== null) ||
           currentOld.data()?.isApproved !== true ||
           currentMain.updateTime?.toMillis()!==checked.main.updateTime?.toMillis() ||
           currentOld.updateTime?.toMillis()!==checked.old.updateTime?.toMillis())
          throw Error('STOP: account changed since preflight; no data was modified.');
        tx.delete(oldRef);
      });
      removed=true;
    }catch(err){
      console.error('Repair rejected; protected backup kept locally.');
      throw err;
    }
    if(removed){
      const remaining=await db.collection(COLLECTION).get();
      const matching=remaining.docs.filter(d=>normalized(d.data().email)===EMAIL);
      console.log(JSON.stringify({
        project:PROJECT,success:matching.length===1&&matching[0].id===CANONICAL,
        remainingJanahProfiles:matching.length,
        removedOnlyDuplicateProfile:DUPLICATE,
        backupFile:filename,
        changed:'Only the legacy duplicate Janah user profile was removed. No permissions, employees, clocks or payroll were edited.'
      },null,2));
    }
  }
}finally{await deleteApp(app);}
