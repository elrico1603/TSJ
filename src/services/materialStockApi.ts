import { materialAuth } from './materialStockAuth';
import type { MaterialItem, MaterialCountRecord } from '../../server/materialStockCore';

/**
 * Dedicated authenticated Material Stock API client.
 * Never writes to Firestore directly or trusts browser-only roles.
 * Configuration must point to the separately deployed backend.
 */
const env = (import.meta as unknown as {env:Record<string,string|undefined>}).env;
const base = (env.VITE_MATERIAL_STOCK_API_BASE_URL || '').replace(/\/$/,'');
export const materialApiConfigured = () => {
  const validUrl=/^https:\/\//.test(base) ||
    /^http:\/\/localhost(?::\d+)?/.test(base) ||
    /^http:\/\/127\.0\.0\.1(?::\d+)?/.test(base);
  if(!base || !validUrl)return false;
  if(typeof window!=='undefined'){
    const host=window.location.hostname.toLowerCase();
    const preview=host.includes('deploy-preview-')||host.includes('branch-');
    if(preview && env.VITE_MATERIAL_PREVIEW_BACKEND_ALLOWED!=='I_VERIFIED_ISOLATED_STAGING')return false;
    if(['localhost','127.0.0.1'].includes(host)&&
       !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/.test(base)&&
       env.VITE_MATERIAL_PREVIEW_BACKEND_ALLOWED!=='I_VERIFIED_ISOLATED_STAGING')return false;
  }
  return true;
};
export type Device = 'phone'|'tablet'|'desktop';
async function call<T>(path:string,device:Device,method:'GET'|'POST'='GET',payload?:unknown):Promise<T>{
  if(!materialApiConfigured())throw Error('MATERIAL_BACKEND_UNCONFIGURED');
  const user=materialAuth.currentUser;
  if(!user || user.isAnonymous || !user.emailVerified)throw Error('MATERIAL_VERIFIED_LOGIN_REQUIRED');
  const token=await user.getIdToken();
  const response=await fetch(base+'/api/material-stock'+path,{
    method,
    headers:{Authorization:'Bearer '+token,'X-TSJ-Device':device,...(payload?{'Content-Type':'application/json'}:{})},
    ...(payload?{body:JSON.stringify(payload)}:{}),
    credentials:'omit',
    cache:'no-store'
  });
  const result=await response.json().catch(()=>({error:'Backend returned an invalid response.'}));
  if(!response.ok)throw Error(result.error||'MATERIAL_API_FAILED');
  return result as T;
}
export const materialStockApi={
  read:(device:Device)=>call<{materials:MaterialItem[];counts:MaterialCountRecord[]}>('/state',device),
  add:(data:{description:string;size:string;unit:string;minimum:number},device:Device)=>
    call<{material:MaterialItem}>('/materials',device,'POST',data),
  submit:(month:string,rows:{materialId:string;quantity:number}[],device:Device)=>
    call<{count:MaterialCountRecord;emailStatus:string}>('/counts/'+encodeURIComponent(month),device,'POST',{rows}),
  email:(month:string,device:Device)=>
    call<{status:'sent';recipient:string;deliveredAt:string}>(
      '/counts/'+encodeURIComponent(month)+'/email',device,'POST',{}),
  correct:(month:string,materialId:string,quantity:number,reason:string,device:Device)=>
    call<{count:MaterialCountRecord}>('/counts/'+encodeURIComponent(month)+'/correct',device,'POST',{materialId,quantity,reason})
};
