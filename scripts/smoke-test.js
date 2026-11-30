// Non-destructive startup check against the dedicated migration/seed test database.
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const target = process.env.TEST_DATABASE_URL;
if (!target || !new URL(target).pathname.endsWith('_test')) throw new Error('A seeded *_test database is required');
const server = spawn(process.execPath, ['src/server.js'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DATABASE_URL: target, NODE_ENV: 'test', PORT: '5000', HOST: '127.0.0.1', JWT_SECRET: 'smoke-only-secret-0123456789abcdef012345', SMTP_HOST: 'localhost', SMTP_FROM: 'test@example.com', PASSWORD_RESET_URL: 'http://localhost/reset', LOG_LEVEL: 'silent' } });
server.stdout.resume(); server.stderr.resume();
let exited = false; server.on('exit', () => { exited = true; });
const base = 'http://127.0.0.1:5000/api/v1';
(async () => {
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      if (exited) throw new Error('Server exited before readiness');
      try { ready = (await fetch(base + '/ready')).ok; } catch { /* starting */ }
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'Server must be ready');
    assert.equal((await (await fetch(base + '/health')).json()).data.status, 'ok');
    for (const role of ['USER', 'ORGANIZER']) {
      const response = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${role.toLowerCase()}@eventhub.local`, password: 'EventHubDev!2026', role }) });
      assert.equal(response.status, 200); assert.equal((await response.json()).data.user.role, role);
    }
    const events = (await (await fetch(base + '/events')).json()).data;
    assert.equal(events.length, 3); assert.ok(events.every(e => new Date(e.startsAt) > new Date() && e.city === 'Karachi' && e.ticketTypes.length === 2));
    console.log('Startup smoke passed on port 5000: health, readiness, both seeded logins, 3 future Karachi events');
  } finally {
    if (!exited) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
  }
})().catch(() => { console.error('Startup smoke failed'); process.exitCode = 1; });
