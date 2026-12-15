import {testProjectId,isolatedAuth} from './emulator-test-project';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import type {AddressInfo} from 'node:net';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {initializeApp as initClient,deleteApp as deleteClient} from 'firebase/app';
import {getAuth as clientAuth,connectAuthEmulator,signInWithEmailAndPassword,getIdToken} from 'firebase/auth';
import {FirebaseIdentityService} from '../server/firebaseIdentityService';
import {createManagedEmployeesRouter} from '../server/managedEmployeesRouter';
if(process.env.TSJ_LOCAL_PC_TEST!=='true'||
  process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8085'||
  process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099')
  throw Error('Only isolated Auth and Firestore emulators permitted.');
process.env.TSJ_MANAGED_EMPLOYEES_API_ENABLED='true';
const admin=initializeApp({projectId:testProjectId},'managed-employees-test');
const db=getFirestore(admin),auth=await isolatedAuth('timbersmith-staging');
const clients:ReturnType<typeof initClient>[]=[];
const root='artifacts/timbersmith-terminal-v1';
async function session(id:string,branchId:string,permissions:Record<string,unknown>){
  const email=id+'@managed-employees.test';
  const user=await auth.createUser({email,password:'TestOnly12345!'});
  await db.doc('authUserLinks/'+user.uid).set({uid:user.uid,profileId:id,email,active:true});
  await db.doc(root+'/private/users/active/'+id).set({id,email,firebaseUid:user.uid,active:true,isApproved:true,status:'active'});
  await db.doc('userPermissionOverrides/'+id).set({userId:id,userEmail:email,branchId,permissions});
  const c=initClient({projectId:testProjectId,apiKey:'demo-key',authDomain:testProjectId+'.firebaseapp.com'},'employees-client-'+clients.length);
  clients.push(c);
  const a=clientAuth(c);a.tenantId=(auth as unknown as {tenantId:string}).tenantId;
  connectAuthEmulator(a,'http://127.0.0.1:9099',{disableWarnings:true});
  await signInWithEmailAndPassword(a,email,'TestOnly12345!');
  return {id,uid:user.uid,token:await getIdToken(a.currentUser!)};
}
const identity=new FirebaseIdentityService({
  async verifyToken(t){const x=await auth.verifyIdToken(t);return {uid:x.uid,email:x.email,firebase:x.firebase};},
  async readLink(uid){const x=await db.doc('authUserLinks/'+uid).get();return x.exists?x.data() as any:null;},
  async readProfile(id){const x=await db.doc(root+'/private/users/active/'+id).get();return x.exists?x.data()||null:null;}
});
const app=express();app.use(express.json({limit:'256kb'}));
app.use('/api/managed-employees',createManagedEmployeesRouter({
  database:()=>db,resolveIdentity:t=>identity.resolveToken(t)
}));
const server=app.listen(0,'127.0.0.1');await once(server,'listening');
const port=(server.address() as AddressInfo).port;
async function read(path:string,token?:string){
  const r=await fetch('http://127.0.0.1:'+port+'/api/managed-employees'+path,{headers:token?{Authorization:'Bearer '+token}:{}});
  return {status:r.status,data:await r.json()};
}
async function write(path:string,token:string,body:unknown){
  const res=await fetch('http://127.0.0.1:'+port+'/api/managed-employees'+path,{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {status:res.status,data:await res.json()};
}
try{
  const viewer=await session('employee-manager','BR-001',{
    'Employer Registration':{View:'allow',Create:'allow',Edit:'allow'},
    'Archive Profiles':{Edit:'allow'}});
  const other=await session('employee-other','BR-002',{'Employer Registration':{View:'allow'}});
  const denied=await session('employee-denied','BR-001',{'Employer Registration':{View:'deny'}});
  const employees=db.collection(root+'/public/data/employees');
  const branches=db.collection(root+'/private/clocking/employee_branches');
  await employees.doc('TEST-001').set({id:'TEST-001',name:'Test',surname:'One',role:'Artisan',status:'Out',
    isArchived:false,pin:'TOP-SECRET',clockPin:'TOP-SECRET',personalCode:'SECRET',
    idNumber:'SENSITIVE',hourlyRate:'PRIVATE',shifts:[{test:'sensitive'}],branchId:'BR-001'});
  await employees.doc('TEST-002').set({id:'TEST-002',name:'Test',surname:'Two',status:'In',branchId:'BR-002'});
  await branches.doc('TEST-001').set({employeeId:'TEST-001',branchId:'BR-001',active:true});
  await branches.doc('TEST-002').set({employeeId:'TEST-002',branchId:'BR-002',active:true});
  await db.collection('branches').doc('BR-001').set({status:'active'});
  assert.equal((await read('/')).status,401);
  assert.equal((await read('/',denied.token)).status,403);
  const result=await read('/',viewer.token);
  assert.equal(result.status,200);
  assert.equal(result.data.employees.length,1);
  const item=result.data.employees[0];
  assert.equal(item.id,'TEST-001');
  for(const name of ['pin','clockPin','personalCode','idNumber','hourlyRate','shifts','history','breaks'])
    assert.equal(item[name],undefined);
  assert.equal((await read('/TEST-002',viewer.token)).status,403);
  const editInfo=await read('/TEST-001/edit',viewer.token);
  assert.equal(editInfo.status,200);
  assert.equal(editInfo.data.employee.idNumber,'SENSITIVE');
  assert.equal(editInfo.data.employee.clockPin,undefined);
  assert.equal(editInfo.data.employee.hourlyRate,undefined);
  assert.equal((await read('/TEST-001/edit',other.token)).status,403);
  assert.equal((await read('/TEST-001/edit',denied.token)).status,403);
  assert.equal((await read('/',other.token)).data.employees.length,1);
  await db.doc('userPermissionOverrides/'+viewer.id).update({'permissions.Employer Registration.View':'deny'});
  assert.equal((await read('/',viewer.token)).status,403);
  await db.doc('authUserLinks/'+other.uid).update({active:false});
  assert.equal((await read('/',other.token)).status,401);
  const profile={name:'New',surname:'Employee',dateStarted:'2026-12-11',personalCode:'TEST-0001'};
  assert.equal((await write('/',denied.token,{profile})).status,403);
  const created=await write('/',viewer.token,{profile});
  assert.equal(created.status,201);
  const id=created.data.id;
  const ref=employees.doc(id),assignment=branches.doc(id);
  assert.equal((await ref.get()).data()?.shifts?.length,0);
  assert.equal((await assignment.get()).data()?.branchId,'BR-001');
  await ref.update({shifts:[{id:'SHIFT-1',hours:8}],breaks:[{id:'TEA-1'}],
    history:[{id:'ATT-1'}],hourlyRate:'75.00',pin:'1234',clockPin:'9876'});
  assert.equal((await write('/'+id+'/profile',viewer.token,{profile:{
    name:'Changed',surname:'Employee',shifts:[],personalCode:'ATTACK-CODE'}})).status,200);
  const afterEdit=(await ref.get()).data()!;
  assert.equal(afterEdit.name,'Changed');
  assert.equal(afterEdit.shifts.length,1);
  assert.equal(afterEdit.breaks.length,1);
  assert.equal(afterEdit.hourlyRate,'75.00');
  assert.equal(afterEdit.pin,'1234');
  assert.equal(afterEdit.personalCode,'TEST-0001');
  await ref.update({status:'In',isClockedIn:true});
  assert.equal((await write('/'+id+'/archive',viewer.token,{reason:'Attempt active archive'})).status,409);
  await ref.update({status:'Out',isClockedIn:false});
  assert.equal((await write('/'+id+'/archive',denied.token,{reason:'Test'})).status,403);
  assert.equal((await write('/'+id+'/archive',viewer.token,{reason:'Test archive'})).status,200);
  const archived=(await ref.get()).data()!;
  assert.equal(archived.status,'Archived');
  assert.equal(archived.shifts.length,1);
  assert.equal(archived.history.length,1);
  assert.equal(archived.clockPin,'9876');
  assert.equal((await write('/'+id+'/profile',viewer.token,{profile})).status,409);
  assert.equal((await write('/'+id+'/unarchive',viewer.token,{})).status,200);
  assert.equal((await ref.get()).data()?.status,'Out');
  assert.equal((await ref.get()).data()?.shifts?.length,1);
  console.log('PASS: managed employee create/edit/archive retain shifts, breaks, credentials and pay fields');
  console.log('PASS: employee branch isolation, token revocation, explicit permissions, sensitive field redaction');
}finally{
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  for(const c of clients)await deleteClient(c);
  await deleteApp(admin);
}
