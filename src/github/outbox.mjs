import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// A dead sender leaves its claim available to another flush after this interval.
const leaseMs = 60_000;

export function openOutbox(dbPath, repositoryId) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS deliveries (
        repository_id INTEGER NOT NULL,
        delivery TEXT NOT NULL,
        PRIMARY KEY (repository_id, delivery)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY,
        repository_id INTEGER NOT NULL,
        issue_number INTEGER NOT NULL,
        binding TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending', 'held', 'sent')),
        lease_token TEXT,
        lease_until INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(repository_id, state, lease_until);
    `);
    return prepareOutbox(db, repositoryId);
  } catch (error) {
    db.close();
    throw error;
  }
}

function prepareOutbox(db, repositoryId) {
  const seen = db.prepare('SELECT 1 FROM deliveries WHERE repository_id = ? AND delivery = ?');
  const remember = db.prepare('INSERT INTO deliveries (repository_id, delivery) VALUES (?, ?)');
  const existing = db.prepare('SELECT binding, state FROM outbox WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO outbox (id, repository_id, issue_number, binding, state)
    VALUES (?, ?, ?, ?, 'pending')
  `);
  const reactivate = db.prepare("UPDATE outbox SET state = 'pending' WHERE id = ? AND state = 'held'");
  const pending = db.prepare(`
    SELECT id, issue_number AS issueNumber, binding FROM outbox
    WHERE repository_id = ? AND state = 'pending' AND lease_until <= ? ORDER BY rowid
  `);
  const claim = db.prepare(`
    UPDATE outbox SET lease_token = ?, lease_until = ?
    WHERE id = ? AND state = 'pending' AND lease_until <= ?
  `);
  const renew = db.prepare('UPDATE outbox SET lease_until = ? WHERE id = ? AND lease_token = ?');
  const finish = db.prepare(`
    UPDATE outbox SET state = ?, lease_token = NULL, lease_until = 0
    WHERE id = ? AND lease_token = ?
  `);

  function hasDelivery(delivery) {
    return Boolean(seen.get(repositoryId, delivery));
  }

  function record(issueNumber, { id, binding }, delivery) {
    if (delivery !== null && hasDelivery(delivery)) return 'duplicate';
    const row = existing.get(id);
    // Reusing a revision with a different approved body, branch, baseline or time is invalid.
    if (row && row.binding !== binding) return 'ignored';
    if (!row) insert.run(id, repositoryId, issueNumber, binding);
    else if (row.state === 'held') reactivate.run(id);
    if (delivery !== null) remember.run(repositoryId, delivery);
    return !row || row.state === 'held' ? 'queued' : 'duplicate';
  }

  return {
    hasDelivery,
    enqueue(issueNumber, approval, delivery) {
      // No adapter calls inside this transaction. A receipt can never commit ahead of the task.
      db.exec('BEGIN IMMEDIATE');
      try {
        const status = record(issueNumber, approval, delivery);
        db.exec('COMMIT');
        return status;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    pending: () => pending.all(repositoryId, Date.now()),
    claim(id) {
      const token = randomUUID();
      const now = Date.now();
      return claim.run(token, now + leaseMs, id, now).changes === 1 ? token : null;
    },
    renew: (id, token) => renew.run(Date.now() + leaseMs, id, token).changes === 1,
    finish: (id, token, state) => finish.run(state, id, token),
    close: () => db.close(),
  };
}
