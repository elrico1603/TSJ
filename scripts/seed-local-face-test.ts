import { getAuth } from 'firebase-admin/auth';
import { deleteApp } from 'firebase-admin/app';
import { getFirebaseAdminApp, getServerFirestore } from '../server/firebaseAdmin';
import { faceProfileApiEnabled } from '../server/faceProfiles/router';
import { FACE_PROFILE_COLLECTION } from '../server/faceProfiles/profileCrypto';

// No arbitrary account argument: only this dedicated emulator identity may gain claims.
if (!faceProfileApiEnabled()) throw Error('Explicit local face emulator mode required.');
const app=getFirebaseAdminApp(), auth=getAuth(app), db=getServerFirestore();
const uid='face-test-supervisor', email='face-supervisor@local.test', password='LocalFaceTest123!';
const employee=db.doc('artifacts/timbersmith-terminal-v1/public/data/employees/face-test-webcam');
try {
  const existing=await employee.get();
  if(existing.exists && existing.data()?.faceTestFixture !== true) throw Error('Refusing to overwrite a non-test employee.');
  let account=await auth.getUser(uid).catch(error=>{
    if(error.code !== 'auth/user-not-found')throw error;
    return null;
  });
  if(account && account.email !== email)throw Error('Supervisor fixture UID belongs to a different identity.');
  if(!account) account=await auth.createUser({uid,email,password,emailVerified:true});
  await auth.setCustomUserClaims(uid,{tsj_face_admin:true,tsj_face_test_only:true});
  const permissions={'Dashboard':{View:'allow'},'Employer Registration':{View:'allow',Edit:'deny'}};
  await db.doc('authUserLinks/'+uid).set({uid,profileId:uid,email,active:true});
  await db.doc('artifacts/timbersmith-terminal-v1/private/users/active/'+uid).set({
    id:uid,firebaseUid:uid,email,name:'Fictional Face Supervisor',role:'Employee',
    active:true,isApproved:true,status:'active',branchId:'BR-001',branchName:'Test Branch',
    deviceAccess:{desktop:true,tablet:true,phone:false,terminal:false},
    deviceViewAccess:{desktop:{admin:true},tablet:{admin:true}}
  });
  await db.doc('userPermissionOverrides/'+uid).set({userId:uid,userEmail:email,permissions});
  await employee.set({faceTestFixture:true,name:'Fictional',surname:'Webcam Tester',
    status:'Out',isArchived:false,shifts:[],hourlyRate:0});
  // The launcher generates a new in-memory key each time; discard only its own old template.
  await db.collection(FACE_PROFILE_COLLECTION).doc('face-test-webcam').delete();
  console.log('LOCAL FACE FIXTURE READY | '+email+' | '+password);
} finally { await db.terminate(); await deleteApp(app); }
