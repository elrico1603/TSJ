import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import {firebaseConfig} from '../firebase';

/**
 * An isolated Firebase Auth instance for Materials. Never switches the
 * default anonymous Firebase session used by the existing TS Hub modules.
 * Firebase Email/Password users must be provisioned and email-verified by
 * an administrator; this client never signs up accounts.
 */
const SECURE_APP_NAME='tsj-material-secure';
const secureApp=firebase.apps.find(app=>app.name===SECURE_APP_NAME)||
  firebase.initializeApp(firebaseConfig,SECURE_APP_NAME);
export const materialAuth=secureApp.auth();
export function materialSessionMatches(appUserEmail?:string):boolean{
  const user=materialAuth.currentUser;
  return !!user && !user.isAnonymous && user.emailVerified===true &&
    !!appUserEmail && user.email?.trim().toLowerCase()===appUserEmail.trim().toLowerCase();
}
export async function materialLogin(email:string,password:string){
  if(!email.trim()||!password)throw new Error('Enter your Materials email and password.');
  await materialAuth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
  const credential=await materialAuth.signInWithEmailAndPassword(email.trim().toLowerCase(),password);
  if(!credential.user?.emailVerified){
    await materialAuth.signOut();
    throw new Error('Verify your email address before accessing Materials.');
  }
}
