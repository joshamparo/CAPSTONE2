const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const prisma = require('../utils/prisma');
const { createSessionToken } = require('../utils/sessionToken');
const router = require('../routes/patientPortal');

test('patient portal verifies identity, ignores spoofed IDs and returns paginated requests', async () => {
  const saved = { findFirst: prisma.patients.findFirst, findUnique: prisma.patients.findUnique, query: prisma.$queryRawUnsafe, secret: process.env.SESSION_SECRET };
  process.env.SESSION_SECRET = 'portal-test-only';
  const patientId = '11111111-1111-4111-8111-111111111111';
  const email = 'patient@example.test';
  let queryArgs;
  prisma.patients.findFirst = async ({ where }) => {
    assert.equal(where.id, patientId);
    return { id: patientId, email, first_name: 'Ana', last_name: 'Santos' };
  };
  prisma.patients.findUnique = async ({ where, select }) => {
    assert.equal(where.id, patientId);
    assert.equal(select.password, undefined);
    assert.equal(select.clinical_records, undefined);
    return { id: patientId, email, first_name: 'Ana', last_name: 'Santos' };
  };
  prisma.$queryRawUnsafe = async (...args) => {
    queryArgs = args;
    return Array.from({ length: 11 }, (_, i) => ({ id: 'request:' + i, status: 'Pending', category: 'pending' }));
  };
  const app = express();
  app.use('/api/patient-portal', router);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = 'http://127.0.0.1:' + server.address().port + '/api/patient-portal';
  const headers = { Authorization: 'Bearer ' + createSessionToken({ id: patientId, email, role: 'patient' }), 'x-user-id': 'attacker-id', 'x-user-email': 'other@example.test' };
  try {
    assert.equal((await fetch(origin + '/appointments')).status, 401);
    assert.equal((await fetch(origin + '/profile', { headers: { Authorization: 'Bearer ' + createSessionToken({ id: patientId, email, role: 'nurse' }) } })).status, 403);
    const profile = await fetch(origin + '/profile?patientId=another-patient', { headers });
    assert.equal(profile.status, 200);
    assert.equal(profile.headers.get('cache-control'), 'no-store');
    assert.equal((await profile.json()).id, patientId);
    const response = await fetch(origin + '/appointments?status=pending&page=2&patientId=attacker-id&email=other@example.test', { headers });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.items.length, 10);
    assert.equal(body.hasMore, true);
    assert.equal(body.page, 2);
    assert.deepEqual(queryArgs.slice(1), [patientId, email, 'pending', 11, 10, null]);
    assert.equal((await fetch(origin + '/appointments?status=invalid', { headers })).status, 400);
    await fetch(origin + '/appointments?page=-1', { headers });
    assert.equal(queryArgs[5], 0);
    prisma.$queryRawUnsafe = async () => { throw new Error('database credentials must never leak'); };
    const failed = await fetch(origin + '/appointments', { headers });
    assert.equal(failed.status, 500);
    assert.doesNotMatch(JSON.stringify(await failed.json()), /credentials/);
  } finally {
    prisma.patients.findFirst = saved.findFirst;
    prisma.patients.findUnique = saved.findUnique;
    prisma.$queryRawUnsafe = saved.query;
    if (saved.secret === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = saved.secret;
    await new Promise(resolve => server.close(resolve));
  }
});
