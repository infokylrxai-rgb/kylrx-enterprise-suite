const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { rawCollection } = require('../config/firebase');
const { confirmedWrite } = require('../config/firestore-write');
const { verifyToken, requireOrg } = require('../middleware/authMiddleware');

/**
 * The guided tours (kylrx-tour.js): which tours the signed-in person has finished or skipped.
 * A tour id is a portal (employee, manager, hr, admin) for a home page tour, a page's file name
 * without .html for a page tour, or "page-tours" when the person turned page tours off.
 *
 * Kept on the server because signing out clears the browser's storage, so a browser-only mark would
 * bring the tour back after every sign-in, and would not follow the person to another device.
 *
 *   GET  /api/tours              { success, enabled, seen: { employee: '2026-12-13T…', 'employee-leave': … } }
 *   POST /api/tours/settings     { enabled: true | false } -> the person's on/off switch (Settings pages)
 *   POST /api/tours/reset        forgets every finished tour, so each one shows again
 *   POST /api/tours/:tour        { status: 'done' | 'skipped' } -> records it for that tour
 *
 *   user_tours/{account id}     one record per person, written only by this route
 */

// A portal, a page name or "page-tours": lowercase letters, digits and dashes. "__proto__" cannot
// match; an id like "constructor" is only ever an own key of a plain record (Object.hasOwn).
const TOUR_ID = /^[a-z][a-z0-9-]{1,63}$/;
const STATUSES = new Set(['done', 'skipped']);
const MAX_TOURS = 300;        // more than every page there is; keeps one person's record small

router.use(verifyToken);
router.use(requireOrg);

// The verified token's account id only; a profile's own uid field could be edited by an admin
const uidOf = (req) => String((req.user && req.user.id) || '');
const toIso = (t) => (t && typeof t.toDate === 'function') ? t.toDate().toISOString() : (t || null);

router.get('/', async (req, res) => {
    const uid = uidOf(req);
    if (!uid) return res.status(401).json({ success: false, error: 'Sign in first.' });
    try {
        const snap = await rawCollection('user_tours').doc(uid).get();
        const data = snap.exists ? snap.data() : {};
        // A record left by another company (the login was moved) does not count here
        const tours = data.orgId === req.user.orgId ? (data.tours || {}) : {};
        const seen = {};
        for (const [id, t] of Object.entries(tours)) if (TOUR_ID.test(id) && t && t.at) seen[id] = toIso(t.at);
        // Tours are on unless this person switched them off
        const enabled = !(data.orgId === req.user.orgId && data.enabled === false);
        res.json({ success: true, enabled, seen });
    } catch (err) {
        logger.error('[TOURS] read:', err);
        res.status(500).json({ success: false, error: 'Could not load the walkthrough status.' });
    }
});

// The person's own record, or an empty one when it belongs to another company
async function ownRecord(req) {
    const ref = rawCollection('user_tours').doc(uidOf(req));
    const snap = await ref.get();
    const data = snap.exists ? snap.data() : {};
    return { ref, data: data.orgId === req.user.orgId ? data : {} };
}

// Defined before /:tour, so "settings" and "reset" are never taken for tour ids
router.post('/settings', async (req, res) => {
    if (!uidOf(req)) return res.status(401).json({ success: false, error: 'Sign in first.' });
    const enabled = req.body && req.body.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ success: false, error: 'Say whether tours are on (true) or off (false).' });
    try {
        const { ref, data } = await ownRecord(req);
        await confirmedWrite(() => ref.set({ orgId: req.user.orgId, tours: data.tours || {}, enabled, updatedAt: new Date().toISOString() }));
        res.json({ success: true, enabled });
    } catch (err) {
        logger.error('[TOURS] settings:', err);
        res.status(err && err.statusCode ? err.statusCode : 500).json({ success: false, error: 'Could not save your tour setting.' });
    }
});

router.post('/reset', async (req, res) => {
    if (!uidOf(req)) return res.status(401).json({ success: false, error: 'Sign in first.' });
    try {
        const { ref, data } = await ownRecord(req);
        const enabled = data.enabled !== false;
        await confirmedWrite(() => ref.set({ orgId: req.user.orgId, tours: {}, enabled, updatedAt: new Date().toISOString() }));
        res.json({ success: true, enabled });
    } catch (err) {
        logger.error('[TOURS] reset:', err);
        res.status(err && err.statusCode ? err.statusCode : 500).json({ success: false, error: 'Could not reset your tours.' });
    }
});

router.post('/:tour', async (req, res) => {
    const uid = uidOf(req);
    const tour = String(req.params.tour || '');
    const status = String((req.body && req.body.status) || 'done');
    if (!uid) return res.status(401).json({ success: false, error: 'Sign in first.' });
    if (!TOUR_ID.test(tour)) return res.status(400).json({ success: false, error: 'Unknown walkthrough.' });
    if (!STATUSES.has(status)) return res.status(400).json({ success: false, error: 'Status must be done or skipped.' });
    try {
        const ref = rawCollection('user_tours').doc(uid);
        const snap = await ref.get();
        const before = snap.exists ? snap.data() : {};
        const tours = before.orgId === req.user.orgId ? { ...(before.tours || {}) } : {};
        if (!Object.hasOwn(tours, tour) && Object.keys(tours).length >= MAX_TOURS) {
            return res.status(400).json({ success: false, error: 'Too many walkthroughs recorded.' });
        }
        tours[tour] = { status, at: new Date().toISOString() };
        const record = { orgId: req.user.orgId, tours, updatedAt: new Date().toISOString() };
        if (before.orgId === req.user.orgId && typeof before.enabled === 'boolean') record.enabled = before.enabled;
        await confirmedWrite(() => ref.set(record));
        res.json({ success: true, tour, status });
    } catch (err) {
        logger.error('[TOURS] save:', err);
        res.status(err && err.statusCode ? err.statusCode : 500).json({ success: false, error: 'Could not save the walkthrough status.' });
    }
});

module.exports = router;
