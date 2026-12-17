/**
 * Material Stock authorization: explicit functional grants only.
 * Separate device-view allowance is never a grant by itself.
 * No role/department bypass, and an explicit DENY always wins.
 */
export type MaterialAction = 'View'|'Create'|'Process'|'Edit'|'Print'|'Export';
export type MaterialDevice = 'desktop'|'tablet'|'phone';
type UserRecord = {
  active?:boolean; isApproved?:boolean;status?:string;
  userPermissions?:Record<string, Record<string, unknown>>;
  permissions?:Record<string,unknown>;
  deviceAccess?:Partial<Record<string,boolean>>;
  deviceViewAccess?:Partial<Record<string,Record<string,boolean>>>;
};
type UserOverride = {
  permissions?:Record<string,Partial<Record<string,unknown>>>;
  deviceAccess?:Partial<Record<string,boolean>>;
  deviceViewAccess?:Partial<Record<string,Record<string,boolean>>>;
  deviceOverrides?:Partial<Record<string,{
    modules?:Record<string,boolean>;
    actions?:Record<string,Partial<Record<string,boolean>>>;
  }>>;
};
const permit=(v:unknown)=>v===true||v==='allow';
const deny=(v:unknown)=>v===false||v==='deny'||v==='inherit';
const MODULE='Material Stock';
export function materialPermission(
  user:UserRecord|undefined,override:unknown,
  action:MaterialAction,device:MaterialDevice
):boolean{
  const rights=override as UserOverride|undefined;
  if(!user || user.active===false || user.isApproved!==true ||
     String(user.status||'').toLowerCase()==='inactive')return false;
  if(!['desktop','tablet','phone'].includes(device))return false;
  // Device-access and device-view restrictions cannot grant a missing action.
  if(user.deviceAccess?.[device]===false||rights?.deviceAccess?.[device]===false)return false;
  if(user.deviceViewAccess?.[device]?.material_stock===false)return false;
  if(rights?.deviceViewAccess?.[device]?.material_stock===false)return false;
  if(rights?.deviceOverrides?.[device]?.modules?.material_stock===false ||
     rights?.deviceOverrides?.[device]?.modules?.[MODULE]===false)return false;
  const scoped=rights?.deviceOverrides?.[device]?.actions?.[MODULE]?.[action];
  const userGrant=rights?.permissions?.[MODULE]?.[action];
  const direct=user.userPermissions?.[MODULE]?.[action];
  // Any explicit deny overrides every other source.
  if(deny(scoped)||deny(userGrant)||deny(direct))return false;
  if(action==='View' && user.permissions?.[MODULE]===false)return false;
  return permit(scoped)||permit(userGrant)||permit(direct)||
    (action==='View'&&user.permissions?.[MODULE]===true);
}
