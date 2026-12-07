'use strict';
/**
 * What an employee is actually assigned, read from the masters the organisation uploaded
 * (Onboarding Upload / Enterprise Builder), never from built-in sample rules.
 *
 * Every category reports where its answer came from:
 *   status 'assigned'      - the employee's code matched an uploaded master
 *   status 'default'       - the employee has no code, and the org uploaded exactly one active master
 *   status 'missing'       - the employee's code is not in the uploaded master (a data problem to fix)
 *   status 'not_uploaded'  - the org has not uploaded this master yet
 *
 * orgRef is organizations/{orgId} (an Admin SDK DocumentReference). Only that org's data is read.
 */

const up = (v) => String(v == null ? '' : v).trim().toUpperCase();
const norm = (v) => up(v).replace(/[^A-Z0-9]/g, '');

// A field from the employee record, wherever the upload put it
function pick(emp, keys) {
    const places = [emp, emp.jobDetails, emp.job, emp.employment, emp.workInfo].filter(p => p && typeof p === 'object');
    for (const key of keys) {
        for (const p of places) {
            const v = p[key];
            if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
        }
    }
    return '';
}

function employeeCodes(emp) {
    return {
        employeeType: pick(emp, ['employmentCategoryCode', 'employmentCategory', 'employeeTypeCode', 'categoryCode', 'employeeType', 'Employment_Category_Code', 'Employee_Type', 'employmentType']),
        businessUnit: pick(emp, ['businessUnitCode', 'Business_Unit_Code', 'businessUnit', 'bu']),
        department: pick(emp, ['departmentCode', 'Department_Code', 'department']),
        subDepartment: pick(emp, ['subDepartmentCode', 'Sub-Department_Code', 'Sub_Department_Code', 'subDepartment']),
        location: pick(emp, ['locationCode', 'Location_Code', 'location', 'workLocation']),
        shift: pick(emp, ['shiftCode', 'Shift_Code', 'shift']),
        attendancePolicy: pick(emp, ['attendancePolicyCode', 'Attendance_Policy_Code', 'attendancePolicy']),
        holidayCalendar: pick(emp, ['holidayCalendarCode', 'Holiday_Calendar_Code', 'calendarCode'])
    };
}

async function listDocs(orgRef, name) {
    const snap = await orgRef.collection(name).get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

const isActive = (d) => d.isActive !== false && d.active !== false && up(d.status) !== 'INACTIVE';

// Match a code against a master by id or by any of its code / name fields
function findByCode(docs, code, fields) {
    if (!code) return null;
    const c = norm(code);
    return docs.find(d => norm(d.id) === c || fields.some(f => d[f] && norm(d[f]) === c)) || null;
}

function category(name, collection, docs, code, fields, label) {
    const source = (id) => `${collection}/${id}`;
    if (!docs.length) return { status: 'not_uploaded', collection, code: code || '', message: `No ${name} uploaded yet` };
    if (code) {
        const hit = findByCode(docs, code, fields);
        if (hit) return { status: 'assigned', collection, code, source: source(hit.id), label: label(hit), details: hit };
        return { status: 'missing', collection, code, message: `${code} is on the employee record but not in the uploaded ${name}` };
    }
    const active = docs.filter(isActive);
    if (active.length === 1) return { status: 'default', collection, code: '', source: source(active[0].id), label: label(active[0]), details: active[0], message: `Only ${name.replace(/s$/, '')} uploaded, so it applies` };
    return { status: 'missing', collection, code: '', message: `No ${name.replace(/s$/, '')} code on the employee record (${active.length} uploaded to choose from)` };
}

async function salaryFor(orgRef, employeeId, employeeNumber) {
    const ids = [...new Set([employeeId, employeeNumber].filter(Boolean))];
    const rows = [];
    for (const id of ids) {
        const snap = await orgRef.collection('salary_structures').where('employeeId', '==', id).get();
        snap.docs.forEach(d => rows.push({ id: d.id, ...d.data() }));
    }
    if (!rows.length) {
        const any = await orgRef.collection('salary_structures').limit(1).get();
        return any.empty
            ? { status: 'not_uploaded', collection: 'salary_structures', message: 'No salary structures uploaded yet' }
            : { status: 'missing', collection: 'salary_structures', message: 'No salary structure uploaded for this employee' };
    }
    const today = new Date().toISOString().slice(0, 10);
    const dated = rows.map(r => ({ r, from: String(r.effectiveFrom || r.effectiveDate || '') }));
    const current = dated.filter(x => !x.from || x.from <= today).sort((a, b) => b.from.localeCompare(a.from))[0] || dated.sort((a, b) => a.from.localeCompare(b.from))[0];
    const s = current.r;
    return {
        status: 'assigned', collection: 'salary_structures', source: `salary_structures/${s.id}`,
        label: s.structureName || s.salaryStructureName || s.templateName || `Effective ${current.from || 'now'}`,
        revisions: rows.length, details: s
    };
}

async function holidayCalendarFor(orgRef, code, locationCode) {
    const calendars = await orgRef.collection('holiday_calendars').listDocuments();
    if (!calendars.length) return { status: 'not_uploaded', collection: 'holiday_calendars', message: 'No holiday calendars uploaded yet' };
    const today = new Date().toISOString().slice(0, 10);
    const loc = norm(locationCode);
    let best = null;
    for (const cal of calendars) {
        const holidays = (await cal.collection('holidays').get()).docs.map(d => d.data());
        const forCode = code && norm(cal.id) === norm(code);
        const atLocation = loc ? holidays.filter(h => norm(h.locationCode) === loc) : [];
        if (forCode || atLocation.length) {
            const list = forCode ? holidays : atLocation;
            const upcoming = list.filter(h => String(h.holidayDate || '') >= today).sort((a, b) => String(a.holidayDate).localeCompare(String(b.holidayDate)));
            const candidate = {
                status: 'assigned', collection: 'holiday_calendars', code: cal.id, source: `holiday_calendars/${cal.id}`,
                label: `${cal.id} (${list.length} holidays${loc && !forCode ? ` at ${locationCode}` : ''})`,
                details: { calendarCode: cal.id, holidays: list.length, next: upcoming[0] ? `${upcoming[0].holidayName} on ${upcoming[0].holidayDate}` : 'none left this year' }
            };
            if (forCode) return candidate;
            if (!best) best = candidate;
        }
    }
    if (best) return best;
    return { status: 'missing', collection: 'holiday_calendars', code: code || '', message: locationCode ? `No uploaded holiday calendar covers location ${locationCode}` : 'No location or calendar code on the employee record' };
}

function applies(doc, codes) {
    const lists = [
        [doc.applicableEmployeeTypes || doc.employeeTypes, codes.employeeType],
        [doc.applicableBusinessUnits || doc.businessUnits, codes.businessUnit],
        [doc.applicableDepartments || doc.departments, codes.department],
        [doc.applicableLocations || doc.locations, codes.location]
    ];
    return lists.every(([list, value]) => {
        if (!Array.isArray(list) || !list.length || list.some(x => /^(ALL|\*)$/i.test(String(x)))) return true;
        return value && list.some(x => norm(x) === norm(value));
    });
}

async function resolveUploadedAssignments(orgRef, employeeId, emp) {
    const codes = employeeCodes(emp || {});
    const employeeNumber = pick(emp || {}, ['employeeId', 'employeeCode', 'Employee_ID']);
    const [types, bus, shifts, attPolicies, subDepts, statutory, policies] = await Promise.all([
        listDocs(orgRef, 'employee_types'), listDocs(orgRef, 'business_units'), listDocs(orgRef, 'shifts'),
        listDocs(orgRef, 'attendance_policies'), listDocs(orgRef, 'sub_departments'), listDocs(orgRef, 'statutory_rules'),
        listDocs(orgRef, 'policies')
    ]);

    const employeeType = category('employee types', 'employee_types', types, codes.employeeType, ['categoryCode', 'categoryName', 'employmentType'],
        t => `${t.categoryName || t.categoryCode} (probation ${t.probationDays ?? '-'} days, notice ${t.noticePeriodDays ?? '-'} days)`);
    const businessUnit = category('business units', 'business_units', bus, codes.businessUnit, ['businessUnitCode', 'businessUnitName'],
        b => b.businessUnitName || b.businessUnitCode);
    if (businessUnit.status === 'assigned' && employeeType.status === 'assigned') {
        const allowed = businessUnit.details.allowedEmployeeTypes;
        const typeCode = employeeType.details.categoryCode || employeeType.details.id;
        if (Array.isArray(allowed) && allowed.length && !allowed.some(a => norm(a) === norm(typeCode) || norm(a) === norm(employeeType.details.employmentType))) {
            businessUnit.warning = `${businessUnit.label} does not allow employee type ${typeCode}`;
        }
    }
    const shift = category('shifts', 'shifts', shifts, codes.shift, ['shiftCode', 'shiftName'],
        s => `${s.shiftName || s.shiftCode} ${s.startTime || ''}-${s.endTime || ''}`.trim());
    const attendancePolicy = category('attendance policies', 'attendance_policies', attPolicies, codes.attendancePolicy, ['attendancePolicyCode', 'policyName'],
        p => p.policyName || p.attendancePolicyCode);
    const subDepartment = category('sub-departments', 'sub_departments', subDepts, codes.subDepartment, ['subDepartmentCode', 'code', 'subDepartmentName', 'name'],
        d => `${d.subDepartmentName || d.name || d.id}${d.departmentCode ? ` (${d.departmentCode})` : ''}`);

    const [salary, holidayCalendar] = await Promise.all([
        salaryFor(orgRef, employeeId, employeeNumber),
        holidayCalendarFor(orgRef, codes.holidayCalendar, codes.location)
    ]);

    const activeStatutory = statutory.filter(isActive);
    const statutoryRules = activeStatutory.length
        ? { status: 'assigned', collection: 'statutory_rules', label: `${activeStatutory.length} organisation-wide rules`, items: activeStatutory.map(r => r.complianceName || r.Compliance_Name || r.complianceCode || r.id) }
        : { status: 'not_uploaded', collection: 'statutory_rules', message: 'No statutory rules uploaded yet' };

    const matchingPolicies = policies.filter(isActive).filter(p => applies(p, codes));
    const policyResult = !policies.length
        ? { status: 'not_uploaded', collection: 'policies', message: 'No company policies uploaded yet' }
        : { status: matchingPolicies.length ? 'assigned' : 'missing', collection: 'policies', label: `${matchingPolicies.length} of ${policies.length} policies apply`, items: matchingPolicies.map(p => p.policyName || p.title || p.name || p.id), message: matchingPolicies.length ? undefined : 'None of the uploaded policies apply to this employee' };

    const categories = { employeeType, businessUnit, subDepartment, salary, shift, attendancePolicy, holidayCalendar, statutoryRules, policies: policyResult };
    const counts = Object.values(categories).reduce((acc, c) => { acc[c.status] = (acc[c.status] || 0) + 1; return acc; }, {});
    return { employeeId, codes, categories, counts, resolvedAt: new Date().toISOString() };
}

module.exports = { resolveUploadedAssignments, employeeCodes, pick };
