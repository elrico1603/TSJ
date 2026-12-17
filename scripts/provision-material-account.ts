/**
 * Administrator-only Materials Firebase Auth enrollment.
 * Usage:
 *   TSJ_MATERIAL_PROVISION_PROJECT=timbersmithapp node --import tsx scripts/provision-material-account.ts --email user@tsjoinery.co.za --app-user-id ID
 * Add --apply ONLY after verifying the dry run and Firebase console account.
 * Uses Application Default Credentials. Does not create passwords/users, grant
 * access permissions or modify any existing TS Hub account.
 */
import {getAuth} from 'firebase-admin/auth';
import {getFirebaseAdminApp,getServerFirestore} from '../server/firebaseAdmin';
const args=process.argv.slice(2);
const value=(key:string)=>{const at=args.indexOf(key);return at<0?'':args[at+1]||'';};
const email=value('--email').trim().toLowerCase();
const id=value('--app-user-id').trim();
const apply=args.includes('--apply');
const valid=(s:string)=>/^[a-zA-Z0-9_-]{1,128}$/.test(s);
if(process.env.TSJ_MATERIAL_PROVISION_PROJECT!=='timbersmithapp'||
   !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)||!valid(id))
  throw Error('Explicit project, valid company email and app-user-id required.');
if((process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID!=='timbersmithapp') ||
   (process.env.GOOGLE_CLOUD_PROJECT_ID && process.env.GOOGLE_CLOUD_PROJECT_ID!=='timbersmithapp'))
  throw Error('Firebase project does not match timbersmithapp.');
const auth=getAuth(getFirebaseAdminApp());
const identity=await auth.getUserByEmail(email);
if(!identity.emailVerified||identity.disabled||identity.email?.trim().toLowerCase()!==email)
  throw Error('Firebase user must be active and email verified.');
const db=getServerFirestore();
const root=db.collection('artifacts').doc('timbersmith-terminal-v1').collection('private');
const record=await root.doc('users').collection('active').doc(id).get();
const user=record.data();
if(!record.exists||user?.id!==id||user?.active!==true||user?.isApproved!==true||
  String(user?.email||'').trim().toLowerCase()!==email)
  throw Error('Approved canonical TS Hub account not found.');
const binding=root.doc('materialStock').collection('authBindings').doc(identity.uid);
const existing=await binding.get();
if(existing.exists&&
  (existing.data()?.appUserId!==id||existing.data()?.email!==email))
  throw Error('Conflicting binding exists. STOP; administrator must reconcile.');
const newBinding={
  appUserId:id,email,active:true,firebaseUid:identity.uid,
  provisionedAt:new Date().toISOString()
};
console.log(JSON.stringify({project:'timbersmithapp',firebaseUid:identity.uid,
  appUserId:id,email,action:apply?'APPLY_BINDING':'DRY_RUN_ONLY'}));
if(apply){
  if(process.env.TSJ_MATERIAL_PROVISION_APPROVED!=='YES_VERIFIED_BINDING')
    throw Error('Set TSJ_MATERIAL_PROVISION_APPROVED=YES_VERIFIED_BINDING after dry run.');
  if(existing.exists)console.log('Existing matching binding preserved.');
  else await binding.create(newBinding);
  console.log('UID binding verified. User permissions must be granted separately.');
}else console.log('No writes performed. Review account and re-run with --apply only when approved.');
