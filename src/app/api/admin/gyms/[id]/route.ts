import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { gym } from '@/db/schema';
import { logActivity } from '@/lib/activity';
import { json, errorResponse, requireAdmin, readJson, HttpError } from '@/lib/gym';

const patchSchema = z.object({
  status: z.enum(['trial', 'active', 'suspended']).optional(),
  paidUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  extendTrialDays: z.number().int().min(1).max(365).optional(),
  adminNote: z.string().max(2000).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await requireAdmin();
    const { id } = await params;
    const body = patchSchema.parse(await readJson(req, 4000));

    const [existing] = await db.select().from(gym).where(eq(gym.id, id)).limit(1);
    if (!existing) throw new HttpError(404, 'gym_not_found');

    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (body.status !== undefined) set.status = body.status;
    if (body.paidUntil !== undefined) set.paidUntil = body.paidUntil;
    if (body.adminNote !== undefined) set.adminNote = body.adminNote;
    if (body.extendTrialDays) {
      set.trialEndsAt = new Date(existing.trialEndsAt.getTime() + body.extendTrialDays * 86400000);
    }

    const [updated] = await db.update(gym).set(set).where(eq(gym.id, id)).returning();

    await logActivity('gym_status_changed', {
      userId: s.user.id,
      gymId: id,
      email: s.user.email,
      headers: req.headers,
      meta: { changes: body, previous: { status: existing.status, paidUntil: existing.paidUntil } },
    });

    return json(updated);
  } catch (e) {
    if (e instanceof z.ZodError) return json({ error: { code: 'invalid_body', details: e.issues } }, 400);
    return errorResponse(e);
  }
}
