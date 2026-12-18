const express = require('express');
const router = express.Router();
const prisma = require('../utils/prisma');
const requireRole = require('../middleware/requireRole');
const { recordActivity } = require('../utils/activityAudit');
const { fail, normalizeItems, inventoryItem, requesterIdentity } = require('../utils/pharmacyRequests');
const requireIdempotency = require('../middleware/requireIdempotency');
const { sendError } = require('../utils/httpErrors');

const normalizeRole = (v) => String(v || '').trim().toLowerCase();
const headerRole = (req) => normalizeRole(req.headers['x-user-role']);

const serialize = (obj) =>
  JSON.parse(JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));

const toMoney = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.00';
  return (Math.round(n * 100) / 100).toFixed(2);
};

function parseStructuredItemsFromMessage(msg) {
  const t = String(msg || '');
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  const map = {};
  lines.forEach((l) => {
    const idx = l.indexOf(':');
    if (idx > 0) {
      const k = l.slice(0, idx).trim().toLowerCase().replace(/\s+/g, '');
      const v = l.slice(idx + 1).trim();
      map[k] = v;
    }
  });
  const itemsJsonRaw = map.itemsjson || map.items || '';
  if (!itemsJsonRaw) return [];
  try {
    const parsed = JSON.parse(itemsJsonRaw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

router.use(requireRole(['nurse', 'pharmacist', 'admin']));

// POST: Submit an inventory order or existing correction request
router.post('/', requireIdempotency('pharmacy-request-create'), async (req, res) => {
    try {
        const role = headerRole(req);
        if (role !== 'nurse' && role !== 'admin') return res.status(403).json({ message: 'Forbidden' });

        const identity = await requesterIdentity(prisma, req.auth);
        const { patientId, patientName, requestType, details } = req.body;

        const requestedBy = identity.name;
        if (!requestedBy || !requestType || !details) {
            return res.status(400).json({ message: "Requester Name, Request Type, and Details are required" });
        }

        const requestTypeClean = String(requestType || '').trim();
        if (!requestTypeClean) return res.status(400).json({ message: 'Request Type cannot be empty.' });
        let detailsTrim = String(details || '').trim();
        if (detailsTrim.length > 20000) throw fail('Request details are too long.');
        if (!detailsTrim) return res.status(400).json({ message: 'Details cannot be empty.' });

        if (requestTypeClean === 'Medication' || requestTypeClean === 'Supply') {
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(patientId || ''))) throw fail('Select a patient before submitting the order.');
          const patient = await prisma.patients.findUnique({where:{id:patientId},select:{id:true}});
          if (!patient) throw fail('Patient not found. Refresh the patient list.',404);
          const items = normalizeItems(parseStructuredItemsFromMessage(detailsTrim));
          const expectedType = requestTypeClean === 'Medication' ? 'medicine' : 'supply';
          if (items.some(item => item.type !== expectedType)) throw fail('The selected items do not match the request type.');
          const canonical = [];
          for (const item of items) canonical.push(await inventoryItem(prisma,item));
          // Stock is checked when pharmacy fulfills, not when a nurse asks.
          // Canonical inventory names/prices replace caller-supplied billing data.
          detailsTrim = detailsTrim.split('\n').filter(line => !/^\s*(type|itemsjson|items|unit price|total amount)\s*:/i.test(line)).join('\n');
          detailsTrim += '\nType: ' + requestTypeClean.toLowerCase() + '\nItemsJson: ' + JSON.stringify(canonical.map(({stock,...item})=>item));
          detailsTrim += '\nTotal Amount: ' + toMoney(canonical.reduce((sum,item)=>sum+item.lineTotal,0));
        }

        const safePatientName = patientName != null ? String(patientName).trim() : '';

        const newRequest = await prisma.$transaction(async tx => {
            const saved = await tx.requests.create({
                data: {
                    patient_id: patientId,
                    patient_name: safePatientName || null,
                    requested_by: requestedBy,
                    requested_by_email: identity.email,
                    // requestType isn't in the schema, using message for details
                    message: detailsTrim,
                    status: 'Pending'
                }
            });

            await recordActivity(tx,req.auth,{action:'Create Pharmacy Request',target:`Request:${saved.id}`,details:`Submitted ${requestTypeClean} request.`});
            return saved;
        });
        res.status(201).json({ ...serialize(newRequest), id: newRequest.id.toString() });
    } catch (err) {
        console.error("Error creating request:", err);
        sendError(res, err, 'Unable to submit request.');
    }
});

// GET: Fetch all requests (for Admin view)
router.get('/', async (req, res) => {
    try {
        const role = headerRole(req);
        const requesterName = String(req.query.requesterName || '').trim();
        const status = String(req.query.status || '').trim();
        const takeRaw = Number(req.query.take);
        const skipRaw = Number(req.query.skip);
        const take = Number.isFinite(takeRaw) ? Math.min(500, Math.max(1, Math.trunc(takeRaw))) : 200;
        const skip = Number.isFinite(skipRaw) ? Math.min(5000, Math.max(0, Math.trunc(skipRaw))) : 0;

        const where = {};
        if (status) where.status = status;

        if (role === 'nurse') {
            const identity = await requesterIdentity(prisma, req.auth);
            where.OR = [
              {requested_by_email: identity.email},
              {requested_by_email: null, requested_by: identity.name}
            ];
        } else if (requesterName) {
            where.requested_by = requesterName;
        }

        const requests = await prisma.requests.findMany({
            where,
            include: {
                patients: {
                    select: {
                        id: true,
                        first_name: true,
                        last_name: true
                    }
                }
            },
            orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
            take,
            skip
        });
        
        const formattedRequests = requests.map(r => ({
            ...serialize(r),
            id: r.id.toString(),
            patient_id: r.patient_id != null ? String(r.patient_id) : null,
            patient_name:
              String(r.patient_name || '').trim() ||
              (r.patients ? `${String(r.patients.first_name || '').trim()} ${String(r.patients.last_name || '').trim()}`.trim() : null),
            patient: r.patients
              ? {
                  id: String(r.patients.id),
                  first_name: r.patients.first_name,
                  last_name: r.patients.last_name
                }
              : null
        }));
        
        res.status(200).json(formattedRequests);
    } catch (err) {
        sendError(res, err, 'Unable to save request.');
    }
});

router.post('/:id/fulfill', requireIdempotency('pharmacy-request-fulfill'), async (req, res) => {
    try {
        const role = headerRole(req);
        const hdrName = req.auth.email;
        const hdrEmail = req.auth.email;
        if (role !== 'pharmacist' && role !== 'admin') return res.status(403).json({ message: 'Forbidden' });

        const idRaw = String(req.params.id || '').trim();
        if (!/^\d+$/.test(idRaw)) return res.status(400).json({ message: 'Invalid request id' });
        const requestId = BigInt(idRaw);

        const current = await prisma.requests.findUnique({
            where: { id: requestId }
        });
        if (!current) return res.status(404).json({ message: 'Request not found' });

        const statusNow = String(current.status || '').trim().toLowerCase();
        if (statusNow === 'completed') return res.status(400).json({ message: 'Request is already completed' });
        if (!['processing', 'in progress', 'approved'].includes(statusNow)) {
          return res.status(409).json({ message: 'Process this request before fulfilling it.' });
        }

        const patientId = current.patient_id != null ? String(current.patient_id) : '';
        if (!patientId) return res.status(400).json({ message: 'Request has no patientId' });

        const items = parseStructuredItemsFromMessage(current.message);
        if (!items.length) return res.status(400).json({ message: 'Request has no billable items' });

        const normalizedItems = normalizeItems(items);

        const result = await prisma.$transaction(async (tx) => {
          const lockedRows = await tx.$queryRaw`
            SELECT id, status
            FROM public.requests
            WHERE id = ${requestId}
            FOR UPDATE
          `;
          const lockedRequest = Array.isArray(lockedRows) ? lockedRows[0] : null;
          if (!lockedRequest) {
            const err = new Error('Request not found');
            err.statusCode = 404;
            throw err;
          }
          const lockedStatus = String(lockedRequest.status || '').trim().toLowerCase();
          if (lockedStatus === 'completed') {
            const err = new Error('Request is already completed');
            err.statusCode = 409;
            throw err;
          }
          if (!['processing', 'in progress', 'approved'].includes(lockedStatus)) {
            const err = new Error('Process this request before fulfilling it.');
            err.statusCode = 409;
            throw err;
          }

          for (let index = 0; index < normalizedItems.length; index++) {
            const it = await inventoryItem(tx,normalizedItems[index],true);
            normalizedItems[index] = it;
            if (it.type === 'medicine') {
              const id = BigInt(it.itemId);
              const medRows = await tx.$queryRaw`SELECT id, name, stock FROM public.medicines WHERE id = ${id} FOR UPDATE`;
              const med = Array.isArray(medRows) ? medRows[0] : null;
              if (!med) throw new Error(`Medicine not found: ${it.name || it.itemId}`);
              const prev = Number(med.stock || 0);
              if (prev < it.qty) {
                const err = new Error(`Insufficient stock for ${med.name || it.name || 'medicine'}: requested ${it.qty}, available ${prev}.`);
                err.statusCode = 409;
                throw err;
              }
              const next = prev - it.qty;
              await tx.medicines.update({ where: { id }, data: { stock: next } });
              await tx.$executeRawUnsafe(
                `INSERT INTO public.stock_movements (item_type, item_id, delta, reason, patient_id, request_id, actor_name, actor_role, note)
                 VALUES ($1, $2, $3, $4, $5::uuid, $6, $7, $8, $9)`,
                'medicine',
                id,
                -Math.max(0, Math.trunc(it.qty)),
                'fulfill_request',
                patientId || null,
                requestId,
                hdrName || null,
                role || null,
                it.description || null
              );
            } else if (it.type === 'supply') {
              const id = BigInt(it.itemId);
              const supplyRows = await tx.$queryRaw`SELECT id, item_name, stock FROM public.supplies WHERE id = ${id} FOR UPDATE`;
              const sup = Array.isArray(supplyRows) ? supplyRows[0] : null;
              if (!sup) throw new Error(`Supply not found: ${it.name || it.itemId}`);
              const prev = Number(sup.stock || 0);
              if (prev < it.qty) {
                const err = new Error(`Insufficient stock for ${sup.item_name || it.name || 'supply'}: requested ${it.qty}, available ${prev}.`);
                err.statusCode = 409;
                throw err;
              }
              const next = prev - it.qty;
              await tx.supplies.update({ where: { id }, data: { stock: next } });
              await tx.$executeRawUnsafe(
                `INSERT INTO public.stock_movements (item_type, item_id, delta, reason, patient_id, request_id, actor_name, actor_role, note)
                 VALUES ($1, $2, $3, $4, $5::uuid, $6, $7, $8, $9)`,
                'supply',
                id,
                -Math.max(0, Math.trunc(it.qty)),
                'fulfill_request',
                patientId || null,
                requestId,
                hdrName || null,
                role || null,
                it.description || null
              );
            }
          }

          await tx.$queryRawUnsafe('SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended($1, 0))', `pharmacy-billing:${patientId}`);
          const open = await tx.billing_invoices.findFirst({
            where: {
              patient_id: patientId,
              status: { in: ['Draft', 'Ready'] }
            },
            orderBy: { created_at: 'desc' }
          });

          const invoice =
            open ||
            (await tx.billing_invoices.create({
              data: {
                patient_id: patientId,
                appointment_id: null,
                status: 'Draft',
                notes: 'Pharmacy charges',
                created_by: hdrEmail || null,
                total_amount: '0.00'
              }
            }));

          await tx.billing_invoice_items.createMany({
            data: normalizedItems.map((it) => ({
              invoice_id: invoice.id,
              description: it.description,
              quantity: it.qty,
              unit_price: toMoney(it.unitPrice),
              line_total: toMoney(it.lineTotal)
            }))
          });

          const addTotal = normalizedItems.reduce((sum, it) => sum + Number(it.lineTotal || 0), 0);
          const [lockedInvoice] = await tx.$queryRawUnsafe('SELECT total_amount FROM public.billing_invoices WHERE id=$1 FOR UPDATE',invoice.id);
          const prevTotal = Number(lockedInvoice.total_amount || 0);
          const nextTotal = toMoney(prevTotal + addTotal);

          await tx.billing_invoices.update({
            where: { id: invoice.id },
            data: { total_amount: nextTotal, updated_at: new Date() }
          });

          const updatedRequest = await tx.requests.update({
            where: { id: requestId },
            data: { status: 'Completed' }
          });

          await recordActivity(tx,req.auth,{action:'Update Pharmacy Request',target:`Request:${requestId}`,details:`Fulfilled request; invoice ${invoice.id}.`});
          return { invoiceId: invoice.id, request: updatedRequest, addedAmount: toMoney(addTotal) };
        }, {maxWait:5000,timeout:15000});

        res.json({
          invoiceId: result.invoiceId.toString(),
          request: { ...serialize(result.request), id: result.request.id.toString() },
          addedAmount: result.addedAmount
        });
    } catch (err) {
        console.error('Error fulfilling pharmacy request:', err);
        sendError(res, err, 'Unable to fulfill request.');
    }
});

// Only pharmacy staff can process or return a request. All decisions lock
// the same row as fulfillment, so a return cannot race with dispensing.
router.put('/:id', async (req, res) => {
  try {
    if (!['pharmacist','admin'].includes(req.auth.role)) throw fail('Only pharmacy staff can respond to this request.',403);
    const idRaw = String(req.params.id || '');
    if (!/^[1-9]\d{0,17}$/.test(idRaw)) throw fail('Invalid request id.');
    const requestedStatus = String(req.body?.status || '').trim();
    if (!['Processing','Out of Stock'].includes(requestedStatus)) throw fail('Unsupported request status.');
    const note = String(req.body?.responseNote || '').trim();
    if (requestedStatus === 'Out of Stock' && (note.length < 5 || note.length > 500)) throw fail('Write a pharmacy response of 5 to 500 characters.');
    const updated = await prisma.$transaction(async tx => {
      const [current] = await tx.$queryRawUnsafe('SELECT * FROM public.requests WHERE id=$1 FOR UPDATE',BigInt(idRaw));
      if (!current) throw fail('Request not found.',404);
      const items = normalizeItems(parseStructuredItemsFromMessage(current.message));
      const currentStatus = String(current.status || 'Pending').toLowerCase();
      const allowed = requestedStatus === 'Processing' ? ['pending'] : ['pending','processing','in progress','approved'];
      if (!allowed.includes(currentStatus)) throw fail('This request was already processed or returned. Refresh the list.',409);
      if (requestedStatus === 'Out of Stock') {
        let shortage = false;
        for (const item of items) {
          const inventory = await inventoryItem(tx,item,true);
          if (inventory.stock < item.qty) shortage = true;
        }
        if (!shortage) throw fail('Stock is available for this request. Refresh inventory before responding.',409);
      }
      const result = await tx.requests.update({where:{id:BigInt(idRaw)},data:{
        status:requestedStatus,
        ...(requestedStatus === 'Out of Stock' ? {response_note:note,responded_by:req.auth.email,responded_at:new Date()} : {})
      }});
      await recordActivity(tx,req.auth,{action:'Update Pharmacy Request',target:'Request:'+idRaw,details:requestedStatus === 'Out of Stock' ? 'Returned request: insufficient stock. No stock deducted or charges created.' : 'Started processing pharmacy request.'});
      return result;
    });
    res.json(serialize(updated));
  } catch(error) { sendError(res,error,'Unable to update pharmacy request.'); }
});

module.exports = router;
