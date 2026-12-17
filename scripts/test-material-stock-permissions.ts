import assert from 'node:assert/strict';
import { materialPermission } from '../server/materialStockPermissions';
const user={id:'SID',active:true,isApproved:true,status:'active',
 userPermissions:{'Material Stock':{View:'allow',Create:'allow',Process:'allow',Edit:'deny',Print:'allow',Export:'allow'}}};
const right={permissions:{'Material Stock':{View:'allow',Process:'allow'}}};
assert.equal(materialPermission(user,right,'View','tablet'),true);
assert.equal(materialPermission(user,right,'Process','tablet'),true);
assert.equal(materialPermission(user,right,'Edit','tablet'),false);
assert.equal(materialPermission({...user,isApproved:false},right,'View','tablet'),false);
assert.equal(materialPermission({...user,active:false},right,'View','tablet'),false);
assert.equal(materialPermission(user,{...right,deviceAccess:{tablet:false}},'Process','tablet'),false);
assert.equal(materialPermission(user,{...right,deviceViewAccess:{tablet:{material_stock:false}}},'Process','tablet'),false);
assert.equal(materialPermission(user,{...right,deviceOverrides:{tablet:{modules:{material_stock:false}}}},'Process','tablet'),false);
assert.equal(materialPermission(user,{...right,deviceOverrides:{tablet:{actions:{'Material Stock':{Process:false}}}}},'Process','tablet'),false);
assert.equal(materialPermission(user,{permissions:{'Material Stock':{Process:'deny'}}},'Process','tablet'),false);
assert.equal(materialPermission({isApproved:true,active:true},undefined,'View','desktop'),false);
assert.equal(materialPermission(user,undefined,'Edit','desktop'),false);
assert.equal(materialPermission({...user,userPermissions:{'Material Stock':{View:'inherit'}}},right,'View','tablet'),false);
console.log('PASS | material stock server permission default deny, explicit deny, device and approved user checks');
