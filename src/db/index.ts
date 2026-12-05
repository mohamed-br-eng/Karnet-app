import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

type G = typeof globalThis & { __karniDb?: PostgresJsDatabase<typeof schema>; __karniSql?: postgres.Sql };

function init(): PostgresJsDatabase<typeof schema> {
  const g = globalThis as G;
  if (g.__karniDb) return g.__karniDb;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL manquant');
  const client =
    g.__karniSql ??
    postgres(url, {
      max: Number(process.env.DB_POOL_MAX || 5),
      prepare: false,
      idle_timeout: 20,
      connect_timeout: 15,
    });
  if (process.env.NODE_ENV !== 'production') g.__karniSql = client;
  const d = drizzle(client, { schema });
  if (process.env.NODE_ENV !== 'production') g.__karniDb = d;
  return d;
}

export const db = new Proxy({} as PostgresJsDatabase<typeof schema>, {
  get(_t, prop, receiver) {
    return Reflect.get(init(), prop, receiver);
  },
});
export type DB = PostgresJsDatabase<typeof schema>;
export { schema };
