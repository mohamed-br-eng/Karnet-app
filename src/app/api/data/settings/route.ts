import { ZodError } from 'zod';
import { MAX_SETTINGS_BYTES, parseSettings, saveSettings } from '@/lib/data';
import { assertSameOrigin, errorResponse, HttpError, json, readJson, requireGym } from '@/lib/gym';

export async function PUT(req: Request) {
  try {
    assertSameOrigin(req);
    const { gym: g } = await requireGym({ write: true });
    let settings;
    try {
      settings = parseSettings(await readJson(req, MAX_SETTINGS_BYTES + 1000));
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (e instanceof ZodError) throw new HttpError(400, 'invalid_settings');
      throw new HttpError(413, 'settings_too_large');
    }
    return json({ version: await saveSettings(g.id, settings) });
  } catch (e) {
    return errorResponse(e);
  }
}
