import { eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { db } from '@/db';
import { gym } from '@/db/schema';
import { auth } from './auth';

export const TZ = 'Africa/Casablanca';
export const todayISO = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export type Gym = typeof gym.$inferSelect;
export type Access = { canWrite: boolean; reason: 'ok' | 'suspended' | 'unpaid' | 'trial_over'; trialDaysLeft: number | null };

/** Read-only once suspended, once the paid period is over, or once the trial is over. Data stays visible and exportable. */
export function accessOf(g: Pick<Gym, 'status' | 'paidUntil' | 'trialEndsAt'>, now = new Date()): Access {
  if (g.status === 'suspended') return { canWrite: false, reason: 'suspended', trialDaysLeft: null };
  if (g.status === 'active') {
    if (g.paidUntil && g.paidUntil < todayISO(now)) return { canWrite: false, reason: 'unpaid', trialDaysLeft: null };
    return { canWrite: true, reason: 'ok', trialDaysLeft: null };
  }
  const left = Math.ceil((g.trialEndsAt.getTime() - now.getTime()) / 86400000);
  if (left <= 0) return { canWrite: false, reason: 'trial_over', trialDaysLeft: 0 };
  return { canWrite: true, reason: 'ok', trialDaysLeft: left };
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message || code);
  }
}

export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: { code: e.code, message: e.message } }, e.status);
  console.error('[api] erreur', e);
  return json({ error: { code: 'internal', message: 'Erreur interne' } }, 500);
}

export async function currentSession() {
  return auth.api.getSession({ headers: await headers() });
}

/** The signed-in owner and their gym; throws 401 / 403 / 404 as HttpError. */
export async function requireGym(opts: { write?: boolean } = {}) {
  const s = await currentSession();
  if (!s) throw new HttpError(401, 'not_authenticated');
  const [g] = await db.select().from(gym).where(eq(gym.ownerId, s.user.id)).limit(1);
  if (!g) throw new HttpError(404, 'no_gym');
  const access = accessOf(g);
  if (opts.write && !access.canWrite) throw new HttpError(403, 'account_suspended', access.reason);
  return { session: s, gym: g, access };
}

export async function requireAdmin() {
  const s = await currentSession();
  if (!s) throw new HttpError(401, 'not_authenticated');
  if (s.user.role !== 'admin' || !s.user.emailVerified) throw new HttpError(403, 'forbidden');
  return s;
}

/** Mutations only from our own pages: blocks cross-site requests even if a cookie would be sent. */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  if (!origin) return;
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  try {
    if (new URL(origin).host === host) return;
  } catch {}
  throw new HttpError(403, 'bad_origin');
}

export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'too_large');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}
