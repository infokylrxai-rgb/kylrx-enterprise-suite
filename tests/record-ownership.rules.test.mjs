/**
 * leave_requests, attendance and employee_eods used to fall through to the catch-all tenant rule,
 * so any member of an organisation could rewrite anyone's leave, punches or EOD scores - including
 * approving their own leave. Now: the owner writes their own, managers / HR / admins write any in
 * their organisation, nobody approves or scores their own, other organisations see nothing.
 *
 * Run: npm run test:record-ownership  (Firestore emulator)
 */
import { describe, it, before, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, addDoc, collection } from 'firebase/firestore';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let env;
const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
const emp = () => as('emp_a', { orgId: 'orgA', role: 'Employee' });
const other = () => as('emp_x', { orgId: 'orgA', role: 'Employee' });
const mgr = () => as('mgr_a', { orgId: 'orgA', role: 'Manager' });
const hr = () => as('hr_a', { orgId: 'orgA', role: 'HRMS' });
const sa = () => as('sa_a', { orgId: 'orgA', role: 'super_admin' });
const outsider = () => as('sa_b', { orgId: 'orgB', role: 'super_admin' });

const leave = (uid, extra = {}) => ({ orgId: 'orgA', uid, employeeId: uid, type: 'Casual', startDate: '2026-12-20', endDate: '2026-12-21', status: 'Pending', ...extra });
const punch = (uid, extra = {}) => ({ orgId: 'orgA', userId: uid, date: '2026-12-07', status: 'On-Time', ...extra });
const eod = (uid, extra = {}) => ({ orgId: 'orgA', employeeId: uid, summary: 'Shipped X', status: 'Pending Review', managerScore: 0, ...extra });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'kylrx-record-ownership', firestore: { rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8') } });
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    for (const id of ['orgA', 'orgB']) await setDoc(doc(db, 'organizations', id), { orgConfigured: true });
    for (const [uid, role, org] of [['emp_a', 'Employee', 'orgA'], ['emp_x', 'Employee', 'orgA'], ['mgr_a', 'Manager', 'orgA'], ['hr_a', 'HRMS', 'orgA'], ['sa_a', 'super_admin', 'orgA'], ['sa_b', 'super_admin', 'orgB']])
      await setDoc(doc(db, 'users', uid), { orgId: org, role });
    await setDoc(doc(db, 'leave_requests', 'L1'), leave('emp_a'));
    await setDoc(doc(db, 'leave_requests', 'L2'), leave('emp_a'));
    await setDoc(doc(db, 'leave_requests', 'LM'), leave('mgr_a'));
    await setDoc(doc(db, 'attendance', 'emp_a_2026-12-07'), punch('emp_a'));
    await setDoc(doc(db, 'employee_eods', 'E1'), eod('emp_a'));
  });
});
after(async () => { if (env) await env.cleanup(); });

describe('leave requests', () => {
  it('an employee applies for their own leave, pending', () => assertSucceeds(addDoc(collection(emp(), 'leave_requests'), leave('emp_a'))));
  it('not already approved', () => assertFails(addDoc(collection(emp(), 'leave_requests'), leave('emp_a', { status: 'Approved' }))));
  it('not for someone else', () => assertFails(addDoc(collection(emp(), 'leave_requests'), leave('emp_x'))));
  it('the employee cannot approve their own leave', () => assertFails(updateDoc(doc(emp(), 'leave_requests', 'L1'), { status: 'Approved' })));
  it('the employee can edit the reason or cancel their own pending request', async () => {
    await assertSucceeds(updateDoc(doc(emp(), 'leave_requests', 'L1'), { reason: 'Family function' }));
    await assertSucceeds(updateDoc(doc(emp(), 'leave_requests', 'L2'), { status: 'Cancelled' }));
  });
  it('another employee cannot touch it', () => assertFails(updateDoc(doc(other(), 'leave_requests', 'L1'), { status: 'Cancelled' })));
  it('the manager approves it', () => assertSucceeds(updateDoc(doc(mgr(), 'leave_requests', 'L1'), { status: 'Approved', approvedBy: 'mgr_a' })));
  it('a manager cannot approve their own leave; HR can', async () => {
    await assertFails(updateDoc(doc(mgr(), 'leave_requests', 'LM'), { status: 'Approved' }));
    await assertSucceeds(updateDoc(doc(hr(), 'leave_requests', 'LM'), { status: 'Approved', approvedBy: 'hr_a' }));
  });
  it('colleagues can still read it (team calendar); another organisation cannot', async () => {
    await assertSucceeds(getDoc(doc(other(), 'leave_requests', 'L1')));
    await assertFails(getDoc(doc(outsider(), 'leave_requests', 'L1')));
  });
});

describe('attendance', () => {
  it('an employee records their own punch', () => assertSucceeds(setDoc(doc(emp(), 'attendance', 'emp_a_2026-12-08'), punch('emp_a', { date: '2026-12-08' }))));
  it('not someone else\'s', () => assertFails(setDoc(doc(other(), 'attendance', 'emp_a_2026-12-09'), punch('emp_a', { date: '2026-12-09' }))));
  it('the employee punches out on their own record', () => assertSucceeds(updateDoc(doc(emp(), 'attendance', 'emp_a_2026-12-07'), { punchOut: '18:05' })));
  it('but cannot mark it regularised', () => assertFails(updateDoc(doc(emp(), 'attendance', 'emp_a_2026-12-07'), { regularized: true, regularizedBy: 'emp_a' })));
  it('another employee cannot change it', () => assertFails(updateDoc(doc(other(), 'attendance', 'emp_a_2026-12-07'), { status: 'Absent' })));
  it('a manager regularises it', () => assertSucceeds(updateDoc(doc(mgr(), 'attendance', 'emp_a_2026-12-07'), { regularized: true, regularizedBy: 'mgr_a' })));
  it('only staff delete attendance', async () => {
    await assertFails(deleteDoc(doc(emp(), 'attendance', 'emp_a_2026-12-08')));
    await assertSucceeds(deleteDoc(doc(hr(), 'attendance', 'emp_a_2026-12-08')));
  });
});

describe('EODs', () => {
  it('an employee submits their own EOD, unscored', async () => {
    await assertSucceeds(setDoc(doc(emp(), 'employee_eods', 'E2'), eod('emp_a')));
    await assertFails(setDoc(doc(emp(), 'employee_eods', 'E3'), eod('emp_a', { managerScore: 95 })));
    await assertFails(setDoc(doc(emp(), 'employee_eods', 'E4'), eod('emp_a', { status: 'Reviewed' })));
  });
  it('the employee edits the summary but cannot score it', async () => {
    await assertSucceeds(updateDoc(doc(emp(), 'employee_eods', 'E1'), { summary: 'Shipped X and Y' }));
    await assertFails(updateDoc(doc(emp(), 'employee_eods', 'E1'), { status: 'Reviewed', managerScore: 100 }));
  });
  it('another employee cannot edit it', () => assertFails(updateDoc(doc(other(), 'employee_eods', 'E1'), { summary: 'x' })));
  it('the manager scores it', () => assertSucceeds(updateDoc(doc(mgr(), 'employee_eods', 'E1'), { status: 'Reviewed', managerScore: 80, scoredBy: 'mgr_a' })));
  it('a super admin can do anything in their organisation, nothing in another', async () => {
    await assertSucceeds(updateDoc(doc(sa(), 'employee_eods', 'E1'), { managerScore: 85 }));
    await assertFails(updateDoc(doc(outsider(), 'employee_eods', 'E1'), { managerScore: 10 }));
  });
});
