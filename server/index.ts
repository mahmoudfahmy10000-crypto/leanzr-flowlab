import 'dotenv/config';
import { buildApp } from './app.ts';

const app = await buildApp({ logger: true });
const port = Number(process.env.PORT ?? 8787);
await app.listen({ port, host: '0.0.0.0' });
console.log(`LEANZR API listening on :${port} (${process.env.DATABASE_URL ? 'postgres' : 'pglite'})`);

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`LEANZR API shutting down on ${signal}...`);
  try {
    await app.close();
    process.exit(0);
  } catch (problem) {
    console.error('Shutdown error:', problem);
    process.exit(1);
  }
};

process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT', () => { void shutdown('SIGINT'); });
