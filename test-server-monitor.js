const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMonitor, resourceChecks, probe } = require('./server-monitor');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tomilo-monitor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-11-18T22:00:00Z');
  let status = 200;
  const calls = [];
  const config = { monitorChatId: '123', monitorUsername: 'tomilodev',
    monitorStatePath: path.join(dir, 'state.json'), monitorMetricsPath: path.join(dir, 'metrics.json'),
    monitorTargets: [{ key: 'lib', label: 'Lib', url: 'https://example.com/' }] };
  const deleted = [];
  const refreshMetrics = () => fs.writeFileSync(config.monitorMetricsPath, JSON.stringify({
    sampledAt: new Date(time), uptime: 86400, cpu: { usage: 20 },
    memory: { percentage: 30 }, disk: { percentage: 40, available: 10 * 1024 ** 3 },
    swap: { percentage: 0 },
  }));
  refreshMetrics();
  const deps = { config, bot: { deleteMessage: async (id, message) => deleted.push([id, message]) }, now: () => time,
    fetcher: async () => ({ ok: status === 200, status }), send: async (id, text) => ({ message_id: calls.push({ id, text }) }) };
  return { config, calls, deleted, deps, monitor: createMonitor(deps),
    status: n => { status = n; }, advance: n => { time += n; refreshMetrics(); } };
}

test('summary is hourly and schedule survives restart', async t => {
  const f = fixture(t);
  await f.monitor.tick();
  assert.equal(f.calls.filter(c => c.text.startsWith('📊')).length, 1);
  f.advance(3599000); await createMonitor(f.deps).tick();
  assert.equal(f.calls.filter(c => c.text.startsWith('📊')).length, 1);
  f.advance(1000); await f.monitor.tick();
  assert.equal(f.calls.filter(c => c.text.startsWith('📊')).length, 2);
});

test('confirmed outage and recovery are deduplicated independently of summary', async t => {
  const f = fixture(t);
  await f.monitor.tick(); f.calls.length = 0;
  f.status(503); await f.monitor.tick();
  assert.equal(f.calls.filter(c => c.text.startsWith('🚨 Lib')).length, 0);
  await f.monitor.tick(); await f.monitor.tick();
  assert.equal(f.calls.filter(c => c.text.startsWith('🚨 Lib')).length, 1);
  f.status(200); await f.monitor.tick(); await f.monitor.tick(); await f.monitor.tick();
  assert.equal(f.calls.filter(c => c.text.startsWith('✅ Восстановление — Lib')).length, 1);
  assert.match(f.calls.at(-1).text, /^📊/);
  assert.equal(f.deleted.length, 2);
});

test('failed Telegram send is retried and never marked as delivered', async t => {
  const f = fixture(t);
  let fail = true;
  f.deps.send = async (id, text) => { if (fail) throw Error('Telegram unavailable'); f.calls.push({ id, text }); };
  const monitor = createMonitor(f.deps);
  await assert.rejects(monitor.tick(), /Telegram/);
  fail = false; await monitor.tick();
  assert.equal(f.calls.filter(c => c.text.startsWith('📊')).length, 1);
});

test('private status command only responds to configured numeric recipient', async t => {
  const f = fixture(t);
  await f.monitor.onMessage({ chat: { type: 'private', id: 999 }, from: { id: 999, username: 'tomilodev' }, text: '/server' });
  assert.equal(f.calls.length, 0);
  await f.monitor.onMessage({ chat: { type: 'private', id: 123 }, from: { id: 123 }, text: '/server' });
  assert.ok(f.calls.length > 0);
  assert.ok(f.calls.every(c => c.id === '123'));
});

test('raw request exceptions are never forwarded and pipeline errors are grouped', async t => {
  const f = fixture(t);
  const result = await probe('https://example.com', async () => { throw Error('secret-token'); });
  assert.equal(result.ok, false); assert.doesNotMatch(result.detail, /secret/);
  await f.monitor.reportError('Рассылка новых глав'); await f.monitor.reportError('Рассылка новых глав');
  assert.equal(f.calls.length, 1);
  f.advance(900000); await f.monitor.reportError('Рассылка новых глав');
  assert.equal(f.calls.length, 2);
});

test('stale host data is distinct from measured pressure; container memory is never used', () => {
  const now = Date.now();
  assert.equal(resourceChecks({ sampledAt: new Date(now - 100000).toISOString() }, now)[0].ok, false);
  const checks = resourceChecks({ sampledAt: new Date(now).toISOString(), cpu: { usage: 95 },
    memory: { percentage: 91 }, disk: { percentage: 80, available: 10 * 1024 ** 3 }, swap: { percentage: 0 } }, now);
  assert.equal(checks.find(c => c.key === 'cpu').ok, false);
  assert.equal(checks.find(c => c.key === 'ram').ok, false);
  assert.equal(checks.find(c => c.key === 'disk').ok, false);
  assert.equal(checks.find(c => c.key === 'swap').ok, true);
});

test('summary includes active users and zero bots', async t => {
  const f = fixture(t);
  f.config.securityMetricsPath = path.join(path.dirname(f.config.monitorStatePath), 'ssh.json');
  fs.writeFileSync(f.config.securityMetricsPath, JSON.stringify({
    at: f.deps.now() / 1000, online: { users: 12, bots: 0, windowMinutes: 30 },
  }));
  await f.monitor.tick();
  assert.match(f.calls.at(-1).text, /Аккаунты: — \/ 12[\s\S]*ботов отдельно: 0/);
});

test('private summary distinguishes SSH failures, active bans and stale data', async t => {
  const f = fixture(t);
  f.config.securityMetricsPath = path.join(path.dirname(f.config.monitorStatePath), 'ssh.json');
  fs.writeFileSync(f.config.securityMetricsPath, JSON.stringify({
    at: f.deps.now() / 1000, passwords: { count: 2, sources: [['192.0.2.1', 2]] },
    bans: { count: 0, ips: [] },
  }));
  await f.monitor.tick();
  assert.match(f.calls.at(-1).text, /паролю за час: 2/);
  assert.match(f.calls.at(-1).text, /192\.0\.2\.1 \(×2\)/);
  assert.match(f.calls.at(-1).text, /Заблокировано IP \(sshd\): 0/);
  f.advance(3600000);
  await f.monitor.tick();
  assert.match(f.calls.at(-1).text, /SSH и Fail2ban: нет свежих данных/);
});

test('edits the existing private summary on every tick, including after a restart', async t => {
  const f = fixture(t);
  const edits = [];
  f.deps.bot.editMessageText = async (text, options) => edits.push({text, options});
  await f.monitor.tick();
  f.advance(60000);
  await createMonitor(f.deps).tick();
  assert.equal(f.calls.length, 1);
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0].options, {chat_id: '123', message_id: 1});
  assert.match(edits[0].text, /01:01:00/);
  assert.match(edits[0].text, /Сеть: ↓ —/);
});

test('missing Telegram post is replaced once, transient errors are retried without spam', async t => {
  const f = fixture(t);
  await f.monitor.tick();
  f.deps.bot.editMessageText = async () => { throw Error('timeout'); };
  await assert.rejects(f.monitor.tick(), /timeout/);
  assert.equal(f.calls.length, 1);
  f.deps.bot.editMessageText = async () => { throw Error('message to edit not found'); };
  await f.monitor.tick();
  assert.equal(f.calls.length, 2);
});

test('shows actual zero and rejects stale snapshots and missing values', async t => {
  const f = fixture(t);
  const dir = path.dirname(f.config.monitorStatePath);
  fs.writeFileSync(path.join(dir, 'today-activity.json'), JSON.stringify({
    date: '2026-11-19', sampledAt: new Date(f.deps.now()), users: 0, titles: 12,
  }));
  fs.writeFileSync(path.join(dir, 'ssh.json'), JSON.stringify({
    at: f.deps.now()/1000, origins: { requests: 100, requests5: 10, errors5xx: 2, errors5: 0,
    lookedUp: 3, uniqueIps: 4, countries: [['RU', 3]], countryCount: 1 },
  }));
  await f.monitor.tick();
  assert.match(f.monitor.summary(), /Регистрации без ботов: 0 \/ —/);
  assert.match(f.monitor.summary(), /определено 3\/4/);
  assert.match(f.monitor.summary(), /5xx: 0 \(0.00%\)/);
  f.advance(601000);
  assert.match(f.monitor.summary(), /Сегодня нет свежих данных/);
  assert.doesNotMatch(f.monitor.summary(), /определено 3\/4/);
});

test('adds guest browsers to each matching window and keeps bots separate', async t => {
  const f = fixture(t);
  const security = path.join(path.dirname(f.config.monitorStatePath), 'ssh.json');
  const update = guests => fs.writeFileSync(security, JSON.stringify({
    at: f.deps.now()/1000, online: { users: 20, users5: 7, bots: 3, guests5: 2, guests }
  }));
  update(9);
  await f.monitor.tick();
  assert.match(f.monitor.summary(), /За 5 мин: 9 · за 30 мин: 29/);
  assert.match(f.monitor.summary(), /гости Lib: 2 \/ 9/);
  update(null);
  assert.match(f.monitor.summary(), /за 30 мин: —/);
  update(0);
  assert.match(f.monitor.summary(), /за 30 мин: 20/);
});
