// Test fixture: a worker that holds each request until it is told to finish
// it. A request whose source holds NEXT is answered at once, after the
// oldest request held. Used by client.test.ts to keep one render waiting
// behind another for as long as the test moves the clock.
const { parentPort } = require('node:worker_threads');

const held = [];
const answer = (request) => {
  parentPort.postMessage({ id: request.id, svg: `<svg>${request.source}</svg>` });
};
parentPort.on('message', (request) => {
  if (!request.source.includes('NEXT')) {
    held.push(request);
    return;
  }
  const oldest = held.shift();
  if (oldest !== undefined) {
    answer(oldest);
  }
  answer(request);
});
setInterval(() => {}, 60_000);
