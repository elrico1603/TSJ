import {auth,MANAGED_FIREBASE_ENABLED} from '../firebase';
const env=(import.meta as unknown as {env?:Record<string,string>}).env||{};

/**
 * Managed enrollment is authenticated, opt-in and never falls back to the
 * legacy browser Firestore mutations after an API failure.
 */
export async function managedEmployeeMutation(
  path:string,payload:unknown
):Promise<{success:true;id:string}>{
  if(!MANAGED_FIREBASE_ENABLED||env.VITE_TSJ_MANAGED_EMPLOYEES_API_ENABLED!=='true')
    throw Error('Managed employee administration is not enabled.');
  const user=auth.currentUser;
  if(!user||user.isAnonymous)throw Error('Verified Firebase sign-in required.');
  const base=String(env.VITE_TSJ_MANAGED_USER_API_BASE_URL||'').replace(/\/+$/,'');
  if(!(env.VITE_TSJ_LOCAL_PC_TEST==='true'&&base==='http://127.0.0.1:3000')&&
    !/^https:\/\/[^/]+$/.test(base))throw Error('Secure Employee Management backend URL required.');
  const response=await fetch(base+'/api/managed-employees'+path,{
    method:'POST',cache:'no-store',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+await user.getIdToken()},
    body:JSON.stringify(payload)
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok||result?.success!==true||typeof result.id!=='string')
    throw Error(result?.error||'Employee change not confirmed by backend.');
  return result;
}

/** Manager-only employee edit fields, fetched from the protected API. */
export async function managedEmployeeEditDetail(employeeId:string):Promise<Record<string,unknown>>{
  if(!MANAGED_FIREBASE_ENABLED||env.VITE_TSJ_MANAGED_EMPLOYEES_API_ENABLED!=='true')
    throw Error('Managed employee administration is not enabled.');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(employeeId))throw Error('Invalid employee ID.');
  const user=auth.currentUser;
  if(!user||user.isAnonymous)throw Error('Verified Firebase sign-in required.');
  const base=String(env.VITE_TSJ_MANAGED_USER_API_BASE_URL||'').replace(/\/+$/,'');
  if(!(env.VITE_TSJ_LOCAL_PC_TEST==='true'&&base==='http://127.0.0.1:3000')&&
    !/^https:\/\/[^/]+$/.test(base))throw Error('HTTPS employee backend required.');
  const response=await fetch(base+'/api/managed-employees/'+encodeURIComponent(employeeId)+'/edit',{
    cache:'no-store',headers:{Authorization:'Bearer '+await user.getIdToken()}
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result?.employee)throw Error(result?.error||'Employee edit details unavailable.');
  return result.employee;
}
