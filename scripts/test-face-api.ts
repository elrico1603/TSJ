import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import { getAuth } from 'firebase-admin/auth';
import { deleteApp } from 'firebase-admin/app';
import { getFirebaseAdminApp, getServerFirestore } from '../server/firebaseAdmin';
import { createFaceProfileRouter, faceProfileApiEnabled } from '../server/faceProfiles/router';
import { FACE_MODEL, FACE_PROFILE_COLLECTION } from '../server/faceProfiles/profileCrypto';

if (process.env.TSJ_LOCAL_PC_TEST !== 'true' ||
    process.env.FIREBASE_PROJECT_ID !== 'timbersmith-staging' ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8085' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') throw Error('Local emulators required');

process.env.TSJ_FACE_PROFILE_API_ENABLED='true';
process.env.TSJ_FACE_PROFILE_RULES_VERIFIED='I_VERIFIED_SERVER_ONLY_ACCESS';
process.env.TSJ_FACE_PROFILE_KEY=randomBytes(32).toString('base64');
assert.equal(faceProfileApiEnabled(),true);
process.env.TSJ_LOCAL_PC_TEST='false';
assert.equal(faceProfileApiEnabled(),false);
process.env.TSJ_LOCAL_PC_TEST='true';
const admin=getFirebaseAdminApp(), auth=getAuth(admin), db=getServerFirestore();
const id='face-test-'+randomUUID();
const employee=db.doc('artifacts/timbersmith-terminal-v1/public/data/employees/'+id);
const profile=db.collection(FACE_PROFILE_COLLECTION).doc(id);
const app=express(); app.use(express.json({limit:'128kb'}));
app.use('/api/face-profiles',createFaceProfileRouter());
const server=app.listen(0,'127.0.0.1');
await new Promise<void>(resolve=>server.once('listening',resolve));
const port=(server.address() as {port:number}).port;
const users:string[]=[];
async function token(claims:Record<string,unknown>){
  const user=await auth.createUser({uid:'face-test-'+randomUUID()}); users.push(user.uid);
  const custom=await auth.createCustomToken(user.uid,claims);
  const res=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=demo-key',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})
  });
  assert.equal(res.status,200); return (await res.json()).idToken as string;
}
async function call(action:string, bearer?:string, body?:unknown){
  return fetch(`http://127.0.0.1:${port}/api/face-profiles/${id}/${action}`,{
    method:body===undefined?'GET':'POST',headers:{...(bearer?{Authorization:'Bearer '+bearer}:{}),'Content-Type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body)
  });
}
const initial={faceTestFixture:true,name:'Fictional face tester',status:'Out',isArchived:false,
  shifts:[{date:'2026-11-19',hours:8}],hourlyRate:123,pin:'test-only'};
// Inspect every non-template document, including receipts and arbitrary payroll paths.
async function businessSnapshot(){
  const records:Record<string,unknown>={};
  async function visit(collection:FirebaseFirestore.CollectionReference){
    if(collection.path===FACE_PROFILE_COLLECTION)return;
    for(const ref of await collection.listDocuments()){
      const snap=await ref.get();
      if(snap.exists)records[ref.path]=snap.data();
      for(const child of await ref.listCollections())await visit(child);
    }
  }
  for(const collection of await db.listCollections())await visit(collection);
  return records;
}
const a=Array.from({length:1024},(_,i)=>i%2?1:-1);
const samples=[a,a,a], body={model:FACE_MODEL,supervised:true,samples};
try {
  await employee.create(initial);
  const manager=await token({tsj_face_admin:true});
  const ordinary=await token({});
  const kiosk=await token({tsj_face_kiosk:true,tsj_face_employee_ids:[id]});
  const wrongKiosk=await token({tsj_face_kiosk:true,tsj_face_employee_ids:['another-employee']});
  const baseline=await businessSnapshot();
  assert.equal((await call('test-employee')).status,401);
  assert.equal((await call('test-employee',ordinary)).status,403);
  assert.equal((await call('test-employee',kiosk)).status,403);
  const testRead=await call('test-employee',manager);
  assert.equal(testRead.status,200);
  assert.deepEqual(Object.keys((await testRead.json()).employee).sort(),['id','isArchived','name','status','surname']);
  await employee.update({faceTestFixture:false});
  assert.equal((await call('test-employee',manager)).status,404);
  await employee.update({faceTestFixture:true});
  assert.equal((await call('status')).status,401);
  assert.equal((await call('status',ordinary)).status,403);
  assert.equal((await call('status',wrongKiosk)).status,403);
  assert.equal((await call('enroll',kiosk,body)).status,403);
  assert.equal((await call('enroll',manager,{...body,supervised:false})).status,400);
  assert.equal((await call('enroll',manager,body)).status,201);
  assert.deepEqual(await businessSnapshot(),baseline);
  assert.equal((await call('enroll',manager,body)).status,409);
  assert.equal((await profile.get()).data()?.samples,undefined);
  const privateUrl='http://127.0.0.1:8085/v1/projects/timbersmith-staging/databases/(default)/documents/'+FACE_PROFILE_COLLECTION+'/'+id;
  for(const bearer of [manager,kiosk]) {
    assert.equal((await fetch(privateUrl,{headers:{Authorization:'Bearer '+bearer}})).status,403);
    assert.equal((await fetch(privateUrl,{method:'PATCH',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},
      body:JSON.stringify({fields:{model:{stringValue:'forged'}}})})).status,403);
    const employeeUrl='http://127.0.0.1:8085/v1/projects/timbersmith-staging/databases/(default)/documents/'+employee.path;
    assert.equal((await fetch(employeeUrl,{method:'PATCH',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},
      body:JSON.stringify({fields:{hourlyRate:{integerValue:'999'},shifts:{arrayValue:{values:[]}}}})})).status,403);
  }
  assert.deepEqual(await (await call('compare',kiosk,body)).json(),{matched:true,preview:true,clockEventCreated:false});
  assert.equal((await (await call('compare',kiosk,{...body,samples:samples.map(s=>s.map(n=>-n))})).json()).matched,false);
  assert.equal((await call('compare',kiosk,{...body,samples:[]})).status,400);
  for(let i=0;i<10;i++) assert.equal((await call('compare',kiosk,body)).status,200);
  assert.equal((await call('compare',kiosk,body)).status,429);
  const savedKey=process.env.TSJ_FACE_PROFILE_KEY;
  delete process.env.TSJ_FACE_PROFILE_KEY;
  assert.equal((await call('compare',manager,body)).status,503);
  process.env.TSJ_FACE_PROFILE_KEY=savedKey;
  assert.deepEqual(await businessSnapshot(),baseline);
  assert.deepEqual((await employee.get()).data(),initial);
  await employee.update({isArchived:true});
  assert.equal((await call('status',manager)).status,404);
  await employee.update({isArchived:false});
  assert.equal((await call('remove',kiosk,{confirm:true})).status,403);
  assert.equal((await call('remove',manager,{confirm:false})).status,400);
  assert.equal((await call('remove',manager,{confirm:true})).status,200);
  assert.equal((await profile.get()).exists,false);
  assert.deepEqual((await employee.get()).data(),initial);
  assert.deepEqual(await businessSnapshot(),baseline);
  await auth.updateUser(users[0],{disabled:true});
  assert.equal((await call('status',manager)).status,401);
  process.env.TSJ_LOCAL_PC_TEST='false';
  assert.equal((await call('status',manager)).status,503);
  console.log('PASS face API: emulator-only gate, claims, kiosk scope, validation, duplicate enrollment, encrypted storage, match/mismatch, rate limit, archive denial, removal, employee/payroll fields unchanged.');
} finally {
  await profile.delete(); await employee.delete();
  await Promise.all(users.map(uid=>auth.deleteUser(uid)));
  server.close(); await db.terminate(); await deleteApp(admin);
}
