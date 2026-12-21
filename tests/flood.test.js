'use strict';
// "ยิงเว็บ" — flooding tests. Run with `npm run test:flood` (FLOOD_SCALE=0.3 for a lighter run, 3 for a heavier one).
// Each test starts its own server on 127.0.0.1 and hammers it; nothing here can be pointed at another address (see lib.js).
//
// What is checked is not "nothing gets refused" but: the server stays UP, real requests keep being answered quickly,
// memory and CPU stay bounded, and half-open connections are cut off. Numbers are printed as diagnostics.
//
// Out of scope: a flood big enough to fill the network link. No application can stop that; the reverse proxy / CDN
// in front of the deployed site (Render, Cloudflare) has to.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { fork } = require('child_process');
const net = require('net');
const path = require('path');
const WebSocket = require('ws');
const {
  LOOPBACK, scaled, sleep, startServer, killEverything, httpGet, connect, makeHost, makePlayer,
} = require('./lib');

afterEach(() => killEverything());

// ----- helpers -----
const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const percentile = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];

// Runs the flood generator in its own process; resolves with its statistics.
function runFlood(port, options) {
  return new Promise((resolve, reject) => {
    const worker = fork(path.join(__dirname, 'flood-worker.js'), [JSON.stringify({ port, ...options })]);
    worker.on('message', message => resolve(message));
    worker.on('error', reject);
    worker.on('exit', code => { if (code) reject(new Error('flood worker exited with ' + code)); });
  });
}

// Probes the server with fresh connections every 100 ms until `until` settles; returns the latencies (10 s for a failure).
async function probeUntil(port, until) {
  const latencies = [];
  let finished = false;
  until.then(() => { finished = true; }, () => { finished = true; });
  while (!finished) {
    const reply = await httpGet(port, '/api/info');
    latencies.push(reply.status === 200 ? reply.ms : 10000);
    await sleep(100);
  }
  return latencies;
}

async function sequentialProbes(port, count) {
  const out = [];
  for (let i = 0; i < count; i++) { const r = await httpGet(port, '/api/info'); out.push(r.status === 200 ? r.ms : 10000); }
  return out;
}

const fivexx = status => Object.entries(status).filter(([code]) => code >= 500).reduce((sum, [, n]) => sum + n, 0);

// ----- HTTP flood -----
test('flood: 20,000 mixed HTTP requests at concurrency 200 — no crash, real requests still answered fast', { timeout: 240000 }, async t => {
  const s = await startServer();
  const baseline = median(await sequentialProbes(s.port, 20));
  const rssBefore = s.rssMb();
  const total = scaled(20000);
  const flood = runFlood(s.port, { total, concurrency: 200, mode: 'mixed' });
  const probes = await probeUntil(s.port, flood);
  const stats = await flood;
  await sleep(300);
  const after = median(await sequentialProbes(s.port, 20));
  const growth = s.rssMb() - rssBefore;
  t.diagnostic(`${total} requests in ${stats.ms} ms (${Math.round(total / stats.ms * 1000)} req/s), statuses ${JSON.stringify(stats.status)}, errors ${stats.errors}`);
  t.diagnostic(`probe latency during flood: median ${median(probes)} ms, p95 ${percentile(probes, 0.95)} ms (idle baseline ${baseline} ms, after ${after} ms); server memory +${growth.toFixed(0)} MB`);
  assert.ok(s.alive(), 'server died during the flood:\n' + s.log());
  assert.equal(fivexx(stats.status), 0, 'server answered 5xx: ' + JSON.stringify(stats.status));
  assert.ok(stats.errors <= total * 0.01, `${stats.errors} requests failed`);
  assert.ok(percentile(probes, 0.95) < 1500, `real requests were starved: p95 = ${percentile(probes, 0.95)} ms`);
  assert.ok(after < Math.max(100, baseline * 5), `server did not recover: ${after} ms after the flood (baseline ${baseline} ms)`);
  assert.ok(growth < 200, `memory grew by ${growth.toFixed(0)} MB`);
});

test('flood: the same QR text requested 3,000 times is cheap (served from memory)', { timeout: 120000 }, async t => {
  const s = await startServer();
  const total = scaled(3000);
  const cpu0 = s.cpuSeconds();
  const stats = await runFlood(s.port, { total, concurrency: 50, mode: 'qr-same' });
  const cpu = s.cpuSeconds() - cpu0;
  t.diagnostic(`${total} identical QR requests: ${cpu.toFixed(2)} s of server CPU (${(cpu / total * 1000).toFixed(2)} ms each), statuses ${JSON.stringify(stats.status)}`);
  assert.equal(stats.status[200], total, 'identical QR requests should all be served: ' + JSON.stringify(stats.status));
  assert.ok(cpu < total * 0.0005, `server spent ${cpu.toFixed(2)} s of CPU; building the QR again every time costs about ${(total * 0.0007).toFixed(1)} s`);
});

test('flood: 3,000 DIFFERENT long QR texts cannot make the server burn CPU, and a real QR works again afterwards', { timeout: 120000 }, async t => {
  const s = await startServer();
  const total = scaled(3000);
  const cpu0 = s.cpuSeconds();
  const flood = runFlood(s.port, { total, concurrency: 50, mode: 'qr-distinct' });
  const probes = await probeUntil(s.port, flood);
  const stats = await flood;
  const cpu = s.cpuSeconds() - cpu0;
  await sleep(1500);
  const genuine = await httpGet(s.port, '/api/qr?text=' + encodeURIComponent('http://192.168.1.20:3000/play?pin=654321'));
  t.diagnostic(`${total} distinct ~280-char QR requests: ${cpu.toFixed(2)} s of server CPU, statuses ${JSON.stringify(stats.status)}, probe p95 ${percentile(probes, 0.95)} ms`);
  assert.ok(s.alive(), 'server died:\n' + s.log());
  assert.ok(cpu < total * 0.0005, `server spent ${cpu.toFixed(2)} s of CPU on ${total} QR requests (about ${(cpu / total * 1000).toFixed(2)} ms each; an unprotected endpoint costs ~3 ms each)`);
  assert.ok(percentile(probes, 0.95) < 1500, `real requests were starved: p95 = ${percentile(probes, 0.95)} ms`);
  assert.equal(genuine.status, 200, 'a genuine QR request must work again once the flood stops, got ' + genuine.status);
});

// ----- Slowloris and oversize requests -----
test('flood: slowloris — half-open connections are cut off and never starve real requests', { timeout: 120000 }, async t => {
  // Short timeouts so the test is quick; the mechanism is the same as with the production values.
  const s = await startServer({}, { HTTP_HEADERS_TIMEOUT_MS: 2000, HTTP_REQUEST_TIMEOUT_MS: 4000, HTTP_CONNECTION_CHECK_MS: 500 });
  const count = scaled(1500, { sockets: true });
  const sockets = [];
  let closed = 0;
  await Promise.all(Array.from({ length: count }, () => new Promise(resolve => {
    const socket = net.connect(s.port, LOOPBACK, () => { socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nX-Slow: '); resolve(); });
    socket.on('error', () => {});
    socket.on('close', () => { closed++; });
    socket.on('data', () => {});
    sockets.push(socket);
  })));
  const trickle = setInterval(() => { for (const socket of sockets) if (!socket.destroyed) socket.write('a'); }, 700);   // dribble one byte so the connection looks alive
  const probes = [];
  for (let i = 0; i < 10; i++) { const r = await httpGet(s.port, '/api/info'); probes.push(r.status === 200 ? r.ms : 10000); await sleep(150); }
  const deadline = Date.now() + 12000;
  while (closed < count * 0.95 && Date.now() < deadline) await sleep(200);
  clearInterval(trickle);
  sockets.forEach(socket => socket.destroy());
  t.diagnostic(`${count} half-open connections; ${closed} closed by the server; worst real-request latency while under attack ${Math.max(...probes)} ms`);
  assert.ok(s.alive(), 'server died:\n' + s.log());
  assert.ok(Math.max(...probes) < 1000, `real requests were delayed ${Math.max(...probes)} ms by the half-open connections`);
  assert.ok(closed >= count * 0.95, `only ${closed}/${count} half-open connections were cut off within 12 s`);
});

// Sends raw bytes and reports the HTTP status the server answered with (null = it just closed the connection).
function rawExchange(port, write, waitMs = 4000) {
  return new Promise(resolve => {
    const socket = net.connect(port, LOOPBACK);
    let received = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; socket.destroy(); }, waitMs);
    socket.on('data', chunk => { if (received.length < 2000) received += chunk.toString('latin1'); });
    socket.on('error', () => {});
    socket.on('close', () => { clearTimeout(timer); resolve({ status: Number((/^HTTP\/1\.[01] (\d{3})/.exec(received) || [])[1]) || null, timedOut }); });
    socket.on('connect', () => write(socket));
  });
}

test('flood: oversized URLs, headers and bodies are refused cheaply and the server stays up', { timeout: 120000 }, async t => {
  const s = await startServer();
  const rssBefore = s.rssMb();
  const attacks = {
    'URL of 64 KB': socket => socket.write(`GET /${'a'.repeat(64 * 1024)} HTTP/1.1\r\nHost: x\r\n\r\n`),
    'one 100 KB header': socket => socket.write(`GET / HTTP/1.1\r\nHost: x\r\nX-Big: ${'b'.repeat(100 * 1024)}\r\n\r\n`),
    '10,000 headers': socket => socket.write('GET / HTTP/1.1\r\nHost: x\r\n' + Array.from({ length: 10000 }, (_, i) => `X-${i}: 1\r\n`).join('') + '\r\n'),
    'POST claiming 1 GB, 30 MB sent': socket => {
      socket.write('POST /api/info HTTP/1.1\r\nHost: x\r\nContent-Length: 1073741824\r\n\r\n');
      const chunk = Buffer.alloc(65536, 65);
      let sent = 0;
      const pump = () => {
        while (!socket.destroyed && sent < 30 * 1024 * 1024) {
          sent += chunk.length;
          if (!socket.write(chunk)) return socket.once('drain', pump);
        }
      };
      pump();
    },
  };
  const failures = [];
  for (const [label, write] of Object.entries(attacks)) {
    const result = await rawExchange(s.port, write);
    t.diagnostic(`${label}: ${result.status === null ? 'connection closed' : 'HTTP ' + result.status}${result.timedOut ? ' (server never answered!)' : ''}`);
    const refused = result.status === null || (result.status >= 400 && result.status < 500);
    if (!refused || result.timedOut) failures.push(`${label} -> ${result.status}${result.timedOut ? ' timed out' : ''}`);
  }
  const alive = await httpGet(s.port, '/api/info');
  const growth = s.rssMb() - rssBefore;
  t.diagnostic(`server memory +${growth.toFixed(0)} MB`);
  assert.deepEqual(failures, [], 'not refused cleanly: ' + failures.join('; '));
  assert.equal(alive.status, 200, 'server stopped answering after the oversize requests');
  assert.ok(growth < 100, `memory grew by ${growth.toFixed(0)} MB`);
});

// ----- WebSocket flood -----
async function openIdleSockets(port, count) {
  const opened = [];
  for (let done = 0; done < count; done += 100) {
    const batch = await Promise.all(Array.from({ length: Math.min(100, count - done) }, () => new Promise(resolve => {
      const socket = new WebSocket(`ws://${LOOPBACK}:${port}`);
      socket.on('error', () => resolve(null));
      socket.on('open', () => resolve(socket));
    })));
    opened.push(...batch.filter(Boolean));
  }
  return opened;
}

test('flood: thousands of idle WebSocket connections from one IP do not stop a real game', { timeout: 180000 }, async t => {
  const s = await startServer();
  const wanted = scaled(2000, { sockets: true });
  const rssBefore = s.rssMb();
  const idle = await openIdleSockets(s.port, wanted);
  await sleep(500);
  const perSocketKb = (s.rssMb() - rssBefore) * 1024 / Math.max(1, idle.length);
  t.diagnostic(`${idle.length}/${wanted} idle connections open; about ${perSocketKb.toFixed(0)} KB of server memory each`);

  const host = await makeHost(s.port);
  const players = [];
  for (let i = 0; i < 20; i++) players.push(await makePlayer(s.port, host.pin, 'real' + i));
  host.send({ t: 'next' });
  await players[0].waitFor(m => m.t === 'question', 6000);
  await sleep(4300);
  players.forEach(p => p.send({ t: 'answer', choice: 0 }));
  await host.waitFor(m => m.t === 'answerCount' && m.n === players.length, 6000);
  host.send({ t: 'next' });                             // the host's Skip
  const reveal = await host.waitFor(m => m.t === 'reveal', 6000);
  const gotResults = players.filter(p => p.msgs.some(m => m.t === 'result')).length;
  idle.forEach(socket => socket.terminate());
  assert.ok(s.alive(), 'server died:\n' + s.log());
  assert.ok(idle.length >= wanted * 0.95, `only ${idle.length}/${wanted} connections were accepted`);
  assert.ok(reveal && gotResults === 20, `a real game broke under the connection flood: reveal=${!!reveal}, ${gotResults}/20 players got a result`);
  assert.ok(perSocketKb < 300, `each idle connection costs ${perSocketKb.toFixed(0)} KB`);
});

// ----- Fairness under attack -----
test('flood: 300 players finish a round normally while attackers hammer the server', { timeout: 240000 }, async t => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const players = [];
  for (let i = 0; i < 300; i += 25)
    players.push(...await Promise.all(Array.from({ length: 25 }, (_, j) => makePlayer(s.port, host.pin, `player-${i + j}`))));
  assert.equal(players.filter(p => p.joined && p.joined.t === 'joined').length, 300, 'all 300 players should have joined before the attack');

  let attacking = true;
  const guessPins = async () => {                      // wrong-PIN guessing, reconnecting each time the server drops it
    while (attacking) {
      const bot = await connect(s.port).catch(() => null);
      if (!bot) { await sleep(20); continue; }
      for (let i = 0; i < 300 && !bot.closed && attacking; i++) { bot.send({ t: 'join', pin: String(100000 + Math.floor(Math.random() * 900000)), name: 'x' }); if (i % 20 === 0) await sleep(1); }
      bot.close();
    }
  };
  const floodMessages = async () => {                  // a connection that just spams
    while (attacking) {
      const bot = await connect(s.port).catch(() => null);
      if (!bot) { await sleep(20); continue; }
      for (let i = 0; i < 3000 && !bot.closed; i++) bot.send({ t: 'answer', choice: i % 4, text: 'spam' });
      await sleep(30);
      bot.close();
    }
  };
  const churn = async () => {                          // connect / disconnect as fast as possible
    while (attacking) { const bots = await Promise.all(Array.from({ length: 20 }, () => connect(s.port).catch(() => null))); bots.forEach(b => b && b.close()); await sleep(50); }
  };
  const attackers = [guessPins(), guessPins(), floodMessages(), floodMessages(), churn()];

  await sleep(500);                                     // the attack is under way before the round starts
  host.send({ t: 'next' });
  await players[0].waitFor(m => m.t === 'question', 8000);
  await sleep(4100);
  const openAt = Date.now();
  await Promise.all(players.map(p => sleep(Math.random() * 800).then(() => p.send({ t: 'answer', choice: Math.floor(Math.random() * 4) }))));
  await host.waitFor(m => m.t === 'answerCount' && m.n === players.length, 10000);
  host.send({ t: 'next' });                             // the host's Skip
  const reveal = await host.waitFor(m => m.t === 'reveal', 10000);
  const toReveal = reveal ? reveal._at - openAt : null;
  await sleep(500);
  attacking = false;
  await Promise.all(attackers);
  const gotResult = players.filter(p => p.msgs.some(m => m.t === 'result')).length;
  const dropped = players.filter(p => p.closed).length;
  t.diagnostic(`reveal ${toReveal} ms after the window opened (answers took up to 800 ms); ${gotResult}/300 results; ${dropped} players dropped`);
  assert.ok(s.alive(), 'server died:\n' + s.log());
  assert.ok(reveal, 'the round never revealed');
  assert.equal(dropped, 0, `${dropped} real players were disconnected`);
  assert.equal(gotResult, 300, `only ${gotResult}/300 players received their result`);
  assert.ok(toReveal < 3500, `the round took ${toReveal} ms to finish under attack (normally ~850 ms)`);
});
