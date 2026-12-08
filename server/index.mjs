#!/usr/bin/env node
/** Start the LEANZR FlowLab server. */
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from './db.mjs';
import { createApp } from './app.mjs';

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_FILE = process.env.LEANZR_DB ?? path.join('data', 'leanzr.db');

function lanAddresses() {
  const out = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
    }
  }
  return out;
}

const db = openDatabase(DB_FILE);
const app = createApp({ db });

const server = app.listen(PORT, HOST, () => {
  const lines = [
    '',
    '  LEANZR FlowLab',
    '  ------------------------------------------',
    `  On this computer : http://localhost:${PORT}`,
    ...lanAddresses().map((address) => `  From a phone     : http://${address}:${PORT}`),
    `  Database         : ${DB_FILE}`,
    '  Stop with Ctrl+C',
    '',
  ];
  console.log(lines.join('\n'));
});

const shutdown = (signal) => {
  console.log(`\n[server] ${signal} received, closing.`);
  server.close(() => {
    try { db.close(); } catch { /* already closed */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
