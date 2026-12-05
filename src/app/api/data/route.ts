import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { gym } from '@/db/schema';
import { loadMembers } from '@/lib/data';
import { errorResponse, json, requireGym } from '@/lib/gym';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { session, gym: g, access } = await requireGym();
    const clients = await loadMembers(g.id);
    // last activity for the admin view, written at most every 5 minutes
    if (!g.lastSeenAt || Date.now() - g.lastSeenAt.getTime() > 5 * 60_000) {
      await db.update(gym).set({ lastSeenAt: new Date() }).where(eq(gym.id, g.id));
    }
    return json({
      version: g.dataVersion,
      settings: g.settings,
      clients,
      account: {
        email: session.user.email,
        isAdmin: session.user.role === 'admin',
        status: g.status,
        canWrite: access.canWrite,
        reason: access.reason,
        trialDaysLeft: access.trialDaysLeft,
        paidUntil: g.paidUntil,
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
