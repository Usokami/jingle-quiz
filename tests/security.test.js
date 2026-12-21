'use strict';
// Security tests: brute force and abuse protection, plus proof that normal play still works under those protections.
// Run with `npm test`. Every test starts its own server on 127.0.0.1 (see lib.js) and is stopped afterwards.
//
// A test PASSES when the attack is stopped (or the guarantee holds); a FAIL names the weakness it found.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  SERVER_ROOT, sleep, startServer, killEverything, httpGet, connect, makeHost, makePlayer, lobbyCount,
} = require('./lib');

afterEach(() => killEverything());

// A test body returns { pass, detail }; the detail is shown when it fails.
function attack(name, body, { timeout = 90000 } = {}) {
  test(name, { timeout }, async () => {
    const result = await body();
    assert.ok(result.pass, result.detail);
  });
}

const PASSWORD = 'correct-horse-battery';
const WRONG_PASSWORD = /Wrong host password/;
const LOCKED_OUT = /Too many/;

// =====================================================================================================================
// Brute force: the host password
// =====================================================================================================================

attack('brute force: 5 wrong host passwords lock the IP — and then even the RIGHT password is refused', async () => {
  const s = await startServer({ HOST_PASSWORD: PASSWORD });
  const attacker = await connect(s.port);
  const replies = [];
  for (let i = 0; i < 5; i++) replies.push(await attacker.ask({ t: 'auth', password: 'guess-' + i }));
  const sixth = await attacker.ask({ t: 'auth', password: 'guess-5' });
  const rightButLocked = await attacker.ask({ t: 'auth', password: PASSWORD });
  const otherSocket = await connect(s.port);                                   // the limit is per IP, not per connection
  const rightOnNewSocket = await otherSocket.ask({ t: 'auth', password: PASSWORD });
  const createWhileLocked = await otherSocket.ask({ t: 'create', game: 'quiz', password: PASSWORD });
  const pass = replies.every(r => r && WRONG_PASSWORD.test(r.msg)) && sixth && LOCKED_OUT.test(sixth.msg)
    && rightButLocked && rightButLocked.t === 'error' && rightOnNewSocket && rightOnNewSocket.t === 'error'
    && createWhileLocked && createWhileLocked.t === 'error';
  return { pass: !!pass, detail: `first five=${replies.map(r => r && r.msg)} sixth=${sixth && sixth.msg} rightPasswordWhileLocked=${rightButLocked && rightButLocked.t} newSocket=${rightOnNewSocket && rightOnNewSocket.t} create=${createWhileLocked && createWhileLocked.t}` };
});

attack('brute force: 1000 parallel password guesses over 20 connections — at most 5 are even evaluated', async () => {
  const s = await startServer({ HOST_PASSWORD: PASSWORD });
  const sockets = await Promise.all(Array.from({ length: 20 }, () => connect(s.port)));
  for (const [i, socket] of sockets.entries())
    for (let j = 0; j < 50; j++) socket.send({ t: 'auth', password: `guess-${i}-${j}` });
  await sleep(1500);
  const replies = sockets.flatMap(socket => socket.msgs);
  const evaluated = replies.filter(m => m.t === 'error' && WRONG_PASSWORD.test(m.msg)).length;
  const refused = replies.filter(m => m.t === 'error' && LOCKED_OUT.test(m.msg)).length;
  const late = await (await connect(s.port)).ask({ t: 'auth', password: PASSWORD });   // the right one, after the flood
  const pass = evaluated <= 5 && refused >= 900 && late && late.t === 'error';
  return { pass, detail: `evaluated=${evaluated} (want <= 5) refused=${refused} rightPasswordAfterFlood=${late && late.t}` };
});

attack('brute force: the lockout ends after its window, and then the right password works', async () => {
  const s = await startServer({ HOST_PASSWORD: PASSWORD }, { AUTH_WINDOW_MS: 800 });
  const c = await connect(s.port);
  for (let i = 0; i < 5; i++) await c.ask({ t: 'auth', password: 'nope' + i });
  const locked = await c.ask({ t: 'auth', password: PASSWORD });
  await sleep(1000);
  const after = await c.ask({ t: 'auth', password: PASSWORD });
  return { pass: !!(locked && locked.t === 'error' && after && after.t === 'authOk'), detail: `duringLock=${locked && locked.t} afterWindow=${after && after.t}` };
});

attack('brute force: no wrong-typed / near-miss password ever creates a game', async () => {
  const s = await startServer({ HOST_PASSWORD: PASSWORD }, { AUTH_MAX_FAILURES: 1000 });   // lockout off, so each value is really evaluated
  const attempts = {
    missing: undefined, null: null, zero: 0, false: false, emptyArray: [], emptyObject: {}, arrayWithRightValue: [PASSWORD],
    objectWithRightValue: { toString: PASSWORD, password: PASSWORD }, numberLike: 12345678, huge400KB: 'x'.repeat(400 * 1024),
    rightPlusSpace: PASSWORD + ' ', rightUppercase: PASSWORD.toUpperCase(), rightMinusLastChar: PASSWORD.slice(0, -1),
    emptyString: '', nulByte: PASSWORD + '\u0000',
  };
  const c = await connect(s.port);
  const created = [];
  for (const [label, password] of Object.entries(attempts)) {
    const reply = await c.ask({ t: 'create', game: 'quiz', ...(password === undefined ? {} : { password }) });
    if (!reply || reply.t !== 'error' || reply.code !== 'password') created.push(label + '=>' + (reply && reply.t));
  }
  const genuine = await c.ask({ t: 'create', game: 'quiz', password: PASSWORD });
  return { pass: created.length === 0 && genuine && genuine.t === 'created', detail: created.length ? 'NOT refused: ' + created.join(', ') : `genuine password => ${genuine && genuine.t}` };
});

attack('brute force: behind a proxy (RENDER=1) forged X-Forwarded-For entries cannot dodge the lockout', async () => {
  const s = await startServer({ HOST_PASSWORD: PASSWORD, RENDER: '1' });
  const results = [];
  for (let i = 0; i < 7; i++) {
    const c = await connect(s.port, `10.1.${i}.${i}, 172.16.${i}.9, 6.6.6.6`);    // attacker invents leading entries; the proxy appends the real IP last
    results.push(await c.ask({ t: 'auth', password: 'guess' + i }));
  }
  const bystander = await (await connect(s.port, '7.7.7.7')).ask({ t: 'auth', password: PASSWORD });   // a different real IP is unaffected
  const attackerRight = await (await connect(s.port, '1.2.3.4, 6.6.6.6')).ask({ t: 'auth', password: PASSWORD });
  const wrong = results.filter(r => r && WRONG_PASSWORD.test(r.msg)).length;
  const locked = results.filter(r => r && LOCKED_OUT.test(r.msg)).length;
  return { pass: wrong === 5 && locked === 2 && bystander && bystander.t === 'authOk' && attackerRight && attackerRight.t === 'error', detail: `wrong=${wrong} (want 5) locked=${locked} (want 2) bystander=${bystander && bystander.t} attackerWithRightPassword=${attackerRight && attackerRight.t}` };
});

attack('brute force: without a proxy the X-Forwarded-For header is ignored entirely', async () => {
  const s = await startServer({ HOST_PASSWORD: PASSWORD });
  const results = [];
  for (let i = 0; i < 7; i++) {
    const c = await connect(s.port, `203.0.113.${i}`);                             // a different "address" every time
    results.push(await c.ask({ t: 'auth', password: 'guess' + i }));
  }
  const locked = results.filter(r => r && LOCKED_OUT.test(r.msg)).length;
  return { pass: locked === 2, detail: `locked=${locked} of 7 (want 2: attempts 6 and 7)` };
});

// =====================================================================================================================
// Brute force: game PIN and host key
// =====================================================================================================================

attack('brute force: trying 20 different PINs locks that IP out of joining (even with the right PIN) but not other IPs', async () => {
  const s = await startServer({ RENDER: '1' });
  const host = await makeHost(s.port);
  const attacker = await connect(s.port, '1.1.1.1');
  let tried = 0, throttledAt = null;
  for (let i = 0; i < 40 && throttledAt === null; i++) {
    const pin = String(100000 + i);
    if (pin === host.pin) continue;
    const reply = await attacker.ask({ t: 'join', pin, name: 'x' });
    tried++;
    if (reply && /Too many/.test(reply.msg)) throttledAt = tried;
  }
  const rightPinFromAttacker = await attacker.ask({ t: 'join', pin: host.pin, name: 'attacker' });
  const rightPinFromOther = await (await connect(s.port, '2.2.2.2')).ask({ t: 'join', pin: host.pin, name: 'student' });
  const pass = throttledAt !== null && throttledAt <= 21 && rightPinFromAttacker && rightPinFromAttacker.t === 'error'
    && /Too many/.test(rightPinFromAttacker.msg) && rightPinFromOther && rightPinFromOther.t === 'joined';
  return { pass: !!pass, detail: `throttledAfter=${throttledAt} guesses, rightPinFromLockedIp=${rightPinFromAttacker && rightPinFromAttacker.t}, rightPinFromOtherIp=${rightPinFromOther && rightPinFromOther.t}` };
});

attack('brute force: 200 random host keys never resume someone else\'s game, the real key still does', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const sockets = await Promise.all(Array.from({ length: 5 }, () => connect(s.port)));
  for (const socket of sockets) for (let i = 0; i < 40; i++) socket.send({ t: 'resume', pin: host.pin, key: crypto.randomUUID() });
  await sleep(1000);
  const replies = sockets.flatMap(socket => socket.msgs);
  const gone = replies.filter(m => m.t === 'gone').length;
  const hijacked = replies.filter(m => m.t === 'created').length;
  const real = await (await connect(s.port)).ask({ t: 'resume', pin: host.pin, key: host.key });
  return { pass: gone === 200 && hijacked === 0 && real && real.t === 'created', detail: `gone=${gone}/200 hijacked=${hijacked} realKey=${real && real.t}` };
});

// =====================================================================================================================
// Crashes and abuse
// =====================================================================================================================

attack('http: a %00 in the URL must not crash the server', async () => {
  const s = await startServer();
  await httpGet(s.port, '/%00'); await httpGet(s.port, '/img/%00.jpg'); await sleep(300);
  const alive = await httpGet(s.port, '/api/info');
  return { pass: alive.status === 200, detail: alive.status === 200 ? 'server survived' : 'server died: ' + (alive.error || alive.status) };
});

attack('http: path traversal cannot read private files', async () => {
  const s = await startServer();
  const paths = ['/../questions.json', '/%2e%2e/questions.json', '/..%2fquestions.json', '/..%5cquestions.json', '/%2e%2e%2fprices.json', '/img/../../prices.json', '/../server.js', '/prices.json', '/questions.json', '/../.git/config'];
  const leaked = [];
  for (const p of paths) { const r = await httpGet(s.port, p); if (r.status === 200 && /actualPrice|"questions"|require\(|\[core\]/.test(r.body)) leaked.push(p); }
  const alive = (await httpGet(s.port, '/api/info')).status === 200;
  return { pass: leaked.length === 0 && alive, detail: leaked.length ? 'leaked: ' + leaked.join(', ') : 'none served' };
});

attack('ws: oversized or malformed frames must not crash the server', async () => {
  const s = await startServer();
  const big = await connect(s.port);
  big.ws.send(Buffer.alloc(700 * 1024, 65));                                       // over the 512 KB limit
  await sleep(400);
  let alive = await httpGet(s.port, '/api/info');
  const junk = await connect(s.port).catch(() => null);
  if (junk) {
    junk.ws.send('{not json'); junk.ws.send('null'); junk.ws.send('[]'); junk.ws.send('{"t":5}'); junk.ws.send(Buffer.from([0xff, 0xfe, 0x00]));
    await sleep(300);
    alive = await httpGet(s.port, '/api/info');
  }
  return { pass: alive.status === 200 && !!junk, detail: alive.status === 200 ? 'server survived' : 'server died: ' + (alive.error || alive.status) };
});

attack('ws: a seated player cannot also create or resume a game', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const p = await makePlayer(s.port, host.pin, 'dual');
  p.send({ t: 'create', game: 'quiz' });
  p.send({ t: 'resume', pin: host.pin, key: host.key });                           // even WITH the real key a phone must not become host
  await sleep(500);
  const gotHostMsg = p.msgs.some(m => m.t === 'created' || m.t === 'lobby');
  return { pass: !gotHostMsg, detail: gotHostMsg ? 'player socket became a host' : 'refused' };
});

attack('ws: one connection cannot seat many players (lobby stuffing)', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const bot = await connect(s.port);
  for (let i = 0; i < 20; i++) bot.send({ t: 'join', pin: host.pin, name: 'bot' + i });
  await sleep(600);
  const n = lobbyCount(host);
  return { pass: n <= 1, detail: `${n} players seated from ONE connection` };
});

attack('ws: wrong-PIN guessing is rate limited', async () => {
  const s = await startServer();
  const bot = await connect(s.port);
  let errors = 0, limited = 0;
  for (let i = 0; i < 60 && !bot.closed; i++) { bot.send({ t: 'join', pin: String(100000 + i), name: 'x' }); await sleep(30); }
  await sleep(300);
  for (const m of bot.msgs) { if (m.t !== 'error') continue; if (/too many|wait/i.test(m.msg)) limited++; else errors++; }
  return { pass: limited > 0 || bot.closed, detail: `${errors} plain "no game" replies, ${limited} throttled replies, closed=${bot.closed}` };
});

attack('ws: a flood of messages on one connection is cut off', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const bot = await makePlayer(s.port, host.pin, 'flooder');
  for (let i = 0; i < 4000; i++) bot.send({ t: 'guess', guess: i });
  await sleep(1200);
  return { pass: bot.closed, detail: bot.closed ? 'connection dropped' : 'server kept accepting 4000 messages from one connection' };
});

attack('ws: unlimited game creation from one IP is capped', async () => {
  const s = await startServer();
  const sockets = [];
  for (let i = 0; i < 150; i++) { const c = await connect(s.port); sockets.push(c); c.send({ t: 'create', game: 'quiz' }); }
  await sleep(1000);
  const created = sockets.filter(c => c.last('created')).length;
  return { pass: created < 150, detail: `${created}/150 games created from one IP` };
});

attack('ws: nicknames lose bidi / zero-width / control characters, so look-alikes collide', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  await makePlayer(s.port, host.pin, '\u202Eevil\u202C');
  await makePlayer(s.port, host.pin, 'Bo\u200Bb');
  const p3 = await makePlayer(s.port, host.pin, 'Bob');
  await sleep(400);
  const names = (host.last('lobby') || { players: [] }).players.map(p => p.name);
  const bad = names.filter(n => /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(n));
  const dup = p3.joined && p3.joined.t === 'error';
  return { pass: bad.length === 0 && dup, detail: `names=${JSON.stringify(names)} lookAlikeBlocked=${dup}` };
});

attack('ws: players cannot send host commands', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const p = await makePlayer(s.port, host.pin, 'sneaky');
  p.send({ t: 'next' }); p.send({ t: 'end' }); p.send({ t: 'cancel' }); p.send({ t: 'kick', id: 'x' });
  p.send({ t: 'resume', pin: host.pin, key: '00000000-0000-0000-0000-000000000000' });
  await sleep(500);
  const started = host.msgs.some(m => m.t === 'question' || m.t === 'podium' || m.t === 'cancelled');
  return { pass: !started && lobbyCount(host) === 1, detail: `gameAdvanced=${started} lobbyIntact=${lobbyCount(host) === 1}` };
});

attack('ws: MAX_PLAYERS_PER_IP=3 seats at most 3 players from one IP (opt-in)', async () => {
  const s = await startServer({ MAX_PLAYERS_PER_IP: '3' });
  const host = await makeHost(s.port);
  for (let i = 0; i < 6; i++) await makePlayer(s.port, host.pin, 'alt' + i);
  await sleep(300);
  const n = lobbyCount(host);
  return { pass: n === 3, detail: `${n}/6 seated from one IP with cap=3` };
});

// The server must never send the answer / real price to a phone before the reveal.
async function leakScan(game, extra, forbidden) {
  const s = await startServer();
  const host = await makeHost(s.port, game, extra);
  const p = await makePlayer(s.port, host.pin, 'scout');
  host.send({ t: 'next' });
  await p.waitFor(m => m.t === (game === 'quiz' ? 'question' : 'price_round'));
  await sleep(300);
  host.send({ t: 'next' });                                                        // skip to the reveal
  await p.waitFor(m => /result/.test(m.t), 4000);
  const revealAt = p.msgs.findIndex(m => /result/.test(m.t));
  const preReveal = revealAt > 0 ? p.msgs.slice(0, revealAt) : p.msgs;
  const hits = [];
  for (const m of preReveal) for (const k of forbidden) if (JSON.stringify(m).includes(`"${k}"`)) hits.push(`${m.t}.${k}`);
  return { pass: hits.length === 0 && preReveal.length > 0, detail: hits.length ? 'LEAK: ' + hits.join(', ') : `checked ${preReveal.length} messages: ${[...new Set(preReveal.map(m => m.t))].join(',')}` };
}
attack('leak: a quiz phone never receives the answer before the reveal', () => leakScan('quiz', {}, ['answer', 'answers', 'correctText']));
attack('leak: a price phone never receives the real price before the reveal', () => leakScan('price', { rounds: 2 }, ['actualPrice', 'offPercent']));

attack('rules: guesses that are invalid or sent twice are rejected, only the first valid one counts', async () => {
  const s = await startServer();
  const host = await makeHost(s.port, 'price', { rounds: 1 });
  const p = await makePlayer(s.port, host.pin, 'rules');
  host.send({ t: 'next' });
  await p.waitFor(m => m.t === 'price_round');
  for (const bad of [-5, 'abc', null, 1e12, NaN, {}, [1]]) p.send({ t: 'guess', guess: bad });
  await sleep(300);
  const invalidAccepted = p.msgs.some(m => m.t === 'price_locked');
  p.send({ t: 'guess', guess: 50 }); await sleep(200);
  p.send({ t: 'guess', guess: 999 }); await sleep(200);                            // a second answer is ignored
  host.send({ t: 'next' });
  const res = await p.waitFor(m => m.t === 'price_result', 3000);
  return { pass: !invalidAccepted && !!res && res.guess === 50, detail: `invalid=${invalidAccepted} finalGuess=${res && res.guess} (want 50)` };
});

attack('rules: there is no timer — a round never closes by itself and a late answer still counts', async () => {
  const s = await startServer();
  const quiz = { title: 'no timer', questions: [{ q: 'Pick the first', choices: ['yes', 'no'], answer: 0, time: 5 }] };   // 5 s is the shortest `time`
  const host = await makeHost(s.port, 'quiz', { quiz });
  const p = await makePlayer(s.port, host.pin, 'slow');
  host.send({ t: 'next' });
  const question = await p.waitFor(m => m.t === 'question');
  await sleep(6500);                                                               // longer than the question's `time`
  const closedByItself = host.msgs.some(m => m.t === 'reveal') || p.msgs.some(m => m.t === 'result');
  p.send({ t: 'answer', choice: 0 });
  const accepted = await p.waitFor(m => m.t === 'answered', 2000);
  host.send({ t: 'next' });
  const result = await p.waitFor(m => m.t === 'result', 3000);
  const noClockFields = ['readyMs', 'timeMs', 'fullMs'].every(k => !(k in question));
  const pass = !closedByItself && !!accepted && !!result && result.correct && result.points === 500 && noClockFields;
  return { pass, detail: `closedByItself=${closedByItself} accepted=${!!accepted} correct=${result && result.correct} points=${result && result.points} (want 500: correct, slowest) clockFieldsInMessage=${!noClockFields}` };
});

// =====================================================================================================================
// Normal play must still work under all of the above
// =====================================================================================================================

attack('flow: a quiz round — host sees n/total, nothing reveals by itself, Skip reveals, scoreboard follows', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const ps = []; for (let i = 0; i < 3; i++) ps.push(await makePlayer(s.port, host.pin, 'p' + i));
  host.send({ t: 'next' });
  await ps[0].waitFor(m => m.t === 'question');
  ps.forEach((p, i) => p.send({ t: 'answer', choice: i }));
  await host.waitFor(m => m.t === 'answerCount' && m.n === 3, 3000);
  await sleep(1500);                                    // everyone has answered: the round must keep waiting for the host
  const revealedByItself = host.msgs.some(m => m.t === 'reveal' || m.t === 'autoSkip');
  const lastCount = host.last('answerCount');
  host.send({ t: 'next' });                             // the host's Skip
  const reveal = await host.waitFor(m => m.t === 'reveal', 3000);
  host.send({ t: 'next' });
  const board = await host.waitFor(m => m.t === 'scoreboard', 3000);
  const gotResult = ps.every(p => p.msgs.some(m => m.t === 'result'));
  const ok = !revealedByItself && lastCount.n === 3 && lastCount.total === 3 && reveal && board && board.top.length === 3 && gotResult;
  return { pass: !!ok, detail: `revealedByItself=${revealedByItself} lastCount=${lastCount && lastCount.n}/${lastCount && lastCount.total} reveal=${!!reveal} scoreboardRows=${board && board.top.length} everyoneGotResult=${gotResult}` };
});

attack('flow: reconnecting with the saved id restores the player and replaces the old connection', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const a = await makePlayer(s.port, host.pin, 'Anna');
  const id = a.joined.id;
  host.send({ t: 'next' });
  await a.waitFor(m => m.t === 'question');
  const b = await connect(s.port);
  b.send({ t: 'join', pin: host.pin, id, name: 'Anna' });
  const rejoined = await b.waitFor(m => m.t === 'joined', 3000);
  const replayed = await b.waitFor(m => m.t === 'question', 3000);
  await sleep(300);
  return { pass: !!(rejoined && rejoined.id === id && replayed && a.closed), detail: `sameId=${rejoined && rejoined.id === id} questionReplayed=${!!replayed} oldConnectionClosed=${a.closed}` };
});

attack('flow: a kicked player can join again with a new nickname', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const a = await makePlayer(s.port, host.pin, 'Kim');
  host.send({ t: 'kick', id: a.joined.id });
  await a.waitFor(m => m.t === 'kicked');
  a.send({ t: 'join', pin: host.pin, name: 'Kim2' });
  const again = await a.waitFor(m => m.t === 'joined' && m.name === 'Kim2', 3000);
  return { pass: !!again, detail: again ? 'rejoined as Kim2' : 'blocked' };
});

attack('flow: host reload resumes; a new game works after Back and after the podium', async () => {
  const s = await startServer();
  const h1 = await makeHost(s.port);
  const h2 = await connect(s.port);
  h2.send({ t: 'resume', pin: h1.pin, key: h1.key });
  const resumed = await h2.waitFor(m => m.t === 'created' && m.pin === h1.pin, 3000);
  h2.send({ t: 'cancel' }); await sleep(200);
  h2.send({ t: 'create', game: 'price', rounds: 1 });
  const second = await h2.waitFor(m => m.t === 'created' && m.pin !== h1.pin, 3000);
  await makePlayer(s.port, second.pin, 'z');
  h2.send({ t: 'next' }); await sleep(300);
  h2.send({ t: 'end' }); await h2.waitFor(m => m.t === 'podium', 3000);
  h2.send({ t: 'create', game: 'quiz' });
  const third = await h2.waitFor(m => m.t === 'created' && m.pin !== second.pin && m.pin !== h1.pin, 3000);
  return { pass: !!(resumed && second && third), detail: `resumed=${!!resumed} afterBack=${!!second} afterPodium=${!!third}` };
});

attack('flow: Thai and emoji nicknames are kept as typed', async () => {
  const s = await startServer();
  const host = await makeHost(s.port);
  const names = ['สมชาย ใจดี', 'เเมวน้อย', 'Santa🎅', '  spaced   out  '];
  const ps = []; for (const n of names) ps.push(await makePlayer(s.port, host.pin, n));
  await sleep(400);
  const got = ps.map(p => p.joined && p.joined.name);
  const want = ['สมชาย ใจดี', 'เเมวน้อย', 'Santa🎅', 'spaced out'];
  return { pass: JSON.stringify(got) === JSON.stringify(want), detail: JSON.stringify(got) };
});

attack('flow: 300 phones reconnecting to a finished game do not lock a venue out of the next game', async () => {
  const s = await startServer();
  for (let i = 0; i < 300; i++) { const c = await connect(s.port); c.send({ t: 'join', pin: '123456', id: 'old-' + i, name: 'n' + i }); }
  await sleep(500);
  const host = await makeHost(s.port);                                              // organiser starts a fresh game from the same IP
  const p = await makePlayer(s.port, host.pin, 'fresh');
  const ok = p.joined && p.joined.t === 'joined';
  return { pass: !!ok, detail: ok ? 'a fresh player could join' : 'LOCKED OUT: ' + JSON.stringify(p.joined) };
});

attack('http: caching — ETag/304, gzip, HEAD, 405, picture max-age, a changed file is served fresh', async () => {
  const s = await startServer();
  const a = await httpGet(s.port, '/js/common.js', { 'Accept-Encoding': 'gzip' });
  const b = await httpGet(s.port, '/js/common.js', { 'If-None-Match': a.headers.etag });
  const plain = await httpGet(s.port, '/js/common.js', {});
  const head = await httpGet(s.port, '/js/common.js', {}, 'HEAD');
  const post = await httpGet(s.port, '/js/common.js', {}, 'POST');
  const img = await httpGet(s.port, '/img/price/1.jpg', {});
  const dir = await httpGet(s.port, '/img');
  const page = await httpGet(s.port, '/play?pin=123456', {});
  const bad = await httpGet(s.port, '/%E0%A4%A');
  const probe = path.join(SERVER_ROOT, 'public', 'js', `__probe-${process.pid}.js`);
  let e1, r2;
  try {
    fs.writeFileSync(probe, '// one'); e1 = (await httpGet(s.port, '/js/' + path.basename(probe))).headers.etag;
    await sleep(30); fs.writeFileSync(probe, '// two!!'); r2 = await httpGet(s.port, '/js/' + path.basename(probe));
  } finally { fs.rmSync(probe, { force: true }); }
  const checks = {
    gzip: a.headers['content-encoding'] === 'gzip', etag: !!a.headers.etag, notModified: b.status === 304,
    plainOk: plain.status === 200 && !plain.headers['content-encoding'] && plain.body.length > a.body.length,
    head: head.status === 200 && head.body === '', post405: post.status === 405,
    imgCache: /max-age=\d+/.test(img.headers['cache-control'] || ''), jsRevalidate: /no-cache/.test(a.headers['cache-control'] || ''),
    dir404: dir.status === 404, pageOk: page.status === 200 && /<html/i.test(page.body), badUrl400: bad.status === 400,
    freshAfterEdit: r2.body === '// two!!' && r2.headers.etag !== e1,
  };
  const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  return { pass: failed.length === 0, detail: failed.length ? 'failed: ' + failed.join(', ') : Object.keys(checks).length + ' checks ok' };
});

attack('ws: the heartbeat drops a connection that stops answering pings', async () => {
  const WebSocket = require('ws');
  const s = await startServer({}, { HEARTBEAT_INTERVAL_MS: 300 });
  const host = await makeHost(s.port);
  await makePlayer(s.port, host.pin, 'alive');
  const dead = new WebSocket(`ws://127.0.0.1:${s.port}`, { autoPong: false });    // a phone that lost signal: never pongs
  await new Promise(r => dead.on('open', r)); dead.on('error', () => {});
  dead.send(JSON.stringify({ t: 'join', pin: host.pin, name: 'ghost' }));
  await sleep(200);
  const before = lobbyCount(host);
  await sleep(1500);
  const lobby = host.last('lobby');
  const ghost = lobby.players.find(p => p.name === 'ghost');
  dead.terminate();
  const liveOk = lobby.players.some(p => p.name === 'alive' && p.on);
  return { pass: before === 2 && !ghost && liveOk, detail: `before=${before} ghostStillListed=${!!ghost} liveStillOn=${liveOk}` };
});

attack('sweep: abandoned empty lobbies and finished games are removed; live and hostless-with-players ones are kept', async () => {
  const s = await startServer({}, { SWEEP_INTERVAL_MS: 150, EMPTY_LOBBY_TTL_MS: 400, FINISHED_GAME_TTL_MS: 400, HOSTLESS_GAME_TTL_MS: 60000 });
  const abandoned = await makeHost(s.port); abandoned.close();
  const finished = await makeHost(s.port); await makePlayer(s.port, finished.pin, 'f');
  finished.send({ t: 'next' }); await sleep(300); finished.send({ t: 'end' }); await finished.waitFor(m => m.t === 'podium', 2000);
  const live = await makeHost(s.port); await makePlayer(s.port, live.pin, 'l');
  const withPlayer = await makeHost(s.port); await makePlayer(s.port, withPlayer.pin, 'w'); withPlayer.close();
  await sleep(1500);
  const probe = async pin => { const c = await connect(s.port); c.send({ t: 'join', pin, name: 'probe' + crypto.randomBytes(2).toString('hex') }); const r = await c.waitFor(m => m.t === 'joined' || m.t === 'error', 2000); c.close(); return r && r.t; };
  const res = { abandoned: await probe(abandoned.pin), finished: await probe(finished.pin), live: await probe(live.pin), hostlessWithPlayer: await probe(withPlayer.pin) };
  const ok = res.abandoned === 'error' && res.finished === 'error' && res.live === 'joined' && res.hostlessWithPlayer === 'joined';
  return { pass: ok, detail: JSON.stringify(res) + '  (want error, error, joined, joined)' };
});

attack('caps: a cancelled lobby frees its slot', async () => {
  const s = await startServer();
  const hosts = []; for (let i = 0; i < 5; i++) hosts.push(await makeHost(s.port));
  const sixth = await connect(s.port);
  const refused = await sixth.ask({ t: 'create', game: 'quiz' });
  hosts[0].send({ t: 'cancel' }); await sleep(200);
  const accepted = await sixth.ask({ t: 'create', game: 'quiz' });
  return { pass: !!(refused && refused.t === 'error' && accepted && accepted.t === 'created'), detail: `sixthRefused=${refused && refused.t} afterCancel=${accepted && accepted.t}` };
});
