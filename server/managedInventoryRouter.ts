/**
 * Managed Inventory read gateway. Production-disabled by default.
 * Until legacy inventory is classified by branch, unassigned stock is hidden.
 * Mutations intentionally NOT implemented: goods receipts must update stock and
 * movement history atomically with idempotency before any managed cutover.
 */
import {Router,type Request,type Response} from 'express';
import type {Firestore} from 'firebase-admin/firestore';
import {getServerFirestore,isolatedFirebase} from './firebaseAdmin';
import {firebaseIdentityService,type ResolvedIdentity} from './firebaseIdentityService';
const INVENTORY='artifacts/timbersmith-terminal-v1/public/data/inventory';
const HISTORY='artifacts/timbersmith-terminal-v1/public/data/inventory_history';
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
  async function actor(req:Request){
    const token=/^Bearer (\S+)$/.exec(req.header('Authorization')||'')?.[1];
    if(!token||token.length>8192)throw Error('UNAUTHORIZED');
    const identity=await (deps.resolveIdentity||((s:string)=>firebaseIdentityService.resolveToken(s)))(token).catch(()=>null);
    if(!identity)throw Error('UNAUTHORIZED');
    const db=(deps.database||getServerFirestore)();
    const record=await db.collection('userPermissionOverrides').doc(identity.profileId).get();
    const o=record.data();
    if(!o||o.userId!==identity.profileId||o.userEmail!==identity.email||
       !valid(o.branchId)||!allow(o.permissions?.Inventory?.View))throw Error('FORBIDDEN');
    return {db,branchId:o.branchId};
  }
  function fail(res:Response,e:unknown){
    const status=e instanceof Error&&e.message==='UNAUTHORIZED'?401:
      e instanceof Error&&e.message==='FORBIDDEN'?403:503;
    return res.status(status).json({error:status===401?'Verified Firebase identity required.':
      status===403?'Explicit Inventory View permission and branch required.':'Inventory temporarily unavailable.'});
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
  // Explicit deny while quantity adjustments, receipt idempotency and branch
  // assignment of historical stock remain unresolved.
  router.post('/',(_req,res)=>res.status(405).json({error:'Managed inventory mutations require atomic backend cutover.'}));
  return router;
}
