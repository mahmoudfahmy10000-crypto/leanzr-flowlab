/** One database, two drivers: real Postgres in production, PGlite (Postgres in WASM) for tests and a laptop. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export interface QueryResult<T> { rows: T[] }
export type QueryFn = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<QueryResult<T>>;
export interface Db {
  query: QueryFn;
  /** Several statements that must all land or none of them: a factory without its owner is not a factory. */
  transaction<T>(work: (q: QueryFn) => Promise<T>): Promise<T>;
  /** Multi-statement SQL: schema and migrations. Not for parameterised queries. */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

const here = dirname(fileURLToPath(import.meta.url));
export const schemaSql = readFileSync(join(here, 'schema.sql'), 'utf8');

export async function createDb(url = process.env.DATABASE_URL): Promise<Db> {
  if (!url || url.startsWith('pglite')) {
    // No DATABASE_URL means the laptop mode: Postgres in WASM, kept in ./.pglite so a
    // restart does not lose the organisation he just created. Tests pass pglite:memory://.
    const lite = new PGlite(url && url.startsWith('pglite:') ? url.slice('pglite:'.length) : '.pglite');
    await lite.waitReady;
    return {
      async query<T>(sql: string, params?: unknown[]) { return (await lite.query<T>(sql, params as never)) as QueryResult<T>; },
      async transaction<T>(work: (q: QueryFn) => Promise<T>) {
        await lite.exec('BEGIN');
        try {
          const out = await work(async <U>(sql: string, params?: unknown[]) => (await lite.query<U>(sql, params as never)) as QueryResult<U>);
          await lite.exec('COMMIT');
          return out;
        } catch (problem) {
          await lite.exec('ROLLBACK');
          throw problem;
        }
      },
      async exec(sql: string) { await lite.exec(sql); },
      async close() { await lite.close(); },
    };
  }
  const pool = new pg.Pool({ connectionString: url });
  return {
    async query<T>(sql: string, params?: unknown[]) { return (await pool.query(sql, params as never)) as unknown as QueryResult<T>; },
    async transaction<T>(work: (q: QueryFn) => Promise<T>) {
      // One client for the whole unit of work: a pooled query would land on a different
      // connection and would not see the open transaction.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await work(async <U>(sql: string, params?: unknown[]) => (await client.query(sql, params as never)) as unknown as QueryResult<U>);
        await client.query('COMMIT');
        return out;
      } catch (problem) {
        await client.query('ROLLBACK');
        throw problem;
      } finally {
        client.release();
      }
    },
    async exec(sql: string) { await pool.query(sql); },
    async close() { await pool.end(); },
  };
}

export async function migrate(db: Db) {
  await db.exec(schemaSql);
}

/**
 * The single place multi-tenancy is enforced. Every tenant query must name org_id as $1,
 * either as a predicate or as the inserted column. A query that forgets it throws here
 * instead of quietly returning another organisation's rows.
 */
export function tenantQuery(db: Db) {
  return async function scoped<T = Record<string, unknown>>(orgId: string, sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    if (!orgId) throw new Error('tenant query without an organisation');
    const text = sql.trim();
    const isInsert = /^insert\s+into/i.test(text);
    const scoped = isInsert
      ? /^insert\s+into\s+\w+\s*\([^)]*\borg_id\b/i.test(text)
      : /\borg_id\s*=\s*\$1\b/i.test(text);
    if (!scoped) throw new Error('tenant query is missing its org_id scope: ' + text.slice(0, 80));
    return db.query<T>(text, [orgId, ...params]);
  };
}

export const newId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
