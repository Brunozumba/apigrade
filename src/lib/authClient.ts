import { createAuthClient } from 'better-auth/react';

function resolveClientBaseUrl(): string {
  const envBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '');
  if (envBase && /^https?:\/\//i.test(envBase)) return `${envBase}/api/better-auth`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/api/better-auth`;
  }
  return 'http://localhost:3000/api/better-auth';
}

export const authClient = createAuthClient({
  baseURL: resolveClientBaseUrl(),
  fetchOptions: {
    credentials: 'include',
  },
});

export const { signIn, signUp, signOut, useSession } = authClient;
