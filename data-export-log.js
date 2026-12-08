/**
 * Record a download of personal data in the organization's audit log before handing the file over.
 * The server writes the entry (who, when, what, how many people); pages call this and stop the
 * download when it fails, so no full-data file leaves without a record. Uses the signed fetch
 * from firebase-config.js (it adds the ID token to /api/ calls).
 */
export async function logExport(what, { filter = '', columns = [], rowCount = null } = {}) {
    const base = (typeof window !== 'undefined' && window.API_BASE) || (typeof window !== 'undefined' ? window.location.origin : '');
    const res = await fetch(`${base}/api/privacy/export-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ what, filter, columns, rowCount })
    });
    if (!res.ok) throw new Error(`the download could not be recorded in the audit log (HTTP ${res.status})`);
    return true;
}
