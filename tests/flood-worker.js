'use strict';
// Request-flood generator, run as a separate process by flood.test.js so its own load does not distort the latency
// the test measures. Only ever talks to 127.0.0.1.
//   node flood-worker.js '{"port":3000,"total":20000,"concurrency":200,"mode":"mixed"}'
// modes: mixed (pages, scripts, pictures, API, some QR), qr-distinct (a different long QR text every time), qr-same (one text, over and over)
const http = require('http');

const { port, total, concurrency, mode } = JSON.parse(process.argv[2]);
const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });

const MIXED = ['/', '/play', '/host', '/js/common.js', '/js/play.js', '/js/host.js', '/css/style.css', '/css/themes.css',
  '/img/price/1.jpg', '/img/quiz/davinci-1.jpg', '/api/info', '/api/host', '/does-not-exist', '/api/qr?text=' + encodeURIComponent('http://10.0.0.5:3000/play?pin=123456')];
const longText = i => 'https://example.com/' + 'a'.repeat(250) + String(i).padStart(8, '0');          // ~280 characters, different each time

function pathFor(i) {
  if (mode === 'qr-distinct') return '/api/qr?text=' + encodeURIComponent(longText(i));
  if (mode === 'qr-same') return '/api/qr?text=' + encodeURIComponent('http://10.0.0.5:3000/play?pin=123456');
  return MIXED[i % MIXED.length];
}

const stats = { sent: 0, finished: 0, errors: 0, status: {} };
const startedAt = Date.now();

function launch() {
  if (stats.sent >= total) return;
  const index = stats.sent++;
  const request = http.request({ host: '127.0.0.1', port, path: pathFor(index), agent, headers: { 'Accept-Encoding': 'gzip' } }, response => {
    stats.status[response.statusCode] = (stats.status[response.statusCode] || 0) + 1;
    response.resume();
    response.on('end', finish);
  });
  request.on('error', () => { stats.errors++; finish(); });
  request.setTimeout(20000, () => request.destroy(new Error('timeout')));
  request.end();
}

function finish() {
  stats.finished++;
  if (stats.finished >= total) {
    process.send({ done: true, ...stats, ms: Date.now() - startedAt });
    agent.destroy();
    process.exit(0);
  } else launch();
}

for (let i = 0; i < Math.min(concurrency, total); i++) launch();
