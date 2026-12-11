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
import {createManagedInventoryRouter} from '../server/managedInventoryRouter';

if(process.env.TSJ_LOCAL_PC_TEST!=='true'||
  process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8085'||
  process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099')
  throw Error('Isolated emulator only');
process.env.TSJ_MANAGED_INVENTORY_API_ENABLED='true';
const admin=initializeApp({projectId:testProjectId},'inventory-api-admin');
const db=getFirestore(admin),auth=await isolatedAuth('timbersmith-staging');
const clients:ReturnType<typeof initClient>[]=[];
const root='artifacts/timbersmith-terminal-v1';
async function createUser(id:string,branchId:string,view:boolean){
  const email=id+'@inventory-test.example';
  const u=await auth.createUser({email,password:'TestOnly12345!'});
  await db.doc('authUserLinks/'+u.uid).set({uid:u.uid,profileId:id,email,active:true});
  await db.doc(root+'/private/users/active/'+id).set({id,email,firebaseUid:u.uid,active:true,isApproved:true,status:'active'});
  await db.doc('userPermissionOverrides/'+id).set({userId:id,userEmail:email,branchId,permissions:{Inventory:{View:view?'allow':'deny',Edit:view?'allow':'deny'},
    'Goods Receiving':{Process:view?'allow':'deny'},'Inventory Adjustments':{Edit:view?'allow':'deny'}}});
  const app=initClient({projectId:testProjectId,apiKey:'demo-key',authDomain:testProjectId+'.firebaseapp.com'},'inventory-user-'+clients.length);
  clients.push(app);const a=clientAuth(app);
  a.tenantId=(auth as unknown as {tenantId:string}).tenantId;
  connectAuthEmulator(a,'http://127.0.0.1:9099',{disableWarnings:true});
  await signInWithEmailAndPassword(a,email,'TestOnly12345!');
  return {id,uid:u.uid,token:await getIdToken(a.currentUser!)};
}
const identity=new FirebaseIdentityService({
  async verifyToken(t){const x=await auth.verifyIdToken(t);return {uid:x.uid,email:x.email,firebase:x.firebase};},
  async readLink(uid){const s=await db.doc('authUserLinks/'+uid).get();return s.exists?s.data() as any:null;},
  async readProfile(id){const s=await db.doc(root+'/private/users/active/'+id).get();return s.exists?s.data()||null:null;}
});
const app=express();app.use(express.json());
app.use('/api/managed-inventory',createManagedInventoryRouter({database:()=>db,resolveIdentity:t=>identity.resolveToken(t)}));
const server=app.listen(0,'127.0.0.1');await once(server,'listening');
const port=(server.address() as AddressInfo).port;
async function call(method:string,path:string,token?:string,body?:unknown){
  const r=await fetch('http://127.0.0.1:'+port+'/api/managed-inventory'+path,{method,
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  return {status:r.status,data:await r.json()};
}
try{
  const owner=await createUser('inventory-owner','BR-001',true);
  const other=await createUser('inventory-other','BR-002',true);
  const denied=await createUser('inventory-denied','BR-001',false);
  const inventory=db.collection(root+'/public/data/inventory');
  const history=db.collection(root+'/public/data/inventory_history');
  await inventory.doc('ITEM-1').set({id:'ITEM-1',productName:'Branch one',currentQuantity:5,branchId:'BR-001'});
  await inventory.doc('ITEM-2').set({id:'ITEM-2',productName:'Branch two',currentQuantity:8,branchId:'BR-002'});
  await inventory.doc('UNASSIGNED').set({id:'UNASSIGNED',productName:'Legacy unassigned',currentQuantity:100});
  await history.doc('MOV-1').set({id:'MOV-1',productId:'ITEM-1',branchId:'BR-001'});
  await history.doc('MOV-2').set({id:'MOV-2',productId:'ITEM-2',branchId:'BR-002'});
  assert.equal((await call('GET','/')).status,401);
  assert.equal((await call('GET','/',denied.token)).status,403);
  const items=await call('GET','/',owner.token);
  assert.equal(items.status,200);
  assert.equal(items.data.items.length,1);
  assert.equal(items.data.items[0].id,'ITEM-1');
  assert.equal((await call('GET','/history',owner.token)).data.history.length,1);
  assert.equal((await call('GET','/',other.token)).data.items[0].id,'ITEM-2');
  assert.equal((await call('POST','/',owner.token)).status,405);
  assert.equal((await inventory.doc('ITEM-1').get()).data()?.currentQuantity,5);
  const receipt={operationId:'RECEIPT-001',requestNumber:'PO-123',
    itemsReceived:[{productId:'ITEM-1',quantityReceived:3,notes:'Emulator receipt'}]};
  assert.equal((await call('POST','/receipts',denied.token,receipt)).status,403);
  assert.equal((await call('POST','/receipts',other.token,receipt)).status,403);
  const posted=await call('POST','/receipts',owner.token,receipt);
  assert.equal(posted.status,200);
  assert.equal(posted.data.duplicate,false);
  assert.equal((await inventory.doc('ITEM-1').get()).data()?.currentQuantity,8);
  const duplicate=await call('POST','/receipts',owner.token,receipt);
  assert.equal(duplicate.status,200);
  assert.equal(duplicate.data.duplicate,true);
  assert.equal((await call('POST','/receipts',owner.token,{...receipt,
    itemsReceived:[{productId:'ITEM-1',quantityReceived:30}]})).status,409);
  assert.equal((await inventory.doc('ITEM-1').get()).data()?.currentQuantity,8);
  const adj={operationId:'ADJUST-001',productId:'ITEM-1',expectedQuantity:8,
    newQuantity:6,notes:'Test adjustment'};
  assert.equal((await call('POST','/adjustments',owner.token,
    {...adj,expectedQuantity:5})).status,409);
  assert.equal((await call('POST','/adjustments',owner.token,adj)).status,200);
  assert.equal((await call('POST','/adjustments',owner.token,adj)).data.duplicate,true);
  assert.equal((await call('POST','/adjustments',owner.token,{...adj,notes:'Different replay'})).status,409);
  assert.equal((await inventory.doc('ITEM-1').get()).data()?.currentQuantity,6);
  const movements=await history.where('productId','==','ITEM-1').get();
  assert.equal(movements.size,3); // original + receipt + adjustment
  const received=movements.docs.find(d=>d.data().movementType==='Received')?.data();
  const adjusted=movements.docs.find(d=>d.data().movementType==='Adjusted')?.data();
  assert.deepEqual([received?.beforeQuantity,received?.afterQuantity],[5,8]);
  assert.deepEqual([adjusted?.beforeQuantity,adjusted?.afterQuantity],[8,6]);
  console.log('PASS: atomic receipts and adjustments preserve history, enforce branch and idempotency');
  await db.doc('userPermissionOverrides/'+owner.id).update({'permissions.Inventory.View':'deny'});
  assert.equal((await call('GET','/',owner.token)).status,403);
  await db.doc('authUserLinks/'+other.uid).update({active:false});
  assert.equal((await call('GET','/',other.token)).status,401);
  console.log('PASS: inventory branch-scoped reads, unassigned legacy denial, immutable stock, revoked permission/identity.');
}finally{
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  for(const c of clients)await deleteClient(c);
  await deleteApp(admin);
}
