import 'dotenv/config';
import { createDb, migrate } from './db/index.ts';

const db = await createDb();
const { applied } = await migrate(db);
console.log(
  applied.length
    ? `schema applied to ${process.env.DATABASE_URL ? 'postgres' : 'pglite'}: ${applied.join(', ')}`
    : `schema already up to date on ${process.env.DATABASE_URL ? 'postgres' : 'pglite'}`,
);
await db.close();
