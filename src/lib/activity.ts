import { db } from '@/db';
import { activityLog } from '@/db/schema';

export type ActivityType =
  | 'signup'
  | 'email_verified'
  | 'login'
  | 'login_failed'
  | 'logout'
  | 'password_reset_requested'
  | 'password_reset'
  | 'gym_status_changed'
  | 'user_banned'
  | 'user_unbanned'
  | 'data_import'
  | 'data_restore'
  | 'data_wipe'
  | 'reminders_sent';

export function clientIp(headers: Headers | undefined | null): string | null {
  if (!headers) return null;
  const fwd = headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]!.trim() || null;
  return headers.get('x-real-ip');
}

/** Never throws: a logging failure must not break the action being logged. */
export async function logActivity(
  type: ActivityType,
  o: { userId?: string | null; gymId?: string | null; email?: string | null; headers?: Headers | null; meta?: Record<string, unknown> } = {},
): Promise<void> {
  try {
    await db.insert(activityLog).values({
      type,
      userId: o.userId ?? null,
      gymId: o.gymId ?? null,
      email: o.email ? o.email.toLowerCase() : null,
      ip: clientIp(o.headers),
      userAgent: o.headers?.get('user-agent')?.slice(0, 300) ?? null,
      meta: o.meta ?? {},
    });
  } catch (e) {
    console.error('[activity] échec du journal', type, e);
  }
}
