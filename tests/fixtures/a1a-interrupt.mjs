import { createGate } from '../../src/github/event-gate.mjs';
import { acceptOnce, authority, config } from './a1a-control.mjs';

const [dbPath, receipt, stopAt, clockAtClaim] = process.argv.slice(2);
Date.now = () => Number(clockAtClaim);
const { github } = authority();
if (stopAt === 'before-send') github.getApproval = () => process.exit(73);

const gate = createGate({
  dbPath, config, github,
  emit(event) {
    acceptOnce(receipt, event.id);
    process.exit(73); // Downstream committed. The gate has not received the acknowledgment.
  },
});
await gate.flush();
throw new Error('Expected the child to exit at the selected crash point');
