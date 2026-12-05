import { redirect } from 'next/navigation';
import { AuthScreen } from '@/components/AuthScreen';
import { currentSession } from '@/lib/gym';
import { pageLang } from '@/lib/lang-server';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Page({ searchParams }: Props) {
  const sp = await searchParams;
  if (await currentSession()) redirect('/app');
  return <AuthScreen mode="signup" lang={await pageLang(sp.lang)} next={one(sp.next)} error={one(sp.error)} />;
}
