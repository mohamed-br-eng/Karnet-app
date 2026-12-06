import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware, isAPIError } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { admin } from 'better-auth/plugins/admin';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '@/db';
import { account, gym, rateLimit, session, user, verification } from '@/db/schema';
import { logActivity } from './activity';
import { asLang, resetEmail, sendMail, verifyEmail } from './mail';

const TRIAL_DAYS = Number(process.env.TRIAL_DAYS || 30);

export const adminEmails = () =>
  (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

const appUrl = () => process.env.BETTER_AUTH_URL || 'http://localhost:3000';

export const auth = betterAuth({
  appName: 'Karni',
  baseURL: appUrl(),
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [appUrl(), ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []), ...(process.env.VERCEL_BRANCH_URL ? [`https://${process.env.VERCEL_BRANCH_URL}`] : [])],
  database: drizzleAdapter(db, { provider: 'pg', schema: { user, session, account, verification, rateLimit } }),

  user: {
    additionalFields: {
      lang: { type: 'string', required: false, defaultValue: 'fr', input: true },
    },
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 60 * 60,
    async sendResetPassword({ user: u, url }, request) {
      const m = resetEmail(asLang((u as { lang?: string }).lang), url);
      await sendMail(u.email, m.subject, m.html, m.text);
      await logActivity('password_reset_requested', { userId: u.id, email: u.email, headers: request?.headers });
    },
    async onPasswordReset({ user: u }, request) {
      await logActivity('password_reset', { userId: u.id, email: u.email, headers: request?.headers });
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60 * 24,
    async sendVerificationEmail({ user: u, url }) {
      const m = verifyEmail(asLang((u as { lang?: string }).lang), url);
      await sendMail(u.email, m.subject, m.html, m.text);
    },
    async afterEmailVerification(u, request) {
      await logActivity('email_verified', { userId: u.id, email: u.email, headers: request?.headers });
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
  },

  rateLimit: {
    enabled: true,
    storage: 'database',
    modelName: 'rateLimit',
    window: 60,
    max: 100,
    customRules: {
      '/sign-in/email': { window: 60, max: 10 },
      '/sign-up/email': { window: 60 * 10, max: 5 },
      '/request-password-reset': { window: 60 * 10, max: 5 },
      '/send-verification-email': { window: 60 * 10, max: 5 },
    },
  },

  advanced: {
    ipAddress: { ipAddressHeaders: ['x-forwarded-for', 'x-real-ip'] },
  },

  databaseHooks: {
    user: {
      create: {
        async before(u) {
          const isAdmin = adminEmails().includes(u.email.toLowerCase());
          return { data: { ...u, lang: asLang((u as { lang?: string }).lang), role: isAdmin ? 'admin' : 'user' } };
        },
        async after(u, ctx) {
          const id = randomUUID();
          await db.insert(gym).values({
            id,
            ownerId: u.id,
            name: String(u.name || '').trim().slice(0, 80),
            trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86400000),
            settings: { lang: asLang((u as { lang?: string }).lang), business: String(u.name || '').trim().slice(0, 80) },
          });
          await logActivity('signup', { userId: u.id, gymId: id, email: u.email, headers: ctx?.request?.headers ?? ctx?.headers });
        },
      },
    },
    session: {
      create: {
        async after(s, ctx) {
          const [u] = await db.select({ email: user.email, role: user.role }).from(user).where(eq(user.id, s.userId)).limit(1);
          // ADMIN_EMAILS stays the single source of truth, even for accounts created before it was set
          if (u) {
            const shouldBeAdmin = adminEmails().includes(u.email.toLowerCase());
            if (shouldBeAdmin !== (u.role === 'admin')) await db.update(user).set({ role: shouldBeAdmin ? 'admin' : 'user' }).where(eq(user.id, s.userId));
          }
          const [g] = await db.select({ id: gym.id }).from(gym).where(eq(gym.ownerId, s.userId)).limit(1);
          await logActivity('login', { userId: s.userId, gymId: g?.id, email: u?.email, headers: ctx?.request?.headers ?? ctx?.headers });
        },
      },
    },
  },

  hooks: {
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email') return;
      const r = ctx.context.returned;
      if (!isAPIError(r)) return;
      const email = typeof ctx.body?.email === 'string' ? ctx.body.email.slice(0, 200) : null;
      await logActivity('login_failed', { email, headers: ctx.request?.headers ?? ctx.headers, meta: { code: r.body?.code ?? r.status } });
    }),
  },

  plugins: [admin({ defaultRole: 'user', adminRoles: ['admin'] }), nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
