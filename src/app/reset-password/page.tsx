import { AuthScreen } from '@/components/AuthScreen';
import { pageLang } from '@/lib/lang-server';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Page({ searchParams }: Props) {
  const sp = await searchParams;
  return <AuthScreen mode="reset" lang={await pageLang(sp.lang)} token={one(sp.token)} error={one(sp.error)} />;
}
