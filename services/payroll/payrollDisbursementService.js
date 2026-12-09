/**
 * ============================================================================
 * KYLRX.AI ENTERPRISE HRMS - PAYROLL DISBURSEMENT SERVICE
 * ============================================================================
 * Strict Separation of Concerns (PRD Section 4):
 * Manages payout calculations, Cashfree payment batches, maker-checker
 * authorization, bank response reconciliation, and fund disbursement state transitions.
 *
 * CRITICAL ARCHITECTURAL BOUNDARY:
 * This service contains ZERO PDF, Excel, or document rendering logic.
 * It is completely decoupled from document generation pipelines.
 *
 * Cashfree Payouts Integration:
 *  - Provider adapter: services/payroll/cashfreePayoutProvider.js (v1 + v2)
 *  - Sourcing schema: 'Employee Finance Deatils' (Account_Holder_Name,
 *    Bank_Name, Account_Number, IFSC, Account_Type, Is_Primary)
 *  - 4-Eyes Maker-Checker authorization gate
 *  - Deterministic transfer ids => a retry can never pay an employee twice
 *  - Signed webhook listener with DURABLE (Firestore) idempotency
 *  - Status polling fallback so a missed webhook never strands a payout
 * ============================================================================
 */

const crypto = require('crypto');
const { CashfreePayoutProvider, CashfreeApiError } = require('./cashfreePayoutProvider');

// Optional Firebase Admin reference with safe fallback
let admin, db;
try {
  ({ admin, db } = require('../../config/firebase'));
} catch (e) {
  // Graceful fallback for non-configured environments
}

/**
 * Custom Error Classes for Clean Error Boundaries
 */
class MakerCheckerViolationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'MakerCheckerViolationError';
    this.statusCode = 403;
    this.details = details;
  }
}

/** Raised when a payout cannot proceed for a business reason (not a gateway fault). */
class PayoutValidationError extends Error {
  constructor(message, status = 400, details = {}) {
    super(message);
    this.name = 'PayoutValidationError';
    this.statusCode = status;
    this.details = details;
  }
}

async function safeDb(promise, timeoutMs = 800) {
  try {
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('db timeout')), timeoutMs));
    await Promise.race([promise, timeout]);
  } catch (err) {
    console.warn(`[DISBURSE_DB] Non-blocking notice: ${err.message}`);
  }
}

async function safeDbGet(promise, timeoutMs = 800) {
  try {
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('db get timeout')), timeoutMs));
    return await Promise.race([promise, timeout]);
  } catch (err) {
    return null;
  }
}

class PayrollDisbursementService {
  constructor(options = {}) {
    // Credentials are no longer a server-wide setting, so there is nothing to require at
    // startup: they belong to an organisation and arrive through getServiceForOrg. The
    // property this check protected - never dispatching or verifying on a blank secret -
    // still holds, enforced where it belongs: getServiceForOrg refuses an organisation
    // with no account connected, and the provider refuses to issue a request without
    // credentials (assertConfigured).
    this.db = options.db !== undefined ? options.db : (process.env.NODE_ENV === 'test' ? null : db);

    // Cashfree Payouts adapter (injectable so tests can supply a fake gateway)
    this.provider = options.provider || new CashfreePayoutProvider({
      apiVersion: options.apiVersion,
      environment: options.environment,
      baseUrl: options.baseUrl,
      clientId: options.clientId,
      clientSecret: options.clientSecret,
      webhookSecret: options.webhookSecret,
      fetch: options.fetch
    });

    // How many transfers to dispatch concurrently (keeps big payrolls fast without
    // hammering the gateway or tripping rate limits).
    this.concurrency = Number(options.concurrency || process.env.CASHFREE_CONCURRENCY || 5);
    // Refuse to dispatch if the Cashfree balance cannot cover the batch.
    this.enforceBalanceCheck = options.enforceBalanceCheck !== false;
    // FAIL-SAFE: signature verification is ON everywhere by default. Keying it off
    // NODE_ENV would silently disable it on any host where NODE_ENV is unset/mistyped,
    // leaving a forged "SUCCESS" able to mark payroll paid. Opt out only, never opt in.
    this.requireWebhookSignature = options.requireWebhookSignature !== undefined
      ? options.requireWebhookSignature
      : process.env.CASHFREE_WEBHOOK_INSECURE !== 'true';

    // In-memory ledger for tests / fallback when Firestore is mock or offline
    this._localBatches = new Map();
    this._processedWebhooks = new Set();
  }

  /**
   * Cashfree accepts only letters, numbers, underscore, pipe and dot in these ids - a hyphen
   * is refused outright ("beneficiary_id : should contain only letters, numbers, underscore,
   * pipe and dot"), which failed every single payout because the ids were built with hyphens.
   *
   * Disallowed characters are REPLACED, never dropped: deleting them collapsed "A-1" and "A1"
   * onto the same id, and these ids decide who gets paid and which transfers are considered
   * the same. For the same reason an over-long id keeps a hash of the original rather than
   * being truncated blindly, so two employees with a long shared prefix cannot collide.
   * The mapping stays deterministic, so a retry still produces the same id and cannot double-pay.
   */
  _safeProviderId(raw, max = 40) {
    const safe = String(raw).replace(/[^A-Za-z0-9_.|]/g, '_');
    if (safe.length <= max) return safe;
    const digest = crypto.createHash('sha256').update(String(raw)).digest('hex').slice(0, 8);
    return safe.slice(0, max - 9) + '_' + digest;
  }

  /** Deterministic, Cashfree-safe transfer id. Same batch+employee => same id => never double-paid. */
  buildTransferId(batchId, record) {
    return this._safeProviderId(`${batchId}_${record.employeeId || record.instructionId}`);
  }

  /** Cashfree beneficiary id derived from the employee (stable across payroll runs). */
  buildBeneficiaryId(record) {
    return this._safeProviderId(`EMP_${record.employeeId || record.instructionId}`);
  }

  /**
   * Helper: Exponential Backoff Retry Executor
   */
  async executeWithRetry(fn, { maxRetries = 3, baseDelayMs = 300, factor = 2 } = {}) {
    let attempt = 0;
    while (attempt < maxRetries) {
      try {
        return await fn();
      } catch (err) {
        // Only transient faults (network/timeout/429/5xx) are safe to retry. Retrying a
        // business rejection just burns time, and retrying a non-idempotent call risks
        // a double payment — the provider marks which errors are retryable.
        if (err && err.retryable === false) throw err;
        attempt++;
        if (attempt >= maxRetries) throw err;
        const delay = baseDelayMs * Math.pow(factor, attempt - 1);
        await new Promise(res => setTimeout(res, delay));
      }
    }
  }

  /**
   * Normalizes employee financial details strictly conforming to
   * the 'Employee Finance Deatils' sheet schema.
   */
  extractBeneficiaryDetails(financeData = {}) {
    // Support casing and aliases
    const accountHolderName = financeData.Account_Holder_Name || financeData.accountHolderName || financeData.name || '';
    const bankName = financeData.Bank_Name || financeData.bankName || '';
    const accountNumber = String(financeData.Account_Number || financeData.accountNumber || '').trim();
    const ifsc = String(financeData.IFSC || financeData.ifscCode || financeData.ifsc || '').trim().toUpperCase();
    const accountType = (financeData.Account_Type || financeData.accountType || 'SAVINGS').toUpperCase();
    const isPrimaryVal = financeData.Is_Primary !== undefined ? financeData.Is_Primary : financeData.isPrimary;
    const isPrimary = isPrimaryVal === true || String(isPrimaryVal).toLowerCase() === 'yes' || String(isPrimaryVal).toLowerCase() === 'y';

    const errors = [];
    if (!accountHolderName) errors.push("Missing 'Account_Holder_Name'");
    if (!accountNumber || accountNumber.length < 8) errors.push("Invalid 'Account_Number'");
    if (!ifsc || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) errors.push(`Invalid 'IFSC' format: ${ifsc}`);

    return {
      isValid: errors.length === 0,
      errors,
      beneficiary: {
        Account_Holder_Name: accountHolderName,
        Bank_Name: bankName,
        Account_Number: accountNumber,
        IFSC: ifsc,
        Account_Type: accountType,
        Is_Primary: isPrimary,
        accountHolderName,
        bankName,
        accountNumber,
        ifsc,
        accountType,
        isPrimary
      }
    };
  }

  /**
   * Creates a New Payroll Payout Batch in DRAFT / PENDING_APPROVAL state.
   * Enforces 4-Eyes Maker record.
   */
  async createDisbursementBatch({
    batchId = `DISB-${Date.now()}`,
    period = 'September 2026',
    makerId,
    orgId = null,
    payoutChannel = 'IMPS', // IMPS, NEFT, RTGS
    employees = []
  }) {
    if (!makerId) {
      throw new Error("Maker ID is required to initiate a payout batch (4-Eyes Maker-Checker principle).");
    }

    const validChannels = ['IMPS', 'NEFT', 'RTGS'];
    if (!validChannels.includes(payoutChannel.toUpperCase())) {
      throw new Error(`Invalid payout channel: ${payoutChannel}. Must be one of: ${validChannels.join(', ')}`);
    }

    let totalAmount = 0;
    const records = employees.map((emp, idx) => {
      const finance = this.extractBeneficiaryDetails(emp.financeDetails || emp.bankDetails || emp);
      const netPayable = Number(emp.netPayable || emp.netSalary || emp.salary || 0);
      totalAmount += netPayable;

      return {
        instructionId: `INST-${batchId}-${idx + 1}`,
        orgId,
        employeeId: emp.id || emp.employeeId || `EMP${String(idx + 1).padStart(4, '0')}`,
        employeeName: emp.name || emp.employeeName || 'Staff Member',
        // The payslip this payment settles, so its status can follow the gateway's
        payrollDocId: emp.payrollDocId || null,
        amount: netPayable,
        currency: 'INR',
        channel: payoutChannel.toUpperCase(),
        beneficiary: finance.beneficiary,
        isBeneficiaryValid: finance.isValid,
        validationErrors: finance.errors,
        status: finance.isValid ? 'READY' : 'INVALID_BENEFICIARY',
        cashfreeTransferId: null,
        providerReferenceId: null,
        utr: null,
        failureReason: null,
        reconciledAt: null
      };
    });

    const batchRecord = {
      batchId,
      // Tenant tag. routes/payroll.js lists batches with orgDocs(), which filters on
      // orgId, so an untagged batch is invisible to the org that created it.
      orgId,
      period,
      payoutChannel: payoutChannel.toUpperCase(),
      status: 'PENDING_APPROVAL',
      maker: {
        makerId,
        initiatedAt: new Date().toISOString()
      },
      checker: null,
      summary: {
        totalRecords: records.length,
        validRecords: records.filter(r => r.isBeneficiaryValid).length,
        invalidRecords: records.filter(r => !r.isBeneficiaryValid).length,
        totalAmount,
        currency: 'INR'
      },
      records,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // Store in Firestore and memory
    this._localBatches.set(batchId, batchRecord);

    // Persist BEFORE any money can move, and fail LOUDLY if we cannot. Records go to a
    // subcollection: a single document would hit Firestore's 1 MiB cap at ~1340 staff,
    // and the old code swallowed that rejection, disbursing a payroll it never recorded.
    await this._persistBatch(batchRecord, records, { strict: true });

    return batchRecord;
  }

  /**
   * 4-Eyes Maker-Checker Authorization Gate
   * Requires checkerId !== makerId
   */
  async approveDisbursementBatch(batchId, checkerId, notes = 'Approved for banking transfer', orgId = null, options = {}) {
    if (!checkerId) {
      throw new MakerCheckerViolationError("Checker ID is required for 4-Eyes authorization.");
    }

    let batch = this._localBatches.get(batchId);
    if (!batch) batch = await this._loadBatch(batchId);

    if (!batch) {
      throw new Error(`Disbursement batch ${batchId} not found.`);
    }
    this._assertBatchAccess(batch, orgId);

    if (batch.status === 'APPROVED' || batch.status === 'DISBURSED') {
      return { success: true, message: `Batch ${batchId} is already approved.`, batch };
    }
    // A cancelled, failed or running batch is not approvable: approving a cancelled one
    // would pay payslips that were already released for another payment.
    if (batch.status !== 'PENDING_APPROVAL') {
      throw new PayoutValidationError(`Batch ${batchId} cannot be approved: it is ${batch.status}.`, 409, { batchId, status: batch.status });
    }

    // 4-EYES RULE: the maker cannot approve their own batch - unless the organisation has
    // switched on single-admin approval (decided by the caller, never by the request), and
    // the maker has confirmed by typing the payment total.
    const selfApproval = Boolean(batch.maker && batch.maker.makerId === checkerId);
    if (selfApproval) {
      const allowed = options.allowSelfApproval === true;
      if (!allowed || options.confirmSelfApproval !== true) {
        throw new MakerCheckerViolationError(
          `4-Eyes Violation: Maker (${checkerId}) cannot approve their own disbursement batch. A distinct checker is required.`,
          { batchId, makerId: batch.maker.makerId, checkerId, selfApprovalAllowed: allowed }
        );
      }
      const total = Number(batch.summary && batch.summary.totalAmount) || 0;
      if (!require('./payrollApprovalSettings').totalMatches(options.confirmTotal, total)) {
        throw new PayoutValidationError(
          `The amount you typed does not match this payment's total (${Math.round(total)}). Nothing was approved.`,
          400, { batchId, code: 'self_approval_total_mismatch' }
        );
      }
    }

    batch.status = 'APPROVED';
    batch.checker = {
      checkerId,
      approvedAt: new Date().toISOString(),
      notes,
      selfApproved: selfApproval
    };
    batch.updatedAt = new Date().toISOString();

    this._localBatches.set(batchId, batch);

    if (this.db && typeof this.db.collection === 'function') {
      await safeDb(Promise.all([
        this.db.collection('disbursement_batches').doc(batchId).set(this._batchMeta(batch), { merge: true }),
        this.db.collection('audit_logs').add({
          action: 'DISBURSEMENT_BATCH_APPROVED',
          batchId,
          makerId: batch.maker?.makerId,
          checkerId,
          selfApproved: selfApproval,
          timestamp: new Date().toISOString()
        })
      ]));
    }

    return {
      success: true,
      batchId,
      status: 'APPROVED',
      approvedBy: checkerId,
      batch
    };
  }

  /**
   * Dispatches Payout Batch to Cashfree Payouts.
   * Requires batch.status === 'APPROVED'.
   */
  async executeCashfreePayoutBatch(batchId, options = {}) {
    let batch = this._localBatches.get(batchId);
    if (!batch) batch = await this._loadBatch(batchId);

    if (!batch) {
      throw new Error(`Disbursement batch ${batchId} not found.`);
    }
    this._assertBatchAccess(batch, options.orgId);

    // Enforce 4-Eyes approval check before payout execution
    if (batch.status !== 'APPROVED') {
      throw new MakerCheckerViolationError(
        `Batch ${batchId} cannot be disbursed. Current status: ${batch.status}. It must be APPROVED by a distinct checker first.`,
        { batchId, status: batch.status }
      );
    }

    const validRecords = batch.records.filter(r => r.isBeneficiaryValid && r.amount > 0);
    if (!validRecords.length) {
      throw new PayoutValidationError(`Batch ${batchId} has no payable records with a valid beneficiary.`, 422, { batchId });
    }

    // Guard: never start a payroll run the Cashfree balance cannot cover. A part-paid
    // payroll is the single most painful failure mode, so we stop before the first debit.
    if (this.enforceBalanceCheck && options.skipBalanceCheck !== true) {
      const required = validRecords.reduce((sum, r) => sum + Number(r.amount || 0), 0);
      try {
        const { availableBalance } = await this.provider.getBalance();
        if (Number.isFinite(availableBalance) && availableBalance > 0 && availableBalance < required) {
          throw new PayoutValidationError(
            `Insufficient Cashfree balance: available ₹${availableBalance}, required ₹${required}. Fund the payout account and retry.`,
            402, { batchId, availableBalance, required }
          );
        }
      } catch (err) {
        if (err instanceof PayoutValidationError) throw err;
        // A balance hiccup, or an unconfigured fund source, must not block payroll.
        console.warn(`[DISBURSE] Balance pre-check skipped: ${err.message}`);
      }
    }

    batch.status = 'DISBURSING';
    this._localBatches.set(batchId, batch);

    const executionResults = [];

    // Dispatch with bounded concurrency. Each transfer is individually idempotent.
    const queue = [...validRecords];
    const runWorker = async () => {
      while (queue.length) {
        const record = queue.shift();
        executionResults.push(await this._dispatchRecord(record, batch));
      }
    };
    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(this.concurrency, queue.length)) }, runWorker)
    );

    batch.status = this._deriveBatchStatus(batch);
    batch.updatedAt = new Date().toISOString();
    const persisted = await this._chunkedBatchSave(batch, validRecords);
    await this._syncPayslips(batch, validRecords);

    return {
      success: true,
      persisted: persisted.ok,
      persistError: persisted.error,
      batchId,
      status: batch.status,
      totalDispatched: executionResults.length,
      succeeded: executionResults.filter(r => r.status === 'SUCCESS').length,
      pending: executionResults.filter(r => r.status === 'PENDING').length,
      failed: executionResults.filter(r => r.status === 'FAILURE').length,
      gateway: `Cashfree Payouts (${this.provider.apiVersion}/${this.provider.environment})`,
      results: executionResults
    };
  }

  /**
   * Registers the beneficiary then fires ONE idempotent transfer.
   * Retries only transient faults — a business rejection is never retried, and the
   * deterministic transfer id means even a retried network timeout cannot double-pay.
   */
  async _dispatchRecord(record, batch) {
    const transferId = this.buildTransferId(batch.batchId, record);
    const beneficiaryId = this.buildBeneficiaryId(record);
    record.cashfreeTransferId = transferId;

    // A webhook arriving on a cold instance only knows the transfer id. Recovering the batch
    // id by splitting that string is guesswork - the separator also occurs inside both halves,
    // and sanitising for the gateway's charset rewrites it further. Record the mapping instead.
    // This mapping is no longer only a convenience. With every tenant on its own gateway,
    // it is how an incoming callback is attributed to an organisation, and therefore which
    // secret its signature is checked against. If it is missing, that tenant's callbacks
    // for this transfer are refused and the payout waits for reconcilePendingTransfers to
    // pick it up - correct, but slow and invisible. So a failure here is reported loudly
    // rather than left as a routine non-blocking notice.
    if (this.db && typeof this.db.collection === 'function') {
      try {
        await this.db.collection('cashfree_transfer_index').doc(transferId).set({
          transferId, batchId: batch.batchId, employeeId: record.employeeId,
          orgId: batch.orgId || null, createdAt: new Date().toISOString()
        });
      } catch (err) {
        console.error(`[DISBURSE] Could not index transfer ${transferId} for ${batch.orgId || 'unknown org'}: ${err.message}. Its webhook will be refused and the payout will settle via reconciliation instead.`);
      }
    }

    try {
      // ensureBeneficiary can resolve to a DIFFERENT id when the bank account is already
      // registered at Cashfree, so always transfer against the id it hands back.
      const beneResult = await this.executeWithRetry(() => this.provider.ensureBeneficiary({
        beneficiaryId,
        name: record.beneficiary.Account_Holder_Name,
        accountNumber: record.beneficiary.Account_Number,
        ifsc: record.beneficiary.IFSC
      }));
      const effectiveBeneficiaryId = (beneResult && beneResult.beneficiaryId) || beneficiaryId;
      record.beneficiaryId = effectiveBeneficiaryId;

      const result = await this.executeWithRetry(() => this.provider.createTransfer({
        transferId,
        beneficiaryId: effectiveBeneficiaryId,
        amount: record.amount,
        mode: record.channel,
        remarks: `Salary ${batch.period}`.slice(0, 60)
      }));

      record.status = result.status;                       // SUCCESS | PENDING | FAILURE | REVERSED
      record.providerReferenceId = result.providerReferenceId || null;
      record.utr = result.utr || null;
      record.failureReason = result.status === 'FAILURE' ? (result.message || 'Rejected by gateway') : null;
      record.dispatchedAt = new Date().toISOString();
      return {
        instructionId: record.instructionId,
        employeeId: record.employeeId,
        transferId,
        status: record.status,
        utr: record.utr,
        amount: record.amount,
        channel: record.channel
      };
    } catch (err) {
      // Gateway/business failure for THIS employee must not abort the whole payroll.
      record.status = 'FAILURE';
      record.failureReason = err.message;
      record.dispatchedAt = new Date().toISOString();
      console.error(`[DISBURSE] Transfer ${transferId} failed: ${err.message}`);
      return {
        instructionId: record.instructionId,
        employeeId: record.employeeId,
        transferId,
        status: 'FAILURE',
        error: err.message,
        amount: record.amount,
        channel: record.channel
      };
    }
  }

  /** DISBURSED only when every record settled successfully. */
  _deriveBatchStatus(batch) {
    const records = batch.records.filter(r => r.isBeneficiaryValid && r.amount > 0);
    if (!records.length) return batch.status;
    if (records.every(r => r.status === 'SUCCESS')) return 'DISBURSED';
    if (records.some(r => r.status === 'PENDING')) return 'DISBURSING';
    if (records.some(r => r.status === 'SUCCESS')) return 'PARTIALLY_RECONCILED';
    return 'FAILED';
  }

  /**
   * Polling fallback: if a webhook is dropped, this pulls the authoritative state from
   * Cashfree so a payout can never sit "PENDING" forever. Safe to run on a schedule.
   */
  async reconcilePendingTransfers(batchId, orgId = null) {
    const batch = await this.getBatch(batchId);
    if (!batch) throw new Error(`Disbursement batch ${batchId} not found.`);
    this._assertBatchAccess(batch, orgId);

    const pending = batch.records.filter(r => r.status === 'PENDING' && r.cashfreeTransferId);
    const updated = [];
    const dirty = [];
    for (const record of pending) {
      try {
        const result = await this.provider.getTransferStatus(record.cashfreeTransferId);
        if (result.status !== record.status) {
          record.status = result.status;
          record.utr = result.utr || record.utr;
          record.providerReferenceId = result.providerReferenceId || record.providerReferenceId;
          record.failureReason = result.status === 'FAILURE' ? (result.message || 'Rejected by gateway') : null;
          record.reconciledAt = new Date().toISOString();
          updated.push({ transferId: record.cashfreeTransferId, status: record.status, utr: record.utr });
          dirty.push(record);
        }
      } catch (err) {
        console.warn(`[DISBURSE] Poll failed for ${record.cashfreeTransferId}: ${err.message}`);
      }
    }

    if (updated.length) {
      batch.status = this._deriveBatchStatus(batch);
      batch.updatedAt = new Date().toISOString();
      this._localBatches.set(batchId, batch);
      await this._chunkedBatchSave(batch, dirty);
      await this._syncPayslips(batch, dirty);
    }
    return { batchId, checked: pending.length, updated: updated.length, changes: updated, status: batch.status };
  }

  /**
   * Durable idempotency. The previous in-memory Set forgot everything on restart and was
   * not shared between instances, so a replayed webhook could re-apply after a deploy.
   * Firestore makes the guard survive restarts and work across horizontally-scaled nodes.
   */
  async _alreadyProcessed(idempotencyKey) {
    if (this._processedWebhooks.has(idempotencyKey)) return true;
    if (this.db && typeof this.db.collection === 'function') {
      const snap = await safeDbGet(this.db.collection('webhook_idempotency').doc(idempotencyKey).get());
      if (snap && snap.exists) {
        this._processedWebhooks.add(idempotencyKey);
        return true;
      }
    }
    return false;
  }

  async _markProcessed(idempotencyKey, meta = {}) {
    this._processedWebhooks.add(idempotencyKey);
    if (this.db && typeof this.db.collection === 'function') {
      await safeDb(this.db.collection('webhook_idempotency').doc(idempotencyKey).set({
        ...meta, processedAt: new Date().toISOString()
      }, { merge: true }));
    }
  }

  /**
   * Cashfree webhook listener.
   *
   * SECURITY: the signature is verified before any state changes. Without this an
   * attacker could POST a forged "SUCCESS" and mark an unpaid payroll as disbursed.
   * Pass the EXACT raw request body — re-serialised JSON will not match the HMAC.
   */
  async handleCashfreeWebhook({ rawBody, signature, timestamp, payload } = {}) {
    const body = payload || (typeof rawBody === 'string' ? JSON.parse(rawBody || '{}') : (rawBody || {}));

    const event = CashfreePayoutProvider.parseWebhook(body);

    // A gateway verifies a webhook URL by pinging it and requiring a 2xx. That ping carries
    // no signature and names no transfer, and answering 401 made Cashfree report the URL as
    // unreachable and refuse to register it. A payload that names no transfer cannot change
    // anything, so it is acknowledged and discarded. Anything that DOES name a transfer still
    // requires a valid signature below, so this cannot be used to forge a payment.
    if (!event.transferId && !signature) {
      return { success: true, probe: true, matched: false, message: 'Webhook endpoint reachable; no transfer in payload.' };
    }

    if (this.requireWebhookSignature) {
      const valid = this.provider.verifyWebhookSignature(
        typeof rawBody === 'string' ? rawBody : JSON.stringify(body),
        signature,
        timestamp
      );
      if (!valid) {
        throw new PayoutValidationError('Cashfree webhook rejected: invalid or missing signature.', 401);
      }
    }

    if (!event.transferId) {
      throw new PayoutValidationError('Invalid webhook payload: missing transfer_id.', 400);
    }

    const idempotencyKey = `cashfree_${event.transferId}_${event.status}`;
    if (await this._alreadyProcessed(idempotencyKey)) {
      return { success: true, idempotent: true, message: `Webhook ${idempotencyKey} already processed.` };
    }

    let reconciledRecord = null;
    let matchedBatchId = null;

    const applyTo = (bId, batch) => {
      const found = batch.records.find(r => r.cashfreeTransferId === event.transferId);
      if (!found) return false;
      // Never regress a settled payment back to PENDING on an out-of-order delivery.
      const isTerminal = ['SUCCESS', 'FAILURE', 'REVERSED'].includes(found.status);
      if (!(isTerminal && event.status === 'PENDING')) {
        found.status = event.status;
        found.utr = event.utr || found.utr;
        found.providerReferenceId = event.providerReferenceId || found.providerReferenceId;
        found.failureReason = event.status === 'FAILURE' ? (event.message || 'Rejected by gateway') : null;
        found.reconciledAt = new Date().toISOString();
        found.webhookResponse = { rawStatus: event.rawStatus, message: event.message || null };
      }
      batch.status = this._deriveBatchStatus(batch);
      batch.updatedAt = new Date().toISOString();
      reconciledRecord = found;
      matchedBatchId = bId;
      return true;
    };

    // Local ledger first, then Firestore (so a webhook still lands after a restart).
    let hit = false;
    for (const [bId, batch] of this._localBatches.entries()) {
      if (applyTo(bId, batch)) { hit = true; break; }
    }
    if (!hit && this.db && typeof this.db.collection === 'function') {
      let batchId = null;
      const idx = await safeDbGet(this.db.collection('cashfree_transfer_index').doc(String(event.transferId)).get());
      if (idx && idx.exists) batchId = (idx.data() || {}).batchId || null;
      // Transfers dispatched before the index existed: fall back to the old derivation.
      if (!batchId) batchId = String(event.transferId).split('-').slice(0, -1).join('-');
      const batch = await this._loadBatch(batchId);
      if (batch) {
        if (applyTo(batchId, batch)) {
          this._localBatches.set(batchId, batch);
          hit = true;
        }
      }
    }

    await this._markProcessed(idempotencyKey, { transferId: event.transferId, status: event.status, batchId: matchedBatchId });

    if (matchedBatchId) {
      // Only the reconciled record is rewritten; rewriting all of them would cost N
      // writes per callback, i.e. N^2 writes per payroll run.
      await this._chunkedBatchSave(this._localBatches.get(matchedBatchId), reconciledRecord ? [reconciledRecord] : []);
      await this._syncPayslips(this._localBatches.get(matchedBatchId), reconciledRecord ? [reconciledRecord] : []);
    }
    if (this.db && typeof this.db.collection === 'function') {
      await safeDb(this.db.collection('webhook_audit_logs').add({
        gateway: 'Cashfree Payouts',
        transferId: event.transferId,
        providerReferenceId: event.providerReferenceId,
        status: event.status,
        rawStatus: event.rawStatus,
        matched: Boolean(matchedBatchId),
        timestamp: new Date().toISOString()
      }));
    }

    return {
      success: true,
      idempotent: false,
      matched: Boolean(matchedBatchId),
      batchId: matchedBatchId,
      transferId: event.transferId,
      reconciledStatus: event.status,
      reconciledRecord
    };
  }

  /**
   * Safe Firestore Batch Writer (Chunked to maximum 400 operations per batch)
   */
  /**
   * Refuses a batch that belongs to another organisation.
   *
   * Approve, execute, status and reconcile all take a batchId straight from the URL. Without this
   * an administrator of one tenant could approve, run, read or reconcile another tenant's payroll
   * - defeating four-eyes across tenants, exposing employee names, amounts and bank details, and
   * moving somebody else's money. It only went unnoticed because there was one organisation.
   *
   * Answers "not found" rather than "forbidden", so batch ids cannot be probed for existence.
   */
  _assertBatchAccess(batch, orgId) {
    if (!orgId) return;                       // internal callers (scripts, tests) opt out explicitly
    if ((batch && batch.orgId) === orgId) return;
    throw new PayoutValidationError(`Disbursement batch ${batch && batch.batchId} not found.`, 404, {
      batchId: batch && batch.batchId
    });
  }

  /** Firestore doc ids may not contain "/" and must be non-empty. */
  _recordDocId(record, idx) {
    const raw = String(record.employeeId || record.instructionId || idx);
    return raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 1500) || String(idx);
  }

  /** The batch WITHOUT its records array - what actually lives in the parent document. */
  _batchMeta(batch) {
    const { records, ...meta } = batch;
    return { ...meta, recordsInSubcollection: true };
  }

  /**
   * Writes parent metadata plus the given records, chunked under Firestore's
   * 500-operations-per-commit limit. Records live in a subcollection, so a batch is
   * bounded by headcount, not by the 1 MiB document cap.
   * Returns { ok, error }; with strict:true it throws instead of reporting.
   */
  async _persistBatch(batch, recordsToWrite = [], { strict = false } = {}) {
    if (!this.db || typeof this.db.collection !== 'function') return { ok: true, error: null };

    const CHUNK_SIZE = 400; // comfortably below the 500-operation commit limit
    const batchRef = this.db.collection('disbursement_batches').doc(batch.batchId);

    try {
      await batchRef.set(this._batchMeta(batch), { merge: true });

      const records = recordsToWrite || [];
      const canCommit = typeof this.db.batch === 'function';
      for (let i = 0; i < records.length; i += CHUNK_SIZE) {
        const slice = records.slice(i, i + CHUNK_SIZE);
        if (canCommit) {
          const writer = this.db.batch();
          slice.forEach((rec, j) =>
            writer.set(batchRef.collection('records').doc(this._recordDocId(rec, i + j)), rec));
          await writer.commit();
        } else {
          for (let j = 0; j < slice.length; j++) {
            await batchRef.collection('records').doc(this._recordDocId(slice[j], i + j)).set(slice[j]);
          }
        }
      }
      return { ok: true, error: null };
    } catch (err) {
      // A persist failure after money has moved must never be reported as success.
      console.error('[DISBURSE_DB] FAILED to persist batch ' + batch.batchId + ': ' + err.message);
      if (strict) throw new Error('Could not persist disbursement batch ' + batch.batchId + ': ' + err.message);
      return { ok: false, error: err.message };
    }
  }

  /** Reads a batch and reattaches its records, transparently handling legacy inline batches. */
  async _loadBatch(batchId) {
    if (!this.db || typeof this.db.collection !== 'function') return null;
    const batchRef = this.db.collection('disbursement_batches').doc(batchId);
    const snap = await safeDbGet(batchRef.get());
    if (!snap || !snap.exists) return null;
    const batch = snap.data();

    // Legacy batches (written before records moved to a subcollection) keep them inline.
    if (Array.isArray(batch.records) && batch.records.length) return batch;

    const records = [];
    try {
      const sub = await batchRef.collection('records').get();
      if (sub && Array.isArray(sub.docs)) sub.docs.forEach(d => records.push(d.data()));
      else if (sub && typeof sub.forEach === 'function') sub.forEach(d => records.push(d.data()));
    } catch (err) {
      console.error('[DISBURSE_DB] Could not read records for ' + batchId + ': ' + err.message);
    }
    records.sort((a, b) => String(a.instructionId).localeCompare(String(b.instructionId), undefined, { numeric: true }));
    batch.records = records;
    return batch;
  }

  /** Saves batch metadata plus only the records that changed. */
  async _chunkedBatchSave(batch, changedRecords = null) {
    if (!batch) return { ok: true, error: null };
    return this._persistBatch(batch, changedRecords === null ? (batch.records || []) : changedRecords);
  }

  /**
   * Cancels a batch nobody has approved yet and gives its payslips back, so they can be
   * paid another way. Once approved, money may already be moving, so it cannot be cancelled.
   */
  async cancelDisbursementBatch(batchId, userId, orgId = null) {
    let batch = this._localBatches.get(batchId);
    if (!batch) batch = await this._loadBatch(batchId);
    if (!batch) throw new PayoutValidationError(`Disbursement batch ${batchId} not found.`, 404, { batchId });
    this._assertBatchAccess(batch, orgId);
    if (batch.status === 'CANCELLED') return { success: true, batchId, status: 'CANCELLED' };
    if (batch.status !== 'PENDING_APPROVAL') {
      throw new PayoutValidationError(`Batch ${batchId} cannot be cancelled: it is ${batch.status}.`, 409, { batchId, status: batch.status });
    }
    batch.status = 'CANCELLED';
    batch.cancelled = { by: userId || null, at: new Date().toISOString() };
    batch.updatedAt = batch.cancelled.at;
    this._localBatches.set(batchId, batch);
    await this._persistBatch(batch, [], { strict: true });
    if (this.db && typeof this.db.collection === 'function') {
      const ids = (batch.records || []).map(r => r.payrollDocId).filter(Boolean);
      await require('./salaryPayRun').release(this.db, ids, batchId, null);
      await safeDb(this.db.collection('audit_logs').add({
        action: 'DISBURSEMENT_BATCH_CANCELLED', batchId, orgId: batch.orgId || null, userId: userId || null,
        timestamp: new Date().toISOString()
      }));
    }
    return { success: true, batchId, status: 'CANCELLED' };
  }

  /** Payslips follow the gateway. A failure here is logged; the payment record stays the truth. */
  async _syncPayslips(batch, records) {
    if (!this.db || typeof this.db.collection !== 'function') return;
    try {
      await require('./salaryPayRun').syncPayslips(this.db, batch, records);
    } catch (err) {
      console.error(`[DISBURSE] Payslip status update failed for ${batch && batch.batchId}: ${err.message}`);
    }
  }

  /**
   * Retrieves batch details by ID
   */
  async getBatch(batchId, orgId = null) {
    let batch = this._localBatches.get(batchId);
    if (!batch) batch = await this._loadBatch(batchId);
    if (batch) this._assertBatchAccess(batch, orgId);
    return batch || null;
  }
}

module.exports = {
  PayrollDisbursementService,
  MakerCheckerViolationError,
  PayoutValidationError,
  CashfreeApiError
};
