import { cookies } from 'next/headers';
import { LANG_COOKIE, asLang, type Lang } from './i18n';

/** ?lang= wins (links from the landing page), then the cookie, then French. */
export async function pageLang(param?: string | string[]): Promise<Lang> {
  const q = Array.isArray(param) ? param[0] : param;
  if (q === 'fr' || q === 'ar') return q;
  return asLang((await cookies()).get(LANG_COOKIE)?.value);
}
