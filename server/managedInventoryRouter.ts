/**
 * Managed Inventory read gateway. Production-disabled by default.
 * Until legacy inventory is classified by branch, unassigned stock is hidden.
 * Mutations intentionally NOT implemented: goods receipts must update stock and
 * movement history atomically with idempotency before any managed cutover.
 */
import {Router,type Request,type Response} from 'express';
import {randomUUID,createHash} from 'node:crypto';
import type {Firestore} from 'firebase-admin/firestore';
import {getServerFirestore,isolatedFirebase} from './firebaseAdmin';
import {firebaseIdentityService,type ResolvedIdentity} from './firebaseIdentityService';
const INVENTORY='artifacts/timbersmith-terminal-v1/public/data/inventory';
const HISTORY='artifacts/timbersmith-terminal-v1/public/data/inventory_history';
const RECEIPTS='artifacts/timbersmith-terminal-v1/private/inventory/receipt_operations';
const valid=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const allow=(x:unknown)=>x==='allow'||x===true;
export function managedInventoryEnabled(){
  return process.env.TSJ_MANAGED_INVENTORY_API_ENABLED==='true'&&
    (isolatedFirebase||process.env.TSJ_MANAGED_RULES_VERIFIED==='I_VERIFIED_MANAGED_IDENTITY_ACCESS');
}
export type InventoryDeps={database?:()=>Firestore;resolveIdentity?:(token:string)=>Promise<ResolvedIdentity>};
export function createManagedInventoryRouter(deps:InventoryDeps={}):Router{
  const router=Router();
  router.use((_req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(!managedInventoryEnabled())return res.status(503).json({error:'Managed Inventory API disabled.'});
    next();
  });
  async function actor(req:Request,permissionModule='Inventory',action='View'){
    const token=/^Bearer (\S+)$/.exec(req.header('Authorization')||'')?.[1];
    if(!token||token.length>8192)throw Error('UNAUTHORIZED');
    const identity=await (deps.resolveIdentity||((s:string)=>firebaseIdentityService.resolveToken(s)))(token).catch(()=>null);
    if(!identity)throw Error('UNAUTHORIZED');
    const db=(deps.database||getServerFirestore)();
    const record=await db.collection('userPermissionOverrides').doc(identity.profileId).get();
    const o=record.data();
    if(!o||o.userId!==identity.profileId||o.userEmail!==identity.email||
       !valid(o.branchId)||!allow(o.permissions?.[permissionModule]?.[action]))throw Error('FORBIDDEN');
    return {db,branchId:o.branchId,profileId:identity.profileId,permissions:o.permissions};
  }
  function fail(res:Response,e:unknown){
    const status=e instanceof Error&&e.message==='UNAUTHORIZED'?401:
      e instanceof Error&&e.message==='FORBIDDEN'?403:
      e instanceof Error&&e.message==='BAD_INPUT'?400:
      e instanceof Error&&e.message==='CONFLICT'?409:503;
    return res.status(status).json({error:status===401?'Verified Firebase identity required.':
      status===403?'Explicit Inventory action permission and branch required.':
      status===400?'Invalid inventory operation.':status===409?'Stock changed since the last confirmed read. Refresh and retry.':'Inventory temporarily unavailable.'});
  }
  router.get('/',async(req,res)=>{
    try{
      const {db,branchId}=await actor(req);
      const snap=await db.collection(INVENTORY).where('branchId','==',branchId).limit(500).get();
      return res.json({items:snap.docs.map(d=>({...d.data(),id:d.id}))});
    }catch(e){return fail(res,e);}
  });
  router.get('/history',async(req,res)=>{
    try{
      const {db,branchId}=await actor(req);
      const snap=await db.collection(HISTORY).where('branchId','==',branchId).limit(500).get();
      return res.json({history:snap.docs.map(d=>({...d.data(),id:d.id}))});
    }catch(e){return fail(res,e);}
  });
  // Strict server-owned receipt: every quantity and history entry is committed
  // in a single Firestore transaction with one deterministic idempotency marker.
  router.post('/receipts',async(req,res)=>{
    try{
      const {db,branchId,profileId,permissions}=await actor(req,'Goods Receiving','Process');
      if(!allow(permissions?.Inventory?.Edit))throw Error('FORBIDDEN');
      const x=req.body||{},items=x.itemsReceived;
      if(!valid(x.operationId)||!valid(x.requestNumber)||!Array.isArray(items)||
         items.length<1||items.length>30)throw Error('BAD_INPUT');
      const keys=new Set<string>();
      const input=items.map((raw:unknown)=>{
        const row=raw as Record<string,unknown>;
        if(!row||typeof row!=='object'||!valid(row.productId)||
           !Number.isSafeInteger(row.quantityReceived)||
           (row.quantityReceived as number)<1||(row.quantityReceived as number)>100000||
           (row.notes!==undefined&&(typeof row.notes!=='string'||row.notes.length>500))||
           keys.has(row.productId))throw Error('BAD_INPUT');
        keys.add(row.productId);
        return {productId:row.productId as string,quantity:row.quantityReceived as number,
          notes:String(row.notes||'').slice(0,500)};
      });
      const payloadHash=createHash('sha256').update(JSON.stringify({requestNumber:x.requestNumber,
        branchId,items:input.slice().sort((a,b)=>a.productId.localeCompare(b.productId))})).digest('hex');
      const marker=db.collection(RECEIPTS).doc(branchId+'_'+x.operationId);
      const refs=input.map(row=>db.collection(INVENTORY).doc(row.productId));
      const historyRefs=input.map(()=>db.collection(HISTORY).doc(randomUUID()));
      const out=await db.runTransaction(async tx=>{
        const prev=await tx.get(marker);
        if(prev.exists){
          if(prev.data()?.payloadHash!==payloadHash||prev.data()?.branchId!==branchId)
            throw Error('CONFLICT');
          return {success:true,duplicate:true,updatedProductsCount:prev.data()?.count,
            totalUnitsReceived:prev.data()?.units};
        }
        const snapshots=await Promise.all(refs.map(ref=>tx.get(ref)));
        const now=new Date().toISOString();
        let total=0;
        snapshots.forEach((snap,i)=>{
          const row=input[i],data=snap.data();
          if(!snap.exists||data?.branchId!==branchId||
             !Number.isSafeInteger(data?.currentQuantity)||data!.currentQuantity<0)
             throw Error('FORBIDDEN');
          const after=data!.currentQuantity+row.quantity;
          if(!Number.isSafeInteger(after))throw Error('BAD_INPUT');
          total+=row.quantity;
          tx.update(refs[i],{currentQuantity:after,lastUpdated:now,lastUpdatedBy:profileId});
          tx.create(historyRefs[i],{id:historyRefs[i].id,
            movementId:historyRefs[i].id,productId:row.productId,
            productName:String(data!.productName||''),requestNumber:x.requestNumber,
            movementType:'Received',quantity:row.quantity,
            beforeQuantity:data!.currentQuantity,afterQuantity:after,
            timestamp:now,performedBy:profileId,notes:row.notes,
            operationId:x.operationId,branchId});
        });
        tx.create(marker,{operationId:x.operationId,branchId,requestNumber:x.requestNumber,
          count:input.length,units:total,payloadHash,performedBy:profileId,createdAt:now});
        return {success:true,duplicate:false,updatedProductsCount:input.length,totalUnitsReceived:total};
      });
      return res.json(out);
    }catch(e){return fail(res,e);}
  });
  router.post('/adjustments',async(req,res)=>{
    try{
      const {db,branchId,profileId}=await actor(req,'Inventory Adjustments','Edit');
      const x=req.body||{};
      if(!valid(x.operationId)||!valid(x.productId)||
         !Number.isSafeInteger(x.expectedQuantity)||x.expectedQuantity<0||
         !Number.isSafeInteger(x.newQuantity)||x.newQuantity<0||
         x.newQuantity>100000000||typeof x.notes!=='string'||x.notes.length>500)
         throw Error('BAD_INPUT');
      const ref=db.collection(INVENTORY).doc(x.productId);
      const marker=db.collection(RECEIPTS).doc('ADJ_'+branchId+'_'+x.operationId);
      const history=db.collection(HISTORY).doc(randomUUID());
      const out=await db.runTransaction(async tx=>{
        const previous=await tx.get(marker);
        if(previous.exists){
          if(previous.data()?.productId!==x.productId||previous.data()?.newQuantity!==x.newQuantity||
             previous.data()?.expectedQuantity!==x.expectedQuantity||previous.data()?.notes!==x.notes)
            throw Error('CONFLICT');
          return {success:true,duplicate:true};
        }
        const old=await tx.get(ref),data=old.data();
        if(!old.exists||data?.branchId!==branchId)throw Error('FORBIDDEN');
        if(data.currentQuantity!==x.expectedQuantity)throw Error('CONFLICT');
        const now=new Date().toISOString();
        tx.update(ref,{currentQuantity:x.newQuantity,lastUpdated:now,lastUpdatedBy:profileId});
        tx.create(history,{id:history.id,movementId:history.id,productId:x.productId,
          productName:String(data.productName||''),movementType:'Adjusted',
          quantity:x.newQuantity-x.expectedQuantity,beforeQuantity:x.expectedQuantity,
          afterQuantity:x.newQuantity,timestamp:now,performedBy:profileId,
          notes:x.notes,operationId:x.operationId,branchId});
        tx.create(marker,{productId:x.productId,expectedQuantity:x.expectedQuantity,
          newQuantity:x.newQuantity,notes:x.notes,branchId,
          performedBy:profileId,createdAt:now});
        return {success:true,duplicate:false};
      });
      return res.json(out);
    }catch(e){return fail(res,e);}
  });
  // Explicit deny while quantity adjustments, receipt idempotency and branch
  // assignment of historical stock remain unresolved.
  router.post('/',(_req,res)=>res.status(405).json({error:'Managed inventory mutations require atomic backend cutover.'}));
  return router;
}
