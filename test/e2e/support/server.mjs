import { startTestApi } from '../../integration/support/test-api.mjs';

const cleanups = [];
const stop = async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
};
// The channel also closes if the tests are interrupted, so the temporary database is always removed.
process.on('disconnect', () => stop().catch(fail));
process.on('SIGINT', () => undefined);

function fail(error) {
  console.error(error);
  process.exit(1);
}

try {
  const { app, database } = await startTestApi({ after: (cleanup) => cleanups.push(cleanup) }, 'e2e');
  process.send({ baseUrl: await app.getUrl(), database });
} catch (error) {
  await stop();
  fail(error);
}
