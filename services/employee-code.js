/**
 * Employee codes, in the format each organization sets on its Company setup page.
 *
 * A code is: company code, then (if chosen) employment type, department and year, then a
 * running number, joined by hyphens. Examples: BOS-0001, BOS-FTE-ENG-2026-0001.
 *
 * Codes are unique across the whole system, not just within one organization: the company
 * code is unique per organization (checked when it is saved) and the running number is unique
 * within it. That matters because employee records are stored under their code.
 *
 * Until an organization has saved a format, no code is generated: there is no built-in
 * company code or starting number.
 */

const TYPE_CODES = {
    'full-time': 'FTE',
    'intern': 'INT',
    'consultant': 'CNS',
    'contractor': 'CON',
    'contracting': 'CON'
};

const DEFAULT_FORMAT = { includeType: false, includeDepartment: false, includeYear: false, digits: 4, startAt: 1 };

// Employment types come in many spellings ('full-time', 'INTERN', company types like 'CAT_INT_GRAD')
function typeCode(type) {
    const exact = TYPE_CODES[String(type || '').toLowerCase().trim()];
    if (exact) return exact;
    const t = String(type || '').toUpperCase();
    if (/CONSULT/.test(t)) return 'CNS';
    if (/INTERN|(^|_)INT(_|$)|APPRENT/.test(t)) return 'INT';
    if (/CONTRACT|(^|_)CON(_|$)|TVC/.test(t)) return 'CON';
    if (/TEMP|SEASON/.test(t)) return 'TMP';
    return 'FTE';
}

function departmentCode(dept) {
    const raw = dept && (dept.departmentCode || dept.code || dept.unitId || dept.departmentName || dept.name);
    const code = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    return code || 'GEN';
}

/** Checks a format sent by the Company setup page; returns { format } or { error }. */
function validateFormat(input = {}) {
    const companyCode = String(input.companyCode || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]{1,5}$/.test(companyCode)) {
        return { error: 'Company code: 2 to 6 letters or digits, starting with a letter (for example BOS).' };
    }
    const digits = Number(input.digits ?? DEFAULT_FORMAT.digits);
    if (!Number.isInteger(digits) || digits < 3 || digits > 6) return { error: 'Running number: 3 to 6 digits.' };
    const startAt = Number(input.startAt ?? DEFAULT_FORMAT.startAt);
    if (!Number.isInteger(startAt) || startAt < 1 || String(startAt).length > digits) {
        return { error: `First number: a whole number from 1 that fits in ${digits} digits.` };
    }
    return {
        format: {
            companyCode,
            includeType: input.includeType === true,
            includeDepartment: input.includeDepartment === true,
            includeYear: input.includeYear === true,
            digits,
            startAt
        }
    };
}

/** The code for running number `seq`. */
function formatCode(format, seq, { type, department, year = new Date().getFullYear() } = {}) {
    const parts = [format.companyCode];
    if (format.includeType) parts.push(typeCode(type));
    if (format.includeDepartment) parts.push(departmentCode(department));
    if (format.includeYear) parts.push(String(year));
    parts.push(String(seq).padStart(format.digits, '0'));
    return parts.join('-');
}

/** What the next code would look like, for the setup page preview. */
function exampleCode(format) {
    return formatCode(format, format.startAt, { type: 'full-time', department: { departmentCode: 'ENG' } });
}

/** A department as the Company setup page sends it; returns { department } or { error }. */
function validateDepartment(input = {}) {
    const name = String(input.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 60) return { error: 'Department name: 2 to 60 characters.' };
    const code = String(input.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{2,4}$/.test(code)) return { error: 'Department code: 2 to 4 letters or digits (for example ENG).' };
    return { department: { name, code } };
}

/** Department record id: unique per organization, so two companies can both have "Engineering". */
function departmentId(orgId, name) {
    const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'dept';
    return `${orgId}--${slug}`;
}

module.exports = { TYPE_CODES, DEFAULT_FORMAT, typeCode, departmentCode, validateFormat, formatCode, exampleCode, validateDepartment, departmentId };
