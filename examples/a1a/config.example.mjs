// Synthetic IDs only. Supply the secret when constructing the gate.
export function exampleConfig(secret) {
  return {
    repositoryId: 42,
    repository: 'fixture/devloop',
    secret,
    trustedAuthorIds: [101],
    trustedActorIds: [102],
    maxBodyBytes: 65_536,
  };
}

// This record belongs to the trusted control plane. The approved UTF-8 body is
// "Verify the synthetic Devloop fixture." without a trailing newline.
export const exampleApproval = {
  repositoryId: 42,
  issueNumber: 17,
  revision: 1,
  bodySha256: 'ee6466a9a985213db481116f6c277391358d2f28d04397eed5838aa6076565de',
  baselineSha: '1234567890abcdef1234567890abcdef12345678',
  branch: 'codex/synthetic-17',
  notBefore: '2026-12-11T01:00:00Z',
};
