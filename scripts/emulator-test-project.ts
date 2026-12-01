import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

// Each test process owns an empty emulator namespace. Never clear shared data.
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8085' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') {
  throw Error('Both loopback emulators are required for isolated tests.');
}
export const testProjectId = 'demo-tsj-test-' + randomUUID().replaceAll('-', '').slice(0, 16);
const tenantCleanups:Array<()=>Promise<void>>=[];
export async function isolatedAuth(projectId:string):Promise<Auth> {
  const app=initializeApp({projectId},testProjectId+'-auth');
  const manager=getAuth(app).tenantManager();
  const tenant=await manager.createTenant({displayName:testProjectId,
    emailSignInConfig:{enabled:true,passwordRequired:true}});
  tenantCleanups.push(async()=>{await manager.deleteTenant(tenant.tenantId);await deleteApp(app);});
  // Services use BaseAuth operations; keep the real emulator app/project metadata.
  const tenantAuth=manager.authForTenant(tenant.tenantId);
  Object.defineProperty(tenantAuth,'app',{value:app});
  return tenantAuth as unknown as Auth;
}
process.once('beforeExit', async () => {
  for(const cleanup of tenantCleanups)await cleanup();
  for (const url of [
    `http://127.0.0.1:8085/emulator/v1/projects/${testProjectId}/databases/(default)/documents`,
    `http://127.0.0.1:9099/emulator/v1/projects/${testProjectId}/accounts`
  ]) {
    const response = await fetch(url, {method:'DELETE', signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error('Unable to remove owned test namespace: '+response.status);
  }
});
