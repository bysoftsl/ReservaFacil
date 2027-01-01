import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

/** Starts the API in a process of its own, as in production. Returns how to stop it. */
export default async function globalSetup() {
  const server = fork(fileURLToPath(new URL('./server.mjs', import.meta.url)));
  const exited = once(server, 'exit');
  const ready = await Promise.race([once(server, 'message').then(([message]) => message), exited.then(() => null)]);
  if (ready === null) throw new Error('The API could not start.');
  process.env.E2E_BASE_URL = ready.baseUrl;
  process.env.E2E_DATABASE = ready.database;
  return async () => {
    server.disconnect();
    const [code] = await exited;
    if (code !== 0) throw new Error(`The API did not stop cleanly (${code}).`);
  };
}
