import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Sans_Arabic } from 'next/font/google';
import { cookies } from 'next/headers';
import { LANG_COOKIE, asLang, dirOf } from '@/lib/i18n';
import './karni.css';
import './extra.css';

const plex = IBM_Plex_Sans_Arabic({ subsets: ['arabic', 'latin'], weight: ['400', '500', '600', '700'], display: 'swap', variable: '--font-plex' });

export const metadata: Metadata = {
  title: 'Karni - Votre carnet, sur votre téléphone',
  description: 'Abonnés, paiements, rappels : le carnet des salles de sport et centres de soutien.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icons/icon-192.png', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Karni', statusBarStyle: 'default' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#2B4ACB', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = asLang((await cookies()).get(LANG_COOKIE)?.value);
  return (
    <html lang={lang} dir={dirOf(lang)} className={plex.variable} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
