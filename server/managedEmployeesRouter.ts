/**
 * Managed Employee Management — read-only branch-scoped identity-protected API.
 * Employee mutations, Clocking and Payroll remain on the existing approved
 * paths until an independently tested migration is authorized.
 */
import {Router,type Request,type Response} from 'express';
import {randomUUID} from 'node:crypto';
import type {Firestore,Transaction,DocumentReference} from 'firebase-admin/firestore';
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
  async function actor(req:Request,action='View',module='Employer Registration'){
    const token=/^Bearer (\S+)$/.exec(req.header('Authorization')||'')?.[1];
    if(!token||token.length>8192)throw Error('UNAUTHORIZED');
    const identity=await (deps.resolveIdentity||((s:string)=>firebaseIdentityService.resolveToken(s)))(token).catch(()=>null);
    if(!identity)throw Error('UNAUTHORIZED');
    const db=(deps.database||getServerFirestore)();
    const snap=await db.collection('userPermissionOverrides').doc(identity.profileId).get();
    const o=snap.data();
    if(!o||o.userId!==identity.profileId||o.userEmail!==identity.email||
      !id(o.branchId)||!allow(o.permissions?.[module]?.[action]))throw Error('FORBIDDEN');
    return {db,branchId:o.branchId,profileId:identity.profileId};
  }
  function fail(res:Response,e:unknown){
    const s=e instanceof Error?e.message:'';
    const status=s==='UNAUTHORIZED'?401:s==='FORBIDDEN'?403:s==='BAD_INPUT'?400:
      s==='NOT_FOUND'?404:s==='CONFLICT'?409:503;
    return res.status(status).json({error:status===401?'Verified Firebase authentication required.':
      status===403?'Branch and Employer Registration View permission required.':
      status===400?'Invalid employee profile input.':status===404?'Employee record not found.':
      status===409?'Employee record changed or conflicts with existing assignment.':'Employee operation unavailable.'});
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
  router.get('/:employeeId/edit',async(req,res)=>{
    try{
      const {db,branchId}=await actor(req,'Edit');
      const employeeId=req.params.employeeId;
      if(!id(employeeId))throw Error('BAD_INPUT');
      await verifiedEmployee(db,branchId,employeeId);
      const doc=await db.collection(EMPLOYEES).doc(employeeId).get();
      const data=doc.data()||{};
      const detail:Record<string,unknown>={id:employeeId};
      // Only managers with Employer Registration Edit may retrieve these PII
      // fields. Never return PINs, clock credentials, wages or history.
      for(const key of ['name','surname','address','idNumber','taxNumber',
        'uifNumber','contactNumber','dateStarted','photo']){
        if(data[key]!==undefined)detail[key]=data[key];
      }
      return res.json({employee:detail});
    }catch(e){return fail(res,e);}
  });
  const PROFILE_FIELDS=['name','surname','address','idNumber','taxNumber',
    'uifNumber','contactNumber','personalCode','dateStarted','photo'] as const;
  function validatedProfile(payload:unknown){
    if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('BAD_INPUT');
    const src=payload as Record<string,unknown>,out:Record<string,unknown>={};
    if(typeof src.name!=='string'||!src.name.trim()||src.name.length>100||
       typeof src.surname!=='string'||!src.surname.trim()||src.surname.length>100)
       throw Error('BAD_INPUT');
    for(const field of PROFILE_FIELDS){
      const v=src[field];
      if(v===undefined)continue;
      if(v!==null&& (typeof v!=='string'||v.length>(field==='photo'?200000:300)))
        throw Error('BAD_INPUT');
      out[field]=v;
    }
    // Do not permit changes to shifts, breaks, wages, operational status,
    // clocking credentials, branch, user permissions or employee IDs here.
    return out;
  }
  async function verifiedEmployee(db:Firestore,branchId:string,employeeId:string){
    const [record,assignment]=await Promise.all([
      db.collection(EMPLOYEES).doc(employeeId).get(),
      db.collection(ASSIGNMENTS).doc(employeeId).get()]);
    const a=assignment.data(),data=record.data();
    if(!record.exists)throw Error('NOT_FOUND');
    if(a?.active!==true||a.employeeId!==employeeId||a.branchId!==branchId||
       (data?.branchId&&data.branchId!==branchId))throw Error('FORBIDDEN');
    return {ref:record.ref,assignment:assignment.ref};
  }
  async function confirmScope(tx:Transaction,ref:DocumentReference,assignment:DocumentReference,
    employeeId:string,branchId:string){
    const [snap,linked]=await Promise.all([tx.get(ref),tx.get(assignment)]);
    const a=linked.data();
    if(!snap.exists)throw Error('NOT_FOUND');
    if(a?.active!==true||a.employeeId!==employeeId||a.branchId!==branchId||
       (snap.data()?.branchId&&snap.data()?.branchId!==branchId))throw Error('FORBIDDEN');
    return snap;
  }
  router.post('/',async(req,res)=>{
    try{
      const {db,branchId,profileId}=await actor(req,'Create');
      const profile=validatedProfile(req.body?.profile);
      const code=String(profile.personalCode||'').trim();
      if(!/^[A-Za-z0-9_-]{3,16}$/.test(code))throw Error('BAD_INPUT');
      const branch=await db.collection('branches').doc(branchId).get();
      if(!branch.exists||branch.data()?.status!=='active')throw Error('FORBIDDEN');
      const employeeId='EMP-'+randomUUID(),now=new Date().toISOString();
      const ref=db.collection(EMPLOYEES).doc(employeeId);
      const assignment=db.collection(ASSIGNMENTS).doc(employeeId);
      const codeRef=db.collection('artifacts/timbersmith-terminal-v1/private/clocking/personal_codes').doc(code);
      await db.runTransaction(async tx=>{
        const [e,a,branchSnap,codeSnap,duplicate]=await Promise.all([
          tx.get(ref),tx.get(assignment),tx.get(db.collection('branches').doc(branchId)),
          tx.get(codeRef),tx.get(db.collection(EMPLOYEES).where('personalCode','==',code).limit(1))]);
        if(e.exists||a.exists||codeSnap.exists||!duplicate.empty)throw Error('CONFLICT');
        if(!branchSnap.exists||branchSnap.data()?.status!=='active')throw Error('FORBIDDEN');
        tx.create(ref,{...profile,personalCode:code,id:employeeId,branchId,
          role:'Artisan',status:'Out',isArchived:false,
          todayHours:0,yesterdayHours:0,weeklyHours:0,monthlyHours:0,
          shifts:[],history:[],breaks:[],createdAt:now,createdBy:profileId});
        tx.create(assignment,{employeeId,branchId,active:true,
          createdAt:now,updatedAt:now,updatedBy:profileId});
        // Durable uniqueness claim for future enrollments. Existing legacy
        // personal codes are checked above before any transaction writes.
        tx.create(codeRef,{employeeId,createdAt:now});
      });
      return res.status(201).json({success:true,id:employeeId});
    }catch(e){return fail(res,e);}
  });
  router.post('/:employeeId/profile',async(req,res)=>{
    try{
      const {db,branchId}=await actor(req,'Edit');
      if(!id(req.params.employeeId))throw Error('BAD_INPUT');
      const profile=validatedProfile(req.body?.profile);
      // Personal codes and existing clock PINs are managed separately; ordinary
      // profile edits cannot silently rotate Clocking credentials.
      delete profile.personalCode;
      const {ref,assignment}=await verifiedEmployee(db,branchId,req.params.employeeId);
      await db.runTransaction(async tx=>{
        const snap=await confirmScope(tx,ref,assignment,req.params.employeeId,branchId);
        if(snap.data()?.isArchived===true)throw Error('CONFLICT');
        tx.update(ref,profile);
      });
      return res.json({success:true,id:req.params.employeeId});
    }catch(e){return fail(res,e);}
  });
  router.post('/:employeeId/archive',async(req,res)=>{
    try{
      const {db,branchId,profileId}=await actor(req,'Edit','Archive Profiles');
      const employeeId=req.params.employeeId;
      if(!id(employeeId)||typeof req.body?.reason!=='string'||
         !req.body.reason.trim()||req.body.reason.length>500)throw Error('BAD_INPUT');
      const {ref,assignment}=await verifiedEmployee(db,branchId,employeeId);
      await db.runTransaction(async tx=>{
        const snap=await confirmScope(tx,ref,assignment,employeeId,branchId);
        if(snap.data()?.isArchived===true||
           snap.data()?.isClockedIn===true||['In','Break'].includes(snap.data()?.status))
           throw Error('CONFLICT');
        // Archive state only. Never rewrite attendance, PINs or payroll fields.
        tx.update(ref,{isArchived:true,status:'Archived',
          archiveReason:req.body.reason,archiveDate:new Date().toISOString().slice(0,10),
          archivedBy:profileId});
      });
      return res.json({success:true,id:employeeId});
    }catch(e){return fail(res,e);}
  });
  router.post('/:employeeId/unarchive',async(req,res)=>{
    try{
      const {db,branchId}=await actor(req,'Edit','Archive Profiles');
      if(!id(req.params.employeeId))throw Error('BAD_INPUT');
      const {ref,assignment}=await verifiedEmployee(db,branchId,req.params.employeeId);
      await db.runTransaction(async tx=>{
        const snap=await confirmScope(tx,ref,assignment,req.params.employeeId,branchId);
        if(snap.data()?.isArchived!==true)throw Error('CONFLICT');
        tx.update(ref,{isArchived:false,status:'Out',archiveReason:null,archiveDate:null});
      });
      return res.json({success:true,id:req.params.employeeId});
    }catch(e){return fail(res,e);}
  });
  return router;
}
