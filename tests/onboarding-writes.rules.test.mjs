/**
 * Every write the bulk onboarding page makes, checked against the real firestore.rules.
 *
 * tests/fixtures/onboarding-writes.json holds one write per collection, recorded by driving
 * admin-onboarding-upload.html in a browser (tools/contrast-audit.js WRITES_OUT=..., uploading
 * the filled-in customer template and pressing every Save / Ingest button). The browser test
 * uses an in-memory database that accepts everything, so it cannot tell which writes
 * production refuses. This replays them as the signed-in super admin, with orgId stamped on
 * top-level documents exactly as firebase-config.js stamps it.
 *
 * Run: npm run test:onboarding-rules  (Firestore emulator; needs the firebase CLI and Java)
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc } from 'firebase/firestore';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const writes = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/onboarding-writes.json'), 'utf8'));
const ORG = 'orgA';
// as firebase-config.js: top-level documents outside these get the active org's orgId
const GLOBAL = new Set(['organizations', 'system_config']);
const stamp = (p, data) => (p.split('/').length === 2 && !GLOBAL.has(p.split('/')[0]) && data && !('orgId' in data) ? { ...data, orgId: ORG } : data);

let env;
before(async () => {
  env = await initializeTestEnvironment({ projectId: 'kylrx-onboarding-writes', firestore: { rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') } });
});
after(async () => { if (env) await env.cleanup(); });

async function replay(orgConfigured) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'organizations', ORG), { orgConfigured, name: 'Acme' });
    await setDoc(doc(db, 'users', 'sa'), { orgId: ORG, role: 'super_admin', email: 'sa@acme.test' });
  });
  const db = env.authenticatedContext('sa', { orgId: ORG, role: 'super_admin' }).firestore();
  const refused = [];
  for (const w of writes) {
    const ref = doc(db, w.path);
    const data = stamp(w.path, w.data);
    try {
      if (w.op === 'update') await updateDoc(ref, data);
      else await setDoc(ref, data, w.op === 'merge' ? { merge: true } : undefined);
    } catch (e) {
      refused.push(`${w.op} ${w.path.replace(/\/[^/]+$/, '/*')}: ${e.code || e.message}`);
    }
  }
  return refused;
}

describe('bulk onboarding writes are allowed by the security rules', () => {
  it('fixture covers the onboarding collections, organisation first', () => {
    assert.ok(writes.length >= 15, 'record the fixture again with tools/contrast-audit.js WRITES_OUT');
    // the page saves the Organization sheet before any other sheet on a new organisation
    assert.equal(writes[0].path, `organizations/${ORG}`);
    assert.equal(writes[0].data.orgConfigured, true);
  });

  it('a super admin whose organisation is set up can save every sheet', async () => {
    assert.deepEqual(await replay(true), []);
  });

  it('a super admin on a new organisation can save every sheet, in the order the page writes them', async () => {
    assert.deepEqual(await replay(false), []);
  });

  it('on a new organisation, sheets saved before the organisation are refused (why the page saves it first)', async () => {
    const saved = writes.slice();
    writes.splice(0, 1);   // what the page did before: other sheets without the Organization sheet
    try {
      const refused = await replay(false);
      assert.ok(refused.some(r => r.includes('/roles/')), 'expected the rules to refuse roles on an organisation that is not set up');
    } finally { writes.splice(0, writes.length, ...saved); }
  });
});
