/**
 * Company separation for the goals APIs (/api/employee-goals, /api/manager-goals).
 *
 * Goals were served to every signed-in user of every company: GET / returned all of them,
 * and any goal could be edited or archived by id. Each goal now carries the orgId of the
 * company that created it, and these guards keep every request inside the caller's company.
 * The company and the acting person come only from the verified token, never the request.
 */
const { requireOrg } = require('../middleware/authMiddleware');

/** The person acting, from the token: who a goal belongs to and who is written in its history */
function actorOf(req) {
    const u = req.user || {};
    return {
        id: u.id || u.uid || null,
        name: u.name || u.displayName || u.email || 'Unknown user',
        role: u.role || '',
        email: u.email || ''
    };
}

/**
 * Router guards: a company is required, the history actor is the signed-in person, and a goal
 * id from another company answers 404 exactly as one that does not exist.
 */
function scopeGoals(router, engine) {
    router.use(requireOrg);
    router.use((req, res, next) => {
        if (req.method !== 'GET' && req.body && typeof req.body === 'object') req.body.actor = actorOf(req);
        next();
    });
    router.param('id', (req, res, next, id) => {
        let goal = null;
        try { goal = engine.getGoal(id); } catch (_) { goal = null; }
        if (!goal || goal.orgId !== req.user.orgId) {
            return res.status(404).json({ success: false, error: `Goal with ID "${id}" not found.` });
        }
        next();
    });
}

module.exports = { scopeGoals, actorOf };
