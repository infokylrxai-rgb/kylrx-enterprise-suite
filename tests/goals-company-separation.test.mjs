/**
 * Goals (/api/employee-goals, /api/manager-goals): each company sees and changes only its own
 * goals, and the person written into a goal and its history is the signed-in user, not a name
 * sent in the request. Before routes/goal-scope.js, GET / returned every company's goals and
 * any goal could be edited or archived by id.
 */
import './helpers/isolate-firebase.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

const A = 'org_goals_a';
const B = 'org_goals_b';

let server;
let baseUrl;

const token = (claims) => jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '10m' });
const as = (orgId, id, role = 'employee', name = id) =>
    ({ Authorization: `Bearer ${token({ id, role, name, email: `${id}@example.test`, ...(orgId ? { orgId } : {}) })}` });
const call = async (method, path, headers, body) => {
    const res = await fetch(`${baseUrl}/api${path}`, {
        method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
};

before(async () => {
    const { default: serverModule } = await import('../server.js');
    await serverModule.dynamicRoutesLoaded;
    server = http.createServer(serverModule.app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    server?.closeAllConnections?.();
    if (server) await new Promise((resolve) => server.close(resolve));
});

describe('employee goals', () => {
    let goalId;
    const asha = as(A, 'asha', 'employee', 'Asha Iyer');
    const outsider = as(B, 'ravi', 'Super Admin', 'Ravi from B');

    it("a new goal belongs to the signed-in person's company and person, whatever the request claims", async () => {
        const { status, body } = await call('POST', '/employee-goals', asha, {
            title: 'Cut ticket backlog to 20', actor: { id: 'boss', name: 'Pretend CEO' }, owner: { id: 'someone-else' },
            measurement: { method: 'milestone', milestones: [{ title: 'Triage' }, { title: 'Automate' }] }
        });
        assert.equal(status, 201, JSON.stringify(body));
        goalId = body.data.id;
        assert.equal(body.data.orgId, A);
        assert.equal(body.data.owner.id, 'asha');
        assert.equal(body.data.history[0].actor.name, 'asha@example.test', 'the signed-in account, not the name in the request');
    });

    it("another company does not see it in lists or totals", async () => {
        const mine = await call('GET', '/employee-goals', asha);
        assert.ok(mine.body.data.some(g => g.id === goalId));
        const theirs = await call('GET', '/employee-goals', outsider);
        assert.equal(theirs.body.data.length, 0);
        assert.equal((await call('GET', '/employee-goals/stats/summary', outsider)).body.data.total, 0);
        assert.equal((await call('GET', '/employee-goals/stats/summary', asha)).body.data.total, 1);
    });

    it('another company cannot open, change, check in on or archive it', async () => {
        assert.equal((await call('GET', `/employee-goals/${goalId}`, outsider)).status, 404);
        assert.equal((await call('GET', `/employee-goals/${goalId}/history`, outsider)).status, 404);
        assert.equal((await call('PUT', `/employee-goals/${goalId}`, outsider, { title: 'Hijacked' })).status, 404);
        assert.equal((await call('PATCH', `/employee-goals/${goalId}/progress`, outsider, { progress: 5 })).status, 404);
        assert.equal((await call('PATCH', `/employee-goals/${goalId}/status`, outsider, { status: 'paused' })).status, 404);
        assert.equal((await call('POST', `/employee-goals/${goalId}/notes`, outsider, { note: 'hi' })).status, 404);
        assert.equal((await call('POST', `/employee-goals/${goalId}/milestones/m_1/toggle`, outsider, {})).status, 404);
        assert.equal((await call('DELETE', `/employee-goals/${goalId}`, outsider)).status, 404);
        const goal = (await call('GET', `/employee-goals/${goalId}`, asha)).body.data;
        assert.deepEqual([goal.title, goal.status, goal.progress], ['Cut ticket backlog to 20', 'active', 0]);
    });

    it('progress, milestones and notes are recorded under the signed-in person', async () => {
        assert.equal((await call('POST', `/employee-goals/${goalId}/milestones/m_1/toggle`, asha, {})).status, 200);
        assert.equal((await call('POST', `/employee-goals/${goalId}/notes`, asha, { note: 'Triage done', actor: { name: 'Pretend CEO' } })).status, 201);
        const done = await call('PATCH', `/employee-goals/${goalId}/progress`, asha, { progress: 140 });
        assert.equal(done.body.data.progress, 100, 'progress is capped at 100');
        assert.equal(done.body.data.status, 'completed', 'reaching 100% completes an active goal');
        const history = (await call('GET', `/employee-goals/${goalId}/history`, asha)).body.data;
        assert.ok(history.length >= 4);
        assert.ok(history.every(h => h.actor.name === 'asha@example.test'), 'no entry carries a name sent in the request');
    });

    it('a title is required, and a user with no company is refused', async () => {
        assert.equal((await call('POST', '/employee-goals', asha, { description: 'no title' })).status, 400);
        assert.equal((await call('GET', '/employee-goals', as(null, 'drifter'))).status, 403);
    });
});

describe('manager goals', () => {
    it('are kept inside the company the same way', async () => {
        const mgr = as(A, 'meera', 'manager', 'Meera Nair');
        const outsider = as(B, 'ravi', 'Super Admin');
        const created = await call('POST', '/manager-goals', mgr, { title: 'Hire two support leads', actor: { name: 'Pretend CEO' } });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const id = created.body.data.id;
        assert.equal(created.body.data.orgId, A);
        assert.equal(created.body.data.history[0].actor.name, 'meera@example.test');

        assert.ok((await call('GET', '/manager-goals', mgr)).body.data.some(g => g.id === id));
        assert.equal((await call('GET', '/manager-goals', outsider)).body.data.length, 0);
        assert.equal((await call('GET', `/manager-goals/${id}`, outsider)).status, 404);
        assert.equal((await call('POST', `/manager-goals/${id}/action`, outsider, { action: 'archive' })).status, 404);
        assert.equal((await call('GET', `/manager-goals/${id}`, mgr)).body.data.status, 'active');
    });
});
