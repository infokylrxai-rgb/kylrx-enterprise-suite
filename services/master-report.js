'use strict';
/**
 * Master Report Centre: one row per employee with master, job and finance details, and an
 * employment status of Active, Resigned (exit in progress) or Exited.
 *
 * Pure: takes the org's documents, returns rows. The route reads them (org-scoped) and passes them in.
 * Account and PAN numbers come back in full for admins and HR (they verify them with employees);
 * pass { maskIdentifiers: true } for anyone else.
 */

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const first = (...vals) => { for (const v of vals) { const s = str(v); if (s) return s; } return ''; };
const toIso = (v) => {
    if (!v) return '';
    if (typeof v === 'string') return v.slice(0, 10);
    if (typeof v.toDate === 'function') return v.toDate().toISOString().slice(0, 10);
    if (typeof v._seconds === 'number') return new Date(v._seconds * 1000).toISOString().slice(0, 10);
    if (typeof v.seconds === 'number') return new Date(v.seconds * 1000).toISOString().slice(0, 10);
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return '';
};
const mask = (acc) => { const s = str(acc).replace(/\s/g, ''); return s ? `•••• ${s.slice(-4)}` : ''; };
const maskPan = (pan) => { const s = str(pan); return s ? `${s.slice(0, 2)}•••••${s.slice(-3)}` : ''; };

const EXITED = /exited|relieved|terminated|separated|inactive|absconded/i;
const RESIGNED = /resign|notice|serving|exit initiated|clearance|f&f/i;

/** Active, Resigned or Exited, from the user record and any exit record. */
function employmentStatus(rec, exit) {
    const s = `${str(rec.employmentStatus)} ${str(rec.status)} ${str(rec.onboardingStatus)}`;
    if (rec.isActive === false || EXITED.test(s) || (exit && /closed/i.test(str(exit.status)))) return 'Exited';
    if ((exit && !/closed|cancel|withdrawn/i.test(str(exit.status))) || RESIGNED.test(s) || rec.resignationDate) return 'Resigned';
    return 'Active';
}

function latestSalary(list, today) {
    if (!list || !list.length) return null;
    const dated = list.map(s => ({ s, from: str(s.effectiveFrom || s.effectiveDate) }));
    const live = dated.filter(x => !x.from || x.from <= today).sort((a, b) => b.from.localeCompare(a.from));
    return (live[0] || dated.sort((a, b) => a.from.localeCompare(b.from))[0]).s;
}

function annualCtc(s) {
    if (!s) return '';
    const n = Number(s.annualCtc ?? s.ctc ?? s.annualCTC ?? s.CTC ?? s.totalCtc ?? (s.monthlyGross ? s.monthlyGross * 12 : NaN));
    return Number.isFinite(n) && n > 0 ? Math.round(n) : '';
}

/**
 * users / employees: arrays of { id, ...data }. finance: { employeeId -> doc }. salaries: array of
 * salary_structures docs. exits: array of employee_exits docs. bank: { uid -> bank_verifications doc }.
 */
function buildMasterReport({ users = [], employees = [], finance = {}, salaries = [], exits = [], bank = {}, identity = {}, today, maskIdentifiers = false } = {}) {
    const day = today || new Date().toISOString().slice(0, 10);
    const empById = new Map(employees.map(e => [e.id, e]));
    const empByNumber = new Map(employees.filter(e => e.employeeId).map(e => [str(e.employeeId), e]));
    const salaryBy = new Map();
    for (const s of salaries) { const k = str(s.employeeId); if (!k) continue; if (!salaryBy.has(k)) salaryBy.set(k, []); salaryBy.get(k).push(s); }
    const exitBy = new Map();
    for (const x of exits) {
        const k = str(x.employeeId);
        const prev = exitBy.get(k);
        if (!prev || str(x.createdAt) > str(prev.createdAt)) exitBy.set(k, x);
    }

    const people = new Map();
    for (const u of users) {
        if (/^(super ?admin|super_admin|platform)/i.test(str(u.role)) && !u.employeeId) continue; // platform accounts, not employees
        people.set(u.id, { ...(empById.get(u.id) || empByNumber.get(str(u.employeeId)) || {}), ...u });
    }
    for (const e of employees) {
        const linked = [...people.values()].some(p => p.id === e.id || (e.employeeId && str(p.employeeId) === str(e.employeeId)));
        if (!linked) people.set(e.id, e);
    }

    const rows = [];
    for (const [id, p] of people) {
        const job = p.jobDetails || p.job || {};
        const number = first(p.employeeId, p.employeeCode, id);
        const fin = finance[number] || finance[id] || {};
        const banking = fin.banking || {};
        const statutory = fin.statutory || {};
        const bv = bank[id] || {};
        const fullAadhaar = str((identity[id] || identity[number] || {}).aadhaarNumber).replace(/[^0-9]/g, '');
        const aadhaarLast4 = first(p.aadhaarLast4, p.Aadhaar_Last_4, p.statutory && p.statutory.aadhaarLast4);
        const exit = exitBy.get(id) || exitBy.get(number);
        const salary = latestSalary(salaryBy.get(number) || salaryBy.get(id), day);
        const status = employmentStatus(p, exit);
        rows.push({
            id,
            status,
            master: {
                employeeId: number,
                name: first(p.name, p.displayName, p.fullName, `${str(p.firstName)} ${str(p.lastName)}`),
                email: first(p.email, p.officialEmail),
                phone: first(p.phone, p.mobile, p.phoneNumber),
                gender: first(p.gender),
                dateOfBirth: toIso(p.dateOfBirth || p.dob),
                personalEmail: first(p.personalEmail)
            },
            job: {
                designation: first(job.designation, p.designation, job.designationCode, p.designationCode),
                department: first(p.departmentName, p.department, job.departmentName, job.departmentCode, p.departmentCode),
                subDepartment: first(job.subDepartmentCode, p.subDepartmentCode, p.subDepartment),
                businessUnit: first(job.businessUnitCode, p.businessUnitCode, p.businessUnit),
                employeeType: first(job.employmentCategoryCode, job.employmentCategory, p.employeeType, p.employmentType),
                location: first(job.locationCode, p.locationCode, p.location),
                manager: first(p.reportingManagerName, p.managerName, p.reportingManagerId, p.managerId, job.reportingManagerId),
                dateOfJoining: toIso(job.dateOfJoining || p.dateOfJoining || p.joiningDate || p.doj),
                role: first(p.role),
                resignationDate: toIso(p.resignationDate || (exit && exit.createdAt)),
                lastWorkingDay: toIso((exit && exit.lwd) || p.lastWorkingDay || p.relievedAt),
                exitType: first(exit && exit.type, p.exitReason && 'Exit')
            },
            finance: {
                bankName: first(banking.bankName, bv.bankName),
                // the full number when one is on record; a stored masked copy is all some records have
                account: maskIdentifiers ? mask(banking.accountNumber || banking.maskedAccountNumber || bv.accountNumber)
                    : first(banking.accountNumber, bv.accountNumber, banking.maskedAccountNumber).replace(/\s/g, ''),
                ifsc: first(banking.ifsc, bv.ifsc, bv.ifscCode),
                bankStatus: first(bv.status, banking.verificationStatus),
                pan: maskIdentifiers ? maskPan(p.pan || p.panNumber) : str(p.pan || p.panNumber),
                // the full number for admins and HR; only the last 4 when that is all that is on record
                aadhaar: fullAadhaar && !maskIdentifiers ? fullAadhaar.replace(/(\d{4})(?=\d)/g, '$1 ')
                    : (fullAadhaar || aadhaarLast4 ? `•••• •••• ${(fullAadhaar || aadhaarLast4).slice(-4)}` : ''),
                uan: first(statutory.uanNumber, p.uan, p.uanNumber),
                esic: first(statutory.esicNumber, p.esicNumber),
                salaryStructure: salary ? first(salary.structureName, salary.salaryStructureName, salary.templateName, `Effective ${toIso(salary.effectiveFrom)}`) : '',
                annualCtc: annualCtc(salary) || (Number(job.annualSalary || p.annualSalary) || '')
            }
        });
    }
    rows.sort((a, b) => a.master.name.localeCompare(b.master.name));
    const counts = { All: rows.length, Active: 0, Resigned: 0, Exited: 0 };
    rows.forEach(r => { counts[r.status]++; });
    return { rows, counts };
}

module.exports = { buildMasterReport, employmentStatus };
