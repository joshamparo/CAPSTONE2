const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

async function apply() {
  const connectionString = process.env.SCHEMA_DATABASE_URL || process.env.DATABASE_URL || process.env.DIRECT_URL;
  if (!connectionString) throw new Error('Database configuration is required.');
  const client = new Client({ connectionString, connectionTimeoutMillis: 15000, statement_timeout: 30000 });
  try {
    await client.connect();
    if (process.argv.includes('--inspect')) {
      const constraints = await client.query("SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='public.requests'::regclass AND contype='c'");
      console.log('Request status constraints:', JSON.stringify(constraints.rows));
      return;
    }
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '10s'");
    const lock = await client.query('SELECT pg_try_advisory_xact_lock($1) AS acquired', [2077461108]);
    if (!lock.rows[0].acquired) throw new Error('Another migration is running.');
    const filename = 'manual_migration_pharmacy_request_response.sql';
    const sql = fs.readFileSync(path.join(__dirname, '..', 'prisma', filename), 'utf8').trim();
    const checksum = crypto.createHash('sha256').update(sql, 'utf8').digest('hex');
    const previous = await client.query('SELECT checksum FROM public.schema_bootstrap_migrations WHERE filename=$1', [filename]);
    if (previous.rows.length && previous.rows[0].checksum !== checksum) throw new Error('Migration checksum changed; review required.');
    if (!previous.rows.length) {
      await client.query(sql);
      await client.query('INSERT INTO public.schema_bootstrap_migrations(filename,checksum) VALUES($1,$2)', [filename, checksum]);
    }
    await client.query('COMMIT');
    console.log('Pharmacy response schema applied. Existing orders retained.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Pharmacy response migration failed; rolled back.', error.code || 'MIGRATION_ERROR');
    process.exitCode = 1;
  } finally { await client.end(); }
}
apply().catch(() => { console.error('Migration configuration unavailable.'); process.exitCode = 1; });
