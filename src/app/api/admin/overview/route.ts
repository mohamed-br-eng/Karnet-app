import { count, eq, sql, and, gte } from 'drizzle-orm';
import { db } from '@/db';
import { activityLog, gym, member, user } from '@/db/schema';
import { json, errorResponse, requireAdmin } from '@/lib/gym';

export async function GET() {
  try {
    await requireAdmin();

    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400000);

    const [totals, gyms, signupsPerDay] = await Promise.all([
      db
        .select({
          totalUsers: count(user.id),
          totalGyms: count(gym.id),
        })
        .from(user)
        .leftJoin(gym, eq(gym.ownerId, user.id))
        .then((r) => r[0]!),
      db
        .select({
          id: gym.id,
          name: gym.name,
          ownerEmail: user.email,
          status: gym.status,
          trialEndsAt: gym.trialEndsAt,
          paidUntil: gym.paidUntil,
          adminNote: gym.adminNote,
          lastSeenAt: gym.lastSeenAt,
          createdAt: gym.createdAt,
          memberCount: sql<number>`(select count(*) from member m where m.gym_id = ${gym.id})::int`,
        })
        .from(gym)
        .leftJoin(user, eq(user.id, gym.ownerId))
        .orderBy(gym.createdAt),
      db
        .select({
          day: sql<string>`date_trunc('day', ${activityLog.at})::date::text`.as('day'),
          n: count(),
        })
        .from(activityLog)
        .where(and(eq(activityLog.type, 'signup'), gte(activityLog.at, thirtyDaysAgo)))
        .groupBy(sql`date_trunc('day', ${activityLog.at})`)
        .orderBy(sql`date_trunc('day', ${activityLog.at})`),
    ]);

    const statusCounts = { trial: 0, active: 0, suspended: 0 };
    for (const g of gyms) statusCounts[g.status as keyof typeof statusCounts]++;

    return json({ totals: { ...totals, ...statusCounts }, gyms, signupsPerDay });
  } catch (e) {
    return errorResponse(e);
  }
}
