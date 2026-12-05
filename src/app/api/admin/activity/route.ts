import { and, desc, eq, gte, lte, lt, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { db } from '@/db';
import { activityLog } from '@/db/schema';
import { json, errorResponse, requireAdmin } from '@/lib/gym';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const type = url.searchParams.get('type');
    const gymId = url.searchParams.get('gymId');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const before = url.searchParams.get('before');
    const limit = Math.min(Number(url.searchParams.get('limit') || 50), 200);

    const conds: SQL[] = [];
    if (type) conds.push(eq(activityLog.type, type));
    if (gymId) conds.push(eq(activityLog.gymId, gymId));
    if (from) conds.push(gte(activityLog.at, new Date(from)));
    if (to) conds.push(lte(activityLog.at, new Date(to)));
    if (before) conds.push(lt(activityLog.id, Number(before)));

    const rows = await db
      .select()
      .from(activityLog)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(activityLog.id))
      .limit(limit);

    const nextCursor = rows.length === limit ? rows[rows.length - 1]!.id : null;
    return json({ rows, nextCursor });
  } catch (e) {
    return errorResponse(e);
  }
}
