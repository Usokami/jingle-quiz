'use strict';
// Benchmark (numbers, not pass/fail): N phones open the player page assets at once, join a quiz, and all answer within
// 0.8 s of the question opening. Prints server CPU time, peak memory, and the messages the host screen received.
// Use it to see whether a change made the server heavier.   npm run test:load [-- 300]
// Starts its own server on 127.0.0.1 (see lib.js).
const { startServer, httpGet, connect, makeHost, sleep } = require('./lib');

const PLAYERS = Number(process.argv[2]) || 300;
const ASSETS = ['/play', '/css/style.css', '/css/play.css', '/css/themes.css', '/js/common.js', '/js/play.js', '/js/price-player.js', '/img/price/1.jpg', '/img/quiz/davinci-1.jpg'];

async function fetchAsset(port, assetPath, headers) {
  const reply = await httpGet(port, assetPath, headers);
  return { status: reply.status || 0, headers: reply.headers || {} };
}

(async () => {
  const s = await startServer();
  const out = {};

  // ---- 1. player-page assets, all phones at once ----
  const cpu0 = s.cpuSeconds(), t0 = Date.now();
  const fetched = (await Promise.all(Array.from({ length: PLAYERS }, () =>
    Promise.all(ASSETS.map(a => fetchAsset(s.port, a, { 'Accept-Encoding': 'gzip, br' })))))).flat();
  const first = await httpGet(s.port, '/js/play.js');
  const conditional = await httpGet(s.port, '/js/play.js', { 'If-None-Match': first.headers.etag || '"none"' });
  out.pageAssets = {
    requests: fetched.length, ok: fetched.filter(r => r.status === 200).length, wallMs: Date.now() - t0,
    serverCpuS: +(s.cpuSeconds() - cpu0).toFixed(2), gzipped: fetched.filter(r => /gzip|br/.test(r.headers['content-encoding'] || '')).length,
    cacheControl: fetched[0].headers['cache-control'] || '(none)', etag: !!fetched[0].headers.etag, returningPhoneGets304: conditional.status === 304,
  };

  // ---- 2. join and answer ----
  const host = await makeHost(s.port);
  const players = [];
  const cpuJoin0 = s.cpuSeconds();
  for (let i = 0; i < PLAYERS; i += 50) {
    players.push(...await Promise.all(Array.from({ length: Math.min(50, PLAYERS - i) }, async (_, j) => {
      const p = await connect(s.port); p.send({ t: 'join', pin: host.pin, name: 'P' + (i + j) }); return p;
    })));
  }
  await sleep(500);
  out.join = { serverCpuS: +(s.cpuSeconds() - cpuJoin0).toFixed(2), lobbyMessagesToHost: host.msgs.filter(m => m.t === 'lobby').length };

  const hostBefore = host.msgs.length, cpuQ0 = s.cpuSeconds();
  host.send({ t: 'next' });
  await sleep(4100);
  const openAt = Date.now();
  await Promise.all(players.map(p => sleep(Math.random() * 800).then(() => p.send({ t: 'answer', choice: Math.floor(Math.random() * 4) }))));
  await host.waitFor(m => m.t === 'answerCount' && m.n === players.length, 10000);
  host.send({ t: 'next' });                             // the host's Skip
  const reveal = await host.waitFor(m => m.t === 'reveal', 10000);
  out.question = {
    msToReveal: reveal ? reveal._at - openAt : null, serverCpuS: +(s.cpuSeconds() - cpuQ0).toFixed(3),
    answerCountMessagesToHost: host.msgs.slice(hostBefore).filter(m => m.t === 'answerCount').length,
    phonesThatGotAResult: players.filter(p => p.msgs.some(m => m.t === 'result')).length,
  };
  await sleep(300);
  out.serverPeakMemoryMb = Math.round(s.rssMb());
  out.serverCpuTotalS = +s.cpuSeconds().toFixed(2);
  console.log(JSON.stringify({ players: PLAYERS, ...out }, null, 2));
  s.stop();
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
