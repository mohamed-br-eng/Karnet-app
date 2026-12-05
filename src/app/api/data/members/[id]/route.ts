import { deleteMembers, saveMembers } from '@/lib/data';
import { mapLimit, parseMember } from '@/lib/member-api';
import { assertSameOrigin, errorResponse, HttpError, json, readJson, requireGym } from '@/lib/gym';

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  try {
    assertSameOrigin(req);
    const { id } = await params;
    const { gym: g } = await requireGym({ write: true });
    const doc = parseMember(await readJson(req, 2_000_000));
    if (doc.id !== id) throw new HttpError(400, 'id_mismatch');
    return json({ version: await saveMembers(g.id, [doc]) });
  } catch (e) {
    return errorResponse(mapLimit(e));
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    assertSameOrigin(req);
    const { id } = await params;
    const { gym: g } = await requireGym({ write: true });
    return json({ version: await deleteMembers(g.id, [id]) });
  } catch (e) {
    return errorResponse(e);
  }
}
