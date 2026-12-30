import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import { betterAuthSchema } from '../db/schema.ts';
import { getDb, isDatabaseConfigured } from '../db/index.ts';
import { createSessionForUser, getBaseOrigin, getClientIp, verifyCsrf } from './authRoutes.ts';
import { provisionStarterWorkspaceForUser } from './managedRuntime.ts';
import { hashPassword } from './crypto.ts';
import { DEFAULT_PLANS, store } from './store.ts';

let cachedAuth: ReturnType<typeof createBetterAuthInstance> | null = null;
let cachedAuthKey = '';

export function isBetterAuthConfigured(): boolean {
  const secret = process.env['BETTER_AUTH_SECRET']?.trim() ?? '';
  return isDatabaseConfigured() && secret.length >= 32;
}

function getTrustedOrigins(): string[] {
  const origins = new Set<string>();
  const envVars = [
    process.env['BETTER_AUTH_URL'],
    process.env['APP_URL'],
    process.env['PUBLIC_WEBHOOK_ORIGIN'],
    ...(process.env['ALLOWED_ORIGINS'] ?? '').split(','),
  ];
  for (const raw of envVars) {
    const trimmed = raw?.trim().replace(/\/+$/, '');
    if (trimmed && /^https?:\/\//i.test(trimmed) && !trimmed.includes('MY_APP_URL')) {
      origins.add(trimmed);
    }
  }
  if (process.env['VERCEL_URL']) {
    origins.add(`https://${process.env['VERCEL_URL'].trim()}`);
  }
  if (process.env['NODE_ENV'] !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
  }
  return Array.from(origins);
}

function createBetterAuthInstance() {
  const db = getDb();
  const secret = process.env['BETTER_AUTH_SECRET']?.trim() ?? '';
  if (!db || secret.length < 32) {
    return null;
  }

  const baseURL = (
    process.env['BETTER_AUTH_URL'] ||
    process.env['APP_URL'] ||
    (process.env['VERCEL_URL'] ? `https://${process.env['VERCEL_URL']}` : 'http://localhost:3000')
  )
    .trim()
    .replace(/\/+$/, '');

  const isProd = process.env['NODE_ENV'] === 'production';

  return betterAuth({
    appName: 'ApiGrade',
    baseURL,
    basePath: '/api/better-auth',
    secret,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: betterAuthSchema,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5,
      },
    },
    trustedOrigins: getTrustedOrigins(),
    advanced: {
      useSecureCookies: isProd,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: isProd ? 'none' : 'lax',
        secure: isProd,
      },
    },
  });
}

export function getBetterAuth() {
  if (!isBetterAuthConfigured()) return null;
  const secretHash = crypto
    .createHash('sha256')
    .update(process.env['BETTER_AUTH_SECRET'] ?? '')
    .digest('hex')
    .slice(0, 16);
  const cacheKey = `${process.env['DATABASE_URL']}:${secretHash}:${process.env['BETTER_AUTH_URL'] ?? ''}`;
  if (!cachedAuth || cachedAuthKey !== cacheKey) {
    cachedAuth = createBetterAuthInstance();
    cachedAuthKey = cacheKey;
  }
  return cachedAuth;
}

export function registerBetterAuthRoutes(app: Express): void {
  // Public capability descriptor (safe metadata only — never leaks secrets or URLs)
  app.get('/api/auth/providers', (_req: Request, res: Response) => {
    res.json({
      betterAuthConfigured: isBetterAuthConfigured(),
      neonDatabaseConfigured: isDatabaseConfigured(),
      nativeAuthEnabled: true,
      mode: isBetterAuthConfigured() ? 'better_auth_neon' : 'apigrade_native',
      basePath: '/api/better-auth',
    });
  });

  // Mount Better Auth handler at /api/better-auth/*
  app.all('/api/better-auth/*', (req: Request, res: Response) => {
    const auth = getBetterAuth();
    if (!auth) {
      res.status(503).json({
        error:
          'Better Auth ainda não está configurado neste ambiente. Defina DATABASE_URL (Neon PostgreSQL) e BETTER_AUTH_SECRET (>= 32 caracteres).',
        code: 'BETTER_AUTH_NOT_CONFIGURED',
      });
      return;
    }
    const handler = toNodeHandler(auth);
    void handler(req, res);
  });

  // Secure server-side bridge: validates active Better Auth session and syncs the ApiGrade workspace user + starter kit
  app.post('/api/auth/better-sync', verifyCsrf, async (req: Request, res: Response) => {
    const auth = getBetterAuth();
    if (!auth) {
      res.status(503).json({
        error: 'Better Auth não está activo neste ambiente.',
        code: 'BETTER_AUTH_NOT_CONFIGURED',
      });
      return;
    }

    const sessionResult = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!sessionResult?.user?.email) {
      res.status(401).json({ error: 'Nenhuma sessão Better Auth válida encontrada.' });
      return;
    }

    const email = sessionResult.user.email.trim().toLowerCase();
    const displayName = (sessionResult.user.name || email.split('@')[0] || 'Utilizador').trim();
    const now = new Date().toISOString();

    let localUser = store.state.users.find((u) => u.email === email && u.status !== 'deleted');
    let isNewUser = false;

    if (!localUser) {
      isNewUser = true;
      const starterPlan = store.state.plans.find((p) => p.id === 'starter') ?? DEFAULT_PLANS[0];
      const freePlan = starterPlan;
      localUser = {
        id: `usr_${crypto.randomBytes(8).toString('hex')}`,
        fullName: displayName,
        email,
        // Better Auth manages credential hashing in Neon `account` table; lock native password hash with random entropy
        passwordHash: hashPassword(crypto.randomBytes(24).toString('base64url')),
        avatarUrl: sessionResult.user.image ?? null,
        role: 'user',
        status: 'active',
        emailVerified: Boolean(sessionResult.user.emailVerified),
        twoFactorEnabled: false,
        twoFactorSecretEncrypted: null,
        planId: freePlan.id,
        quotas: {
          maxPrimaryApis: freePlan.maxPrimaryApis,
          maxSecondaryPerPrimary: freePlan.maxSecondaryPerPrimary,
          maxWebhooks: freePlan.maxWebhooks,
          maxEventsPerMonth: freePlan.maxEventsPerMonth,
          maxRequestsPerMonth: freePlan.maxRequestsPerMonth,
        },
        preferences: {
          emailAlerts: true,
          webhookFailureAlerts: true,
          timezone: 'Africa/Luanda',
        },
        firebaseUid: null,
        betterAuthUserId: sessionResult.user.id,
        failedLoginCount: 0,
        lockedUntil: null,
        createdAt: now,
        lastLoginAt: now,
        lastActivityAt: now,
      };
      store.state.users.unshift(localUser);
      store.save();
    } else if (localUser.status === 'suspended' || localUser.status === 'blocked') {
      res.status(403).json({
        error: 'A sua conta encontra-se suspensa ou bloqueada. Contacte o suporte.',
      });
      return;
    } else {
      localUser.betterAuthUserId = sessionResult.user.id;
      localUser.lastLoginAt = now;
      localUser.lastActivityAt = now;
      if (sessionResult.user.emailVerified && !localUser.emailVerified) {
        localUser.emailVerified = true;
      }
      store.save();
    }

    createSessionForUser(req, res, localUser, 'user');

    let onboardingBundle = null;
    if (isNewUser) {
      onboardingBundle = await provisionStarterWorkspaceForUser(
        localUser,
        getBaseOrigin(req),
        getClientIp(req)
      );
    }

    await store.flush();

    res.json({
      user: store.toPublicUser(localUser),
      authProvider: 'better_auth',
      isNewUser,
      onboardingBundle,
    });
  });
}
