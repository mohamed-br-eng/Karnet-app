import { z } from 'zod';
import { logActivity } from '@/lib/activity';
import { deleteMembers } from '@/lib/data';
import { assertSameOrigin, errorResponse, HttpError, json, readJson, requireGym } from '@/lib/gym';

const body = z.object({ ids: z.array(z.string().max(64)).max(10000), op: z.enum(['wipe', 'demo', 'restore', 'delete']).optional() });

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const { session, gym: g } = await requireGym({ write: true });
    const parsed = body.safeParse(await readJson(req, 1_000_000));
    if (!parsed.success) throw new HttpError(400, 'invalid_body');
    const version = await deleteMembers(g.id, parsed.data.ids);
    if (parsed.data.op === 'wipe') {
      await logActivity('data_wipe', { userId: session.user.id, gymId: g.id, headers: req.headers, meta: { count: parsed.data.ids.length } });
    }
    return json({ version });
  } catch (e) {
    return errorResponse(e);
  }
}
