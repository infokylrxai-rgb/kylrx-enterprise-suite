const { rawCollection } = require('../config/firebase');
const logger = require('../utils/logger');

/**
 * Who saw or took out personal data, and who changed privacy records. Written by the server
 * only (clients cannot forge entries), to the top-level audit_logs collection, tagged with the
 * organization. Callers await it: an export that cannot be recorded does not happen.
 */
async function recordAudit(req, action, detail = {}) {
    const u = req.user || {};
    const entry = {
        orgId: u.orgId,
        action,
        performedBy: u.id || u.uid || null,
        performedByEmail: u.email || null,
        performedByRole: u.role || null,
        ip: req.ip || null,
        userAgent: String((req.headers && req.headers['user-agent']) || '').slice(0, 200),
        timestamp: new Date().toISOString(),
        ...detail
    };
    await rawCollection('audit_logs').add(entry);
    logger.info(`[audit] ${action} by ${entry.performedBy} in ${entry.orgId}`);
    return entry;
}

module.exports = { recordAudit };
