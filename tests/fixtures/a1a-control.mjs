import { readFileSync, writeFileSync } from 'node:fs';
import { exampleApproval, exampleConfig } from '../../examples/a1a/config.example.mjs';

export const config = exampleConfig('synthetic-fixture-only');

export function authority() {
  const approval = { ...exampleApproval };
  const task = {
    repositoryId: config.repositoryId, repository: config.repository, number: approval.issueNumber,
    body: 'Verify the synthetic Devloop fixture.', state: 'open', isPullRequest: false,
    authorId: 101, labels: ['ready'],
    readyEvent: { id: 24, actorId: 102, action: 'labeled', createdAt: '2026-12-11T01:00:01Z' },
    baseline: { verified: true, sha: approval.baselineSha, branch: approval.branch },
  };
  const github = {
    getTask: number => number === task.number ? structuredClone(task) : null,
    getApproval: number => number === approval.issueNumber ? structuredClone(approval) : null,
    listReady: () => [task.number],
  };
  return { task, approval, github };
}

// The synthetic receiver keeps one durable receipt for the single task used in crash tests.
export function acceptOnce(receipt, id) {
  try {
    writeFileSync(receipt, id, { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST' || readFileSync(receipt, 'utf8') !== id) throw error;
    return false;
  }
}
