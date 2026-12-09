'use strict';

/**
 * Who may approve a salary payment.
 *
 * By default a payment needs two people: the admin who starts it cannot approve it.
 * A company with a single admin can never pay that way, so it may switch on
 * "single-admin approval": the admin who started the payment may approve it
 * themselves, after typing the payment total to confirm.
 *
 * Stored at organizations/{orgId}/secure/payroll_approval. The Firestore rules deny the
 * secure subcollection to every client, so only this server (Admin SDK) can read or
 * change it, and only through the Super Admin route.
 */

const SECURE_COLLECTION = 'secure';
const SETTINGS_DOC = 'payroll_approval';

/** Roles that may approve their own payment when the setting is on. HR may not. */
const SELF_APPROVER_ROLES = new Set(['superadmin', 'admin']);

/** Same normalisation as middleware/authMiddleware: "Super Admin" = "super_admin" = "SUPER-ADMIN". */
function canSelfApprove(role) {
  return SELF_APPROVER_ROLES.has(String(role || '').toLowerCase().replace(/[\s_-]+/g, ''));
}

function defaultDb() {
  try { return require('../../config/firebase').db; } catch (_) { return null; }
}

function ref(db, orgId) {
  if (!orgId) {
    const err = new Error('An organization is required.');
    err.statusCode = 400;
    throw err;
  }
  if (!db || typeof db.collection !== 'function') {
    const err = new Error('Database is not available.');
    err.statusCode = 503;
    throw err;
  }
  return db.collection('organizations').doc(orgId).collection(SECURE_COLLECTION).doc(SETTINGS_DOC);
}

/** @returns {Promise<{singleAdmin:boolean, updatedBy?:string, updatedAt?:string}>} */
async function getApprovalMode(orgId, db = defaultDb()) {
  const snap = await ref(db, orgId).get();
  const data = snap && snap.exists ? (typeof snap.data === 'function' ? snap.data() : snap.data) || {} : {};
  return {
    singleAdmin: data.singleAdmin === true,
    updatedBy: data.updatedBy || null,
    updatedAt: data.updatedAt || null
  };
}

async function setApprovalMode(orgId, singleAdmin, actor = {}, db = defaultDb()) {
  if (typeof singleAdmin !== 'boolean') {
    const err = new Error('singleAdmin must be true or false.');
    err.statusCode = 400;
    throw err;
  }
  const record = {
    singleAdmin,
    orgId,
    updatedBy: actor.email || actor.uid || null,
    updatedByUid: actor.uid || null,
    updatedAt: new Date().toISOString()
  };
  await ref(db, orgId).set(record, { merge: true });
  try {
    await db.collection('audit_logs').add({
      action: singleAdmin ? 'PAYROLL_SINGLE_ADMIN_APPROVAL_ON' : 'PAYROLL_SINGLE_ADMIN_APPROVAL_OFF',
      orgId,
      actorId: actor.uid || null,
      timestamp: record.updatedAt
    });
  } catch (_) { /* the setting is saved; a missing audit line must not undo it */ }
  return { singleAdmin, updatedBy: record.updatedBy, updatedAt: record.updatedAt };
}

/** "₹1,23,456.50" or "123456" -> 123456.5; NaN when it is not a number. */
function parseTypedAmount(value) {
  if (typeof value === 'number') return value;
  const cleaned = String(value || '').replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  return cleaned === '' ? NaN : Number(cleaned);
}

/** The typed amount must match the payment total to the rupee. */
function totalMatches(typed, total) {
  const n = parseTypedAmount(typed);
  return Number.isFinite(n) && Math.round(n) === Math.round(Number(total) || 0);
}

module.exports = {
  getApprovalMode,
  setApprovalMode,
  canSelfApprove,
  totalMatches,
  parseTypedAmount,
  SELF_APPROVER_ROLES
};
