import { testProjectId, isolatedAuth } from './emulator-test-project';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { ManagedUserService, MANAGED_PERMISSION_MODULES, type CreateManagedUserInput } from '../server/managedUserService';
import { LegacyUserMigration, LEGACY_TARGETS } from '../server/legacyUserMigration';
import { ManagedUserLifecycle } from '../server/managedUserLifecycle';
import { USER_PROFILES_COLLECTION } from '../server/firebaseIdentityService';

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8085' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') {
  throw new Error('STOP: both local emulators are required.');
}

const app = initializeApp({ projectId: testProjectId }, 'managed-user-test');
const db = getFirestore(app), auth = await isolatedAuth('demo-tsj-user-admin');
const service = new ManagedUserService(db, auth);
const policies = db.collection('artifacts/timbersmith-terminal-v1/private/config/notifications_policies');

async function main() {
  let passed = 0;
  const pass = (name: string) => { passed++; console.log('PASS | ' + name); };
  await db.collection('roles').doc('TEST-KANBAN').set({roleName:'Kanban'});
  await db.collection('branches').doc('TEST-BFN').set({branchName:'Emulator Fixture Branch'});
  await policies.doc('LOW_STOCK').set({
    eventId:'LOW_STOCK', enabled:true, priority:'high',
    recipientUserIds:['other-test-recipient'], coalesceEnabled:true, coalesceWindowMinutes:60
  });
  const input: CreateManagedUserInput = {
    name:'Test User', email:'test-user@example.test',
    password:'EmulatorOnlyTest123!',
    roleId:'TEST-KANBAN', branchId:'TEST-BFN', department:'Warehouse',
    deviceAccess:{desktop:false,tablet:true,phone:false,terminal:false},
    deviceViewAccess:{tablet:{kanban:true}},
    permissions:{'Kanban Designer':{View:'allow',Edit:'allow'},'QR Scan Service':{View:'allow'}},
    notificationEventIds:['LOW_STOCK']
  };
  const created = await service.createUser(input, 'Test admin');
  assert.ok(created.success && created.uid);
  pass('Create User succeeds');
  const uid=created.uid;
  const authUser=await auth.getUser(uid);
  assert.equal(authUser.email,input.email);
  assert.equal(authUser.disabled,false);
  pass('Authentication created and enabled');
  const profileRef=db.collection(USER_PROFILES_COLLECTION).doc(uid);
  const overrideRef=db.collection('userPermissionOverrides').doc(uid);
  let profile=(await profileRef.get()).data()!;
  let override=(await overrideRef.get()).data()!;
  assert.equal(profile.name,input.name);
  assert.equal(profile.firebaseUid,uid);
  pass('Firestore profile created automatically');
  assert.equal('password' in profile,false);
  assert.equal('pin' in profile,false);
  pass('No plaintext credentials stored in new profile');
  const link=(await db.collection('authUserLinks').doc(uid).get()).data()!;
  assert.equal(link.profileId,uid);
  assert.equal(link.active,true);
  pass('Firebase UID linked');
  assert.equal(override.permissions['Kanban Designer'].View,'allow');
  assert.equal(override.permissions['QR Scan Service'].View,'allow');
  pass('Selected permissions saved');
  assert.equal(override.permissions['User Assignments'].View,'deny');
  assert.equal(override.permissions['Purchase Orders'].Approve,'deny');
  pass('Unselected permissions denied');
  assert.equal(profile.deviceAccess.tablet,true);
  assert.equal(profile.deviceAccess.desktop,false);
  assert.equal(override.deviceViewAccess.tablet.kanban,true);
  pass('Device access and views saved');
  assert.equal(profile.branchId,'TEST-BFN');
  assert.equal(profile.branchName,'Emulator Fixture Branch');
  pass('Branch saved');
  const low=(await policies.doc('LOW_STOCK').get()).data()!;
  assert.deepEqual(new Set(low.recipientUserIds),new Set(['other-test-recipient',uid]));
  assert.equal(low.priority,'high');
  assert.equal(low.coalesceWindowMinutes,60);
  pass('Notification recipient saved without altering others');
  await assert.rejects(service.createUser(input,'Test admin'));
  pass('Duplicate user rejected');
  await service.saveUserAccess(uid,{
    ...input, name:'Updated Test User',
    deviceAccess:{desktop:true,tablet:false,phone:false,terminal:false},
    deviceViewAccess:{desktop:{purchase_orders:true}},
    permissions:{'Purchase Orders':{View:'allow'}},
    notificationEventIds:['LEAVE_REQUEST_SUBMITTED']
  },'Test admin');
  profile=(await profileRef.get()).data()!;
  override=(await overrideRef.get()).data()!;
  assert.equal(profile.name,'Updated Test User');
  assert.equal(profile.deviceAccess.tablet,false);
  assert.equal(profile.deviceAccess.desktop,true);
  assert.equal(override.deviceViewAccess.tablet,undefined);
  pass('Name and device changes persist');
  assert.equal(override.permissions['Kanban Designer'].View,'deny');
  assert.equal(override.permissions['Purchase Orders'].View,'allow');
  pass('Permission changes persist');
  assert.equal(override.permissions['Purchase Orders'].Approve,'deny');
  pass('No unintended approval access');
  assert.deepEqual((await policies.doc('LOW_STOCK').get()).data()!.recipientUserIds,['other-test-recipient']);
  assert.ok((await policies.doc('LEAVE_REQUEST_SUBMITTED').get()).data()!.recipientUserIds.includes(uid));
  pass('Changed notification subscriptions persist');
  const lifecycle = new ManagedUserLifecycle(db, auth);
  await lifecycle.changePassword(uid, 'EmulatorChangedPassword123!', 'Test admin');
  pass('Change password succeeds');
  await lifecycle.setActive(uid,false,'Test admin');
  assert.equal((await auth.getUser(uid)).disabled,true);
  assert.equal((await profileRef.get()).data()!.active,false);
  assert.equal((await db.collection('authUserLinks').doc(uid).get()).data()!.active,false);
  pass('Suspension disables Auth and profile');
  await lifecycle.setActive(uid,true,'Test admin');
  assert.equal((await auth.getUser(uid)).disabled,false);
  assert.equal((await profileRef.get()).data()!.active,true);
  assert.equal((await db.collection('authUserLinks').doc(uid).get()).data()!.active,true);
  pass('Reactivation restores linked identity');
  await lifecycle.deleteUser(uid, 'Test admin');
  await assert.rejects(auth.getUser(uid));
  assert.equal((await profileRef.get()).exists,false);
  assert.equal((await overrideRef.get()).exists,false);
  assert.equal((await db.collection('authUserLinks').doc(uid).get()).data()!.active,false);
  assert.equal((await db.collection('managedUserArchive').doc(uid).get()).exists,true);
  assert.ok(!(await policies.doc('LEAVE_REQUEST_SUBMITTED').get()).data()!.recipientUserIds.includes(uid));
  pass('Delete removes Auth and access, preserves archive');
  assert.equal((await lifecycle.deleteUser(uid,'Test admin')).emailReusable,true);
  pass('Deletion can be safely retried');
  const recreated = await service.createUser(input,'Test admin');
  assert.notEqual(recreated.uid,uid);
  pass('Same email can be recreated with a new UID');
  await lifecycle.deleteUser(recreated.uid,'Test admin');
  const frans=LEGACY_TARGETS.find(target=>target.email==='frans@tsjoinery.co.za')!;
  const target={...frans,uid:'migration-frans-test'};
  await auth.createUser({uid:target.uid,email:target.email,password:'EmulatorMigrationTest123!'});
  const legacyUsers=db.collection(USER_PROFILES_COLLECTION);
  await legacyUsers.doc(target.profileId).set({
    id:target.profileId,name:'Frans Posthumus',email:target.email,active:true,isApproved:true,status:'active',
    role:'Administrator',roleId:'TEST-ADMIN',branchId:'TEST-BFN',pin:'emulator-only'
  });
  await db.collection('roles').doc('TEST-ADMIN').set({roleName:'Administrator'});
  for (const id of target.knownDuplicateIds) await legacyUsers.doc(id).set({id,name:'Frans User',email:target.email});
  await db.collection('userPermissionOverrides').doc(target.profileId).set({
    userId:target.profileId,userEmail:target.email,permissions:{'Kanban Designer':{View:'allow'}}
  });
  await db.collection('userPermissionOverrides').doc('franz@tsjoinery.co.za').set({
    userId:target.profileId,userEmail:'franz@tsjoinery.co.za',permissions:{}
  });
  await policies.doc('LOW_STOCK').set({
    eventId:'LOW_STOCK',enabled:true,priority:'high',
    recipientUserIds:[target.profileId,target.knownDuplicateIds[0],'other-test-recipient'],coalesceEnabled:true,coalesceWindowMinutes:60
  });
  const migration=new LegacyUserMigration(db,auth);
  const plan=await migration.migrate(target,false);
  assert.equal(plan.duplicateProfiles.length,2);
  assert.equal((await legacyUsers.doc(target.knownDuplicateIds[0]).get()).exists,true);
  pass('Migration dry run leaves existing data unchanged');
  await migration.migrate(target,true);
  const migrated=(await legacyUsers.doc(target.profileId).get()).data()!;
  assert.equal(migrated.firebaseUid,target.uid);
  assert.equal(migrated.email,'frans@tsjoinery.co.za');
  assert.equal(migrated.firstName,'Frans');
  assert.equal('pin' in migrated,false);
  for(const id of target.knownDuplicateIds) assert.equal((await legacyUsers.doc(id).get()).exists,false);
  assert.equal((await db.collection('userPermissionOverrides').doc('franz@tsjoinery.co.za').get()).exists,false);
  pass('Legacy Frans identity consolidated and correct spelling retained');
  const migratedAccess=(await db.collection('userPermissionOverrides').doc(target.profileId).get()).data()!;
  assert.equal(Object.keys(migratedAccess.permissions).length,MANAGED_PERMISSION_MODULES.length);
  assert.equal(migratedAccess.permissions['Gemini AI Hub'].View,'allow');
  assert.equal(migratedAccess.permissions['User Assignments'].Edit,'allow');
  assert.equal(migratedAccess.deviceAccess.tablet,true);
  assert.equal(migratedAccess.deviceAccess.terminal,false);
  pass('Administrator Full Access applied explicitly');
  assert.deepEqual((await policies.doc('LOW_STOCK').get()).data()!.recipientUserIds,[target.profileId,'other-test-recipient']);
  assert.equal((await db.collection('authUserLinks').doc(target.uid).get()).data()!.profileId,target.profileId);
  pass('Stable notification recipients and identity link preserved');
  // Janah's live duplicate was separately repaired. A future migration
  // must preserve the permissions saved in User Assignments, never replace
  // them with automatic Full Access.
  const janah=LEGACY_TARGETS.find(t=>t.email==='janah@tsjoinery.co.za')!;
  const janahTest={...janah,uid:'migration-janah-test'};
  await auth.createUser({uid:janahTest.uid,email:janahTest.email,password:'EmulatorJanahTest123!'});
  await legacyUsers.doc(janahTest.profileId).set({
    id:janahTest.profileId,name:'Janah Posthumus',email:janahTest.email,
    active:true,isApproved:true,status:'active',role:'Manager',roleId:'TEST-ADMIN',
    branchId:'TEST-BFN'
  });
  const janahRights={'Work Analytics':{View:'allow'},'User Assignments':{View:'deny',Edit:'deny'}};
  await db.collection('userPermissionOverrides').doc(janahTest.profileId).set({
    userId:janahTest.profileId,userEmail:janahTest.email,branchId:'TEST-BFN',
    permissions:janahRights,
    deviceAccess:{desktop:true,tablet:false,phone:false,terminal:false},
    deviceViewAccess:{desktop:{analytics:true}}
  });
  const janahPlan=await migration.migrate(janahTest,false);
  assert.equal(janahPlan.duplicateProfiles.length,0);
  await migration.migrate(janahTest,true);
  const preserved=(await db.collection('userPermissionOverrides').doc(janahTest.profileId).get()).data()!;
  assert.deepEqual(preserved.permissions,janahRights);
  assert.equal(preserved.deviceAccess.desktop,true);
  assert.equal(preserved.deviceAccess.terminal,false);
  pass('Janah managed identity migration preserves existing work analytics rights, not Full Access');
  console.log(passed+'/26 MANAGED USER INTEGRATION TESTS PASSED');
}
main().catch(error=>{console.error('MANAGED USER TEST FAILED:',error.message);process.exitCode=1}).finally(()=>deleteApp(app));
