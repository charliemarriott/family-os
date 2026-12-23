// The connection to the database (Neon), and keeping its tables up to date.

import { readdir, readFile } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

export const configured = () => !!process.env.DATABASE_URL;

let pool = null;
let ready = null;

function connect() {
  if (pool) return pool;
  pool = new pg.Pool({
    // Check the server's certificate properly, which is what 'require' already means today.
    connectionString: process.env.DATABASE_URL.replace('sslmode=require', 'sslmode=verify-full'), max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 15000, query_timeout: 25000,
  });
  // A dropped idle connection isn't a problem: the pool opens a new one.
  pool.on('error', (e) => console.warn('database connection dropped', e.message));
  if (process.env.VERCEL) attachDatabasePool(pool);
  return pool;
}

// Runs any files in db/ that this database hasn't had yet, in order, once each.
async function migrate(db) {
  const dir = new URL('../db/', import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const c = await db.connect();
  try {
    const exists = await c.query("select to_regclass('public.schema_versions') as t");
    const done = exists.rows[0].t ? new Set((await c.query('select file from schema_versions')).rows.map((r) => r.file)) : new Set();
    if (files.every((f) => done.has(f))) return;
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock(4200001)'); // one server at a time
    await c.query('create table if not exists schema_versions (file text primary key, at timestamptz not null default now())');
    for (const f of files) {
      const { rowCount } = await c.query('insert into schema_versions (file) values ($1) on conflict do nothing', [f]);
      if (!rowCount) continue;
      await c.query(await readFile(new URL(f, dir), 'utf8'));
      console.log('database updated:', f);
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

export async function database() {
  const db = connect();
  ready ??= migrate(db).catch((e) => { ready = null; throw e; });
  await ready;
  return db;
}

export async function query(sql, params) { return (await (await database()).query(sql, params)).rows; }

export async function transaction(fn) {
  const c = await (await database()).connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally { c.release(); }
}

// Signing keys come from the database address, which already contains a long
// random password. That leaves one secret to look after instead of three.
export function signingKey(purpose) {
  return createHmac('sha256', process.env.APP_SECRET || process.env.DATABASE_URL).update(`family-os:${purpose}`).digest('hex');
}

export async function getSecret(name) { return (await query('select value from secrets where name = $1', [name]))[0]?.value ?? null; }
export async function setSecret(name, value) {
  if (value == null) await query('delete from secrets where name = $1', [name]);
  else await query('insert into secrets (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value', [name, value]);
}
