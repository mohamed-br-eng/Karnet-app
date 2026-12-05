import { redirect } from 'next/navigation';
import { AdminPanel } from '@/components/AdminPanel';
import { currentSession } from '@/lib/gym';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const s = await currentSession();
  if (!s) redirect('/login');
  if (s.user.role !== 'admin') redirect('/app');
  return <AdminPanel />;
}
