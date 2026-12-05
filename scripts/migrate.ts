import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL requis');
  process.exit(1);
}

const client = postgres(url, { max: 1 });
const db = drizzle(client);

async function run() {
  console.log('Migration...');
  await migrate(db, { migrationsFolder: './drizzle' });
  console.log('OK');
  await client.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
