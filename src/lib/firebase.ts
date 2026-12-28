import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// CRITICAL: Pass explicit firestoreDatabaseId from firebase-applet-config.json
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function getFirebaseErrorCode(error: unknown): string | null {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  return null;
}

export function formatFirebaseAuthError(error: unknown): string {
  const code = getFirebaseErrorCode(error);
  switch (code) {
    case 'auth/email-already-in-use':
      return 'Já existe uma conta registada com este endereço de e-mail.';
    case 'auth/invalid-email':
      return 'Endereço de e-mail inválido.';
    case 'auth/weak-password':
      return 'Palavra-passe demasiado fraca. Utilize pelo menos 8 caracteres com maiúscula e número.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Credenciais inválidas. Verifique o e-mail e a palavra-passe.';
    case 'auth/too-many-requests':
      return 'Demasiadas tentativas seguidas. Aguarde alguns minutos antes de tentar novamente.';
    case 'auth/user-disabled':
      return 'Esta conta foi desactivada.';
    case 'auth/popup-closed-by-user':
      return 'A janela de autenticação Google foi fechada antes de concluir.';
    case 'auth/operation-not-allowed':
      return 'O método de autenticação Email/Palavra-passe ainda não está activado no Firebase Console (Authentication → Sign-in method).';
    default:
      return error instanceof Error ? error.message : 'Erro na autenticação Firebase.';
  }
}

export async function signInWithGooglePopup(): Promise<{ idToken: string; uid: string; email: string }> {
  const result = await signInWithPopup(auth, googleAuthProvider);
  const idToken = await result.user.getIdToken(true);
  return {
    idToken,
    uid: result.user.uid,
    email: result.user.email ?? '',
  };
}

export async function signUpWithEmailFirebase(
  fullName: string,
  email: string,
  password: string
): Promise<{ idToken: string; uid: string; email: string; emailVerified: boolean }> {
  const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const cleanName = fullName.trim();
  if (cleanName) {
    await updateProfile(result.user, { displayName: cleanName });
  }
  await sendEmailVerification(result.user);
  const idToken = await result.user.getIdToken(true);
  return {
    idToken,
    uid: result.user.uid,
    email: result.user.email ?? email.trim(),
    emailVerified: result.user.emailVerified,
  };
}

export async function signInWithEmailFirebase(
  email: string,
  password: string
): Promise<{ idToken: string; uid: string; email: string; emailVerified: boolean }> {
  const result = await signInWithEmailAndPassword(auth, email.trim(), password);
  await result.user.reload();
  const idToken = await result.user.getIdToken(true);
  return {
    idToken,
    uid: result.user.uid,
    email: result.user.email ?? email.trim(),
    emailVerified: result.user.emailVerified,
  };
}

export async function resendFirebaseVerificationEmail(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  await sendEmailVerification(user);
  return true;
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutFirebase(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // ignore if not signed in via Firebase
  }
}

export async function syncUserProfileToFirestore(profile: {
  fullName: string;
  email: string;
}): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const path = `users/${fbUser.uid}`;
  const payload: DocumentData = {
    uid: fbUser.uid,
    fullName: profile.fullName.slice(0, 120),
    email: profile.email.slice(0, 160),
    status: 'active',
    planId: 'starter',
    role: 'user',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'users', fbUser.uid), payload, { merge: false });
  } catch {
    // Profile may already exist; update allowed field only
    try {
      await setDoc(
        doc(db, 'users', fbUser.uid),
        { fullName: profile.fullName.slice(0, 120), updatedAt: serverTimestamp() },
        { merge: true }
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}

export async function syncPrimaryApiToFirestore(api: {
  id: string;
  name: string;
  baseUrl: string;
  authType: string;
  status: string;
  pollingEnabled: boolean;
  pollingIntervalSec: number;
}): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const path = `primary_apis/${api.id}`;
  try {
    await setDoc(doc(db, 'primary_apis', api.id), {
      ownerId: fbUser.uid,
      name: api.name.slice(0, 120),
      baseUrl: api.baseUrl.slice(0, 512),
      authType: api.authType,
      status: api.status,
      pollingEnabled: api.pollingEnabled,
      pollingIntervalSec: api.pollingIntervalSec,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
