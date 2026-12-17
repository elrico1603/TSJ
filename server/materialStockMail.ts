/**
 * Materials-only Gmail sender. No Purchase Order sending authorization is reused.
 * The sender must be explicitly configured by a trusted administrator and have
 * a previously authorized durable Google OAuth credential on the backend.
 */
import { sessionStore } from './sessionStore';
import { gmailOAuthService, canSendLiveGmailServer } from './gmailOAuthService';
import { reportText, type ReportCount, type ReportMaterial } from '../src/services/materialStockReporting';

export const materialMailConfigured=()=>
  process.env.TSJ_MATERIAL_EMAIL_ENABLED==='true' &&
  process.env.TSJ_MATERIAL_EMAIL_VERIFIED==='I_VERIFIED_MATERIAL_EMAIL_SENDER' &&
  /^[a-zA-Z0-9_-]{1,128}$/.test(process.env.TSJ_MATERIAL_SENDER_USER_ID||'') &&
  /^[a-z0-9._%+-]+@tsjoinery\.co\.za$/.test((process.env.TSJ_MATERIAL_SENDER_EMAIL||'').toLowerCase());

export async function sendMaterialReport(
  count:ReportCount,materials:ReportMaterial[],
  request?:unknown,
  dependencies:{getCredential?:typeof sessionStore.getCredential,
    refresh?:typeof gmailOAuthService.refreshAccessToken,
    fetchImpl?:typeof fetch,
    productionSafety?:()=>boolean}={}
):Promise<{id:string;recipient:string;sender:string}>{
  if(!materialMailConfigured())throw Error('MATERIAL_MAIL_UNAVAILABLE');
  const canSend=dependencies.productionSafety||(()=>canSendLiveGmailServer(request));
  if(!canSend())throw Error('MATERIAL_MAIL_UNAVAILABLE');
  const sender=(process.env.TSJ_MATERIAL_SENDER_EMAIL||'').trim().toLowerCase();
  const senderId=process.env.TSJ_MATERIAL_SENDER_USER_ID!;
  const recipient='frans@tsjoinery.co.za';
  const getCredential=dependencies.getCredential||sessionStore.getCredential.bind(sessionStore);
  const cred=await getCredential(senderId);
  if(!cred||cred.status!=='active'||!cred.encryptedRefreshToken||
     cred.googleEmail.trim().toLowerCase()!==sender ||
     cred.userId!==senderId)throw Error('MATERIAL_MAIL_UNAVAILABLE');
  const refresh=dependencies.refresh||gmailOAuthService.refreshAccessToken.bind(gmailOAuthService);
  const {accessToken}=await refresh(cred.encryptedRefreshToken);
  if(!accessToken)throw Error('MATERIAL_MAIL_UNAVAILABLE');
  const subject='TimberSmith Material Stock - '+count.month;
  const report=reportText(count,materials);
  // Base64 attachment-safe body; Gmail requires base64url of the entire RFC 5322 message.
  const mime=[
    'From: '+sender,'To: '+recipient,'Subject: '+subject,
    'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64','',
    Buffer.from(report,'utf8').toString('base64')
  ].join('\r\n');
  const response=await (dependencies.fetchImpl||fetch)(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{
      method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},
      body:JSON.stringify({raw:Buffer.from(mime,'utf8').toString('base64url')})
    });
  if(!response.ok)throw Error('MATERIAL_MAIL_PROVIDER_REJECTED');
  const data=await response.json() as {id?:string};
  if(!data.id||typeof data.id!=='string')throw Error('MATERIAL_MAIL_PROVIDER_UNCONFIRMED');
  return {id:data.id,recipient,sender};
}
