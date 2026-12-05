import { z } from 'zod';
import { logActivity } from '@/lib/activity';
import { saveMembers } from '@/lib/data';
import { assertSameOrigin, errorResponse, HttpError, json, readJson, requireGym } from '@/lib/gym';
import { mapLimit, parseMember } from '@/lib/member-api';

const body = z.object({ members: z.array(z.unknown()).max(500), op: z.enum(['import', 'restore', 'demo', 'bulk']).optional() });

/** Bulk upsert (import, restore, demo data). The app sends at most 500 members per call. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const { session, gym: g } = await requireGym({ write: true });
    const parsed = body.safeParse(await readJson(req, 12_000_000));
    if (!parsed.success) throw new HttpError(400, 'invalid_body');
    const docs = parsed.data.members.map(parseMember);
    const ids = new Set(docs.map((d) => d.id));
    if (ids.size !== docs.length) throw new HttpError(400, 'duplicate_ids');
    const version = await saveMembers(g.id, docs);
    const op = parsed.data.op;
    if (op === 'import' || op === 'restore') {
      await logActivity(op === 'import' ? 'data_import' : 'data_restore', { userId: session.user.id, gymId: g.id, headers: req.headers, meta: { count: docs.length } });
    }
    return json({ version });
  } catch (e) {
    return errorResponse(mapLimit(e));
  }
}
