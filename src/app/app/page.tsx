import { redirect } from 'next/navigation';
import { KarniApp } from '@/components/KarniApp';
import { currentSession } from '@/lib/gym';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function Page({ searchParams }: Props) {
  const sp = await searchParams;
  if (!(await currentSession())) {
    const q = new URLSearchParams({ next: '/app' });
    if (typeof sp.lang === 'string') q.set('lang', sp.lang);
    if (typeof sp.error === 'string') q.set('error', sp.error);
    redirect(`/login?${q}`);
  }
  return <KarniApp />;
}
