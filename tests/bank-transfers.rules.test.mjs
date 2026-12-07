/**
 * bank_transfers: one record per transfer from the Bank Transfer page (they used to overwrite
 * the employee's bank-account verification). Staff submit and approve (the submitter may
 * approve their own), the employee sees their own, nobody deletes, other organisations see nothing.
 *
 * Run: npm run test:bank-transfers  (Firestore emulator)
 */
import { describe, it, before, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, query, where } from 'firebase/firestore';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let env;
const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
const sa = () => as('sa_a', { orgId: 'orgA', role: 'super_admin' });
const sa2 = () => as('sa_a2', { orgId: 'orgA', role: 'super_admin' });
const hr = () => as('hr_a', { orgId: 'orgA', role: 'HRMS' });
const emp = () => as('emp_a', { orgId: 'orgA', role: 'Employee' });
const empOther = () => as('emp_x', { orgId: 'orgA', role: 'Employee' });
const saB = () => as('sa_b', { orgId: 'orgB', role: 'super_admin' });
const transfer = (by) => ({ orgId: 'orgA', employeeId: 'emp_a', amount: 5000, bankName: 'HDFC', accountNum: '1234567890', ifsc: 'HDFC0000001', status: 'Under Review', submittedBy: by });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'kylrx-bank-transfers', firestore: { rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') } });
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    for (const [id, org] of [['orgA', 'orgA'], ['orgB', 'orgB']]) await setDoc(doc(db, 'organizations', id), { orgConfigured: true });
    for (const [uid, role, org] of [['sa_a', 'super_admin', 'orgA'], ['sa_a2', 'super_admin', 'orgA'], ['hr_a', 'HRMS', 'orgA'], ['emp_a', 'Employee', 'orgA'], ['emp_x', 'Employee', 'orgA'], ['sa_b', 'super_admin', 'orgB']])
      await setDoc(doc(db, 'users', uid), { orgId: org, role });
    await setDoc(doc(db, 'bank_transfers', 't1'), transfer('sa_a'));
  });
});
after(async () => { if (env) await env.cleanup(); });

describe('bank transfers', () => {
  it('HR and admins submit a transfer as themselves, under review', async () => {
    await assertSucceeds(addDoc(collection(hr(), 'bank_transfers'), transfer('hr_a')));
    await assertFails(addDoc(collection(hr(), 'bank_transfers'), transfer('sa_a')));                       // not as someone else
    await assertFails(addDoc(collection(hr(), 'bank_transfers'), { ...transfer('hr_a'), status: 'Approved' })); // not pre-approved
  });
  it('an employee cannot submit one', () => assertFails(addDoc(collection(emp(), 'bank_transfers'), transfer('emp_a'))));
  // the submitting admin may approve their own transfer (client's choice, 2026-11-29)
  it('the submitter can approve their own transfer', () => assertSucceeds(updateDoc(doc(sa(), 'bank_transfers', 't1'), { status: 'Approved' })));
  it('another administrator can approve it too', () => assertSucceeds(updateDoc(doc(sa2(), 'bank_transfers', 't1'), { status: 'Approved' })));
  it('an employee cannot approve one', () => assertFails(updateDoc(doc(emp(), 'bank_transfers', 't1'), { status: 'Approved' })));
  it('nobody rewrites who submitted it', () => assertFails(updateDoc(doc(sa2(), 'bank_transfers', 't1'), { submittedBy: 'sa_a2' })));
  it('the employee sees their own transfer; another employee does not', async () => {
    await assertSucceeds(getDoc(doc(emp(), 'bank_transfers', 't1')));
    await assertFails(getDoc(doc(empOther(), 'bank_transfers', 't1')));
  });
  it('staff list their organisation\'s transfers; another organisation sees none', async () => {
    await assertSucceeds(getDocs(query(collection(hr(), 'bank_transfers'), where('orgId', '==', 'orgA'))));
    await assertFails(getDoc(doc(saB(), 'bank_transfers', 't1')));
  });
  it('nobody deletes a transfer', () => assertFails(deleteDoc(doc(sa2(), 'bank_transfers', 't1'))));
});

describe('bank verifications (the salary account of an employee)', () => {
  it('the employee submits their own account for review', () =>
    assertSucceeds(setDoc(doc(emp(), 'bank_verifications', 'emp_a'), { orgId: 'orgA', employeeId: 'emp_a', bankName: 'HDFC', accountNum: '111122223333', routingCode: 'HDFC0000001', status: 'Under Review' })));
  it('the employee cannot approve it', () =>
    assertFails(updateDoc(doc(emp(), 'bank_verifications', 'emp_a'), { status: 'Approved' })));
  it('HR approves it', () =>
    assertSucceeds(updateDoc(doc(hr(), 'bank_verifications', 'emp_a'), { status: 'Approved', reviewedBy: 'hr_a' })));
  it('the employee asks to change an approved account (back to review)', () =>
    assertSucceeds(updateDoc(doc(emp(), 'bank_verifications', 'emp_a'), { status: 'Resubmitted', changeRequested: true, accountNum: '999988887777' })));
  it('another employee cannot rewrite it (salary redirection)', () =>
    assertFails(updateDoc(doc(empOther(), 'bank_verifications', 'emp_a'), { accountNum: '000011112222', status: 'Resubmitted' })));
  it('another employee cannot read it', () => assertFails(getDoc(doc(empOther(), 'bank_verifications', 'emp_a'))));
  it('nobody deletes it', () => assertFails(deleteDoc(doc(hr(), 'bank_verifications', 'emp_a'))));
});
