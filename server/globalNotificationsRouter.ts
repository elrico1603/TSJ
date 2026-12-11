/**
 * Server-owned legacy global notifications adapter.
 *
 * This is the bridge for the old browser-owned global notifications collection.
 * It deliberately stays OFF in production until canonical identities and rules
 * have been verified. No PIN, role label, client-provided profile ID or
 * client-provided permission can grant access.
 */
import { Router } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { getServerFirestore, isolatedFirebase } from './firebaseAdmin';
import { firebaseIdentityService, type ResolvedIdentity } from './firebaseIdentityService';

const COLLECTION='artifacts/timbersmith-terminal-v1/public/notifications/items';
const validId=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
const short=(x:unknown,max:number):x is string=>typeof x==='string'&&x.length>0&&x.length<=max;
const allow=(v:unknown)=>v==='allow'||v===true;
export function globalNotificationsApiEnabled():boolean {
  return process.env.TSJ_GLOBAL_NOTIFICATIONS_API_ENABLED==='true' &&
    (isolatedFirebase || process.env.TSJ_MANAGED_RULES_VERIFIED==='I_VERIFIED_MANAGED_IDENTITY_ACCESS');
}

export function validateGlobalNotification(input:unknown):Record<string,unknown>|null {
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const x=input as Record<string,unknown>;
  if(!short(x.title,180)||!short(x.description,3000)||
     !short(x.category,70)||!short(x.categoryLabel,100)||
     !['low','medium','high','critical'].includes(String(x.priority))||
     !short(x.date,30)||!short(x.time,30)) return null;
  const targetRoles=x.targetRoles===undefined?[]:x.targetRoles;
  const targetEmails=x.targetEmails===undefined?[]:x.targetEmails;
  if(!Array.isArray(targetRoles)||targetRoles.length>30||
     !targetRoles.every(v=>short(v,80))||
     !Array.isArray(targetEmails)||targetEmails.length>50||
     !targetEmails.every(v=>short(v,256)&&/^[^@\s]+@[^@\s]+$/.test(v)))return null;
  return {
    category:x.category,categoryLabel:x.categoryLabel,
    title:x.title,description:x.description,priority:x.priority,
    date:x.date,time:x.time,
    ...(short(x.relatedPage,100)?{relatedPage:x.relatedPage}:{}),
    targetRoles,targetEmails
  };
}

export interface GlobalNotificationDependencies {
  database?: () => Firestore;
  resolveIdentity?: (token:string) => Promise<ResolvedIdentity>;
}
/** Recipient filtering is enforced server-side; UI filtering is not authorization. */
export function visibleGlobalNotification(
  record:Record<string,unknown>,email:string,role:string,canManageAll:boolean
):boolean {
  if(canManageAll)return true;
  const emails=Array.isArray(record.targetEmails)?record.targetEmails.filter(x=>typeof x==='string') as string[]:[];
  const roles=Array.isArray(record.targetRoles)?record.targetRoles.filter(x=>typeof x==='string') as string[]:[];
  if(emails.some(e=>e.trim().toLowerCase()===email.toLowerCase()))return true;
  if(roles.length>0)return roles.includes(role);
  if(emails.length>0)return false;
  return true; // Explicitly untargeted announcements are for all authorized viewers.
}
export function createGlobalNotificationsRouter(deps:GlobalNotificationDependencies={}):Router {
  const router=Router();
  router.use((_req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(!globalNotificationsApiEnabled())return res.status(503).json({error:'Global notification API is disabled.'});
    next();
  });
  async function actor(req:any,action:'View'|'Create'|'Edit'|'Delete') {
    const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1];
    if(!token||token.length>8192)throw new Error('UNAUTHORIZED');
    const identity=await (deps.resolveIdentity || ((t:string)=>firebaseIdentityService.resolveToken(t)))(token).catch(()=>null);
    if(!identity)throw new Error('UNAUTHORIZED');
    const db=(deps.database || getServerFirestore)();
    const snap=await db.collection('userPermissionOverrides').doc(identity.profileId).get();
    const override=snap.data();
    if(!override||override.userId!==identity.profileId||
      override.userEmail!==identity.email||
      !allow(override.permissions?.Notifications?.[action]))throw new Error('FORBIDDEN');
    req.verifiedNotificationActor={
      email:identity.email,role:identity.role,
      canManageAll:allow(override.permissions?.Notifications?.Edit)
    };
    return db;
  }
  function failure(res:any,e:unknown) {
    const message=e instanceof Error?e.message:'';
    const status=message==='UNAUTHORIZED'?401:message==='FORBIDDEN'?403:
      message==='INVALID_REQUEST'?400:503;
    return res.status(status).json({error:status===401?'Verified Firebase authentication required.':
      status===403?'Explicit Notifications permission required.':
      status===400?'Invalid notification request.':'Notification service unavailable.'});
  }
  router.get('/',async(req,res)=>{
    try{
      const db=await actor(req,'View');
      const snap=await db.collection(COLLECTION).limit(200).get();
      const {email,role,canManageAll}=(req as any).verifiedNotificationActor as {
        email:string;role:string;canManageAll:boolean
      };
      const notifications=snap.docs.map(d=>({...d.data(),id:d.id}))
        .filter(n=>visibleGlobalNotification(n,email,role,canManageAll));
      return res.json({notifications});
    }catch(e){return failure(res,e);}
  });
  router.post('/',async(req,res)=>{
    try{
      const db=await actor(req,'Create'),data=validateGlobalNotification(req.body);
      if(!data)throw new Error('INVALID_REQUEST');
      const now=new Date().toISOString(),id='NOTIF-'+randomUUID();
      const notification={...data,id,isRead:false,createdAt:now};
      await db.collection(COLLECTION).doc(id).create(notification);
      return res.status(201).json({notification});
    }catch(e){return failure(res,e);}
  });
  router.post('/:id/read',async(req,res)=>{
    try{
      const db=await actor(req,'Edit');
      if(!validId(req.params.id))throw new Error('INVALID_REQUEST');
      const ref=db.collection(COLLECTION).doc(req.params.id);
      await db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(snap.exists)tx.update(ref,{isRead:true});
      });
      return res.json({success:true});
    }catch(e){return failure(res,e);}
  });
  router.delete('/:id',async(req,res)=>{
    try{
      const db=await actor(req,'Delete');
      if(!validId(req.params.id))throw new Error('INVALID_REQUEST');
      await db.collection(COLLECTION).doc(req.params.id).delete();
      return res.json({success:true});
    }catch(e){return failure(res,e);}
  });
  router.post('/read-all',async(req,res)=>{
    try{
      const db=await actor(req,'Edit');
      // Bounded batches; never unbounded modifications of live collection.
      const snap=await db.collection(COLLECTION).where('isRead','==',false).limit(200).get();
      if(snap.empty)return res.json({success:true,changed:0});
      const batch=db.batch();
      snap.docs.forEach(d=>batch.update(d.ref,{isRead:true}));
      await batch.commit();
      return res.json({success:true,changed:snap.size,hasMore:snap.size===200});
    }catch(e){return failure(res,e);}
  });
  return router;
}
