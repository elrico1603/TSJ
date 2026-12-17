import assert from 'node:assert/strict';
import {materialMailConfigured,sendMaterialReport} from '../server/materialStockMail';
process.env.TSJ_MATERIAL_EMAIL_ENABLED='true';
process.env.TSJ_MATERIAL_EMAIL_VERIFIED='I_VERIFIED_MATERIAL_EMAIL_SENDER';
process.env.TSJ_MATERIAL_SENDER_USER_ID='usr-test-sender';
process.env.TSJ_MATERIAL_SENDER_EMAIL='reporting@tsjoinery.co.za';
assert.equal(materialMailConfigured(),true);
const count={month:'2026-12',submittedBy:'Sidwell',submittedAt:'2026-12-17T10:00:00Z',
 rows:[{materialId:'oak',previous:6,quantity:4}],revisions:[]};
const materials=[{id:'oak',description:'Oak Boards',size:'20mm',unit:'boards'}];
let sent=false, raw='';
const deps={
  productionSafety:()=>true,
  getCredential:async(_id:string)=>({
    userId:'usr-test-sender',googleEmail:'reporting@tsjoinery.co.za',
    encryptedRefreshToken:'encrypted-test-value',employeeEmail:'reporting@tsjoinery.co.za',
    createdAt:0,updatedAt:0,status:'active' as const
  }),
  refresh:async(_:string)=>({accessToken:'test-token',expiresIn:3600}),
  fetchImpl:(async(_url:string,opts:RequestInit)=>{
    sent=true;
    const request=JSON.parse(String(opts.body));
    raw=Buffer.from(request.raw,'base64url').toString('utf8');
    return {ok:true,json:async()=>({id:'gmail-message-id'})} as Response;
  }) as typeof fetch
};
const sentResult=await sendMaterialReport(count,materials,undefined,deps);
assert.equal(sentResult.id,'gmail-message-id');
assert.equal(sentResult.recipient,'frans@tsjoinery.co.za');
assert.equal(sent,true);
assert.match(raw,/Oak Boards|T2Fr/); // RFC 5322 encoded body, with metadata.
assert.match(raw,/To: frans@tsjoinery.co.za/);
assert.match(raw,/From: reporting@tsjoinery.co.za/);
await assert.rejects(()=>sendMaterialReport(count,materials,undefined,{
  ...deps,productionSafety:()=>false
}),/MATERIAL_MAIL_UNAVAILABLE/);
process.env.TSJ_MATERIAL_EMAIL_ENABLED='false';
assert.equal(materialMailConfigured(),false);
console.log('PASS | Materials Gmail sender guard, manual delivery and provider-confirmed message ID');
