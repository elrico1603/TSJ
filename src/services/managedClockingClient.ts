import {auth,MANAGED_FIREBASE_ENABLED} from '../firebase';
const env=(import.meta as unknown as {env?:Record<string,string>}).env||{};

export interface ManagedClockingEvent {
  eventId:string;
  employeeId:string;
  personalPin:string;
  expectedStatus:'In'|'Out'|'Break';
  expectedShiftCount:number;
  update:Record<string,unknown>;
}

/**
 * Fail-closed bridge to the existing protected Clocking backend.
 * Never silently fall back to an anonymous/browser Firestore mutation.
 * Enabling this client also requires the independently approved server
 * TSJ_CLOCKING_API_ENABLED and TSJ_CLOCKING_RULES_VERIFIED gates.
 */
/** Verify the existing four-digit employee PIN on the authenticated backend.
 * The backend checks both the user's branch assignment and the employee PIN.
 * This call never writes employee, Clocking or Payroll data.
 */
export async function verifyManagedClockingPin(
  employeeId:string,personalPin:string
):Promise<void>{
  if(!MANAGED_FIREBASE_ENABLED || env.VITE_TSJ_MANAGED_CLOCKING_API_ENABLED!=='true')
    throw Error('Managed Clocking is not enabled.');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(employeeId) || !/^[0-9]{4}$/.test(personalPin))
    throw Error('Invalid employee ID or PIN format.');
  const user=auth.currentUser;
  if(!user || user.isAnonymous)throw Error('Verified Firebase sign-in required.');
  const base=String(env.VITE_TSJ_MANAGED_USER_API_BASE_URL||'').replace(/\/+$/,'');
  if(!(env.VITE_TSJ_LOCAL_PC_TEST==='true' && base==='http://127.0.0.1:3000') &&
     !/^https:\/\/[^/]+$/.test(base))
    throw Error('Secure Clocking backend URL required.');
  const response=await fetch(base+'/api/clocking/verify-pin',{
    method:'POST',cache:'no-store',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+await user.getIdToken()},
    body:JSON.stringify({employeeId,personalPin})
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok || result?.verified!==true)
    throw Error(result?.error || 'Employee PIN was not verified by backend.');
}

export async function submitManagedClockingEvent(
  event:ManagedClockingEvent
):Promise<{applied:boolean;alreadyProcessed:boolean;employeeId:string}> {
  if(!MANAGED_FIREBASE_ENABLED || env.VITE_TSJ_MANAGED_CLOCKING_API_ENABLED!=='true')
    throw Error('Managed Clocking cutover is not enabled.');
  const user=auth.currentUser;
  if(!user||user.isAnonymous)
    throw Error('Verified Firebase sign-in is required for Clocking.');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(event.employeeId) ||
     !/^[A-Za-z0-9_-]{1,128}$/.test(event.eventId) ||
     !/^[0-9]{4}$/.test(event.personalPin) ||
     !['In','Out','Break'].includes(event.expectedStatus) ||
     !Number.isSafeInteger(event.expectedShiftCount) ||
     event.expectedShiftCount<0)
    throw Error('Invalid protected Clocking request.');
  const base=String(env.VITE_TSJ_MANAGED_USER_API_BASE_URL||'').replace(/\/+$/,'');
  if(!(env.VITE_TSJ_LOCAL_PC_TEST==='true' && base==='http://127.0.0.1:3000') &&
     !/^https:\/\/[^/]+$/.test(base))
    throw Error('Secure Clocking backend URL required.');
  const response=await fetch(base+'/api/clocking/events',{
    method:'POST',cache:'no-store',
    headers:{
      'Content-Type':'application/json',
      Authorization:'Bearer '+await user.getIdToken()
    },
    body:JSON.stringify(event)
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok || !result || result.employeeId!==event.employeeId ||
     result.applied!==true || result.alreadyProcessed!==false)
    throw Error(result?.error||'Clocking was not confirmed by protected backend.');
  return result;
}
