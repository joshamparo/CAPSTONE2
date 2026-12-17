'use strict';

// Call with the same transaction that saves the change. A failed audit write
// must roll back the change rather than silently lose its history.
async function recordActivity(tx, auth, { action, target, details = '' }) {
  if (!auth?.email) throw new Error('Authenticated audit actor is required.');
  return tx.activity_logs.create({ data: {
    actor_name: String(auth.email).trim().toLowerCase(),
    role: String(auth.role || 'admin'),
    action: String(action).slice(0, 100),
    target: String(target).slice(0, 300),
    details: String(details).slice(0, 3000)
  } });
}

module.exports = { recordActivity };
