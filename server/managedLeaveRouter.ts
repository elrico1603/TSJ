/**
 * Managed Leave API — canonical identity + employee assignment + branch gated.
 * NO fallback to browser Firestore; remains disabled until live identity mapping
 * and dedicated rules cutover are approved.
 */
import {Router,type Request,type Response} from 'express';
import type {Firestore} from 'firebase-admin/firestore';
import {randomUUID} from 'node:crypto';
import {getServerFirestore,isolatedFirebase} from './firebaseAdmin';
import {firebaseIdentityService,type ResolvedIdentity} from './firebaseIdentityService';

const LEAVES='artifacts/timbersmith-terminal-v1/public/leave_requests/items';
const EMPLOYEES='artifacts/timbersmith-terminal-v1/public/data/employees';
const ASSIGNMENTS='artifacts/timbersmith-terminal-v1/private/clocking/employee_branches';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const allowed=(v:unknown)=>v==='allow'||v===true;
const types=new Set(['Annual Leave','Sick Leave','Family Responsibility','Maternity / Paternity','Unpaid Leave','Study Leave']);
export function managedLeaveEnabled():boolean{
  return process.env.TSJ_MANAGED_LEAVE_API_ENABLED==='true'&&
    (isolatedFirebase||process.env.TSJ_MANAGED_RULES_VERIFIED==='I_VERIFIED_MANAGED_IDENTITY_ACCESS');
}
type Access={db:Firestore;identity:ResolvedIdentity;branchId:string;canManage:boolean};
export type LeaveDeps={database?:()=>Firestore;resolveIdentity?:(token:string)=>Promise<ResolvedIdentity>};
const validDate=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
  !Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function managedWorkingDays(start:string,end:string){
  if(!validDate(start)||!validDate(end)||start>end)return -1;
  const day=new Date(start+'T12:00:00Z'),last=new Date(end+'T12:00:00Z');let n=0;
  for(;day<=last;day.setUTCDate(day.getUTCDate()+1)){
    if(day.getUTCDay()!==0&&day.getUTCDay()!==6)n++;
    if(n>366)return -1;
  }
  return n;
}
export function createManagedLeaveRouter(deps:LeaveDeps={}):Router{
  const router=Router();
  router.use((_req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(!managedLeaveEnabled())return res.status(503).json({error:'Managed Leave API disabled.'});
    next();
  });
  async function access(req:Request,action:'View'|'Create'|'Edit'|'Delete'|'Approve'):Promise<Access>{
    const token=/^Bearer (\S+)$/.exec(req.header('Authorization')||'')?.[1];
    if(!token||token.length>8192)throw Error('UNAUTHORIZED');
    const identity=await (deps.resolveIdentity||((t:string)=>firebaseIdentityService.resolveToken(t)))(token).catch(()=>null);
    if(!identity)throw Error('UNAUTHORIZED');
    const db=(deps.database||getServerFirestore)();
    const snap=await db.collection('userPermissionOverrides').doc(identity.profileId).get(),o=snap.data();
    if(!o||o.userId!==identity.profileId||o.userEmail!==identity.email||
      !allowed(o.permissions?.['Leave Management']?.[action])||
      !id(o.branchId))throw Error('FORBIDDEN');
    return {db,identity,branchId:o.branchId,
      canManage:allowed(o.permissions?.['Leave Management']?.Approve)||allowed(o.permissions?.['Leave Management']?.Edit)};
  }
  async function verifyEmployee(a:Access,employeeId:string){
    const [snap,assignment]=await Promise.all([
      a.db.collection(EMPLOYEES).doc(employeeId).get(),
      a.db.collection(ASSIGNMENTS).doc(employeeId).get()
    ]);
    const employee=snap.data(),link=assignment.data();
    // Existing employee records may not contain branchId. Require verified
    // canonical assignment instead of mutating legacy employee records.
    if(!snap.exists||link?.active!==true||link.employeeId!==employeeId||
       link.branchId!==a.branchId||
       (employee?.branchId && employee.branchId!==a.branchId))
      throw Error('FORBIDDEN');
    return employee!;
  }
  async function ownedLeave(a:Access,leaveId:string){
    const ref=a.db.collection(LEAVES).doc(leaveId),snapshot=await ref.get();
    if(!snapshot.exists)throw Error('NOT_FOUND');
    const value=snapshot.data()!;
    if(!id(value.employeeId))throw Error('FORBIDDEN');
    await verifyEmployee(a,value.employeeId);
    return {ref,value};
  }
  function fail(res:Response,error:unknown){
    const code=error instanceof Error?error.message:'';
    const status=code==='UNAUTHORIZED'?401:code==='FORBIDDEN'?403:code==='NOT_FOUND'?404:
      code==='BAD_INPUT'?400:503;
    return res.status(status).json({error:status===401?'Verified Firebase identity required.':
      status===403?'Explicit Leave permission and verified employee branch required.':
      status===404?'Leave request not found.':status===400?'Invalid Leave request.':'Leave service unavailable.'});
  }
  router.get('/',async(req,res)=>{
    try{
      const a=await access(req,'View');
      const docs=await a.db.collection(LEAVES).limit(500).get();
      const ids=[...new Set(docs.docs.map(d=>d.data().employeeId).filter(id))];
      const refs=ids.map(x=>a.db.collection(ASSIGNMENTS).doc(x));
      const assignments=refs.length?await a.db.getAll(...refs):[];
      const branches=new Map(ids.map((x,i)=>[x,
        assignments[i]?.data()?.active===true&&assignments[i]?.data()?.employeeId===x
          ? assignments[i]?.data()?.branchId:null]));
      // A non-manager may only see their own leave. Branch access alone must
      // never reveal other employees' medical/leave reasons.
      const employeeDocs=ids.length
        ? await a.db.getAll(...ids.map(x=>a.db.collection(EMPLOYEES).doc(x))):[];
      const owners=new Map(ids.map((x,i)=>[x,employeeDocs[i]?.data()?.firebaseUid]));
      const records=docs.docs.filter(d=>
        branches.get(d.data().employeeId)===a.branchId &&
        (a.canManage || owners.get(d.data().employeeId)===a.identity.uid))
        .map(d=>{const {personalCode,attachmentUrl,...safe}=d.data();return {...safe,id:d.id};});
      return res.json({requests:records});
    }catch(e){return fail(res,e);}
  });
  router.post('/',async(req,res)=>{
    try{
      const x=req.body||{};
      if(!id(x.employeeId)||!types.has(x.leaveType)||
        typeof x.reason!=='string'||x.reason.length>2000||
        x.attachmentName!==undefined&&x.attachmentName!==null&&
          (typeof x.attachmentName!=='string'||x.attachmentName.length>200)||
        managedWorkingDays(x.startDate,x.endDate)<0)throw Error('BAD_INPUT');
      const a=await access(req,'Create');
      const employee=await verifyEmployee(a,x.employeeId);
      // Employee identity must map to the canonical profile. Managers cannot
      // invent employees or submit on their behalf without separate design.
      if(employee.firebaseUid!==a.identity.uid)throw Error('FORBIDDEN');
      const now=new Date().toISOString(),days=managedWorkingDays(x.startDate,x.endDate);
      const recordId='LV-'+randomUUID();
      const record={
        id:recordId,employeeId:x.employeeId,
        employeeName:String(employee.name||''),employeeSurname:String(employee.surname||''),
        employeeRole:String(employee.role||''),leaveType:x.leaveType,
        startDate:x.startDate,endDate:x.endDate,totalDays:days,
        reason:x.reason,attachmentUrl:null,
        attachmentName:x.attachmentName||null,
        status:'Pending',submittedAt:now,fiscalYear:Number(x.startDate.slice(0,4)),
        branchId:a.branchId,submittedByUid:a.identity.uid
      };
      await a.db.collection(LEAVES).doc(recordId).create(record);
      return res.status(201).json({request:record});
    }catch(e){return fail(res,e);}
  });
  router.post('/:id/status',async(req,res)=>{
    try{
      if(!id(req.params.id)||!['Approved','Rejected'].includes(req.body?.status)||
        (req.body?.comments!==undefined&&
          (typeof req.body.comments!=='string'||req.body.comments.length>2000)))throw Error('BAD_INPUT');
      const a=await access(req,'Approve');
      const {ref,value}=await ownedLeave(a,req.params.id);
      if(value.status!=='Pending')throw Error('FORBIDDEN');
      const patch={status:req.body.status,comments:req.body.comments||'',
        reviewedAt:new Date().toISOString(),reviewedBy:a.identity.name||a.identity.profileId};
      await a.db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(!snap.exists||snap.data()?.status!=='Pending')throw Error('FORBIDDEN');
        tx.update(ref,patch);
      });
      return res.json({request:{...value,...patch}});
    }catch(e){return fail(res,e);}
  });
  router.delete('/:id',async(req,res)=>{
    try{
      if(!id(req.params.id))throw Error('BAD_INPUT');
      const a=await access(req,'Delete');
      const {ref,value}=await ownedLeave(a,req.params.id);
      if(value.status!=='Pending')throw Error('FORBIDDEN');
      await a.db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(!snap.exists||snap.data()?.status!=='Pending')throw Error('FORBIDDEN');
        tx.delete(ref);
      });
      return res.json({success:true});
    }catch(e){return fail(res,e);}
  });
  return router;
}
