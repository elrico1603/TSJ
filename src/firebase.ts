import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import 'firebase/compat/firestore';
import 'firebase/compat/storage';

const env = typeof import.meta !== 'undefined' ? (import.meta as unknown as { env?: Record<string, string> }).env || {} : {};

// Isolated local PC test — never permit connecting from a remote hostname.
export const LOCAL_PC_TEST = env.VITE_TSJ_LOCAL_PC_TEST === 'true';
const isolatedStaging = env.VITE_TSJ_ISOLATED_STAGING === 'true' || env.VITE_FIREBASE_PROJECT_ID === 'timbersmith-staging';
export const MANAGED_FIREBASE_ENABLED = env.VITE_TSJ_MANAGED_USER_UI === 'true' &&
  (LOCAL_PC_TEST || isolatedStaging || env.VITE_TSJ_MANAGED_RULES_VERIFIED === 'I_VERIFIED_MANAGED_IDENTITY_ACCESS');
if (LOCAL_PC_TEST) {
  if (typeof window !== 'undefined' && !['localhost','127.0.0.1'].includes(window.location.hostname))
    throw new Error('LOCAL TEST SAFETY: localhost is required.');
  if (env.VITE_TSJ_MANAGED_USER_API_BASE_URL !== 'http://127.0.0.1:3000')
    throw new Error('LOCAL TEST SAFETY: use the isolated loopback API.');
} else if (isolatedStaging) {
  const required=['VITE_FIREBASE_API_KEY','VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID','VITE_FIREBASE_APP_ID',
    'VITE_FIREBASE_MESSAGING_SENDER_ID','VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_TSJ_MANAGED_USER_API_BASE_URL'];
  const missing=required.filter(k=>!env[k]?.trim());
  if (missing.length || env.VITE_FIREBASE_PROJECT_ID!=='timbersmith-staging' ||
      /timbersmithapp/i.test(env.VITE_FIREBASE_AUTH_DOMAIN || '') ||
      /timbersmithapp/i.test(env.VITE_FIREBASE_STORAGE_BUCKET || '') ||
      !/^https:\/\//.test(env.VITE_TSJ_MANAGED_USER_API_BASE_URL || '') ||
      /tsjoinery\.co\.za|timbersmith-terminal/i.test(env.VITE_TSJ_MANAGED_USER_API_BASE_URL || ''))
    throw new Error('STAGING SAFETY: isolated Firebase project and separate HTTPS test API are required.');
}

export const firebaseConfig = LOCAL_PC_TEST || isolatedStaging ? {
    apiKey: "AIzaSyAuUMb1blX8fwUkHMgu5WYagm37kDMhO5Q",
    authDomain: "timbersmith-staging.firebaseapp.com",
    projectId: "timbersmith-staging",
    storageBucket: "timbersmith-staging.firebasestorage.app",
    messagingSenderId: "351455828495",
    appId: "1:351455828495:web:0fd1d0a7846feb7a92a17a"
} : {
    apiKey: env.VITE_FIREBASE_API_KEY || "AIzaSyA4J1TVcpqNBvBoq242vXWwguAAnh3G6ks",
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || "timbersmithapp.firebaseapp.com",
    projectId: env.VITE_FIREBASE_PROJECT_ID || "timbersmithapp",
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || "timbersmithapp.firebasestorage.app",
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || "1056525791334",
    appId: env.VITE_FIREBASE_APP_ID || "1:1056525791334:web:0f4a86071477439775f0f3"
};

if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
export const auth = firebase.auth();
export const db = firebase.firestore();
export const storage = firebase.storage();
if (LOCAL_PC_TEST) {
  auth.useEmulator('http://127.0.0.1:9099');
  db.useEmulator('127.0.0.1',8085);
  // The Storage emulator is intentionally not running: cloud uploads fail closed.
  storage.useEmulator('127.0.0.1',9199);
}

// Configure Firestore WebChannel transport to use long-polling in browser environments
// This eliminates WebChannelConnection RPC 'Listen' transport errors behind buffering proxies
if (typeof window !== 'undefined') {
    try {
        db.settings({
            experimentalForceLongPolling: true,
            experimentalAutoDetectLongPolling: false,
            merge: true
        });
    } catch (e) {
        console.warn('[FIRESTORE CONFIG] Settings initialization notice:', e);
    }
}

export const APP_ID_PATH = 'timbersmith-terminal-v1';
export const PRODUCTION_TS_HUB_URL = 'https://timbersmith-terminal.netlify.app/';
export const APP_MOBILE_LINK = (env.VITE_PRODUCTION_APP_URL as string) || PRODUCTION_TS_HUB_URL;
