/**
 * READ-ONLY account classification. Outputs aggregate counts, never PII.
 * PowerShell: $env:TSJ_IDENTITY_AUDIT_PROJECT = 'timbersmithapp'
 * node scripts/audit-production-account-classification.mjs --read-only
 * No migration, user or permissions writes; no Clocking/Payroll reads.
 */
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';

const projectId='timbersmithapp';
if(process.argv.length!==3 || process.argv[2]!=='--read-only' ||
  process.env.TSJ_IDENTITY_AUDIT_PROJECT!==projectId ||
  process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  (process.env.GOOGLE_CLOUD_PROJECT && process.env.GOOGLE_CLOUD_PROJECT!==projectId) ||
  (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT!==projectId))
  throw Error('Requires --read-only and explicit production project, without emulators.');

const app=initializeApp({projectId},'tsj-account-classification-readonly');
const db=getFirestore(app),auth=getAuth(app);
const profilePath='artifacts/timbersmith-terminal-v1/private/users/active';
const lower=v=>typeof v==='string'?v.trim().toLowerCase():'';
const bump=(o,k)=>{o[k]=(o[k]||0)+1;};
const provider=v=>['password','google.com','phone','anonymous'].includes(v)?v:(v?'other':'unknown');
try {
  // Read existing profiles only; store locally for matching, never output identities.
  const snap=await db.collection(profilePath).get();
  const byUid=new Map(),byEmail=new Map();
  for(const doc of snap.docs){
    const p=doc.data();
    if(typeof p.firebaseUid==='string' && p.firebaseUid){
      const matches=byUid.get(p.firebaseUid)||[];
      matches.push({id:doc.id,p});byUid.set(p.firebaseUid,matches);
    }
    if(lower(p.email)){
      const matches=byEmail.get(lower(p.email))||[];
      matches.push({id:doc.id,p});byEmail.set(lower(p.email),matches);
    }
  }
  const counts={
    firebaseAccounts:0,disabledAccounts:0,
    emailAccounts:0,noEmailAccounts:0,phoneNumberAccounts:0,
    emailWithoutProviderData:0,noEmailWithoutProviderData:0,
    noEmailWithProviderData:0,multiProviderAccounts:0,
    linkedAccounts:0,missingIdentityLinks:0,invalidIdentityLinks:0,
    uniqueLegacyProfileUidMatches:0,uniqueLegacyProfileEmailMatches:0,
    ambiguousLegacyProfileMatches:0,noLegacyProfileMatch:0,
    matchedProfilesMissingBranch:0,matchedProfilesMissingRole:0,
    matchedProfilesInactiveOrUnapproved:0,legacyProfileDocuments:snap.size
  };
  const authProviderCounts={};
  let pageToken;
  do{
    const page=await auth.listUsers(250,pageToken);
    if(counts.firebaseAccounts+page.users.length>5000)
      throw Error('Safety limit exceeded: 5000 accounts.');
    for(const u of page.users){
      counts.firebaseAccounts++;
      if(u.disabled)counts.disabledAccounts++;
      if(u.email)counts.emailAccounts++;else counts.noEmailAccounts++;
      if(u.phoneNumber)counts.phoneNumberAccounts++;
      if(u.providerData.length>1)counts.multiProviderAccounts++;
      if(u.email && !u.providerData.length)counts.emailWithoutProviderData++;
      if(!u.email && !u.providerData.length)counts.noEmailWithoutProviderData++;
      if(!u.email && u.providerData.length)counts.noEmailWithProviderData++;
      const providers=u.providerData.map(x=>provider(x.providerId));
      for(const p of new Set(providers.length?providers:['none-listed']))
        bump(authProviderCounts,p);
      const link=await db.collection('authUserLinks').doc(u.uid).get();
      if(!link.exists)counts.missingIdentityLinks++;
      else{
        const v=link.data()||{};
        if(v.uid===u.uid && v.active===true &&
           lower(v.email)===lower(u.email) && typeof v.profileId==='string' &&
           v.profileId.length>0 && !v.profileId.includes('/'))counts.linkedAccounts++;
        else counts.invalidIdentityLinks++;
      }
      const uidMatches=byUid.get(u.uid)||[];
      const emailMatches=u.email?byEmail.get(lower(u.email))||[]:[];
      const candidates=new Map([...uidMatches,...emailMatches].map(x=>[x.id,x]));
      if(candidates.size===0){counts.noLegacyProfileMatch++;continue;}
      if(candidates.size!==1){counts.ambiguousLegacyProfileMatches++;continue;}
      const [{p}]=[...candidates.values()];
      if((p.firebaseUid && p.firebaseUid!==u.uid) ||
         (p.email && lower(p.email)!==lower(u.email))){
        counts.ambiguousLegacyProfileMatches++;continue;
      }
      if(uidMatches.length===1)counts.uniqueLegacyProfileUidMatches++;
      else counts.uniqueLegacyProfileEmailMatches++;
      if(!p.branchId)counts.matchedProfilesMissingBranch++;
      if(!p.roleId)counts.matchedProfilesMissingRole++;
      if(p.active!==true || p.isApproved!==true)
        counts.matchedProfilesInactiveOrUnapproved++;
    }
    pageToken=page.pageToken;
  }while(pageToken);
  console.log(JSON.stringify({
    project:projectId,
    audit:'read-only auth and legacy profile classification',
    inspectedAt:new Date().toISOString(),counts,authProviderCounts,
    warnings:[
      'Profile matches are only candidate evidence; never automatic approval.',
      'No role, branch, account type, or permissions are assigned by this script.',
      'No email and no providerData are NOT proof of anonymous or kiosk identity.',
      'Kiosk identities and remaining browser Firestore paths need separate review.'
    ]
  },null,2));
}finally{await deleteApp(app);}
