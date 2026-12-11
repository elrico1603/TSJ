import {spawn} from 'node:child_process';

const env={...process.env,TSJ_LOCAL_PC_TEST:'true',FIREBASE_PROJECT_ID:'timbersmith-staging',
  GOOGLE_CLOUD_PROJECT_ID:'timbersmith-staging',FIRESTORE_EMULATOR_HOST:'127.0.0.1:8085',
  FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099'};
const hub=await fetch('http://127.0.0.1:4400/emulators',{signal:AbortSignal.timeout(5000)}).then(r=>r.json());
if(hub.auth?.host!=='127.0.0.1'||hub.auth?.port!==9099||hub.firestore?.host!=='127.0.0.1'||hub.firestore?.port!==8085)
  throw Error('Both exact loopback emulators must be running.');
const suites=[
  'test-clocking-mutation-guard','test-clocking-history-integrity','test-clocking-branch-manifest',
  'test-clocking-branch-transfer','test-managed-clocking-integration','test-phase-c-server-permissions',
  'test-managed-user','test-managed-policy-service','test-factory-user-workflow','test-managed-security-rules','test-global-notification-api','test-managed-kanban-api','test-managed-leave-api','test-managed-employees-api','test-managed-inventory-api',
  'test-firebase-identity','test-production-migration-guard','test-face-profile','test-face-api'
];
const failed=[];
for(const suite of suites){
  console.log('\nRUN '+suite);
  const code=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--import','tsx','scripts/'+suite+'.ts'],{env,stdio:'inherit',windowsHide:true});
    const timer=setTimeout(()=>child.kill(),120000);
    child.once('error',reject);
    child.once('exit',code=>{clearTimeout(timer);resolve(code);});
  });
  if(code!==0)failed.push(suite);
}
console.log(`\nIntegration suites: ${suites.length-failed.length}/${suites.length} passed.`);
if(failed.length){console.error('FAILED: '+failed.join(', '));process.exitCode=1;}
