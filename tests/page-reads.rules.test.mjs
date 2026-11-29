/**
 * Every Firestore read a page makes on load, checked against the real firestore.rules.
 *
 * A read the rules refuse is what shows "Some information on this page couldn't be loaded,
 * so parts of it may look empty" (firebase-config.js). tests/fixtures/page-reads.json is
 * recorded by tools/collect-reads.js (every page, in the harness); this replays each read
 * as the role that uses the page, with the orgId filter firebase-config.js adds to tenant
 * collections, against documents that exist and belong to the reader's organisation.
 *
 * Run: npm run test:page-reads  (Firestore emulator; needs the firebase CLI and Java)
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, query, where, orderBy, limit, setDoc } from 'firebase/firestore';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const reads = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/page-reads.json'), 'utf8'));
const ORG = 'orgA';
const GLOBAL = new Set(['organizations', 'system_config']);   // as firebase-config.js
const ROLES = {
  admin:    { uid: 'sa_a',  claims: { orgId: ORG, role: 'super_admin' } },
  hr:       { uid: 'hr_a',  claims: { orgId: ORG, role: 'HRMS' } },
  manager:  { uid: 'mgr_a', claims: { orgId: ORG, role: 'Manager' } },
  employee: { uid: 'emp_a', claims: { orgId: ORG, role: 'Employee' } },
};
const roleOf = (page) => /^employee-/.test(page) ? 'employee' : /^manager-/.test(page) ? 'manager' : /^hrms-/.test(page) ? 'hr' : 'admin';
// the harness signs in as uid u1 of org_a
const swap = (v, uid) => (typeof v === 'string' ? v.replace(/\borg_a\b/g, ORG).replace(/^u1$/, uid).replace(/(^|\/)u1(\/|$)/g, `$1${uid}$2`) : v);

let env;
before(async () => {
  env = await initializeTestEnvironment({ projectId: 'kylrx-page-reads', firestore: { rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') } });
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'organizations', ORG), { orgConfigured: process.env.ORG_NOT_SET_UP ? false : true, name: 'Acme' });
    for (const r of Object.values(ROLES)) await setDoc(doc(db, 'users', r.uid), { orgId: ORG, role: r.claims.role, email: r.uid + '@acme.test', reportingManagerId: 'mgr_a' });
  });
});
after(async () => { if (env) await env.cleanup(); });

async function attempt(r, roleKey) {
  const { uid, claims } = ROLES[roleKey];
  const p = swap(r.path, uid);
  const segs = p.split('/');
  if (r.doc) {
    // the document as it exists for this person: in their organisation, theirs
    await env.withSecurityRulesDisabled(async (c) => {
      const owner = { orgId: ORG, employeeId: uid, userId: uid, uid, ownerId: uid, receiverId: uid, recipientId: uid };
      await setDoc(doc(c.firestore(), p), segs[0] === 'users' ? { ...owner, role: claims.role } : owner, { merge: true });
    });
    await getDoc(doc(env.authenticatedContext(uid, claims).firestore(), p));
    return;
  }
  const db = env.authenticatedContext(uid, claims).firestore();
  const cs = [];
  let hasOrg = false;
  for (const c of r.constraints) {
    if (c.kind === 'where') { if (c.field === 'orgId') hasOrg = true; cs.push(where(c.field, c.op, swap(c.value, uid))); }
    else if (c.kind === 'orderBy') cs.push(orderBy(c.field, c.dir));
    else if (c.kind === 'limit') cs.push(limit(c.n));
  }
  // firebase-config.js scopes reads of top-level tenant collections to the active org
  if (segs.length === 1 && !GLOBAL.has(segs[0]) && !hasOrg) cs.unshift(where('orgId', '==', ORG));
  await getDocs(query(collection(db, p), ...cs));
}

describe('every read a page makes on load is allowed for the people who use that page', () => {
  it('fixture is recorded', () => assert.ok(reads.length >= 40, 'record it again with node tools/collect-reads.js'));

  it('no read is refused', async () => {
    const refused = [];
    for (const r of reads) {
      const n = r.path.split('/').length;
      if ((r.doc && n % 2) || (!r.doc && !(n % 2))) {
        // a reference with an id missing: the real SDK throws before asking the server
        refused.push(`invalid reference ${r.doc ? 'doc' : 'collection'} "${r.path}"  <- ${r.pages.slice(0, 3).join(', ')}`);
        continue;
      }
      const roles = [...new Set(r.pages.map(roleOf))];
      for (const role of roles) {
        try { await attempt(r, role); }
        catch (e) {
          if (e.code === 'permission-denied' || /PERMISSION_DENIED|permission/i.test(e.message)) {
            const where_ = r.constraints.filter(c => c.kind === 'where').map(c => `${c.field}${c.op}${JSON.stringify(c.value)}`).join(',');
            refused.push(`${role} ${r.doc ? 'get' : 'list'} ${r.path}${where_ ? ' [' + where_ + ']' : ''}  <- ${r.pages.filter(pg => roleOf(pg) === role).slice(0, 3).join(', ')}`);
          } else throw e;
        }
      }
    }
    assert.deepEqual(refused, []);
  });
});
