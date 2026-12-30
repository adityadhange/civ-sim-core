import { afterEach } from 'vitest';

// Yield to the macrotask queue between tests so the worker can process
// pending RPC messages from the main process during long CPU-bound runs.
afterEach(async () => {
  await new Promise<void>((resolve) => setImmediate(resolve));
});
