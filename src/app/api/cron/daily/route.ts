import { and, eq, gte, lte, isNull, sql, not } from 'drizzle-orm';
import { db } from '@/db';
import { emailLog, gym, member, period, user } from '@/db/schema';
import { logActivity } from '@/lib/activity';
import { asLang, layout, mailConfigured, sendMail } from '@/lib/mail';
import { todayISO, accessOf } from '@/lib/gym';
import type { Lang } from '@/lib/i18n';

const CRON_SECRET = process.env.CRON_SECRET;
const DAILY_CAP = 280;
const TIME_BUDGET_MS = 55_000;

export async function GET(req: Request) {
  if (!CRON_SECRET || req.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  if (!mailConfigured()) return Response.json({ skipped: 'smtp_not_configured' });

  const start = Date.now();
  const today = todayISO();
  let sent = 0;

  const gyms = await db
    .select({ id: gym.id, name: gym.name, settings: gym.settings, status: gym.status, paidUntil: gym.paidUntil, trialEndsAt: gym.trialEndsAt, ownerId: gym.ownerId })
    .from(gym)
    .where(not(eq(gym.status, 'suspended')));

  for (const g of gyms) {
    if (sent >= DAILY_CAP || Date.now() - start > TIME_BUDGET_MS) break;
    const access = accessOf(g);
    if (!access.canWrite) continue;

    const s = g.settings as { emailReminders?: boolean; ownerDigest?: boolean; soonDays?: number; lang?: string; business?: string };
    const lang: Lang = asLang(s.lang);
    const soonDays = s.soonDays ?? 3;

    if (s.emailReminders) {
      const soonDate = new Date(Date.now() + soonDays * 86400000).toISOString().slice(0, 10);
      const expiring = await db
        .select({ memberId: member.id, memberName: member.name, memberEmail: member.email, periodId: period.id, endDate: period.endDate })
        .from(period)
        .innerJoin(member, and(eq(member.gymId, period.gymId), eq(member.id, period.memberId)))
        .where(and(eq(period.gymId, g.id), lte(period.endDate, soonDate), not(eq(member.archived, true))))
        .limit(100);

      for (const row of expiring) {
        if (sent >= DAILY_CAP || Date.now() - start > TIME_BUDGET_MS) break;
        if (!row.memberEmail) continue;

        const kind = row.endDate < today ? 'expired' : row.endDate === today ? 'due' : 'soon';
        const already = await db
          .select({ id: emailLog.id })
          .from(emailLog)
          .where(and(eq(emailLog.gymId, g.id), eq(emailLog.memberId, row.memberId), eq(emailLog.periodId, row.periodId), eq(emailLog.kind, kind)))
          .limit(1);
        if (already.length) continue;

        const [owner] = await db.select({ email: user.email }).from(user).where(eq(user.id, g.ownerId)).limit(1);
        const biz = s.business || g.name;
        const subjects: Record<string, Record<string, string>> = {
          soon: { fr: `${biz} - Votre abonnement expire bientôt`, ar: `${biz} - الاشتراك ديالك غادي يسالي قريب` },
          expired: { fr: `${biz} - Votre abonnement a expiré`, ar: `${biz} - الاشتراك ديالك سالا` },
          due: { fr: `${biz} - Votre abonnement expire aujourd'hui`, ar: `${biz} - الاشتراك ديالك كيسالي اليوم` },
        };
        const bodies: Record<string, Record<string, string[]>> = {
          soon: { fr: [`Bonjour ${row.memberName},`, `Votre abonnement chez ${biz} expire le ${row.endDate}. Pensez à renouveler.`], ar: [`مرحبا ${row.memberName},`, `الاشتراك ديالك ف ${biz} غادي يسالي نهار ${row.endDate}. ما تنساش تجدد.`] },
          expired: { fr: [`Bonjour ${row.memberName},`, `Votre abonnement chez ${biz} a expiré le ${row.endDate}.`], ar: [`مرحبا ${row.memberName},`, `الاشتراك ديالك ف ${biz} سالا نهار ${row.endDate}.`] },
          due: { fr: [`Bonjour ${row.memberName},`, `Votre abonnement chez ${biz} expire aujourd'hui.`], ar: [`مرحبا ${row.memberName},`, `الاشتراك ديالك ف ${biz} كيسالي اليوم.`] },
        };

        const mail = layout(lang, { title: subjects[kind]![lang]!, paras: bodies[kind]![lang]!, foot: biz });
        let ok = true;
        let error: string | null = null;
        try {
          await sendMail(row.memberEmail, subjects[kind]![lang]!, mail.html, mail.text, owner?.email);
        } catch (e) {
          ok = false;
          error = (e as Error).message?.slice(0, 300) ?? 'unknown';
        }

        await db.insert(emailLog).values({ gymId: g.id, memberId: row.memberId, periodId: row.periodId, kind, to: row.memberEmail, ok, error }).onConflictDoNothing();
        sent++;
      }
    }

    if (s.ownerDigest) {
      const already = await db
        .select({ id: emailLog.id })
        .from(emailLog)
        .where(and(eq(emailLog.gymId, g.id), isNull(emailLog.memberId), eq(emailLog.kind, `digest:${today}`)))
        .limit(1);
      if (already.length) continue;
      if (sent >= DAILY_CAP) break;

      const [owner] = await db.select({ email: user.email }).from(user).where(eq(user.id, g.ownerId)).limit(1);
      if (!owner) continue;

      const [counts] = await db
        .select({ total: sql<number>`count(*)::int`, active: sql<number>`count(*) filter (where not archived)::int` })
        .from(member)
        .where(eq(member.gymId, g.id));
      const biz = s.business || g.name;
      const sub = lang === 'ar' ? `${biz} - ملخص اليوم` : `${biz} - Résumé du jour`;
      const lines = lang === 'ar'
        ? [`عندك ${counts!.active} مشترك نشيط من ${counts!.total}.`]
        : [`Vous avez ${counts!.active} membres actifs sur ${counts!.total}.`];
      const mail = layout(lang, { title: sub, paras: lines, foot: biz });

      let ok = true;
      let error: string | null = null;
      try {
        await sendMail(owner.email, sub, mail.html, mail.text);
      } catch (e) {
        ok = false;
        error = (e as Error).message?.slice(0, 300) ?? 'unknown';
      }
      await db.insert(emailLog).values({ gymId: g.id, memberId: null, periodId: null, kind: `digest:${today}`, to: owner.email, ok, error }).onConflictDoNothing();
      sent++;
    }
  }

  await logActivity('reminders_sent', { meta: { sent, elapsed: Date.now() - start } });
  return Response.json({ sent, elapsed: Date.now() - start });
}
