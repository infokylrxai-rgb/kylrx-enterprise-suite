const winston = require('winston');

/**
 * Logs never carry personal data in the clear (DPDP Act 2023, s.8(5): reasonable security
 * safeguards). Server logs are shipped to the host's log store and read by engineers, so every
 * message and every metadata field is scrubbed before it is written:
 *   - Aadhaar, bank account and phone numbers (any 9-18 digit run): only the last 4 kept
 *   - PAN: first 2 and last 1 kept
 *   - email: first letter and domain kept
 *   - bearer tokens, and fields named like secrets or identifiers: replaced whole
 */
const SECRET_KEYS = /^(password|passwd|pwd|token|idtoken|accesstoken|refreshtoken|secret|clientsecret|apikey|api_key|authorization|otp|mfasecret|aadhaar|aadhaarnumber|pan|pannumber|accountnumber|accountnum|bankaccount|uan|uannumber|ifsc)$/i;

function redactString(s) {
    return String(s)
        .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
        .replace(/(?<![A-Za-z0-9])[2-9]\d{3}[ -]\d{4}[ -]\d{4}(?![A-Za-z0-9])/g, (m) => '•••• •••• ' + m.slice(-4))
        .replace(/(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/g, (m) => m.slice(0, 2) + '•••••••' + m.slice(-1))
        .replace(/(?<![A-Za-z0-9])\+?\d{9,18}(?![A-Za-z0-9])/g, (m) => '••••' + m.slice(-4))
        .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1•••@$2');
}

function redactValue(value, key, depth = 0) {
    if (key && SECRET_KEYS.test(key)) return value == null || value === '' ? value : '[redacted]';
    if (typeof value === 'string') return redactString(value);
    if (typeof value === 'number' && Number.isInteger(value) && String(Math.abs(value)).length >= 9 && String(Math.abs(value)).length <= 18) {
        return redactString(String(value));
    }
    if (!value || typeof value !== 'object' || depth > 6) return value;
    if (value instanceof Error) {
        const e = new Error(redactString(value.message));
        e.stack = value.stack ? redactString(value.stack) : undefined;
        return e;
    }
    if (Array.isArray(value)) return value.map(v => redactValue(v, null, depth + 1));
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactValue(v, k, depth + 1);
    return out;
}

const redact = winston.format((info) => {
    for (const k of Object.keys(info)) {
        if (k === 'level' || k === 'timestamp') continue;
        info[k] = redactValue(info[k], k === 'message' ? null : k);
    }
    const splat = info[Symbol.for('splat')];
    if (Array.isArray(splat)) info[Symbol.for('splat')] = splat.map(v => redactValue(v));
    return info;
});

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    redact(),
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        redact(),
        winston.format.colorize(),
        winston.format.simple()
      )
    })
  ]
});

module.exports = logger;
module.exports.redactString = redactString;
module.exports.redactValue = redactValue;
