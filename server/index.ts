import 'dotenv/config';
import { buildApp } from './app.ts';

const app = await buildApp({ logger: true });
const port = Number(process.env.PORT ?? 8787);
await app.listen({ port, host: '0.0.0.0' });
console.log(`LEANZR API listening on :${port} (${process.env.DATABASE_URL ? 'postgres' : 'pglite'})`);
