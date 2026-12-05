import { errorResponse, json, requireGym } from '@/lib/gym';

export const dynamic = 'force-dynamic';

/** Cheap poll so a second device notices changes without reloading everything. */
export async function GET() {
  try {
    const { gym: g, access } = await requireGym();
    return json({ version: g.dataVersion, canWrite: access.canWrite, reason: access.reason });
  } catch (e) {
    return errorResponse(e);
  }
}
