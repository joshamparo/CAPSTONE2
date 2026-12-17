const express = require('express');
const router = express.Router();
const prisma = require('../utils/prisma');
const requireRole = require('../middleware/requireRole');
const { createRateLimiter } = require('../utils/rateLimit');

router.use(requireRole(['admin']));
const auditWriteRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 120, key: (req) => req.auth?.email || 'admin' });



// @route   GET api/activity-logs
// @desc    Get all activity logs sorted by newest
// @access  Admin only
router.get('/', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        const takeRaw = Number(req.query.take);
        const take = Number.isFinite(takeRaw) ? Math.min(Math.max(Math.trunc(takeRaw), 1), 500) : 200;
        const skipRaw = Number(req.query.skip);
        const skip = Number.isFinite(skipRaw) ? Math.min(Math.max(Math.trunc(skipRaw), 0), 2147483647) : 0;

        const startRaw = req.query.start;
        const endRaw = req.query.end;
        const start = typeof startRaw === 'string' ? new Date(startRaw) : null;
        const end = typeof endRaw === 'string' ? new Date(endRaw) : null;
        const hasStart = start && !Number.isNaN(start.getTime());
        const hasEnd = end && !Number.isNaN(end.getTime());

        if ((startRaw && !hasStart) || (endRaw && !hasEnd) || (hasStart && hasEnd && start > end)) {
            return res.status(400).json({ message: 'Choose a valid activity log date range.' });
        }

        const actionFilter = String(req.query.action || '').trim().toLowerCase();
        const actionWhere = actionFilter === 'create'
            ? { OR: [{ action: { contains: 'create', mode: 'insensitive' } }, { action: { contains: 'register', mode: 'insensitive' } }] }
            : actionFilter === 'update'
                ? { OR: ['update', 'edit', 'deactivate', 'reactivate', 'approve', 'reject', 'resolve', 'resend'].map(word => ({ action: { contains: word, mode: 'insensitive' } })) }
                : actionFilter === 'delete'
                    ? { OR: [{ action: { contains: 'delete', mode: 'insensitive' } }, { action: { contains: 'remove', mode: 'insensitive' } }] }
                    : actionFilter && actionFilter !== 'all'
                        ? { action: { equals: actionFilter, mode: 'insensitive' } }
                        : null;

        const where = {
            ...(hasStart || hasEnd ? {
                timestamp: {
                    ...(hasStart ? { gte: start } : {}),
                    ...(hasEnd ? { lte: end } : {})
                }
            } : {}),
            ...(actionWhere || {})
        };
        const includeTotal = String(req.query.includeTotal || '') === '1';

        const [logs, total] = await Promise.all([
            prisma.activity_logs.findMany({
                where,
                orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
                take,
                skip
            }),
            includeTotal ? prisma.activity_logs.count({ where }) : Promise.resolve(null)
        ]);
        
        // Convert BigInt id to string for JSON serialization
        const serializedLogs = logs.map(log => ({
            ...log,
            id: log.id.toString()
        }));
        const responsePayload = includeTotal
            ? { items: serializedLogs, total, take, skip }
            : serializedLogs;
        return res.json(responsePayload);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

// @route   POST api/activity-logs
// @desc    Create a new activity log
// @access  Admin only; actor identity is derived from the signed session
router.post('/', auditWriteRateLimit, async (req, res) => {
    const action = String(req.body?.action || '').trim().slice(0, 100);
    const target = String(req.body?.target || '').trim().slice(0, 300);
    const details = String(req.body?.details || '').trim().slice(0, 3000);
    if (!action || !target) return res.status(400).json({ message: 'Audit action and target are required.' });

    try {
        const newLog = await prisma.activity_logs.create({
            data: {
                actor_name: req.auth.email,
                role: 'Admin',
                action: action,
                target: target,
                details: details
            }
        });

        // Convert BigInt id to string for JSON serialization
        res.json({
            ...newLog,
            id: newLog.id.toString()
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

module.exports = router;

