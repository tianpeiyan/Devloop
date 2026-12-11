import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from '../src/github/event-gate.mjs';
import { acceptOnce, authority, config } from './fixtures/a1a-control.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'devloop-a1a-extra-'));
  const dbPath = join(dir, 'gate.sqlite');
  const control = authority();
  const emitted = [];
  const gates = [];
  function open(overrides = {}) {
    const gate = createGate({ dbPath, config, github: control.github, emit: event => emitted.push(event), ...overrides });
    gates.push(gate);
    return gate;
  }
  t.after(async () => {
    try {
      await Promise.all(gates.map(gate => gate.close()));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  return { ...control, dir, dbPath, open, emitted };
}

function signed(rawBody, delivery = 'synthetic-delivery') {
  return {
    headers: {
      'x-github-delivery': delivery, 'x-github-event': 'issues',
      'x-hub-signature-256': 'sha256=' + createHmac('sha256', config.secret).update(rawBody).digest('hex'),
    },
    rawBody,
  };
}
function signal(patch = {}) {
  return Buffer.from(JSON.stringify({
    action: 'labeled', repository: { id: config.repositoryId, full_name: config.repository },
    issue: { number: 17 }, label: { name: 'ready' }, ...patch,
  }));
}

test('ingress validates bytes, header types and repository before reading trusted state', async t => {
  const f = await fixture(t);
  assert.throws(() => f.open({ config: { ...config, trustedActorIds: new Array(1) } }), TypeError);
  let reads = 0;
  const github = { ...f.github, getTask: n => { reads++; return f.github.getTask(n); } };
  const raw = signal({ issue: { number: 17, body: '合成信号' } });
  const gate = f.open({ config: { ...config, maxBodyBytes: raw.length }, github });
  const invalidUtf8 = Buffer.concat([Buffer.from('{"a":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  // Ordinary UTF-8 replacement decoding would produce valid JSON for invalidUtf8.
  const invalidHeader = signed(raw);
  invalidHeader.headers['x-github-delivery'] = ['a', 'b'];
  for (const message of [null, invalidHeader, signed(invalidUtf8), signed(Buffer.concat([raw, Buffer.from(' ')]))]) {
    assert.equal((await gate.receive(message)).status, 'rejected');
  }
  for (const repository of [
    { id: config.repositoryId, full_name: config.repository, fork: true },
    { id: config.repositoryId, full_name: 'fixture/other' },
  ]) {
    assert.equal((await gate.receive(signed(signal({ repository })))).status, 'ignored');
  }
  assert.equal(reads, 0);
  assert.equal((await gate.receive(signed(raw))).status, 'queued');
  assert.equal(reads, 1);
});

test('ready history requires an event identity and an unambiguous instant at or after approval', async t => {
  const f = await fixture(t);
  const gate = f.open();
  f.approval.notBefore = '2026-12-11T01:00:01.000002Z';
  for (const createdAt of ['2026-12-11T01:00:01.000001Z', '2027-02-30T00:00:00Z', '2026-12-11T02:00:00']) {
    f.task.readyEvent.createdAt = createdAt;
    assert.equal((await gate.receive(signed(signal()))).status, 'ignored');
  }
  f.task.readyEvent.createdAt = '2026-12-11T09:00:01.000002+08:00';
  delete f.task.readyEvent.id;
  assert.equal((await gate.receive(signed(signal()))).status, 'ignored');
  f.task.readyEvent.id = 25;
  assert.equal((await gate.receive(signed(signal()))).status, 'queued');
});

test('two connections racing on one receipt and concurrent flushes send once while the lease is live', async t => {
  const f = await fixture(t);
  const sending = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const first = f.open({ emit: async event => {
    f.emitted.push(event);
    sending.resolve();
    await finish.promise;
  } });
  const second = f.open();
  const results = await Promise.all([first.receive(signed(signal())), second.receive(signed(signal()))]);
  assert.deepEqual(results.map(r => r.status).sort(), ['duplicate', 'queued']);
  const flushing = first.flush();
  await sending.promise;
  try {
    await second.reconcile();
    await second.flush();
  } finally {
    finish.resolve();
  }
  await flushing;
  await second.flush();
  assert.deepEqual(f.emitted.map(e => e.id), ['devloop:42:17:1']);
});

test('an expired owner that is still checking authorization cannot send after another owner', async t => {
  const f = await fixture(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const checking = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const slow = f.open({ github: { ...f.github, async getTask(number) {
    checking.resolve();
    await finish.promise;
    return f.github.getTask(number);
  } } });
  const fast = f.open();
  await fast.reconcile();
  const flushing = slow.flush();
  await checking.promise;
  try {
    now += 61_000;
    await fast.flush();
  } finally {
    finish.resolve();
  }
  await flushing;
  assert.deepEqual(f.emitted.map(e => e.id), ['devloop:42:17:1']);
});

test('a failed authorization read at dispatch leaves that row retryable and allows other rows through', async t => {
  const f = await fixture(t);
  let unavailable = false;
  const github = {
    listReady: () => [17, 18],
    getTask: number => ({ ...f.task, number }),
    getApproval(number) {
      if (number === 17 && unavailable) throw new Error('temporary fixture outage');
      return { ...f.approval, issueNumber: number };
    },
  };
  const gate = f.open({ github });
  await gate.reconcile();
  unavailable = true;
  await assert.rejects(gate.flush());
  assert.deepEqual(f.emitted.map(e => e.id), ['devloop:42:18:1']);
  await gate.close();
  unavailable = false;
  await f.open({ github }).flush();
  assert.deepEqual(f.emitted.map(e => e.id), ['devloop:42:18:1', 'devloop:42:17:1']);
});

test('reusing an approval revision cannot replace its authorized contents', async t => {
  const changes = {
    body(f) {
      f.task.body += ' amended';
      f.approval.bodySha256 = createHash('sha256').update(f.task.body).digest('hex');
    },
    baseline(f) { f.task.baseline.sha = f.approval.baselineSha = 'b'.repeat(40); },
    branch(f) { f.task.baseline.branch = f.approval.branch = 'codex/other'; },
    notBefore(f) { f.approval.notBefore = '2026-12-11T01:00:00.1Z'; },
  };
  for (const [name, change] of Object.entries(changes)) {
    await t.test(name, async st => {
      const f = await fixture(st);
      const gate = f.open();
      await gate.reconcile();
      change(f);
      await gate.flush();
      assert.equal((await gate.receive(signed(signal()))).status, 'ignored');
      await gate.reconcile();
      await gate.flush();
      assert.deepEqual(f.emitted, []);
      f.approval.revision++;
      await gate.reconcile();
      await gate.flush();
      assert.deepEqual(f.emitted.map(e => e.id), ['devloop:42:17:2']);
    });
  }
});

test('a held, never-sent task needs a fresh admission after its trusted label returns', async t => {
  const f = await fixture(t);
  const gate = f.open();
  await gate.reconcile();
  f.task.labels = [];
  await gate.flush();
  f.task.labels = ['ready'];
  f.task.readyEvent.id++;
  await gate.flush();
  assert.deepEqual(f.emitted, []);
  f.approval.baselineSha = f.approval.baselineSha.toUpperCase();
  f.approval.bodySha256 = f.approval.bodySha256.toUpperCase();
  await gate.reconcile();
  await gate.flush();
  assert.deepEqual(f.emitted.map(e => e.id), ['devloop:42:17:1']);
});

for (const stopAt of ['before-send', 'after-accept']) {
  test('process exit ' + stopAt + ' is recovered using the same ID', async t => {
    const f = await fixture(t);
    const first = f.open();
    await first.reconcile();
    await first.close();
    const receipt = join(f.dir, 'receiver.receipt');
    const clockAtClaim = Date.now();
    const child = fileURLToPath(new URL('./fixtures/a1a-interrupt.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [child, f.dbPath, receipt, stopAt, String(clockAtClaim)], {
      encoding: 'utf8', timeout: 15_000,
    });
    assert.equal(result.status, 73, result.error?.message || result.stderr);
    assert.equal(existsSync(receipt), stopAt === 'after-accept');

    const sends = [];
    const replacement = f.open({ emit(event) {
      sends.push({ id: event.id, firstAcceptance: acceptOnce(receipt, event.id) });
    } });
    let now = clockAtClaim;
    t.mock.method(Date, 'now', () => now);
    await replacement.flush();
    assert.deepEqual(sends, []);
    now += 61_000;
    await replacement.flush();
    await replacement.flush();
    assert.deepEqual(sends, [{ id: 'devloop:42:17:1', firstAcceptance: stopAt === 'before-send' }]);
    assert.equal(await readFile(receipt, 'utf8'), 'devloop:42:17:1');
  });
}

test('the closed on-disk database stores neither body, secret nor raw delivery header', async t => {
  const f = await fixture(t);
  const gate = f.open();
  await gate.receive(signed(signal(), 'synthetic-delivery-marker-to-exclude'));
  await gate.flush();
  await gate.close();
  const bytes = await readFile(f.dbPath);
  for (const value of [f.task.body, config.secret, 'synthetic-delivery-marker-to-exclude']) {
    assert.equal(bytes.includes(Buffer.from(value)), false);
  }
});
