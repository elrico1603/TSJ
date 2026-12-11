/**
 * Authenticated and permission-scoped Kanban master API. OFF by default.
 *
 * Do not activate until canonical Firebase account linking, branch permissions
 * and production Firestore rules have been verified on a separate staging cutover.
 * The client cannot choose an actor/branch or update permission fields.
 */
import {Router, type Request, type Response} from 'express';
import type {Firestore} from 'firebase-admin/firestore';
import {getServerFirestore, isolatedFirebase} from './firebaseAdmin';
import {firebaseIdentityService, type ResolvedIdentity} from './firebaseIdentityService';

const PATH='artifacts/timbersmith-terminal-v1/public/data/kanbanCards';
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const text=(v:unknown,max=300)=>typeof v==='string'&&v.length<=max;
const permission=(v:unknown)=>v==='allow'||v===true;
const actions=['View','Create','Edit','Delete'] as const;
type Action=typeof actions[number];
export function managedKanbanEnabled() {
  return process.env.TSJ_MANAGED_KANBAN_API_ENABLED==='true' &&
    (isolatedFirebase || process.env.TSJ_MANAGED_RULES_VERIFIED==='I_VERIFIED_MANAGED_IDENTITY_ACCESS');
}
export type KanbanDeps={
  database?:()=>Firestore;
  resolveIdentity?:(token:string)=>Promise<ResolvedIdentity>;
};
export function parseKanbanCard(value:unknown):Record<string,unknown>|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const x=value as Record<string,unknown>;
  const location=x.location;
  if(!location||typeof location!=='object'||Array.isArray(location))return null;
  const loc=location as Record<string,unknown>;
  if(!validId(x.kanbanId)||!text(x.productDescription,500)||!text(x.supplierName)||
     !text(x.supplierPartNumber)||!text(x.orderQuantity,120)||
     !text(x.binQuantity,120)||!text(x.deliveryTime,120)||
     !text(x.imageUrl,2000)||!text(x.activeTemplateId,128)||
     !text(loc.letter,20)||!text(loc.number,20)||!text(loc.colour,50)||
     !['ACTIVE','INACTIVE','DISCONTINUED'].includes(String(x.status)))return null;
  const fields=['productDescription','productName','imageUrl','supplierPartNumber',
    'supplierName','orderQuantity','binQuantity','deliveryTime','activeTemplateId',
    'cardColour'] as const;
  const data:Record<string,unknown>={kanbanId:x.kanbanId,status:x.status,
    location:{letter:loc.letter,number:loc.number,colour:loc.colour}};
  for(const name of fields) {
    if(x[name]!==undefined){
      if(!text(x[name],name==='imageUrl'?2000:500))return null;
      data[name]=x[name];
    }
  }
  return data;
}
export function createManagedKanbanRouter(deps:KanbanDeps={}):Router{
  const router=Router();
  router.use((_req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(!managedKanbanEnabled())return res.status(503).json({error:'Managed Kanban API disabled.'});
    next();
  });
  async function authorize(req:Request,action:Action){
    const token=/^Bearer (\S+)$/.exec(req.header('Authorization')||'')?.[1];
    if(!token||token.length>8192)throw Error('UNAUTHORIZED');
    const identity=await (deps.resolveIdentity||((token:string)=>firebaseIdentityService.resolveToken(token)))(token).catch(()=>null);
    if(!identity)throw Error('UNAUTHORIZED');
    const db=(deps.database||getServerFirestore)();
    const snap=await db.collection('userPermissionOverrides').doc(identity.profileId).get();
    const o=snap.data();
    if(!o||o.userId!==identity.profileId||o.userEmail!==identity.email||
       !permission(o.permissions?.['Kanban Designer']?.[action])||!validId(o.branchId))throw Error('FORBIDDEN');
    return {db,identity,branchId:o.branchId as string};
  }
  function fail(res:Response,e:unknown){
    const message=e instanceof Error?e.message:'';
    const status=message==='UNAUTHORIZED'?401:message==='FORBIDDEN'?403:
      message==='BAD_INPUT'?400:message==='NOT_FOUND'?404:503;
    return res.status(status).json({error:status===401?'Firebase identity required.':
      status===403?'Explicit Kanban permission required.':
      status===400?'Invalid Kanban record.':status===404?'Kanban card not found.':'Kanban operation unavailable.'});
  }
  router.get('/',async(req,res)=>{
    try {
      const {db,branchId}=await authorize(req,'View');
      const snap=await db.collection(PATH).where('branchId','==',branchId).limit(500).get();
      return res.json({cards:snap.docs.map(d=>({...d.data(),id:d.id}))});
    }catch(e){return fail(res,e);}
  });
  router.get('/:id',async(req,res)=>{
    try {
      const {db,branchId}=await authorize(req,'View');
      if(!validId(req.params.id))throw Error('BAD_INPUT');
      const coll=db.collection(PATH);
      const direct=await coll.doc(req.params.id).get();
      if(direct.exists&&direct.data()?.branchId===branchId)return res.json({card:{...direct.data(),id:direct.id}});
      const nested=await coll.where('cardData.kanbanId','==',req.params.id).limit(1).get();
      const nestedMatch=nested.docs.find(d=>d.data().branchId===branchId);
      if(nestedMatch)return res.json({card:{...nestedMatch.data(),id:nestedMatch.id}});
      const legacy=await coll.where('kanbanId','==',req.params.id).limit(1).get();
      const legacyMatch=legacy.docs.find(d=>d.data().branchId===branchId);
      if(legacyMatch)return res.json({card:{...legacyMatch.data(),id:legacyMatch.id}});
      throw Error('NOT_FOUND');
    }catch(e){return fail(res,e);}
  });
  router.post('/',async(req,res)=>{
    try {
      const data=parseKanbanCard(req.body?.card);
      if(!data)throw Error('BAD_INPUT');
      const id=req.body?.id;
      const {db,identity,branchId}=await authorize(req,id?'Edit':'Create');
      if(id!==undefined && (!validId(id)))throw Error('BAD_INPUT');
      const now=new Date().toISOString();
      const d=data as any,loc=d.location as {letter:string;number:string;colour:string};
      const cardData={
        kanbanId:d.kanbanId,productDescription:d.productDescription||'',
        imageUrl:d.imageUrl||'',supplierPartNumber:d.supplierPartNumber||'',
        supplierName:d.supplierName||'',orderQuantity:d.orderQuantity||'',
        binQuantity:d.binQuantity||'',deliveryTime:d.deliveryTime||'',
        location:loc,qrCodeUrl:d.kanbanId,activeTemplate:d.activeTemplateId||'',
        lastModified:now,lastModifiedBy:identity.profileId,status:d.status,
        partDescription:d.productDescription||'',partNumber:d.kanbanId,
        productImage:d.imageUrl||'',supplier:d.supplierName||'',
        locationRaw:(loc.letter+loc.number+' '+loc.colour).trim()
      };
      const ref=id?db.collection(PATH).doc(id):db.collection(PATH).doc();
      await db.runTransaction(async tx=>{
        const previous=await tx.get(ref);
        if(id&&(!previous.exists||previous.data()?.branchId!==branchId))throw Error('FORBIDDEN');
        const stored=previous.data()||{};
        const oldData=stored.cardData||{};
        tx.set(ref,{
          ...(id?{}:{id:ref.id,createdAt:now}),
          branchId,
          templateId:d.activeTemplateId||'',
          cardData:{
            ...cardData,
            dateCreated:oldData.dateCreated||now,
            createdBy:oldData.createdBy||identity.profileId
          }
        },{merge:true});
      });
      return res.json({id:ref.id,success:true});
    }catch(e){return fail(res,e);}
  });
  router.delete('/:id',async(req,res)=>{
    try{
      const {db,branchId}=await authorize(req,'Delete');
      if(!validId(req.params.id))throw Error('BAD_INPUT');
      const ref=db.collection(PATH).doc(req.params.id);
      await db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(!snap.exists||snap.data()?.branchId!==branchId)throw Error('FORBIDDEN');
        tx.delete(ref);
      });
      return res.json({success:true});
    }catch(e){return fail(res,e);}
  });
  return router;
}
