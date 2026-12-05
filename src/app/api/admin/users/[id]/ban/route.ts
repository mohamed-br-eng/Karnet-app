import { z } from 'zod';
import { logActivity } from '@/lib/activity';
import { auth } from '@/lib/auth';
import { json, errorResponse, requireAdmin, readJson } from '@/lib/gym';

const banSchema = z.object({
  ban: z.boolean(),
  reason: z.string().max(500).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await requireAdmin();
    const { id } = await params;
    const body = banSchema.parse(await readJson(req, 2000));

    if (body.ban) {
      await auth.api.banUser({ body: { userId: id, banReason: body.reason } });
    } else {
      await auth.api.unbanUser({ body: { userId: id } });
    }

    await logActivity(body.ban ? 'user_banned' : 'user_unbanned', {
      userId: s.user.id,
      email: s.user.email,
      headers: req.headers,
      meta: { targetUserId: id, reason: body.reason },
    });

    return json({ ok: true });
  } catch (e) {
    if (e instanceof z.ZodError) return json({ error: { code: 'invalid_body', details: e.issues } }, 400);
    return errorResponse(e);
  }
}
