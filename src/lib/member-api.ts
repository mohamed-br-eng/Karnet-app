import { ZodError } from 'zod';
import { memberDoc } from './data';
import { HttpError } from './gym';

export function parseMember(body: unknown) {
  try {
    return memberDoc.parse(body);
  } catch (e) {
    if (e instanceof ZodError) throw new HttpError(400, 'invalid_member', e.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join(' · '));
    throw e;
  }
}

export function mapLimit(e: unknown) {
  if (e && typeof e === 'object' && (e as { code?: string }).code === 'too_many_members') return new HttpError(409, 'too_many_members');
  return e;
}
