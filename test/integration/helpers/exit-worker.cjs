// Test fixture: a worker that answers each request at once, until one whose
// source holds EXIT or THROW arrives. On EXIT it exits; on THROW it ends by
// an error nobody catches. Either way the requests behind that one get no
// answer from it. Used by client.test.ts to put ordinary requests in the
// queue behind one the worker ends on.
const { parentPort } = require('node:worker_threads');

parentPort.on('message', (request) => {
  if (request.source.includes('EXIT')) {
    process.exit(1);
  }
  if (request.source.includes('THROW')) {
    throw new Error('worker broke');
  }
  parentPort.postMessage({ id: request.id, svg: `<svg>${request.source}</svg>` });
});
setInterval(() => {}, 60_000);
