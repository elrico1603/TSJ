/**
 * Material Stock server API. Isolated collections and disabled by default.
 * Never use a browser role string or client-supplied email as authorization.
 * Requires signed administrator-provisioned tsj_app_user_id claim.
 */
import { Router, type Request, type Response } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { getFirebaseAdminApp, getServerFirestore } from './firebaseAdmin';
import { validateMaterial, createMaterialCount, correctMaterialCount, type MaterialItem, type MaterialCountRecord } from './materialStockCore';

const APP = 'timbersmith-terminal-v1';
const validId = (v:unknown):v is string => typeof v==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
const validMonth = (v:unknown):v is string => typeof v==='string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(v);
const activeAccount = (data:any) => !!data && data.active !== false && data.isApproved !== false &&
  String(data.status || '').toLowerCase() !== 'inactive';
const hasAction = (record:any, action:string, device:'desktop'|'tablet'|'phone') => {
  const scoped = record?.deviceOverrides?.[device]?.actions?.['Material Stock']?.[action];
  if(scoped===false || record?.deviceOverrides?.[device]?.modules?.['Material Stock']===false) return false;
  if(scoped===true) return true;
  const raw=record?.permissions?.['Material Stock']?.[action];
  return raw===true || raw==='allow';
};
export const materialStockEnabled = () =>
  process.env.TSJ_MATERIAL_STOCK_ENABLED === 'true' &&
  process.env.TSJ_MATERIAL_IDENTITY_RULES_VERIFIED === 'I_VERIFIED_MATERIAL_IDENTITY_AND_RULES';

function failure(res:Response,err:unknown){
  const code=err instanceof Error?err.message:'';
  const status=code==='UNAUTHORIZED'?401:code==='FORBIDDEN'?403:code==='NOT_FOUND'?404:
    ['INVALID_REQUEST','MATERIAL_INVALID_COUNT','MATERIAL_INCOMPLETE_COUNT','MATERIAL_UNKNOWN_OR_MISSING_ITEM',
      'MATERIAL_INVALID_CORRECTION','MATERIAL_UNCHANGED_CORRECTION','MATERIAL_PRIOR_MONTH_INVALID'].includes(code)?400:
    code==='ALREADY_SUBMITTED'?409:503;
  return res.status(status).json({error:status===401?'Login required.':status===403?'Permission denied.':
    status===404?'Not found.':status===409?'This month is already submitted.':
    status===400?'Invalid material request.':'Material Stock backend unavailable.'});
}

export function createMaterialStockRouter():Router {
  const router=Router();
  router.use((_req,res,next)=> {
    res.setHeader('Cache-Control','no-store');
    if(!materialStockEnabled()) {res.status(503).json({error:'Material Stock backend is disabled.'});return;}
    next();
  });
  async function identity(req:Request, action:'View'|'Create'|'Process'|'Edit'){
    const token=/^Bearer (\S+)$/.exec(req.headers.authorization||'')?.[1];
    if(!token || token.length>8192) throw Error('UNAUTHORIZED');
    const decoded=await getAuth(getFirebaseAdminApp()).verifyIdToken(token,true).catch(()=>null);
    if(!decoded || decoded.firebase.sign_in_provider==='anonymous' || !validId(decoded.tsj_app_user_id))throw Error('UNAUTHORIZED');
    const db=getServerFirestore();
    const uid=decoded.tsj_app_user_id as string;
    const userRef=db.collection('artifacts').doc(APP).collection('private').doc('users').collection('active').doc(uid);
    const permissions=db.collection('userPermissionOverrides');
    const [userDoc,permDoc]=await Promise.all([userRef.get(),permissions.doc(uid).get()]);
    const user=userDoc.data();
    if(!userDoc.exists || !activeAccount(user) || (user?.id && user.id!==uid) ||
      !decoded.email || String(user?.email||'').trim().toLowerCase()!==decoded.email.toLowerCase().trim())throw Error('FORBIDDEN');
    // No fallback to email-only aliases or browser-cached permissions.
    const rights=permDoc.data();
    if(!permDoc.exists || rights?.userId!==uid ||
      String(rights?.userEmail||'').trim().toLowerCase()!==decoded.email.toLowerCase().trim())throw Error('FORBIDDEN');
    // The server accepts only a registered device context and effective permission.
    const device=req.header('X-TSJ-Device');
    if(device!=='desktop'&&device!=='tablet'&&device!=='phone')throw Error('FORBIDDEN');
    if(!hasAction(rights,'View',device) || !hasAction(rights,action,device))throw Error('FORBIDDEN');
    if(action==='Edit' && !['administrator','admin','super user','super admin'].includes(String(user?.role||'').trim().toLowerCase()))throw Error('FORBIDDEN');
    const scope=String(user?.branchId||rights?.branchId||'').trim();
    if(!validId(scope) || (user?.branchId && rights?.branchId && user.branchId!==rights.branchId))throw Error('FORBIDDEN');
    const root=db.collection('artifacts').doc(APP).collection('private').doc('materialStock')
      .collection('branches').doc(scope);
    return {db,root,uid,name:String(user?.name||'').trim()||decoded.email,scope};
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
      const ref=a.root.collection('materials').doc();
      const now=new Date().toISOString();
      const record:MaterialItem={id:ref.id,...raw,createdAt:now,createdBy:a.name};
      const all=await a.root.collection('materials').limit(500).get();
      if(all.size>=500)throw Error('INVALID_REQUEST');
      if(all.docs.some(doc=>String(doc.data().description||'').trim().toLowerCase()===raw.description.toLowerCase() &&
        String(doc.data().size||'').trim().toLowerCase()===raw.size.toLowerCase() &&
        doc.data().unit===raw.unit))throw Error('INVALID_REQUEST');
      await ref.create(record);
      await a.root.collection('audit').add({event:'MATERIAL_CREATED',materialId:ref.id,actorUid:a.uid,actorName:a.name,at:now});
      res.status(201).json({material:record});
    }catch(e){failure(res,e);}
  });
  router.post('/counts/:month',async(req,res)=>{
    try{
      const a=await identity(req,'Process');
      const month=req.params.month;
      if(!validMonth(month))throw Error('INVALID_REQUEST');
      const countRef=a.root.collection('counts').doc(month);
      const all=await a.root.collection('materials').orderBy('createdAt').limit(501).get();
      const catalogue=all.docs.map(d=>d.data() as MaterialItem);
      if(catalogue.length>500)throw Error('INVALID_REQUEST');
      const prevSnapshot=await a.root.collection('counts').where('month','<',month).orderBy('month','desc').limit(1).get();
      const previous=prevSnapshot.empty?undefined:prevSnapshot.docs[0].data() as MaterialCountRecord;
      const now=new Date().toISOString();
      const record=createMaterialCount({month,rows:req.body?.rows},catalogue,previous,a.name,now,month);
      await a.db.runTransaction(async tx=>{
        const existing=await tx.get(countRef);
        if(existing.exists)throw Error('ALREADY_SUBMITTED');
        tx.create(countRef,{...record,submittedByUid:a.uid,branchId:a.scope});
        const audit=a.root.collection('audit').doc();
        tx.create(audit,{event:'COUNT_SUBMITTED',month,actorUid:a.uid,actorName:a.name,at:now});
      });
      res.status(201).json({count:record,emailStatus:'pending'});
    }catch(e){failure(res,e);}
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
