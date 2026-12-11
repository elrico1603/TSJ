/**
 * Managed Employee Management — read-only branch-scoped identity-protected API.
 * Employee mutations, Clocking and Payroll remain on the existing approved
 * paths until an independently tested migration is authorized.
 */
import {Router,type Request,type Response} from 'express';
import type {Firestore} from 'firebase-admin/firestore';
import {getServerFirestore,isolatedFirebase} from './firebaseAdmin';
import {firebaseIdentityService,type ResolvedIdentity} from './firebaseIdentityService';

const EMPLOYEES='artifacts/timbersmith-terminal-v1/public/data/employees';
const ASSIGNMENTS='artifacts/timbersmith-terminal-v1/private/clocking/employee_branches';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const allow=(x:unknown)=>x==='allow'||x===true;
const SAFE_FIELDS=[
  'name','surname','role','status','isArchived','employeeNumber',
  'dateStarted','archiveReason','archiveDate'
] as const;
export function managedEmployeesApiEnabled(){
  return process.env.TSJ_MANAGED_EMPLOYEES_API_ENABLED==='true'&&
    (isolatedFirebase||process.env.TSJ_MANAGED_RULES_VERIFIED==='I_VERIFIED_MANAGED_IDENTITY_ACCESS');
}
export type EmployeeDeps={database?:()=>Firestore;resolveIdentity?:(token:string)=>Promise<ResolvedIdentity>};
export function createManagedEmployeesRouter(deps:EmployeeDeps={}):Router{
  const router=Router();
  router.use((_req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(!managedEmployeesApiEnabled())return res.status(503).json({error:'Managed Employees API disabled.'});
    next();
  });
  async function actor(req:Request){
    const token=/^Bearer (\S+)$/.exec(req.header('Authorization')||'')?.[1];
    if(!token||token.length>8192)throw Error('UNAUTHORIZED');
    const identity=await (deps.resolveIdentity||((s:string)=>firebaseIdentityService.resolveToken(s)))(token).catch(()=>null);
    if(!identity)throw Error('UNAUTHORIZED');
    const db=(deps.database||getServerFirestore)();
    const snap=await db.collection('userPermissionOverrides').doc(identity.profileId).get();
    const o=snap.data();
    if(!o||o.userId!==identity.profileId||o.userEmail!==identity.email||
      !id(o.branchId)||!allow(o.permissions?.['Employer Registration']?.View))throw Error('FORBIDDEN');
    return {db,branchId:o.branchId};
  }
  function fail(res:Response,e:unknown){
    const s=e instanceof Error?e.message:'';
    const status=s==='UNAUTHORIZED'?401:s==='FORBIDDEN'?403:s==='BAD_INPUT'?400:503;
    return res.status(status).json({error:status===401?'Verified Firebase authentication required.':
      status===403?'Branch and Employer Registration View permission required.':
      status===400?'Invalid employee reference.':'Employee lookup unavailable.'});
  }
  router.get('/',async(req,res)=>{
    try {
      const {db,branchId}=await actor(req);
      const assignments=await db.collection(ASSIGNMENTS)
        .where('branchId','==',branchId).limit(301).get();
      if(assignments.size>300)return res.status(503).json({error:'Employee scope exceeds configured limit.'});
      const ids=assignments.docs.filter(d=>d.data().active===true&&d.data().employeeId===d.id)
        .map(d=>d.id);
      if(!ids.length)return res.json({employees:[]});
      const docs=await db.getAll(...ids.map(x=>db.collection(EMPLOYEES).doc(x)));
      const safe=docs.filter(d=>d.exists).map(d=>{
        const data=d.data()!,employee:Record<string,unknown>={id:d.id};
        if(data.branchId&&data.branchId!==branchId)return null;
        for(const field of SAFE_FIELDS)if(data[field]!==undefined)employee[field]=data[field];
        return employee;
      }).filter(Boolean);
      return res.json({employees:safe});
    }catch(e){return fail(res,e);}
  });
  router.get('/:employeeId',async(req,res)=>{
    try{
      const {db,branchId}=await actor(req);
      const employeeId=req.params.employeeId;
      if(!id(employeeId))throw Error('BAD_INPUT');
      const [assignment,doc]=await Promise.all([
        db.collection(ASSIGNMENTS).doc(employeeId).get(),
        db.collection(EMPLOYEES).doc(employeeId).get()
      ]);
      const a=assignment.data(),data=doc.data();
      if(!doc.exists||a?.active!==true||a.employeeId!==employeeId||
         a.branchId!==branchId||(data?.branchId&&data.branchId!==branchId))
        throw Error('FORBIDDEN');
      const safe:Record<string,unknown>={id:employeeId};
      for(const field of SAFE_FIELDS)if(data?.[field]!==undefined)safe[field]=data[field];
      return res.json({employee:safe});
    }catch(e){return fail(res,e);}
  });
  return router;
}
