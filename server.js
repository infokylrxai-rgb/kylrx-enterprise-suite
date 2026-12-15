const express = require("express");
const path = require("path");
const fs = require("fs");
const adsense = require('./services/adsense');
const cors = require("cors");
const bodyParser = require("body-parser");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const xss = require("xss");
const hpp = require("hpp");
const morgan = require("morgan");
require('dotenv').config();
// Production refuses to start without its required settings (names are listed, values never)
if (process.env.NODE_ENV === 'production') require('./scripts/check-env').assertEnv('production');

// Utils & Middleware
const logger = require("./utils/logger");
const errorHandler = require("./middleware/errorHandler");
const { verifyToken, authorize } = require("./middleware/authMiddleware");

// Route Imports
const authRoutes = require("./routes/auth");
const dataRoutes = require("./routes/data");
const notificationRoutes = require("./routes/notifications");
const adminRoutes = require("./routes/admin");

const messageRoutes = require("./routes/messages");
const aiRoutes = require("./routes/ai");
const payrollRoutes = require("./routes/payroll");
const emailRoutes = require("./routes/email");
const automationRoutes = require("./routes/automation");
const assignmentRoutes = require("./routes/assignments");
const alertRoutes = require("./routes/alerts");
const analyticsRoutes = require("./routes/analytics");
const centralDashboardRoutes = require("./routes/central-dashboard");
const taskRoutes = require("./routes/tasks");
const notificationCenterRoutes = require("./routes/notification-center");
const documentTemplatesRoutes = require("./routes/document-templates");
const workflowBuilderRoutes = require("./routes/workflow-builder");
const integrationsRoutes = require("./routes/integrations");
const hrOsRoutes = require("./routes/hr-os");
const policiesRoutes = require("./routes/policies");
const assetsRoutes = require("./routes/assets");
const exitsRoutes = require("./routes/exits");
const reportsRoutes = require("./routes/reports");
const directoryRoutes = require("./routes/directory");
const privacyRoutes = require("./routes/privacy");
const identityRoutes = require("./routes/identity");
const orgSetupRoutes = require("./routes/org-setup");
const myPoliciesRoutes = require("./routes/my-policies");
const toursRoutes = require("./routes/tours");
const attendanceAdminRoutes = require("./routes/attendance-admin");
const leaveAdminRoutes = require("./routes/leave-admin");
const managerGoalsRoutes = require("./routes/manager-goals");
const employeeGoalsRoutes = require("./routes/employee-goals");
const platformRoutes = require("./routes/platform");
const customTemplatesRoutes = require("./routes/custom-templates");
const bulkTriggerRoutes = require("./routes/bulk-trigger");
const payrollSettingsRoutes = require("./routes/payroll-settings");
const controlsAcceptanceRoutes = require("./routes/controls-acceptance");
const payrollComplianceRoutes = require("./routes/payroll-compliance");
const inactivityRoutes = require("./routes/inactivity");
const onboardingAiRoutes = require("./routes/onboarding-ai");
const hrConsoleRoutes = require("./routes/hr-console");
const analysisRoutes = require("./routes/analysis");
const operationsRoutes = require("./routes/operations");
const workforceMonitorRoutes = require("./routes/workforce-monitor");

const automationEngine = require("./services/automation-engine");


const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

// 0. Firebase Auth reverse proxy (/__/auth/*, /__/firebase/*) so Google sign-in can use
// signInWithRedirect with this server as authDomain (same-origin, no popup, no third-party
// storage). Registered first so helmet's CSP and the body sanitizer don't touch Google's pages.
// The project's auth domain: FIREBASE_AUTH_DOMAIN, else <FIREBASE_PROJECT_ID>.firebaseapp.com
const FIREBASE_AUTH_DOMAIN = process.env.FIREBASE_AUTH_DOMAIN || (process.env.FIREBASE_PROJECT_ID ? `${process.env.FIREBASE_PROJECT_ID}.firebaseapp.com` : '');
const FIREBASE_AUTH_HOST = FIREBASE_AUTH_DOMAIN ? `https://${FIREBASE_AUTH_DOMAIN}` : '';
app.use(['/__/auth', '/__/firebase'], async (req, res) => {
    if (!FIREBASE_AUTH_HOST) return res.status(503).send('Firebase auth proxy: set FIREBASE_PROJECT_ID (or FIREBASE_AUTH_DOMAIN)');
    try {
        const upstream = await fetch(FIREBASE_AUTH_HOST + req.originalUrl, {
            method: req.method,
            headers: { 'accept': req.headers.accept || '*/*', 'accept-language': req.headers['accept-language'] || '' },
            redirect: 'manual'
        });
        res.status(upstream.status);
        for (const [key, value] of upstream.headers) {
            if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(key)) {
                res.setHeader(key, value);
            }
        }
        res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch (err) {
        res.status(502).send('Firebase auth proxy error');
    }
});

// 1. CORS Configuration MUST be first to handle OPTIONS preflight
const isAllowedOrigin = (origin) => {
    if (!origin) return true;
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (isLocal) {
        return process.env.NODE_ENV !== 'production';
    }
    // The project's Firebase Hosting domains, plus the client's own domains from ALLOWED_ORIGINS (comma-separated)
    const project = process.env.FIREBASE_PROJECT_ID;
    const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim().replace(/\/+$/, '')).filter(Boolean);
    if (project) allowed.push(`https://${project}.web.app`, `https://${project}.firebaseapp.com`);
    return allowed.includes(origin);
};

/**
 * An Origin equal to the host being requested is same-origin by definition and can never be a
 * cross-site caller, so it is always allowed - independently of ALLOWED_ORIGINS.
 *
 * Without this the app rejects its OWN assets. ES modules and fetch() send an Origin header even
 * same-origin, so when ALLOWED_ORIGINS did not list the host the app was actually served from
 * (deployed at kylrxai-app.onrender.com while ALLOWED_ORIGINS named the future custom domain),
 * every module script got 403 "Not allowed by CORS". The login page still returned 200 with all
 * its markup, so curl and health checks looked perfect while no one could sign in.
 *
 * Hosts are compared without the scheme: behind a proxy req.protocol is http unless trust proxy
 * is configured, while the browser sends an https Origin.
 */
const isSameHostOrigin = (origin, req) => {
    if (!origin || !req || !req.headers || !req.headers.host) return false;
    try {
        return new URL(origin).host.toLowerCase() === String(req.headers.host).toLowerCase();
    } catch (_) {
        return false;
    }
};

app.use(cors((req, done) => done(null, {
    origin: function(origin, callback) {
        if (!origin || isAllowedOrigin(origin) || isSameHostOrigin(origin, req)) {
            return callback(null, true);
        }
        const corsError = new Error('Not allowed by CORS');
        corsError.statusCode = 403;
        corsError.status = 403;
        return callback(corsError);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true
})));

// Security Middlewares
// 2. Set Security HTTP Headers with Dev-Friendly CSP
const cspDirectives = {
    "default-src":      ["'self'"],
    "script-src":       ["'self'", "'unsafe-inline'", "https://www.gstatic.com", "https://cdn.jsdelivr.net", "https://unpkg.com", "https://cdnjs.cloudflare.com", "https://apis.google.com", "https://cdn.tailwindcss.com"],
    "script-src-attr":  ["'unsafe-inline'"],   // ← allows onclick/onchange attributes (was defaulting to 'none')
    "style-src":        ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com"],
    "img-src":          ["'self'", "data:", "https:"],
    "connect-src":      ["'self'", "https://*.gstatic.com", "https://*.googleapis.com", "https://identitytoolkit.googleapis.com", "https://securetoken.googleapis.com", "https://firestore.googleapis.com", "wss://*.firebaseio.com", "https://*.firebaseapp.com", "http://localhost:*", "http://127.0.0.1:*", "https://unpkg.com", "https://cdn.jsdelivr.net"],
    // The icon fonts come from the same CDNs the stylesheets are already allowed from.
    // Without them the browser loaded Font Awesome's CSS but refused its font files,
    // and every icon on the workflow builder rendered as an empty square.
    "font-src":         ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "data:"],
    "frame-src":        ["'self'", "https://*.firebaseapp.com", "https://accounts.google.com", "https://apis.google.com"],
    "object-src":       ["'none'"],
    "upgrade-insecure-requests": null,
};
const helmetFor = directives => helmet({ crossOriginOpenerPolicy: false, contentSecurityPolicy: { directives } });
const baseHelmet = helmetFor(cspDirectives);
// The landing page alone may load Google ads, and only once ADSENSE_CLIENT is set
const adPageHelmet = helmetFor(adsense.withAdDirectives(cspDirectives));
app.use((req, res, next) =>
    (adsense.AD_PAGES.has(req.path) && adsense.adsenseClient() ? adPageHelmet : baseHelmet)(req, res, next));

// 3. Rate Limiting (100 requests per 15 mins for external clients, relaxed for localhost / tests)
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, 
    max: process.env.NODE_ENV === 'test' ? 10000 : 2000,
    skip: (req) => {
        if (process.env.NODE_ENV === 'test') return true;
        if (process.env.NODE_ENV === 'production') return false;
        return req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1';
    },
    message: { success: false, error: "Too many requests from this IP, please try again in 15 minutes." }
});
app.use('/api', limiter);

// 4. Body Parser
app.use(express.json({ limit: '10mb' })); // Increased from 10kb to 10mb to support bulk triggering cohorts
app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));

// 5. Prevent Parameter Pollution
app.use(hpp());

// 6. XSS Sanitization with maintained 'xss' package
function sanitizeValue(value) {
    if (typeof value === 'string') {
        return xss(value);
    }
    if (Array.isArray(value)) {
        return value.map(sanitizeValue);
    }
    if (value !== null && typeof value === 'object') {
        const sanitized = {};
        for (const key of Object.keys(value)) {
            sanitized[key] = sanitizeValue(value[key]);
        }
        return sanitized;
    }
    return value;
}

app.use((req, res, next) => {
    // Passwords are never rendered, and escaping them would make the stored password differ from what the user typed
    const rawPassword = req.path === '/api/auth/register-organization' && req.body ? req.body.password : undefined;
    if (req.body) req.body = sanitizeValue(req.body);
    if (rawPassword !== undefined) req.body.password = rawPassword;
    if (req.query) req.query = sanitizeValue(req.query);
    if (req.params) req.params = sanitizeValue(req.params);
    next();
});

// Request Logging
app.use(morgan('combined', { stream: { write: message => logger.info(message.trim()) } }));

// Tenant isolation: every API request only sees its own organization's Firestore data
app.use('/api', require('./middleware/tenantContext'));

// Google AdSense on the landing page (off until ADSENSE_CLIENT is set; see services/adsense.js)
function sendLandingPage(res) {
    const client = adsense.adsenseClient();
    if (!client) return res.sendFile(path.join(__dirname, 'index.html'));
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    res.type('html').send(adsense.injectAds(html, client));
}
app.get('/index.html', (req, res) => sendLandingPage(res));
app.get('/ads.txt', (req, res) => {
    const client = adsense.adsenseClient();
    if (!client) return res.status(404).type('text').send('Not found\n');
    res.type('text').send(adsense.adsTxt(client));
});

// Professional Root Status
app.get("/", (req, res) => {
    // Browsers get the landing page; API clients still get the JSON status
    if (req.accepts(['json', 'html']) === 'html') {
        return sendLandingPage(res);
    }
    res.json({
        status: "success",
        service: "Onn HR Backend API",
        version: "3.0.0 (Enterprise)",
        message: "All services are securely operational",
        timestamp: new Date().toISOString()
    });
});

// Firebase Backend Health & Status
app.get("/api/firebase/status", verifyToken, authorize('Super Admin'), async (req, res) => {
    try {
        const { db, firebaseProjectInfo } = require('./config/firebase');
        const collections = ['users', 'employees', 'attendance', 'activities', 'system_intelligence'];
        const collectionCounts = {};
        for (const coll of collections) {
            try {
                const snap = await db.collection(coll).limit(20).get();
                collectionCounts[coll] = snap.size;
            } catch (e) {
                collectionCounts[coll] = 0;
            }
        }
        res.json({
            success: true,
            status: "connected",
            service: "Firebase Admin SDK",
            projectId: firebaseProjectInfo().projectId,
            storageBucket: firebaseProjectInfo().storageBucket,
            clientEmail: firebaseProjectInfo().clientEmail,
            collections: collectionCounts,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// Serve static files from workspace root
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.get('/api/health', (req, res) => res.json({ status: 'healthy', timestamp: new Date().toISOString() }));
// Whether Firestore currently accepts writes; the browser checks this before direct writes
app.get('/api/firestore/write-status', async (req, res) => {
    const status = await require('./config/firestore-write').writeStatus();
    res.json({ success: true, ...status });
});

// Resets this site in the visitor's browser: localStorage, IndexedDB (Firebase login session and
// Firestore's queue of unconfirmed writes), cookies and cache. Used to drop writes that were
// queued while the Firestore quota was exhausted.
app.get('/reset-browser-data', (req, res) => {
    res.set('Clear-Site-Data', '"cache", "cookies", "storage"');
    res.set('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>Browser data cleared</title></head>
<body style="font-family:system-ui,sans-serif;max-width:560px;margin:80px auto;padding:0 16px;color:var(--k-text)">
<h2>Onn HR browser data cleared</h2>
<p>Saved logins, cached data and any queued (unconfirmed) Firebase saves for this site were removed from this browser.</p>
<p><a href="/login.html" style="color:var(--k-accent-text);font-weight:600">Go to login</a></p>
</body></html>`);
});
// Credential-shaped files are refused by SHAPE, not by name. The lists below are denylists
// written against what the repository contains, so they cannot know about a file a host drops
// into the project root at deploy time. Render's Secret Files do exactly that: a secret added
// as serviceAccount.json lands in the static root and was served publicly. Anything shaped like
// a key or a service account is now refused wherever it appears, whatever it is called.
// The dots are escaped: unescaped, ".(der)$" matched any path ending in "der", so the server
// refused /api/workflow-builder (bui-l-der) with a 404 and the Workflow Builder could not list
// workflows. Only real file extensions are matched now.
const STATIC_BLOCKED_SECRETS = new RegExp(
    String.raw`(^|/)(service[-_]?account|[^/]*-adminsdk-[^/]*|credentials?|secrets?|[^/]*private[^/]*key[^/]*)[^/]*\.json$`
    + String.raw`|\.(pem|key|p12|pfx|crt|cer|der|jks|keystore|ppk)$`, 'i');

// The signup page and its script are served only while public signup is enabled. Leaving the
// form reachable after closing the API just produces a form that fails on submit.
const { publicSignupEnabled } = require('./config/signup');
app.get(['/signup.html', '/signup.js'], (req, res, next) => (publicSignupEnabled() ? next() : res.sendStatus(404)));

// The static root is the repo folder: never serve server code, rules, data, logs or secrets.
// services/ is blocked except the files browser pages import. reports/ stays public because
// tvc-dashboard.html links to its CSV downloads.
const STATIC_BLOCKED = /^\/(server\.js|package(-lock)?\.json|firestore\.indexes\.json|Templates\.xlsx)$|\.(rules|log|py|md)$|^\/(config|middleware|controllers|routes|scripts|tests|node_modules|data|logs|migrations|functions)(\/|$)|(^|\/)\.env/i;
// Dev tooling, config, scratch scripts and server-only helpers. utils/ is blocked below except the
// two vendor files (xlsx, Sortable) that admin pages load with <script src>.
const STATIC_BLOCKED_TOOLING = /^\/(firebase\.json|tsconfig\.json|requirements\.txt|runtime\.txt|test\.mjs|scan_db\.js|send_live_test\.js|sync_firebase_backend\.js)$|^\/(check_|seed_|test_|trigger|compare_|inject_)[^/]*\.m?js$|^\/(tools|root_configs|types|__pycache__)(\/|$)|^\/modules\/[^/]*-adapter\.js$|^\/test_onboarding_manifest[^/]*\.csv$|\.(doc|firebaserc|python-version|tool-versions|gitignore)$/i;
const STATIC_BROWSER_SERVICES = new Set([
    'atomic-counter-service', 'attendance-policy-parser', 'cost-center-parser', 'employee-finance-parser',
    'employee-finance-service', 'employee-type-parser', 'employee-type-service', 'rbac-ui-controller',
    'salary-structure-parser', 'salary-structure-service', 'shift-parser', 'statutory-compliance-ui-controller',
    'sub-department-parser', 'template-parser-service', 'payroll-components-ui-controller'
].map(n => `/services/${n}.js`).concat(['/services/payroll/payrollcalculationengine.js' /* compared lowercased */, '/utils/xlsx.full.min.js', '/utils/xlsx-lazy.js', '/utils/sortable.min.js']));
app.use((req, res, next) => {
    let p;
    try {
        p = path.posix.normalize(decodeURIComponent(req.path).replace(/\\/g, '/'));
    } catch (_) {
        return res.sendStatus(400);
    }
    if (STATIC_BLOCKED_SECRETS.test(p) || STATIC_BLOCKED.test(p) || STATIC_BLOCKED_TOOLING.test(p) || (/^\/(services|utils)\//i.test(p) && !STATIC_BROWSER_SERVICES.has(p.toLowerCase()))) {
        return res.sendStatus(404);
    }
    next();
});
app.use(express.static(__dirname));

// Route Wiring
// Public, unauthenticated: tells the login pages whether to show the demo sign-in UI
const { publicConfig } = require('./controllers/demoController');
app.get('/api/public-config', publicConfig);
require('./config/demo').logDemoModeStatus(logger);
require('./config/signup').logSignupModeStatus(logger);
app.use("/api/auth", authRoutes);
app.use("/api/data", dataRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/admin", adminRoutes);

app.use("/api/messages", messageRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/payroll", payrollRoutes);
app.use("/api/payroll-runs", payrollRoutes);
app.use("/api/email", emailRoutes);
app.use("/api/automations", automationRoutes);
app.use("/api/assignments", assignmentRoutes);
app.use("/api/alerts", alertRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/central-dashboard", centralDashboardRoutes);
app.use("/api/tasks", taskRoutes);
app.use("/api/notification-center", notificationCenterRoutes);
app.use("/api/document-templates", documentTemplatesRoutes);
app.use("/api/workflow-builder", workflowBuilderRoutes);
app.use("/api/integrations", integrationsRoutes);
app.use("/api/hr-os", hrOsRoutes);
app.use("/api/policies", policiesRoutes);
app.use("/api/assets", assetsRoutes);
app.use("/api/exits", exitsRoutes);
app.use("/api/reports", reportsRoutes);
app.use("/api/directory", directoryRoutes);
app.use("/api/privacy", privacyRoutes);
app.use("/api/identity", identityRoutes);
app.use("/api/org-setup", orgSetupRoutes);
app.use("/api/my-policies", myPoliciesRoutes);
// First-time walkthrough: which portal tours the signed-in person has finished
app.use("/api/tours", toursRoutes);
app.use("/api/attendance-admin", attendanceAdminRoutes);
app.use("/api/leave-admin", leaveAdminRoutes);
app.use("/api/manager-goals", managerGoalsRoutes);
app.use("/api/employee-goals", employeeGoalsRoutes);
// Platform owner only (KYLRX_PLATFORM_OWNER_UIDS): create companies
app.use("/api/platform", platformRoutes);
app.use("/api/custom-templates", customTemplatesRoutes);
app.use("/api/bulk-trigger", bulkTriggerRoutes);
app.use("/api/payroll-settings", payrollSettingsRoutes);
app.use("/api/controls-acceptance", controlsAcceptanceRoutes);
app.use("/api/payroll-compliance", payrollComplianceRoutes);
app.use("/api/inactivity", inactivityRoutes);
app.use("/api/onboarding-ai", onboardingAiRoutes);
app.use("/api/hr-console", hrConsoleRoutes);
app.use("/api/analysis", analysisRoutes);
app.use("/api/operations", operationsRoutes);
app.use("/api/workforce-monitor", workforceMonitorRoutes);

// ─────────────────────────────────────────────
// Dynamic ESM Route Registration (Reconciliation, ESIC, Gratuity, NPS, Compliance, PF)
// ─────────────────────────────────────────────
async function registerDynamicRoutes(targetApp = app) {
  try {
    const { default: reconciliationRoutes } = await import('./routes/reconciliation.mjs');
    targetApp.use('/api/reconciliation', reconciliationRoutes);
    logger.info('[ReconciliationEngine] Routes registered at /api/reconciliation');
  } catch (err) {
    logger.error('[ReconciliationEngine] Failed to load reconciliation routes:', err.message);
  }

  try {
    const { default: esicRoutes } = await import('./routes/esic.mjs');
    targetApp.use('/api/v1/esic', esicRoutes);
    targetApp.use('/api/esic', esicRoutes);
    logger.info('[EsicAutomationEngine] Routes registered at /api/v1/esic and /api/esic');
  } catch (err) {
    logger.error('[EsicAutomationEngine] Failed to load ESIC routes:', err.message);
  }

  try {
    const { default: gratuityRoutes } = await import('./routes/gratuity.mjs');
    targetApp.use('/api/v1/gratuity', gratuityRoutes);
    targetApp.use('/api/gratuity', gratuityRoutes);
    logger.info('[GratuityAutomationEngine] Routes registered at /api/v1/gratuity and /api/gratuity');
  } catch (err) {
    logger.error('[GratuityAutomationEngine] Failed to load Gratuity routes:', err.message);
  }

  try {
    const { default: npsRoutes } = await import('./routes/nps.mjs');
    targetApp.use('/api/v1/nps', npsRoutes);
    targetApp.use('/api/nps', npsRoutes);
    logger.info('[CorporateNpsAutomationEngine] Routes registered at /api/v1/nps and /api/nps');
  } catch (err) {
    logger.error('[CorporateNpsAutomationEngine] Failed to load NPS routes:', err.message);
  }

  try {
    const { default: unifiedComplianceRoutes } = await import('./routes/unified-compliance.mjs');
    targetApp.use('/api/v1/compliance', unifiedComplianceRoutes);
    targetApp.use('/api/compliance', unifiedComplianceRoutes);
    logger.info('[UnifiedStatutoryOrchestrator] Routes registered at /api/v1/compliance and /api/compliance');
  } catch (err) {
    logger.error('[UnifiedStatutoryOrchestrator] Failed to load Compliance routes:', err.message);
  }

  try {
    const { default: pfComplianceRoutes } = await import('./routes/pf-compliance.mjs');
    targetApp.use('/api/v1/pf', pfComplianceRoutes);
    targetApp.use('/api/pf', pfComplianceRoutes);
    logger.info('[PfEcrAutomationEngine] Routes registered at /api/v1/pf and /api/pf');
  } catch (err) {
    logger.error('[PfEcrAutomationEngine] Failed to load PF routes:', err.message);
  }

  // Unhandled Route Fallback (ONLY registered AFTER all routes are registered!)
  targetApp.use((req, res, next) => {
    res.status(404);
    const err = new Error(`Can't find ${req.originalUrl} on this server!`);
    err.statusCode = 404;
    err.status = 404;
    next(err);
  });

  // Global Error Handler
  targetApp.use(errorHandler);
}

const dynamicRoutesLoaded = registerDynamicRoutes(app);

async function startServer() {
  // The compliance routes load through try/catch above, so a missing signing key would only drop them silently
  if (process.env.NODE_ENV === 'production' && !process.env.KYLRX_EXPORT_SIGNING_KEY) {
    throw new Error('Missing required environment variable in production: KYLRX_EXPORT_SIGNING_KEY');
  }
  await dynamicRoutesLoaded;

  try {
    const eventBus = require('./services/event-bus');
    const { globalEsicAutomationEngine } = await import('./services/esic-automation-engine.mjs');
    globalEsicAutomationEngine.attachPayrollFinalizedListener(eventBus);
    logger.info('[EsicAutomationEngine] Attached PAYROLL_FINALIZED listener on EventBus');
  } catch (e) {
    logger.warn('[EsicAutomationEngine] Could not wire EventBus listener:', e.message);
  }

  try {
    const eventBus = require('./services/event-bus');
    const { globalGratuityAutomationEngine } = await import('./services/gratuity-automation-engine.mjs');
    globalGratuityAutomationEngine.attachEventListeners(eventBus);
    logger.info('[GratuityAutomationEngine] Attached Exit & PAYROLL_FINALIZED listeners on EventBus');
  } catch (e) {
    logger.warn('[GratuityAutomationEngine] Could not wire EventBus listeners:', e.message);
  }

  try {
    const eventBus = require('./services/event-bus');
    const { globalCorporateNpsAutomationEngine } = await import('./services/corporate-nps-automation-engine.mjs');
    globalCorporateNpsAutomationEngine.attachPayrollFinalizedListener(eventBus);
    logger.info('[CorporateNpsAutomationEngine] Attached PAYROLL_FINALIZED listener on EventBus');
  } catch (e) {
    logger.warn('[CorporateNpsAutomationEngine] Could not wire EventBus listener:', e.message);
  }

  try {
    const { db } = require('./config/firebase');
    const eventBus = require('./services/event-bus');
    const { globalUnifiedStatutoryOrchestrator } = await import('./services/unified-statutory-orchestration-service.mjs');
    globalUnifiedStatutoryOrchestrator.attachPayrollRunsListener(db);
    globalUnifiedStatutoryOrchestrator.attachEventBusListener(eventBus);
    logger.info('[UnifiedStatutoryOrchestrator] Master trigger attached to Firebase payroll_runs & EventBus');
  } catch (e) {
    logger.warn('[UnifiedStatutoryOrchestrator] Could not attach master trigger:', e.message);
  }

  try {
    const eventBus = require('./services/event-bus');
    const { globalPfEcrAutomationEngine } = await import('./services/pf-ecr-automation-engine.mjs');
    globalPfEcrAutomationEngine.attachEventBusListener(eventBus);
    logger.info('[PfEcrAutomationEngine] EventBus listener wired to PAYROLL_FINALIZED');
  } catch (e) {
    logger.warn('[PfEcrAutomationEngine] Could not wire EventBus listener:', e.message);
  }

  // Start Server
  app.listen(PORT, () => {
    logger.info(`🚀 Secure Onn HR Enterprise Backend running on http://localhost:${PORT}`);
    console.log(`🚀 Secure Onn HR Enterprise Backend running on http://localhost:${PORT}`);
    
    // Register HR Module Adapters into Central Automation Engine
    const moduleRegistry = require('./services/automation-module-registry');
    try {
      moduleRegistry.registerModule(require('./modules/onboarding-module-adapter'));
      moduleRegistry.registerModule(require('./modules/leave-attendance-module-adapter'));
      moduleRegistry.registerModule(require('./modules/exit-module-adapter'));
      moduleRegistry.registerModule(require('./modules/payroll-module-adapter'));
      moduleRegistry.registerModule(require('./modules/statutory-module-adapter'));
      moduleRegistry.registerModule(require('./modules/policy-module-adapter'));
      logger.info('[UnifiedAutomationEngine] Successfully registered 6 HR module adapters into central engine.');
    } catch (regErr) {
      logger.error('[UnifiedAutomationEngine] Failed to register some module adapters:', regErr);
    }
    
    // Initialize the centralized automation engine
    automationEngine.start();
    
    // Onboarding Document submission Reminder scheduler (Twice daily: every 12 hours)
    const { runReminderJob } = require("./utils/reminder-scheduler");
    setInterval(() => {
      runReminderJob().catch(err => console.error("Error in scheduled reminder job:", err));
    }, 12 * 60 * 60 * 1000);
  });
}

// Handle Uncaught Exceptions and Unhandled Rejections globally to guarantee ZERO-CRASH
process.on('uncaughtException', (err) => {
    logger.error(`UNCAUGHT EXCEPTION: ${err ? (err.name || 'Error') : 'Unknown'} - ${err ? (err.message || err) : 'No message'}`, { stack: err ? err.stack : undefined });
    process.exit(1);
});

process.on('unhandledRejection', (err) => {
    logger.error(`UNHANDLED REJECTION: ${err.name} - ${err.message}`, { stack: err.stack });
});

if (require.main === module) {
    startServer().catch((err) => {
        logger.error(`Startup failed: ${err.message}`);
        process.exit(1);
    });
}

module.exports = { app, startServer, registerDynamicRoutes, dynamicRoutesLoaded };


