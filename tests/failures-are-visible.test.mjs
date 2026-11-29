/**
 * Part 8 of the overhaul brief: never silently turn a failed request into an empty
 * screen, and never globally suppress meaningful Firebase errors.
 *
 * Three ways this app did both:
 *
 *  1. When a read was refused, the getDocs/onSnapshot wrappers returned an empty snapshot
 *     and announced it with a 'firestore-permission-denied' event. Nothing listened. A
 *     refused read and a genuinely empty collection looked identical on screen.
 *  2. The Firebase SDK's own log level was 'silent', suppressing its errors along with
 *     its retry chatter.
 *  3. Calls that read or wrote data, or reached the network, were wrapped in
 *     try { ... } catch (_) {} - the failure vanished entirely.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = fs.readFileSync(path.join(ROOT, 'firebase-config.js'), 'utf8');

function extract(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start > -1, name + ' not found');
  let depth = 0;
  for (let j = src.indexOf('{', start); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(start, j + 1);
  }
  throw new Error('unterminated ' + name);
}

/*
 * A refused read used to raise a floating banner on the page ("Some information on this page
 * couldn't be loaded..."). The client asked for it to be removed (2026-11-29): a refused read
 * is logged once, with what was refused, and never silently - but not as a banner.
 * tests/page-reads.rules.test.mjs checks that no page's reads are refused in the first place.
 */
describe('a refused read is recorded, not announced as a banner', () => {
  it('the permission event has a listener', () => {
    assert.match(config, /addEventListener\('firestore-permission-denied', showDataUnavailableNotice\)/);
  });

  it('it logs what was refused, once per collection, and puts nothing on the page', () => {
    const logged = [];
    const fn = new Function('_origConsoleError', 'document',
      ['const _refusedLogged = new Set();', extract(config, 'showDataUnavailableNotice'), 'return showDataUnavailableNotice;'].join('\n')
    )({ call: (_c, msg) => logged.push(msg) }, { body: { appendChild() { throw new Error('a banner was added'); } }, createElement() { throw new Error('a banner was built'); } });
    fn({ detail: { target: 'payroll_runs' } }); fn({ detail: { target: 'payroll_runs' } }); fn({ detail: { target: 'statutory_exceptions' } });
    assert.equal(logged.length, 2);
    assert.match(logged[0], /payroll_runs/);
  });

  it('the banner is gone from every page', () => {
    assert.doesNotMatch(config, /couldn't be loaded, so parts of it may look empty/);
  });
});

describe('the Firebase SDK reports its errors', () => {
  it('its log level is error, not silent', () => {
    assert.match(config, /setLogLevel\('error'\)/);
    assert.match(config, /setFirestoreLogLevel\('error'\)/);
    assert.doesNotMatch(config, /setLogLevel\('silent'\)/);
  });
});

describe('a data or network call never fails silently', () => {
  it('no empty catch guards a read, write, network call or sign-out', () => {
    const DATA = /getDocs|getDoc\b|setDoc|updateDoc|addDoc|deleteDoc|onSnapshot|runTransaction|commit\(|fetch\(|signOut|getIdToken|getEmployee[A-Za-z]*\(/;
    const EXPECTED = /getDocsFromCache|getDocFromCache/;    // a cache miss is normal
    const offenders = [];
    for (const f of fs.readdirSync(ROOT).filter(x => /\.(html|js)$/.test(x))) {
      const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of s.matchAll(/try\s*\{([^{}]{0,260})\}\s*catch\s*(\([^)]*\))?\s*\{\s*\}/g)) {
        if (DATA.test(m[1]) && !EXPECTED.test(m[1])) offenders.push(f + ': ' + m[1].replace(/\s+/g, ' ').trim().slice(0, 60));
      }
    }
    assert.deepEqual(offenders, [], 'these failures would vanish without trace:\n  ' + offenders.join('\n  '));
  });
});

describe('an account with no organisation is told so', () => {
  /*
   * With no organisation, every tenant query went out unfiltered, the rules refused all
   * of them, and the page said only "Some information couldn't be loaded". Such queries
   * are not sent now, and the person is told the actual problem.
   */
  it('reads and listeners skip tenant queries without an organisation and say why', () => {
    assert.match(config, /function isOrglessTenantQuery\(target\)/);
    const getDocsBody = config.slice(config.indexOf('const getDocs = async'), config.indexOf('const getDoc = async'));
    assert.match(getDocsBody, /if \(isOrglessTenantQuery\(rawTarget\)\)/);
    const listener = config.slice(config.indexOf('const onSnapshot = '));
    assert.match(listener, /isOrglessTenantQuery\(target\)/);
    assert.match(config, /Your account isn't linked to an organization yet/);
  });
});
