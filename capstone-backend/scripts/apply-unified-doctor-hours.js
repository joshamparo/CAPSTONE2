// Explicitly apply the reviewed archival migration; do not change bootstrap's DML policy.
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
    const filename = 'manual_migration_unified_doctor_hours.sql';
    const sql = fs.readFileSync(path.join(__dirname, '..', 'prisma', filename), 'utf8').trim();
    const checksum = crypto.createHash('sha256').update(sql, 'utf8').digest('hex');
    const previous = await client.query('SELECT checksum FROM public.schema_bootstrap_migrations WHERE filename=$1', [filename]);
    if (previous.rows.length && previous.rows[0].checksum !== checksum) throw new Error('Migration checksum changed; review required.');
    if (!previous.rows.length) {
      await client.query(sql);
      await client.query('INSERT INTO public.schema_bootstrap_migrations(filename,checksum) VALUES($1,$2)', [filename, checksum]);
    }
    await client.query('COMMIT');
    const counts = await client.query('SELECT source_table, count(*)::int AS archived FROM public.doctor_availability_override_archive GROUP BY source_table');
    console.log('Unified doctor hours migration applied.', JSON.stringify(counts.rows));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Shared schedule migration failed; transaction rolled back.', error.code || 'MIGRATION_ERROR');
    if (error.code === '42601') console.error('SQL syntax:', error.message, 'position:', error.position || error.internalPosition || 'unknown');
    process.exitCode = 1;
  } finally { await client.end(); }
}
apply().catch(() => { console.error('Schedule migration configuration unavailable.'); process.exitCode = 1; });
