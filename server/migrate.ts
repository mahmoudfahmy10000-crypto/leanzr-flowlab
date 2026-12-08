import 'dotenv/config';
import { createDb, migrate } from './db/index.ts';

const db = await createDb();
await migrate(db);
console.log('schema applied to', process.env.DATABASE_URL ? 'postgres' : 'pglite');
await db.close();
