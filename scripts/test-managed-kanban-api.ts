import {testProjectId, isolatedAuth} from './emulator-test-project';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import type {AddressInfo} from 'node:net';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {initializeApp as initClient,deleteApp as deleteClient} from 'firebase/app';
import {getAuth as clientAuth,connectAuthEmulator,signInWithEmailAndPassword,getIdToken} from 'firebase/auth';
import {FirebaseIdentityService} from '../server/firebaseIdentityService';
import {createManagedKanbanRouter,parseKanbanCard} from '../server/managedKanbanRouter';

if(process.env.TSJ_LOCAL_PC_TEST!=='true'||
  process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099'||
  process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8085')
  throw Error('Only isolated Firebase emulators are permitted.');
process.env.TSJ_MANAGED_KANBAN_API_ENABLED='true';
const adminApp=initializeApp({projectId:testProjectId},'kanban-admin');
const db=getFirestore(adminApp);
const a=await isolatedAuth('timbersmith-staging');
const clients:ReturnType<typeof initClient>[]=[];
const profiles='artifacts/timbersmith-terminal-v1/private/users/active';
const cards='artifacts/timbersmith-terminal-v1/public/data/kanbanCards';
async function seed(id:string,permissions:Record<string,unknown>){
  const email=id+'@kanban-test.example';
  const user=await a.createUser({email,password:'TestOnly12345!'});
  await db.doc('authUserLinks/'+user.uid).set({uid:user.uid,profileId:id,email,active:true});
  await db.doc(profiles+'/'+id).set({id,email,firebaseUid:user.uid,active:true,isApproved:true,status:'active',name:id,role:'Employee'});
  await db.doc('userPermissionOverrides/'+id).set({userId:id,userEmail:email,branchId:'BR-001',permissions});
  const client=initClient({projectId:testProjectId,apiKey:'demo-key',authDomain:testProjectId+'.firebaseapp.com'},'kanban-'+clients.length);
  clients.push(client);
  const auth=clientAuth(client);
  auth.tenantId=(a as unknown as {tenantId:string}).tenantId;
  connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
  await signInWithEmailAndPassword(auth,email,'TestOnly12345!');
  return {id,uid:user.uid,token:await getIdToken(auth.currentUser!)};
}
const identity=new FirebaseIdentityService({
  async verifyToken(token) {const x=await a.verifyIdToken(token);return {uid:x.uid,email:x.email,firebase:x.firebase};},
  async readLink(uid) {const x=await db.doc('authUserLinks/'+uid).get();return x.exists?x.data() as any:null;},
  async readProfile(id){const x=await db.doc(profiles+'/'+id).get();return x.exists?x.data()||null:null;}
});
const app=express();
app.use(express.json({limit:'40kb'}));
app.use('/api/managed-kanban',createManagedKanbanRouter({database:()=>db,resolveIdentity:t=>identity.resolveToken(t)}));
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const port=(server.address() as AddressInfo).port;
async function call(method:string,path:string,token?:string,body?:unknown){
  const res=await fetch('http://127.0.0.1:'+port+'/api/managed-kanban'+path,{method,
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  return {status:res.status,result:await res.json()};
}
try {
  const manager=await seed('kanban-manager',{'Kanban Designer':{View:'allow',Create:'allow',Edit:'allow',Delete:'allow'}});
  const worker=await seed('kanban-worker',{'Kanban Designer':{View:'allow',Create:'deny',Edit:'deny',Delete:'deny'}});
  const other=await seed('kanban-other',{'Kanban Designer':{View:'allow',Create:'allow',Edit:'allow',Delete:'allow'}});
  await db.doc('userPermissionOverrides/'+other.id).update({branchId:'BR-002'});
  assert.equal((await call('GET','/')).status,401);
  assert.equal((await call('POST','/',worker.token,{})).status,400);
  const card={kanbanId:'KAN-000555',productDescription:'Test board',supplierName:'Test vendor',
    supplierPartNumber:'SUP-1',orderQuantity:'10',binQuantity:'2',deliveryTime:'1 week',
    imageUrl:'',activeTemplateId:'template-a',
    status:'ACTIVE',location:{letter:'B',number:'01',colour:'Red'}};
  assert.ok(parseKanbanCard(card));
  assert.equal((await call('POST','/',worker.token,{card})).status,403);
  assert.equal((await call('POST','/',manager.token,{card:{...card,kanbanId:'bad/path'}})).status,400);
  const created=await call('POST','/',manager.token,{card});
  assert.equal(created.status,200);
  const id=created.result.id as string;
  assert.ok(id);
  assert.equal((await db.collection(cards).doc(id).get()).data()?.cardData?.kanbanId,'KAN-000555');
  assert.equal((await call('GET','/',worker.token)).result.cards.length,1);
  assert.equal((await call('GET','/'+id,worker.token)).status,200);
  assert.equal((await call('GET','/',other.token)).result.cards.length,0);
  assert.equal((await call('GET','/'+id,other.token)).status,404);
  assert.equal((await call('DELETE','/'+id,other.token)).status,403);
  assert.equal((await call('POST','/',other.token,{id,card})).status,403);
  assert.equal((await call('DELETE','/'+id,worker.token)).status,403);
  assert.equal((await call('POST','/',worker.token,{id,card})).status,403);
  const updated=await call('POST','/',manager.token,{id,card:{...card,productDescription:'Updated board'}});
  assert.equal(updated.status,200);
  assert.equal((await db.collection(cards).doc(id).get()).data()?.cardData?.productDescription,'Updated board');
  await db.doc('userPermissionOverrides/'+manager.id).update({'permissions.Kanban Designer.Delete':'deny'});
  assert.equal((await call('DELETE','/'+id,manager.token)).status,403);
  await db.doc('userPermissionOverrides/'+manager.id).update({'permissions.Kanban Designer.Delete':'allow'});
  assert.equal((await call('DELETE','/'+id,manager.token)).status,200);
  assert.equal((await db.collection(cards).doc(id).get()).exists,false);
  await db.doc('authUserLinks/'+manager.uid).update({active:false});
  assert.equal((await call('GET','/',manager.token)).status,401);
  console.log('PASS: Kanban authentication, least-privilege CRUD, validation, revocation, and legacy record mapping.');
} finally {
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  for(const c of clients)await deleteClient(c);
  await deleteApp(adminApp);
}
