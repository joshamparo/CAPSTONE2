'use strict';

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) throw fail('Include 1 to 50 inventory items.');
  const seen = new Set();
  return items.map(item => {
    const type = String(item?.type || item?.itemType || '').trim().toLowerCase();
    const itemId = String(item?.itemId || item?.id || '').trim();
    const qty = Number(item?.qty ?? item?.quantity);
    if (!['medicine', 'supply'].includes(type) || !/^[1-9]\d{0,17}$/.test(itemId)) throw fail('Select a valid inventory item.');
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 10000) throw fail('Quantity must be a whole number from 1 to 10000.');
    const key = `${type}:${itemId}`;
    if (seen.has(key)) throw fail('Combine duplicate inventory items into one quantity.');
    seen.add(key);
    return { type, itemId, qty };
  }).sort((a, b) => a.type.localeCompare(b.type) || (BigInt(a.itemId) < BigInt(b.itemId) ? -1 : 1));
}

async function inventoryItem(tx, item, lock = false) {
  const table = item.type === 'medicine' ? 'medicines' : 'supplies';
  const rows = await tx.$queryRawUnsafe(`SELECT * FROM public.${table} WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, BigInt(item.itemId));
  const row = rows[0];
  if (!row) throw fail('An inventory item no longer exists. Refresh the inventory list.');
  const name = String(row.name || row.item_name || 'Item');
  const unitPrice = Number(row.price ?? row.unit_price ?? 0);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) throw fail('An inventory item has an invalid price. Contact the pharmacist.', 409);
  const lineTotal = Math.round(unitPrice * 100) / 100 * item.qty;
  return { ...item, name, unitPrice, lineTotal, stock: Number(row.stock || 0), description: `${item.type === 'medicine' ? 'Medicine' : 'Supply'}: ${name} x${item.qty}` };
}

async function requesterIdentity(db, auth) {
  if (!auth?.email) throw fail('Authentication required.', 401);
  const email = String(auth.email).trim().toLowerCase();
  if (auth.role !== 'nurse') return { email, name: email };
  const user = await db.nurses.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { first_name: true, last_name: true } });
  if (!user) throw fail('Nurse account not found.', 403);
  return { email, name: [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || email };
}

module.exports = { fail, normalizeItems, inventoryItem, requesterIdentity };
