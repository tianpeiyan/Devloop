import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { openOutbox } from './outbox.mjs';

const utf8 = new TextDecoder('utf-8', { fatal: true });
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

function readConfig(config) {
  const { repositoryId, repository, secret, trustedAuthorIds, trustedActorIds, maxBodyBytes } = config;
  if (!positiveId(repositoryId) || typeof repository !== 'string' ||
      !/^[\w.-]+\/[\w.-]+$/.test(repository) || repository.split('/').some(part => part === '.' || part === '..')) {
    throw new TypeError('Expected a repository ID and owner/repo name');
  }
  if ((typeof secret !== 'string' && !Buffer.isBuffer(secret)) || !secret.length || !positiveId(maxBodyBytes)) {
    throw new TypeError('Expected a webhook secret and a positive byte limit');
  }
  for (const ids of [trustedAuthorIds, trustedActorIds]) {
    if (!Array.isArray(ids) || !Array.from(ids).every(positiveId)) throw new TypeError('Expected trusted numeric GitHub IDs');
  }
  return {
    repositoryId, repository, secret: Buffer.from(secret), maxBodyBytes,
    authors: new Set(trustedAuthorIds), actors: new Set(trustedActorIds),
  };
}

function signedCandidate(message, config) {
  const { headers, rawBody } = message ?? {};
  if (!Buffer.isBuffer(rawBody) || rawBody.length > config.maxBodyBytes) return { status: 'rejected' };
  const signature = headers?.['x-hub-signature-256'];
  if (typeof signature !== 'string' || !/^sha256=[0-9a-fA-F]{64}$/.test(signature)) return { status: 'rejected' };
  const digest = createHmac('sha256', config.secret).update(rawBody).digest();
  if (!timingSafeEqual(digest, Buffer.from(signature.slice(7), 'hex'))) return { status: 'rejected' };

  const delivery = headers['x-github-delivery'];
  const event = headers['x-github-event'];
  if (typeof delivery !== 'string' || !delivery.trim() || typeof event !== 'string' || !event.trim()) {
    return { status: 'rejected' };
  }
  let payload;
  try {
    payload = JSON.parse(utf8.decode(rawBody));
  } catch {
    return { status: 'rejected' };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { status: 'rejected' };
  const { repository, issue } = payload;
  if (event !== 'issues' || payload.action !== 'labeled' || payload.label?.name !== 'ready' ||
      repository?.id !== config.repositoryId || repository.full_name !== config.repository ||
      (Object.hasOwn(repository, 'fork') && repository.fork !== false) ||
      !positiveId(issue?.number) || Object.hasOwn(issue, 'pull_request') || Object.hasOwn(payload, 'pull_request')) {
    return { status: 'ignored' };
  }
  return { issueNumber: issue.number, delivery: sha256(delivery) };
}

// Compare explicit instants, including fractions finer than Date's millisecond resolution.
function timestamp(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!match) return null;
  const [, wallTime, fraction = '', zone] = match;
  const wall = new Date(wallTime + 'Z');
  const second = Date.parse(wallTime + zone);
  if (!Number.isFinite(second) || !Number.isFinite(wall.getTime()) ||
      wall.toISOString().slice(0, 19) !== wallTime) return null;
  return { second, fraction: fraction.replace(/0+$/, '') };
}

function authorize(config, number, task, approval) {
  if (task?.repositoryId !== config.repositoryId || task.repository !== config.repository ||
      task.number !== number || task.state !== 'open' || task.isPullRequest !== false || task.isFork === true ||
      !config.authors.has(task.authorId) || !Array.isArray(task.labels) || !task.labels.includes('ready')) return null;
  if (approval?.repositoryId !== config.repositoryId || approval.issueNumber !== number ||
      !positiveId(approval.revision)) return null;

  const ready = task.readyEvent;
  if (ready?.action !== 'labeled' || !config.actors.has(ready.actorId) ||
      !(positiveId(ready.id) || (typeof ready.id === 'string' && ready.id.trim()))) return null;
  const since = timestamp(approval.notBefore);
  const labeled = timestamp(ready.createdAt);
  if (!since || !labeled || labeled.second < since.second ||
      (labeled.second === since.second && labeled.fraction < since.fraction)) return null;

  const baseline = task.baseline;
  if (baseline?.verified !== true || typeof baseline.sha !== 'string' || typeof approval.baselineSha !== 'string' ||
      typeof baseline.branch !== 'string' || !baseline.branch.trim() || baseline.branch !== approval.branch) return null;
  const commit = baseline.sha.toLowerCase();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) || commit !== approval.baselineSha.toLowerCase()) return null;
  if (typeof task.body !== 'string' || typeof approval.bodySha256 !== 'string') return null;
  const bodyDigest = sha256(task.body);
  if (bodyDigest !== approval.bodySha256.toLowerCase()) return null;

  return {
    id: ['devloop', config.repositoryId, number, approval.revision].join(':'),
    binding: sha256(JSON.stringify([bodyDigest, commit, baseline.branch, since.second, since.fraction])),
  };
}

async function processBatch(items, processItem) {
  const errors = [];
  for (const item of items) {
    try {
      await processItem(item);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Some gate operations need retry');
}

export function createGate({ dbPath, config, github, emit }) {
  const policy = readConfig(config);
  const outbox = openOutbox(dbPath, policy.repositoryId);

  async function currentApproval(number) {
    const [task, approval] = await Promise.all([github.getTask(number), github.getApproval(number)]);
    return authorize(policy, number, task, approval);
  }

  async function consider(number, delivery = null) {
    if (!positiveId(number)) return 'ignored';
    if (delivery !== null && outbox.hasDelivery(delivery)) return 'duplicate';
    const approval = await currentApproval(number);
    return approval ? outbox.enqueue(number, approval, delivery) : 'ignored';
  }

  async function receive(message) {
    const candidate = signedCandidate(message, policy);
    if (candidate.status) return candidate;
    return { status: await consider(candidate.issueNumber, candidate.delivery) };
  }

  async function reconcile() {
    const numbers = await github.listReady();
    if (!Array.isArray(numbers)) throw new TypeError('listReady must return an array of issue numbers');
    await processBatch(new Set(numbers), number => consider(number));
  }

  async function dispatch({ id, binding, issueNumber }) {
    const token = outbox.claim(id);
    if (!token) return;
    try {
      const approval = await currentApproval(issueNumber);
      if (!approval || approval.id !== id || approval.binding !== binding) {
        outbox.finish(id, token, 'held');
        return;
      }
      // A slow read may have outlived its lease. Only the current owner starts a send.
      if (!outbox.renew(id, token)) return;
      await emit({
        id, type: 'development.ready',
        subject: policy.repository + '#' + issueNumber,
        link: 'https://github.com/' + policy.repository + '/issues/' + issueNumber,
      });
      outbox.finish(id, token, 'sent');
    } catch (error) {
      outbox.finish(id, token, 'pending');
      throw error;
    }
  }

  const inFlight = new Set();
  let closing;
  function run(operation) {
    if (closing) return Promise.reject(new Error('Event gate is closing'));
    const result = Promise.resolve().then(operation);
    inFlight.add(result);
    return result.finally(() => inFlight.delete(result));
  }
  return {
    receive: message => run(() => receive(message)),
    reconcile: () => run(reconcile),
    flush: () => run(() => processBatch(outbox.pending(), dispatch)),
    close() {
      closing ??= Promise.allSettled(inFlight).then(() => outbox.close());
      return closing;
    },
  };
}
