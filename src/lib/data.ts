import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { db } from '@/db';
import { gym, member, payment, period } from '@/db/schema';

/* ---------- the member document the app works with (one client, its subscriptions, their payments) ---------- */

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.coerce.number().finite().min(0).max(1e9);

const paymentDoc = z
  .object({
    id,
    amount: money,
    date: isoDate,
    method: z.string().max(20).optional().default('cash'),
    receipt: z.string().max(40).nullish(),
    voided: z.boolean().optional(),
    voidReason: z.string().max(500).nullish(),
    voidedAt: isoDate.nullish(),
  })
  .catchall(z.unknown());

const periodDoc = z
  .object({
    id,
    planName: z.string().max(120).optional().default(''),
    start: isoDate,
    end: isoDate,
    price: money,
    payments: z.array(paymentDoc).max(1000).optional().default([]),
  })
  .catchall(z.unknown());

export const memberDoc = z
  .object({
    id,
    name: z.string().trim().min(1).max(160),
    phone: z.string().max(24),
    email: z.string().trim().max(200).email().or(z.literal('')).nullish(),
    note: z.string().max(4000).nullish(),
    groupId: z.string().max(64).nullish(),
    archived: z.boolean().optional().default(false),
    demo: z.boolean().optional(),
    reminded: z.record(z.string(), z.unknown()).nullish(),
    createdAt: isoDate.nullish(),
    periods: z.array(periodDoc).max(1000).optional().default([]),
  })
  .catchall(z.unknown());

export type MemberDoc = z.infer<typeof memberDoc>;

const MEMBER_KEYS = new Set(['id', 'name', 'phone', 'email', 'note', 'groupId', 'archived', 'demo', 'reminded', 'createdAt', 'periods']);
const PERIOD_KEYS = new Set(['id', 'planName', 'start', 'end', 'price', 'payments']);
const PAYMENT_KEYS = new Set(['id', 'amount', 'date', 'method', 'receipt', 'voided', 'voidReason', 'voidedAt']);
const extraOf = (o: Record<string, unknown>, known: Set<string>) =>
  Object.fromEntries(Object.entries(o).filter(([k, v]) => !known.has(k) && v !== undefined));

// one array parameter instead of one parameter per id: large imports stay far below Postgres' 65k parameter limit
const anyOf = (col: PgColumn, ids: string[]): SQL => sql`${col} = ANY(${sql.param(ids)}::text[])`;
const noneOf = (col: PgColumn, ids: string[]): SQL => sql`NOT (${col} = ANY(${sql.param(ids)}::text[]))`;

export const MAX_MEMBERS = Number(process.env.MAX_MEMBERS_PER_GYM || 5000);

/* ---------- read ---------- */

export async function loadMembers(gymId: string) {
  const [ms, ps, pays] = await Promise.all([
    db.select().from(member).where(eq(member.gymId, gymId)),
    db.select().from(period).where(eq(period.gymId, gymId)).orderBy(asc(period.position)),
    db.select().from(payment).where(eq(payment.gymId, gymId)).orderBy(asc(payment.position)),
  ]);
  const payByPeriod = new Map<string, Record<string, unknown>[]>();
  for (const x of pays) {
    const arr = payByPeriod.get(x.periodId) ?? [];
    arr.push({
      ...x.extra,
      id: x.id,
      amount: Number(x.amount),
      date: x.paidOn,
      method: x.method,
      ...(x.receipt ? { receipt: x.receipt } : {}),
      ...(x.voided ? { voided: true, voidReason: x.voidReason ?? '', voidedAt: x.voidedOn ?? undefined } : {}),
    });
    payByPeriod.set(x.periodId, arr);
  }
  const perByMember = new Map<string, Record<string, unknown>[]>();
  for (const p of ps) {
    const arr = perByMember.get(p.memberId) ?? [];
    arr.push({ ...p.extra, id: p.id, planName: p.planName, start: p.startDate, end: p.endDate, price: Number(p.price), payments: payByPeriod.get(p.id) ?? [] });
    perByMember.set(p.memberId, arr);
  }
  return ms.map((m) => ({
    ...m.extra,
    id: m.id,
    name: m.name,
    phone: m.phone,
    ...(m.email ? { email: m.email } : {}),
    ...(m.note ? { note: m.note } : {}),
    ...(m.groupId ? { groupId: m.groupId } : {}),
    archived: m.archived,
    ...(m.demo ? { demo: true } : {}),
    ...(m.reminded ? { reminded: m.reminded } : {}),
    createdAt: m.createdOn ?? undefined,
    periods: perByMember.get(m.id) ?? [],
  }));
}

/* ---------- write ---------- */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function bumpVersion(tx: Tx, gymId: string) {
  const [r] = await tx
    .update(gym)
    .set({ dataVersion: sql`${gym.dataVersion} + 1`, updatedAt: new Date() })
    .where(eq(gym.id, gymId))
    .returning({ v: gym.dataVersion });
  return r?.v ?? 0;
}

/** Upserts whole member documents: periods and payments missing from a document are removed. */
export async function saveMembers(gymId: string, docs: MemberDoc[]): Promise<number> {
  if (!docs.length) return 0;
  return db.transaction(async (tx) => {
    const ids = docs.map((d) => d.id);
    const [{ existing }] = await tx
      .select({ existing: sql<number>`count(*)::int` })
      .from(member)
      .where(and(eq(member.gymId, gymId), noneOf(member.id, ids)));
    if (existing + docs.length > MAX_MEMBERS) throw Object.assign(new Error('too_many_members'), { code: 'too_many_members' });

    const memberRows = docs.map((d) => ({
      gymId,
      id: d.id,
      name: d.name,
      phone: d.phone,
      email: d.email || null,
      note: d.note || null,
      groupId: d.groupId || null,
      archived: !!d.archived,
      demo: !!d.demo,
      reminded: (d.reminded as Record<string, unknown> | null | undefined) ?? null,
      extra: extraOf(d, MEMBER_KEYS),
      createdOn: d.createdAt || null,
      updatedAt: new Date(),
    }));
    const periodRows = docs.flatMap((d) =>
      d.periods.map((p, i) => ({
        gymId,
        id: p.id,
        memberId: d.id,
        position: i,
        planName: p.planName || '',
        startDate: p.start,
        endDate: p.end,
        price: String(p.price),
        extra: extraOf(p, PERIOD_KEYS),
      })),
    );
    const paymentRows = docs.flatMap((d) =>
      d.periods.flatMap((p) =>
        p.payments.map((x, i) => ({
          gymId,
          id: x.id,
          periodId: p.id,
          memberId: d.id,
          position: i,
          amount: String(x.amount),
          paidOn: x.date,
          method: x.method || 'cash',
          receipt: x.receipt || null,
          voided: !!x.voided,
          voidReason: x.voided ? x.voidReason || '' : null,
          voidedOn: x.voided ? x.voidedAt || null : null,
          extra: extraOf(x, PAYMENT_KEYS),
        })),
      ),
    );

    for (const part of chunks(memberRows, 500)) {
      await tx
        .insert(member)
        .values(part)
        .onConflictDoUpdate({
          target: [member.gymId, member.id],
          set: {
            name: sql`excluded.name`,
            phone: sql`excluded.phone`,
            email: sql`excluded.email`,
            note: sql`excluded.note`,
            groupId: sql`excluded.group_id`,
            archived: sql`excluded.archived`,
            demo: sql`excluded.demo`,
            reminded: sql`excluded.reminded`,
            extra: sql`excluded.extra`,
            createdOn: sql`excluded.created_on`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }

    // drop what the documents no longer contain (payments first, then periods)
    const payIds = paymentRows.map((r) => r.id);
    const perIds = periodRows.map((r) => r.id);
    await tx.delete(payment).where(and(eq(payment.gymId, gymId), anyOf(payment.memberId, ids), payIds.length ? noneOf(payment.id, payIds) : undefined));
    await tx.delete(period).where(and(eq(period.gymId, gymId), anyOf(period.memberId, ids), perIds.length ? noneOf(period.id, perIds) : undefined));

    for (const part of chunks(periodRows, 500)) {
      await tx
        .insert(period)
        .values(part)
        .onConflictDoUpdate({
          target: [period.gymId, period.id],
          set: {
            memberId: sql`excluded.member_id`,
            position: sql`excluded.position`,
            planName: sql`excluded.plan_name`,
            startDate: sql`excluded.start_date`,
            endDate: sql`excluded.end_date`,
            price: sql`excluded.price`,
            extra: sql`excluded.extra`,
          },
        });
    }
    for (const part of chunks(paymentRows, 500)) {
      await tx
        .insert(payment)
        .values(part)
        .onConflictDoUpdate({
          target: [payment.gymId, payment.id],
          set: {
            periodId: sql`excluded.period_id`,
            memberId: sql`excluded.member_id`,
            position: sql`excluded.position`,
            amount: sql`excluded.amount`,
            paidOn: sql`excluded.paid_on`,
            method: sql`excluded.method`,
            receipt: sql`excluded.receipt`,
            voided: sql`excluded.voided`,
            voidReason: sql`excluded.void_reason`,
            voidedOn: sql`excluded.voided_on`,
            extra: sql`excluded.extra`,
          },
        });
    }
    return bumpVersion(tx, gymId);
  });
}

export async function deleteMembers(gymId: string, ids: string[]): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.delete(member).where(and(eq(member.gymId, gymId), anyOf(member.id, ids)));
    return bumpVersion(tx, gymId);
  });
}

/* ---------- settings: business name, currency, plans, groups, receipt counters, templates, logo ---------- */

export const MAX_SETTINGS_BYTES = 600_000;
const settingsDoc = z
  .object({
    business: z.string().max(120).optional(),
    currency: z.string().max(12).optional(),
    lang: z.enum(['fr', 'ar']).optional(),
    soonDays: z.coerce.number().int().min(0).max(365).optional(),
    emailReminders: z.boolean().optional(),
    ownerDigest: z.boolean().optional(),
  })
  .catchall(z.unknown());

export function parseSettings(body: unknown) {
  const raw = JSON.stringify(body ?? {});
  if (raw.length > MAX_SETTINGS_BYTES) throw Object.assign(new Error('settings_too_large'), { code: 'settings_too_large' });
  return settingsDoc.parse(body);
}

export async function saveSettings(gymId: string, settings: Record<string, unknown>) {
  const name = typeof settings.business === 'string' ? settings.business.trim().slice(0, 120) : undefined;
  const [r] = await db
    .update(gym)
    .set({ settings, ...(name !== undefined ? { name } : {}), dataVersion: sql`${gym.dataVersion} + 1`, updatedAt: new Date() })
    .where(eq(gym.id, gymId))
    .returning({ v: gym.dataVersion });
  return r?.v ?? 0;
}
