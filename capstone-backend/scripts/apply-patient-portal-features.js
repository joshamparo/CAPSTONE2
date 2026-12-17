// Explicitly reviewed migration: install status capture for app and web writes.
// Uses the same database selection as bootstrap-schema.js. No profile backfill.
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
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '10s'");
    const lock = await client.query('SELECT pg_try_advisory_xact_lock($1) AS acquired', [2077461108]);
    if (!lock.rows[0].acquired) throw new Error('Another migration is running.');
    await client.query('CREATE TABLE IF NOT EXISTS public.schema_bootstrap_migrations (filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const filename of ['manual_migration_patient_portal_features.sql', 'manual_migration_patient_portal_event_capture.sql']) {
      const sql = fs.readFileSync(path.join(__dirname, '..', 'prisma', filename), 'utf8').trim();
      await client.query(sql);
      const checksum = crypto.createHash('sha256').update(sql, 'utf8').digest('hex');
      await client.query('INSERT INTO public.schema_bootstrap_migrations(filename,checksum) VALUES($1,$2) ON CONFLICT(filename) DO UPDATE SET checksum=excluded.checksum,applied_at=now()', [filename, checksum]);
    }
    await client.query('COMMIT');
    console.log('Patient portal tables and both appointment history triggers installed.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    // Avoid printing connection details or patient values from database errors.
    console.error('Patient portal migration failed; changes rolled back.', error.code || 'CONNECTION_OR_MIGRATION_ERROR');
    process.exitCode = 1;
  } finally { await client.end(); }
}
apply().catch(() => { console.error('Patient portal migration configuration unavailable.'); process.exitCode = 1; });
