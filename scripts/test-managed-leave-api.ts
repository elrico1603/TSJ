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
import {createManagedLeaveRouter,managedWorkingDays} from '../server/managedLeaveRouter';
if(process.env.TSJ_LOCAL_PC_TEST!=='true'||
  process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8085'||
  process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099')
  throw Error('Isolated emulators are required');
process.env.TSJ_MANAGED_LEAVE_API_ENABLED='true';
const admin=initializeApp({projectId:testProjectId},'leave-admin');
const db=getFirestore(admin),auth=await isolatedAuth('timbersmith-staging');
const clients:ReturnType<typeof initClient>[]=[];
const ROOT='artifacts/timbersmith-terminal-v1/public';
async function seed(name:string,branchId:string,permissions:Record<string,unknown>){
  const email=name+'@leave-test.example';
  const user=await auth.createUser({email,password:'TestOnly12345!'});
  await db.doc('authUserLinks/'+user.uid).set({uid:user.uid,profileId:name,email,active:true});
  await db.doc('artifacts/timbersmith-terminal-v1/private/users/active/'+name)
    .set({id:name,email,firebaseUid:user.uid,active:true,isApproved:true,status:'active',name,role:'Employee'});
  await db.doc('userPermissionOverrides/'+name).set({userId:name,userEmail:email,branchId,permissions});
  const app=initClient({projectId:testProjectId,apiKey:'demo-key',authDomain:testProjectId+'.firebaseapp.com'},'leave-client-'+clients.length);
  clients.push(app);
  const a=clientAuth(app);a.tenantId=(auth as unknown as {tenantId:string}).tenantId;
  connectAuthEmulator(a,'http://127.0.0.1:9099',{disableWarnings:true});
  await signInWithEmailAndPassword(a,email,'TestOnly12345!');
  return {name,uid:user.uid,token:await getIdToken(a.currentUser!)};
}
const identity=new FirebaseIdentityService({
  async verifyToken(t){const x=await auth.verifyIdToken(t);return {uid:x.uid,email:x.email,firebase:x.firebase};},
  async readLink(uid){const x=await db.doc('authUserLinks/'+uid).get();return x.exists?x.data() as any:null;},
  async readProfile(id){const x=await db.doc('artifacts/timbersmith-terminal-v1/private/users/active/'+id).get();return x.exists?x.data()||null:null;}
});
const app=express();app.use(express.json({limit:'24kb'}));
app.use('/api/managed-leave',createManagedLeaveRouter({database:()=>db,resolveIdentity:t=>identity.resolveToken(t)}));
const server=app.listen(0,'127.0.0.1');await once(server,'listening');
const port=(server.address() as AddressInfo).port;
async function send(method:string,path:string,token?:string,body?:unknown){
  const r=await fetch('http://127.0.0.1:'+port+'/api/managed-leave'+path,{
    method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  return {status:r.status,data:await r.json()};
}
try {
  const worker=await seed('leave-worker','BR-001',{'Leave Management':{View:'allow',Create:'allow'}});
  const manager=await seed('leave-manager','BR-001',{'Leave Management':{View:'allow',Approve:'allow',Delete:'allow'}});
  const other=await seed('leave-other','BR-002',{'Leave Management':{View:'allow',Create:'allow',Approve:'allow'}});
  const colleague=await seed('leave-colleague','BR-001',{'Leave Management':{View:'allow'}});
  const employees=db.collection(ROOT+'/data/employees');
  await employees.doc('EMP-001').set({id:'EMP-001',name:'Test',surname:'Worker',role:'Artisan',firebaseUid:worker.uid,branchId:'BR-001'});
  await employees.doc('EMP-002').set({id:'EMP-002',name:'Other',surname:'Worker',role:'Artisan',firebaseUid:other.uid,branchId:'BR-002'});
  const assignments=db.collection('artifacts/timbersmith-terminal-v1/private/clocking/employee_branches');
  await assignments.doc('EMP-001').set({employeeId:'EMP-001',branchId:'BR-001',active:true});
  await assignments.doc('EMP-002').set({employeeId:'EMP-002',branchId:'BR-002',active:true});
  const input={employeeId:'EMP-001',leaveType:'Annual Leave',startDate:'2026-12-14',
    endDate:'2026-12-16',reason:'Isolated test request',attachmentName:null};
  assert.equal(managedWorkingDays(input.startDate,input.endDate),3);
  assert.equal((await send('GET','/')).status,401);
  assert.equal((await send('POST','/',worker.token,{...input,employeeId:'EMP-002'})).status,403);
  assert.equal((await send('POST','/',worker.token,{...input,startDate:'2026-02-30'})).status,400);
  assert.equal((await send('POST','/',other.token,input)).status,403);
  const created=await send('POST','/',worker.token,input);
  assert.equal(created.status,201);
  const id=created.data.request.id as string;
  const ref=db.doc(ROOT+'/leave_requests/items/'+id);
  assert.equal((await ref.get()).data()?.status,'Pending');
  assert.equal((await ref.get()).data()?.branchId,'BR-001');
  const managerList=await send('GET','/',manager.token);
  assert.equal(managerList.status,200);
  assert.equal(managerList.data.requests.length,1);
  assert.equal((await send('GET','/',worker.token)).data.requests.length,1);
  assert.equal((await send('GET','/',colleague.token)).data.requests.length,0);
  assert.equal((await send('GET','/',other.token)).data.requests.length,0);
  assert.equal((await send('POST','/'+id+'/status',worker.token,{status:'Approved'})).status,403);
  assert.equal((await send('POST','/'+id+'/status',other.token,{status:'Approved'})).status,403);
  assert.equal((await send('POST','/'+id+'/status',manager.token,{status:'Approved'})).status,200);
  assert.equal((await ref.get()).data()?.status,'Approved');
  assert.equal((await send('POST','/'+id+'/status',manager.token,{status:'Rejected'})).status,403);
  assert.equal((await send('DELETE','/'+id,manager.token)).status,403);
  await db.doc('userPermissionOverrides/'+manager.name).update({'permissions.Leave Management.View':'deny'});
  assert.equal((await send('GET','/',manager.token)).status,403);
  await db.doc('authUserLinks/'+worker.uid).update({active:false});
  assert.equal((await send('GET','/',worker.token)).status,401);
  console.log('PASS: managed Leave employee binding, branch isolation, manager approval, immutable history, permission/identity revocation');
} finally {
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  for(const c of clients)await deleteClient(c);
  await deleteApp(admin);
}
