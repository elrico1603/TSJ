import { initializeApp, getApps, App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

/**
 * Server-Side Firebase Admin Initialization
 * TimberSmith Hub — Phase 4B Backend Infrastructure
 * 
 * Privileged Server-Only Context:
 * - Uses Application Default Credentials (ADC) on Google Cloud Run.
 * - Explicitly configures project ID 'timbersmithapp'.
 * - Safe singleton initialization prevents duplicate app registration.
 * - Does not use or require downloaded service-account JSON keys.
 * - Never imported or exposed to browser / frontend clients.
 */

if (process.env.TSJ_LOCAL_PC_TEST === 'true' &&
  (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8085' ||
   process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099'))
  throw new Error('LOCAL PC SAFETY: both localhost Firebase emulators are required.');
const FIREBASE_PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'timbersmithapp';
export const isolatedFirebase = process.env.TSJ_LOCAL_PC_TEST === 'true' || process.env.TSJ_ISOLATED_STAGING === 'true';
if (isolatedFirebase && FIREBASE_PROJECT_ID !== 'timbersmith-staging') {
  throw new Error('STAGING BACKEND SAFETY: configure a distinct Firebase test project before starting.');
}

let adminApp: App | null = null;

export function getFirebaseAdminApp(): App {
  if (adminApp) {
    return adminApp;
  }

  const existingApps = getApps();
  const defaultApp = existingApps.find(app => app.name === '[DEFAULT]');
  if (defaultApp) {
    if (isolatedFirebase && defaultApp.options.projectId !== FIREBASE_PROJECT_ID)
      throw new Error('STAGING BACKEND SAFETY: default Firebase admin app references the wrong project.');
    adminApp = defaultApp;
    return adminApp;
  }

  try {
    adminApp = initializeApp({
      projectId: FIREBASE_PROJECT_ID
    });
    return adminApp;
  } catch (err: any) {
    console.error('[FirebaseAdmin] Initialization failure:', err.message);
    throw err;
  }
}

/**
 * Retrieves server-side Firestore instance
 */
export function getServerFirestore(): Firestore {
  const app = getFirebaseAdminApp();
  return getFirestore(app);
}
