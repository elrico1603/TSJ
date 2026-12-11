import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const faceMode=process.argv.includes('--face');
const env={...process.env,
  GOOGLE_CLOUD_PROJECT_ID:'timbersmith-staging',
  TSJ_LOCAL_PC_TEST:'true',FIREBASE_PROJECT_ID:'timbersmith-staging',
  FIRESTORE_EMULATOR_HOST:'127.0.0.1:8085',
  FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099',
  TSJ_MANAGED_USER_API:'true',VITE_TSJ_LOCAL_PC_TEST:'true',
  VITE_TSJ_MANAGED_USER_API_BASE_URL:'http://127.0.0.1:3000',
  VITE_TSJ_MANAGED_USER_UI:'true',VITE_FIREBASE_LOGIN_PILOT:'true',
  PORT:'3000'
};
if(faceMode) Object.assign(env,{
  PORT:'3001',DISABLE_HMR:'true',
  TSJ_FACE_PROFILE_API_ENABLED:'true',
  TSJ_FACE_PROFILE_RULES_VERIFIED:'I_VERIFIED_SERVER_ONLY_ACCESS',
  TSJ_FACE_PROFILE_KEY:randomBytes(32).toString('base64'),
  VITE_TSJ_FACE_INTEGRATION:'true',VITE_TSJ_FACE_API_BASE_URL:''
});
function run(script,args=[]){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[script,...args],{env,stdio:'inherit',windowsHide:true});
    child.once('error',reject);
    child.once('exit',code=>code===0?resolve():reject(Error('Local preparation failed: '+script)));
  });
}
async function main(){
  const response=await fetch('http://127.0.0.1:4400/emulators');
  if(!response.ok)throw Error('Local Firebase Emulator Hub is not running.');
  const services=await response.json();
  if(services.auth?.host!=='127.0.0.1'||services.auth?.port!==9099||
     services.firestore?.host!=='127.0.0.1'||services.firestore?.port!==8085)
    throw Error('Both exact loopback Auth and Firestore emulators are required.');
  if(faceMode){
    await run('scripts/stage-face-pilot.mjs',['--prepare']);
    await run('node_modules/tsx/dist/cli.mjs',['scripts/seed-local-face-test.ts']);
  }
  const child=spawn(process.execPath,['node_modules/tsx/dist/cli.mjs','server.ts'],{
    env,stdio:'inherit',windowsHide:true
  });
  for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>child.kill(sig));
  child.on('exit',code=>process.exit(code??0));
}
main().catch(error=>{console.error('LOCAL PC TEST:',error.message);process.exitCode=1});
