/**
 * Erases a company for good: the platform owner's "Permanently delete" (routes/platform.js).
 *
 * In this order, so that a failure part-way leaves the company listed as removed and the owner
 * can simply run it again:
 *   1. its people's logins (Firebase Authentication), so nobody can sign in while it runs
 *   2. every document stamped with its orgId, in every top-level collection
 *   3. its files in Storage (everything under orgs/{orgId}/)
 *   4. the company record organizations/{orgId} and everything under it
 *
 * Files: a project without Cloud Storage (no bucket yet: Firebase's Spark plan) has no files to
 * delete, so step 3 counts as done. Any other Storage error does not stop the delete either; the
 * result says the files may remain (filesError), since nobody can reach them once the company is gone.
 *
 * A step that fails throws a DeletionError naming the step, so the owner sees where it stopped.
 *
 * Not touched: the platform audit log (platform_audit keeps the record that this happened) and the
 * platform-wide collections. A login in KEEP (the platform owner) is never deleted.
 */
const KEPT_COLLECTIONS = new Set(['organizations', 'platform_audit', 'system_config', 'system_configs', 'system_counters']);
const PAGE = 400;   // documents per batch (Firestore allows 500 writes per batch)

class DeletionError extends Error {
    constructor(message, status = 500) { super(message); this.status = status; }
}

/** Delete every document of `collection` whose orgId is orgId; returns how many */
async function deleteTagged(db, collection, orgId) {
    let count = 0;
    for (;;) {
        const snap = await db.collection(collection).where('orgId', '==', orgId).limit(PAGE).get();
        if (snap.empty || !snap.docs.length) return count;
        const batch = db.batch();
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        count += snap.docs.length;
        if (snap.docs.length < PAGE) return count;
    }
}

/** Delete a document and all its sub-collections */
async function deleteTree(db, ref) {
    if (typeof db.recursiveDelete === 'function') return db.recursiveDelete(ref);
    for (const sub of await ref.listCollections()) {
        const snap = await sub.get();
        for (const d of snap.docs) await deleteTree(db, d.ref);
    }
    await ref.delete();
}

/**
 * @param {string} orgId
 * @param {{ db, auth, bucket?, keep?: string[], extraUids?: string[] }} deps
 * @returns {{ logins, loginsFailed, documents, collections, files: 'deleted' | 'none' | 'skipped' | 'failed', filesError? }}
 */
async function deleteOrganizationData(orgId, { db, auth, bucket, keep = [], extraUids = [] }) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(orgId || ''))) throw new DeletionError('That is not a company ID.', 400);
    if (typeof db.listCollections !== 'function') throw new DeletionError('This database cannot list its collections, so nothing was deleted.', 503);
    const kept = new Set(keep.map(String));

    const step = async (name, fn) => {
        try { return await fn(); } catch (err) {
            if (err instanceof DeletionError) throw err;
            throw new DeletionError(`The delete stopped at "${name}": ${err.message}. The company is still listed as removed; try again to finish it.`);
        }
    };

    // 1. Logins
    const { logins, loginsFailed } = await step('deleting logins', async () => {
        const people = await db.collection('users').where('orgId', '==', orgId).get();
        const uids = [...new Set([...people.docs.map((d) => d.id), ...extraUids.map(String)])].filter((u) => u && !kept.has(u));
        let ok = 0;
        let failed = 0;
        for (let i = 0; i < uids.length; i += 1000) {
            const out = await auth.deleteUsers(uids.slice(i, i + 1000));
            const notFound = (out.errors || []).filter((e) => e.error && e.error.code === 'auth/user-not-found').length;
            failed += (out.failureCount || 0) - notFound;
            ok += out.successCount || 0;
        }
        if (failed) throw new DeletionError(`${failed} login(s) could not be deleted, so nothing else was. Try again.`);
        return { logins: ok, loginsFailed: failed };
    });

    // 2. Every document stamped with the company
    let documents = 0;
    const collections = {};
    await step('deleting records', async () => {
        for (const col of await db.listCollections()) {
            if (KEPT_COLLECTIONS.has(col.id)) continue;
            const n = await deleteTagged(db, col.id, orgId);
            if (n) { collections[col.id] = n; documents += n; }
        }
    });

    // 3. Files: never stops the delete (see the note at the top)
    let files = 'skipped';
    let filesError;
    if (bucket && typeof bucket.deleteFiles === 'function') {
        try {
            await bucket.deleteFiles({ prefix: `orgs/${orgId}/`, force: true });
            files = 'deleted';
        } catch (err) {
            if (Number(err.code) === 404) files = 'none';        // no bucket, so no files
            else { files = 'failed'; filesError = err.message; }
        }
    }

    // 4. The company record, last
    await step('deleting the company record', () => deleteTree(db, db.collection('organizations').doc(orgId)));

    return { logins, loginsFailed, documents, collections, files, ...(filesError ? { filesError } : {}) };
}

module.exports = { deleteOrganizationData, DeletionError, KEPT_COLLECTIONS };
