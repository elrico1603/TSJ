/**
 * Isolated Auth + Firestore emulator integration for the managed global
 * notifications API. No live project IDs, no production data.
 */
import { testProjectId, isolatedAuth } from './emulator-test-project';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeApp as initClient, deleteApp as deleteClient } from 'firebase/app';
import { getAuth as clientAuth, connectAuthEmulator, signInWithEmailAndPassword, getIdToken } from 'firebase/auth';
import { FirebaseIdentityService } from '../server/firebaseIdentityService';
import { createGlobalNotificationsRouter } from '../server/globalNotificationsRouter';

if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8085'||
   process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099'||
   process.env.TSJ_LOCAL_PC_TEST!=='true')throw Error('Isolated local emulator required.');

process.env.TSJ_GLOBAL_NOTIFICATIONS_API_ENABLED='true';
const adminApp=initializeApp({projectId:testProjectId},'global-notification-test');
const db=getFirestore(adminApp);
// Use the same isolated Auth tenant project as the already-passing managed rules suite.
const auth=await isolatedAuth('timbersmith-staging');
const clientApps:ReturnType<typeof initClient>[]=[];
const profiles='artifacts/timbersmith-terminal-v1/private/users/active';
const records='artifacts/timbersmith-terminal-v1/public/notifications/items';
async function userSession(id:string,permissions:Record<string,unknown>) {
  const email=id+'@global-notification.test';
  const created=await auth.createUser({email,password:'TestOnly23456!'});
  await db.doc('authUserLinks/'+created.uid).set({uid:created.uid,profileId:id,email,active:true});
  await db.doc(profiles+'/'+id).set({id,email,active:true,isApproved:true,status:'active',firebaseUid:created.uid,name:id,role:'Employee'});
  await db.doc('userPermissionOverrides/'+id).set({userId:id,userEmail:email,permissions});
  const c=initClient({projectId:testProjectId,apiKey:'demo-key',authDomain:testProjectId+'.firebaseapp.com'},'global-client-'+clientApps.length);
  clientApps.push(c);
  const a=clientAuth(c);
  a.tenantId=(auth as unknown as {tenantId:string}).tenantId;
  connectAuthEmulator(a,'http://127.0.0.1:9099',{disableWarnings:true});
  await signInWithEmailAndPassword(a,email,'TestOnly23456!');
  return {id,email,uid:created.uid,token:await getIdToken(a.currentUser!)};
}
const identity=new FirebaseIdentityService({
  async verifyToken(token) {
    const verified=await auth.verifyIdToken(token);
    return {uid:verified.uid,email:verified.email,firebase:verified.firebase};
  },
  async readLink(uid) {
    const snap=await db.doc('authUserLinks/'+uid).get();
    return snap.exists?snap.data() as any:null;
  },
  async readProfile(id) {
    const snap=await db.doc(profiles+'/'+id).get();
    return snap.exists?snap.data()||null:null;
  }
});
const app=express();
app.use(express.json({limit:'32kb'}));
app.use('/api/global-notifications',createGlobalNotificationsRouter({
  database:()=>db,
  resolveIdentity:(token)=>identity.resolveToken(token)
}));
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const port=(server.address() as AddressInfo).port;
const request=async(method:string,path:string,token?:string,body?:unknown)=>{
  const res=await fetch('http://127.0.0.1:'+port+'/api/global-notifications'+path,{
    method,
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})
  });
  return {status:res.status,data:await res.json()};
};
try {
  const manager=await userSession('global-manager',{Notifications:{View:'allow',Create:'allow',Edit:'allow',Delete:'allow'}});
  const worker=await userSession('global-worker',{Notifications:{View:'deny',Create:'deny',Edit:'deny',Delete:'deny'}});
  const intended=await userSession('global-intended',{Notifications:{View:'allow'}});
  const unrelated=await userSession('global-unrelated',{Notifications:{View:'allow'}});
  assert.equal((await request('GET','/')).status,401);
  assert.equal((await request('GET','/',worker.token)).status,403);
  console.log('PASS: unauthenticated and unprivileged reads denied');
  assert.equal((await request('POST','/',worker.token,{title:'Forged'})).status,403);
  assert.equal((await request('POST','/',manager.token,{title:'Incomplete'})).status,400);
  console.log('PASS: unauthorized create and invalid payload denied');
  const notification={title:'Test message',description:'Test-only notification',
    category:'system_alert',categoryLabel:'System Alerts',priority:'medium',
    date:'2026-12-11',time:'12:00',targetRoles:[],targetEmails:[]};
  const created=await request('POST','/',manager.token,notification);
  assert.equal(created.status,201);
  const id=String(created.data.notification?.id||'');
  assert.match(id,/^NOTIF-/);
  assert.equal((await db.collection(records).doc(id).get()).exists,true);
  assert.equal((await request('GET','/',manager.token)).data.notifications.length,1);
  console.log('PASS: manager can create and list validated notifications');
  const targeted=await request('POST','/',manager.token,{
    ...notification,title:'Private test alert',targetEmails:[intended.email]
  });
  assert.equal(targeted.status,201);
  assert.equal((await request('GET','/',manager.token)).data.notifications.length,2);
  assert.equal((await request('GET','/',intended.token)).data.notifications.length,2);
  const unrelatedView=await request('GET','/',unrelated.token);
  assert.equal(unrelatedView.status,200);
  assert.equal(unrelatedView.data.notifications.length,1);
  assert.equal(unrelatedView.data.notifications[0].title,notification.title);
  console.log('PASS: server filters targeted notification visibility by authenticated identity');
  assert.equal((await request('POST','/'+id+'/read',worker.token)).status,403);
  assert.equal((await request('DELETE','/'+id,worker.token)).status,403);
  assert.equal((await db.collection(records).doc(id).get()).data()?.isRead,false);
  console.log('PASS: employee cannot mutate global notifications');
  assert.equal((await request('POST','/'+id+'/read',manager.token)).status,200);
  assert.equal((await db.collection(records).doc(id).get()).data()?.isRead,true);
  await db.doc('userPermissionOverrides/'+manager.id).update({'permissions.Notifications.Delete':'deny'});
  assert.equal((await request('DELETE','/'+id,manager.token)).status,403);
  await db.doc('userPermissionOverrides/'+manager.id).update({'permissions.Notifications.Delete':'allow'});
  assert.equal((await request('DELETE','/'+id,manager.token)).status,200);
  assert.equal((await db.collection(records).doc(id).get()).exists,false);
  console.log('PASS: server rechecks live permissions and deletes only when allowed');
  await db.doc('authUserLinks/'+manager.uid).update({active:false});
  assert.equal((await request('GET','/',manager.token)).status,401);
  console.log('PASS: revoked identity fails closed despite existing token');
} finally {
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  for(const app of clientApps) await deleteClient(app);
  await deleteApp(adminApp);
}
