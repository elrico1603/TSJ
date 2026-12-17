/**
 * Material Stock server API. Isolated collections and disabled by default.
 * Never use a browser role string or client-supplied email as authorization.
 * Requires a verified named Firebase Auth identity and explicit, administrator-provisioned UID binding.
 */
import { Router, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirebaseAdminApp, getServerFirestore } from './firebaseAdmin';
import { materialPermission, type MaterialAction } from './materialStockPermissions';
import { userLookupService } from './userLookupService';
import { serverPermissionService } from './serverPermissionService';
import {materialMailConfigured,sendMaterialReport} from './materialStockMail';
import { validateMaterial, createMaterialCount, correctMaterialCount, type MaterialItem, type MaterialCountRecord } from './materialStockCore';

const APP = 'timbersmith-terminal-v1';
const validId = (v:unknown):v is string => typeof v==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
const validMonth = (v:unknown):v is string => typeof v==='string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(v);
const activeAccount = (data:any) => !!data && data.active !== false && data.isApproved !== false &&
  String(data.status || '').toLowerCase() !== 'inactive';
export const materialStockEnabled = () =>
  process.env.TSJ_MATERIAL_STOCK_ENABLED === 'true' &&
  process.env.TSJ_MATERIAL_IDENTITY_RULES_VERIFIED === 'I_VERIFIED_MATERIAL_IDENTITY_AND_RULES';

function failure(res:Response,err:unknown){
  const code=err instanceof Error?err.message:'';
  const status=code==='UNAUTHORIZED'?401:code==='FORBIDDEN'?403:code==='NOT_FOUND'?404:
    ['INVALID_REQUEST','MATERIAL_INVALID_COUNT','MATERIAL_INCOMPLETE_COUNT','MATERIAL_UNKNOWN_OR_MISSING_ITEM',
      'MATERIAL_INVALID_CORRECTION','MATERIAL_UNCHANGED_CORRECTION','MATERIAL_PRIOR_MONTH_INVALID','MATERIAL_INVALID_INPUT'].includes(code)?400:
    ['ALREADY_SUBMITTED','MATERIAL_ALREADY_EXISTS','MAIL_ALREADY_ATTEMPTED'].includes(code)?409:503;
  return res.status(status).json({error:status===401?'Login required.':status===403?'Permission denied.':
    status===404?'Not found.':status===409?'Material already exists or this month is already submitted.':
    status===400?'Invalid material request.':'Material Stock backend unavailable.'});
}

export function createMaterialStockRouter():Router {
  const router=Router();
  router.use((_req,res,next)=> {
    res.setHeader('Cache-Control','no-store');
    if(!materialStockEnabled()) {res.status(503).json({error:'Material Stock backend is disabled.'});return;}
    next();
  });
  async function identity(req:Request, action:MaterialAction){
    const token=/^Bearer (\S+)$/.exec(req.headers.authorization||'')?.[1];
    if(!token||token.length>8192)throw Error('UNAUTHORIZED');
    const decoded=await getAuth(getFirebaseAdminApp()).verifyIdToken(token,true).catch(()=>null);
    // A local TS Hub session and an anonymous Firebase credential are never
    // authentication to Material Stock. Require individually verified email.
    if(!decoded||decoded.firebase.sign_in_provider==='anonymous'||
       decoded.email_verified!==true||!decoded.email||!validId(decoded.uid))throw Error('UNAUTHORIZED');
    const verifiedEmail=decoded.email.toLowerCase().trim();
    const a=await userLookupService.lookupUser(verifiedEmail);
    if(!a.success)throw Error('FORBIDDEN');
    const user=a.user;
    if(!validId(user.id)||!activeAccount(user)||user.isApproved!==true)throw Error('FORBIDDEN');
    const db=getServerFirestore();
    // An administrator must deliberately link the Firebase account to exactly
    // one existing TS Hub identity. Email alone cannot claim an app user.
    const binding=await db.collection('artifacts').doc(APP).collection('private')
      .doc('materialStock').collection('authBindings').doc(decoded.uid).get();
    const linked=binding.data();
    if(!binding.exists||linked?.active!==true||linked?.appUserId!==user.id||
       String(linked?.email||'').trim().toLowerCase()!==verifiedEmail)throw Error('FORBIDDEN');
    const decision=await serverPermissionService.getUserPermissionOverride(user);
    if(!decision.success)throw Error('FORBIDDEN');
    const rights=decision.override??undefined;
    const device=req.header('X-TSJ-Device');
    if(device!=='desktop'&&device!=='tablet'&&device!=='phone')throw Error('FORBIDDEN');
    if(!materialPermission(user,rights,'View',device)||
       !materialPermission(user,rights,action,device))throw Error('FORBIDDEN');
    if(action==='Edit'&&!['administrator','admin','super user','super admin']
      .includes(String(user.role||'').trim().toLowerCase()))throw Error('FORBIDDEN');
    const scope=String(user.branchId||rights?.branchId||'').trim();
    if(!validId(scope)||(user.branchId&&rights?.branchId&&user.branchId!==rights.branchId))
      throw Error('FORBIDDEN');
    const root=db.collection('artifacts').doc(APP).collection('private').doc('materialStock')
      .collection('branches').doc(scope);
    return {db,root,uid:user.id,authUid:decoded.uid,name:user.name,scope};
  }
  router.get('/state',async(req,res)=>{
    try{
      const a=await identity(req,'View');
      const [materials,counts]=await Promise.all([
        a.root.collection('materials').orderBy('createdAt').limit(500).get(),
        a.root.collection('counts').orderBy('month','desc').limit(36).get()
      ]);
      res.json({materials:materials.docs.map(d=>d.data()),counts:counts.docs.map(d=>d.data())});
    }catch(e){failure(res,e);}
  });
  router.post('/materials',async(req,res)=>{
    try{
      const a=await identity(req,'Create');
      const raw=validateMaterial(req.body);
      // Stable IDs prevent concurrent duplicates, including across devices.
      const normalized=[raw.description.trim().toLowerCase().replace(/\s+/g,' '),
        raw.size.trim().toLowerCase().replace(/\s+/g,' '),raw.unit].join('|');
      const key=createHash('sha256').update(normalized).digest('hex');
      const ref=a.root.collection('materials').doc('MAT-'+key);
      const now=new Date().toISOString();
      const record:MaterialItem={id:ref.id,...raw,createdAt:now,createdBy:a.name};
      const existing=a.root.collection('materials');
      await a.db.runTransaction(async tx=>{
        const doc=await tx.get(ref);
        if(doc.exists)throw Error('MATERIAL_ALREADY_EXISTS');
        // Legacy random-ID records still need collision checking during migration.
        const all=await tx.get(existing.limit(501));
        if(all.size>=500)throw Error('INVALID_REQUEST');
        if(all.docs.some(doc=>String(doc.data().description||'').trim().toLowerCase()===raw.description.toLowerCase() &&
          String(doc.data().size||'').trim().toLowerCase()===raw.size.toLowerCase() &&
          doc.data().unit===raw.unit))throw Error('MATERIAL_ALREADY_EXISTS');
        tx.create(ref,record);
        tx.create(a.root.collection('audit').doc(),{
          event:'MATERIAL_CREATED',materialId:ref.id,actorUid:a.uid,actorName:a.name,at:now
        });
      });
      res.status(201).json({material:record});
    }catch(e){failure(res,e);}
  });
  router.post('/counts/:month',async(req,res)=>{
    try{
      const a=await identity(req,'Process');
      const month=req.params.month;
      if(!validMonth(month))throw Error('INVALID_REQUEST');
      const countRef=a.root.collection('counts').doc(month);
      const now=new Date().toISOString();
      // Catalogue and previous count are read within the same Firestore transaction
      // as the immutable new snapshot. Concurrent changes retry the transaction.
      const record=await a.db.runTransaction(async tx=>{
        const [existing,all,prevSnapshot]=await Promise.all([
          tx.get(countRef),
          tx.get(a.root.collection('materials').orderBy('createdAt').limit(501)),
          tx.get(a.root.collection('counts').where('month','<',month).orderBy('month','desc').limit(1))
        ]);
        if(existing.exists)throw Error('ALREADY_SUBMITTED');
        const catalogue=all.docs.map(d=>d.data() as MaterialItem);
        if(catalogue.length>500)throw Error('INVALID_REQUEST');
        const previous=prevSnapshot.empty?undefined:prevSnapshot.docs[0].data() as MaterialCountRecord;
        const submitted=createMaterialCount({month,rows:req.body?.rows},catalogue,previous,a.name,now,month);
        tx.create(countRef,{...submitted,submittedByUid:a.uid,branchId:a.scope});
        tx.create(a.root.collection('audit').doc(),{
          event:'COUNT_SUBMITTED',month,actorUid:a.uid,actorName:a.name,at:now
        });
        return submitted;
      });
      res.status(201).json({count:record,emailStatus:'pending'});
    }catch(e){failure(res,e);}
  });
  // Only explicitly authorized users can initiate a REAL email on a committed
  // count. One delivery attempt per month; ambiguous Gmail responses are not
  // silently retried because a retry could send a duplicate.
  router.post('/counts/:month/email',async(req,res)=>{
    try{
      const a=await identity(req,'Export');
      const month=req.params.month;
      if(!validMonth(month))throw Error('INVALID_REQUEST');
      if(!materialMailConfigured())throw Error('MATERIAL_MAIL_UNAVAILABLE');
      const countRef=a.root.collection('counts').doc(month);
      const receiptRef=a.root.collection('emailReceipts').doc(month);
      const requestedAt=new Date().toISOString();
      const snapshot=await a.db.runTransaction(async tx=>{
        const [count,receipt]=await Promise.all([tx.get(countRef),tx.get(receiptRef)]);
        if(!count.exists)throw Error('NOT_FOUND');
        if(receipt.exists)throw Error('MAIL_ALREADY_ATTEMPTED');
        tx.create(receiptRef,{status:'sending',month,requestedAt,
          actorUid:a.uid,actorName:a.name,recipient:'frans@tsjoinery.co.za'});
        return count.data() as MaterialCountRecord;
      });
      try{
        const items=await a.root.collection('materials').limit(501).get();
        const materials=items.docs.map(d=>d.data() as MaterialItem);
        const email=await sendMaterialReport({
          month:snapshot.month,submittedBy:snapshot.submittedBy,submittedAt:snapshot.submittedAt,
          rows:snapshot.rows,revisions:snapshot.revisions.map(r=>({
            materialId:r.materialId,by:r.editedBy,at:r.editedAt,
            before:r.oldQuantity,after:r.newQuantity,reason:r.reason
          }))
        },materials,req);
        const deliveredAt=new Date().toISOString();
        await a.db.runTransaction(async tx=>{
          const [receipt,count]=await Promise.all([tx.get(receiptRef),tx.get(countRef)]);
          if(!receipt.exists||receipt.data()?.status!=='sending'||!count.exists)throw Error('MAIL_ALREADY_ATTEMPTED');
          tx.update(receiptRef,{status:'sent',gmailMessageId:email.id,
            deliveredAt,recipient:email.recipient,sender:email.sender});
          tx.update(countRef,{emailStatus:'sent'});
          tx.create(a.root.collection('audit').doc(),{
            event:'COUNT_EMAIL_SENT',month,actorUid:a.uid,actorName:a.name,
            at:deliveredAt,recipient:email.recipient,gmailMessageId:email.id
          });
        });
        res.json({status:'sent',recipient:email.recipient,deliveredAt});
      }catch(error){
        // Transport might have accepted the message before a timeout or write
        // failure. Preserve one-attempt receipt for manual reconciliation.
        await receiptRef.update({status:'unconfirmed',lastCheckedAt:new Date().toISOString()})
          .catch(()=>{});
        await countRef.update({emailStatus:'failed'}).catch(()=>{});
        throw error;
      }
    }catch(error){failure(res,error);}
  });
  router.post('/counts/:month/correct',async(req,res)=>{
    try{
      const a=await identity(req,'Edit');
      const month=req.params.month;
      if(!validMonth(month)||!validId(req.body?.materialId))throw Error('INVALID_REQUEST');
      const ref=a.root.collection('counts').doc(month);
      const at=new Date().toISOString();
      const updated=await a.db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(!snap.exists)throw Error('NOT_FOUND');
        const record=snap.data() as MaterialCountRecord;
        const result=correctMaterialCount(record,req.body.materialId,req.body.quantity,req.body.reason,a.name,at);
        tx.update(ref,{revisions:result.revisions});
        tx.create(a.root.collection('audit').doc(),{
          event:'COUNT_CORRECTED',month,materialId:req.body.materialId,
          oldQuantity:result.revisions[result.revisions.length-1].oldQuantity,
          newQuantity:result.revisions[result.revisions.length-1].newQuantity,
          reason:req.body.reason,actorUid:a.uid,actorName:a.name,at
        });
        return result;
      });
      res.json({count:updated});
    }catch(e){failure(res,e);}
  });
  return router;
}
