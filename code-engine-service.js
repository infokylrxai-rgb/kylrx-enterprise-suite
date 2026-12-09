import { 
    db,
    doc, 
    getDoc, 
    setDoc, 
    updateDoc, 
    collection, 
    query, 
    where, 
    getDocs,
    runTransaction,
    serverTimestamp,
    isQuotaActive
} from "./firebase-config.js";


/**
 * Employee Code Generation Service
 * Handles concurrent-safe sequence management and unique code generation.
 */
class CodeEngineService {
    /**
     * The next employee code, in the organization's own format (Company setup). It comes only
     * from the server, which keeps one counter per organization; nothing is made up in the
     * browser, so two codes are never the same. Throws with a readable message (for example
     * "Set up your employee code format first…") when no code can be given.
     */
    async generateCode(employeeId, type = 'full-time', department = '') {
        const base = (typeof window !== 'undefined' && window.API_BASE) ? window.API_BASE : window.location.origin;
        const res = await fetch(`${base}/api/org-setup/next-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type, departmentName: department || undefined })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.code) throw new Error(data.error || `Could not create an employee code (HTTP ${res.status}).`);
        return data.code;
    }

    /**
     * Check if a code is already assigned to prevent any edge-case collisions
     */
    async isDuplicate(code) {
        const q = query(collection(db, "users"), where("employeeId", "==", code));
        const snap = await getDocs(q);
        return !snap.empty;
    }
}

export const codeEngine = new CodeEngineService();
