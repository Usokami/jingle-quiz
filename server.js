'use strict';
// Jingle Quiz — live multiplayer quiz server (static files + WebSocket game logic).
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const PUB = path.join(__dirname, 'public');
const DEFAULT_QUIZ = path.join(__dirname, 'questions.json');
const READY_MS = 4000;          // "get ready" time before answers open
const MAX_PLAYERS = 300;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
}

// ---------- HTTP ----------
const ROUTES = { '/': '/index.html', '/host': '/host.html', '/play': '/play.html' };
const server = http.createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/api/info') {
    res.writeHead(200, { 'Content-Type': MIME['.json'] });
    return res.end(JSON.stringify({ port: PORT, lan: lanAddresses() }));
  }
  p = ROUTES[p] || p;
  let file;
  try { file = path.join(PUB, path.normalize(decodeURIComponent(p))); }
  catch { res.writeHead(400); return res.end('Bad request'); }
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------- Quiz validation ----------
function validateQuiz(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.questions) || !raw.questions.length)
    throw new Error('Quiz needs a non-empty "questions" array');
  if (raw.questions.length > 100) throw new Error('At most 100 questions');
  return {
    title: String(raw.title || 'Quiz').slice(0, 100),
    questions: raw.questions.map((x, i) => {
      const n = i + 1;
      if (!x || typeof x.q !== 'string' || !x.q.trim()) throw new Error(`Question ${n}: missing "q" text`);
      const choices = Array.isArray(x.choices) ? x.choices.map(c => String(c).slice(0, 120)) : [];
      if (choices.length < 2 || choices.length > 4) throw new Error(`Question ${n}: needs 2–4 "choices"`);
      const answer = Number(x.answer);
      if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)
        throw new Error(`Question ${n}: "answer" must be a choice index 0–${choices.length - 1}`);
      const time = Math.min(120, Math.max(5, Number(x.time) || 20));
      return { q: x.q.trim().slice(0, 300), choices, answer, time };
    }),
  };
}

// ---------- Game ----------
const games = new Map();
const send = (ws, msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };

function newPin() {
  let pin;
  do { pin = String(crypto.randomInt(100000, 1000000)); } while (games.has(pin));
  return pin;
}

// Shared lobby/player plumbing for every game type.
class Room {
  constructor(title) {
    this.pin = newPin();
    this.hostKey = crypto.randomUUID();
    this.title = title;
    this.players = new Map();
    this.state = 'lobby';
    this.host = null;
    this.hostView = null;   // last view sent to the host, for reconnects
    this.timer = null;
    this.lastActive = Date.now();
  }
  toHost(m) { send(this.host, m); }
  toPlayer(p, m) { p.view = m; send(p.ws, m); }
  ranked() { return [...this.players.values()].sort((a, b) => b.score - a.score); }
  connected() { return [...this.players.values()].filter(p => p.ws); }
  lobbyUpdate() {
    this.toHost({ t: 'lobby', players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, on: !!p.ws })) });
  }
  createdMsg(extra) {
    return { t: 'created', game: this.kind, pin: this.pin, key: this.hostKey, title: this.title, lan: lanAddresses(), port: PORT, ...extra };
  }
}

// ----- Game 1: quiz -----
class Game extends Room {
  constructor(quiz) {
    super(quiz.title);
    this.kind = 'quiz';
    this.quiz = quiz;
    this.qi = -1;
  }
  get q() { return this.quiz.questions[this.qi]; }
  get total() { return this.quiz.questions.length; }

  next() {
    if (this.state === 'lobby') { if (this.players.size) this.nextQuestion(); }
    else if (this.state === 'question') this.reveal();        // skip / end early
    else if (this.state === 'reveal') this.scoreboard();
    else if (this.state === 'scoreboard') this.nextQuestion();
  }

  questionMsg() {
    const now = Date.now(), q = this.q;
    return {
      t: 'question', index: this.qi, total: this.total, text: q.q, choices: q.choices,
      readyMs: Math.max(0, this.qOpen - now),
      timeMs: Math.max(0, Math.min(q.time * 1000, this.qClose - now)),
      fullMs: q.time * 1000,
    };
  }

  nextQuestion() {
    this.qi++;
    if (this.qi >= this.total) return this.podium();
    this.state = 'question';
    for (const p of this.players.values()) { p.answer = null; p.answerMs = null; p.lastPoints = 0; p.lastResult = null; }
    this.qOpen = Date.now() + READY_MS;
    this.qClose = this.qOpen + this.q.time * 1000;
    const msg = this.questionMsg();
    this.toHost(msg);
    for (const p of this.players.values()) this.toPlayer(p, msg);
    this.toHost({ t: 'answerCount', n: 0, total: this.connected().length });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.reveal(), this.qClose - Date.now() + 250);
  }

  answer(p, choice) {
    if (this.state !== 'question' || p.answer !== null) return;
    const now = Date.now();
    if (now < this.qOpen || now > this.qClose + 250) return;
    if (!Number.isInteger(choice) || choice < 0 || choice >= this.q.choices.length) return;
    p.answer = choice;
    p.answerMs = now - this.qOpen;
    this.toPlayer(p, { t: 'answered', choice });
    const conn = this.connected();
    const n = conn.filter(x => x.answer !== null).length;
    this.toHost({ t: 'answerCount', n, total: conn.length });
    if (n >= conn.length) this.reveal();
  }

  reveal() {
    if (this.state !== 'question') return;
    clearTimeout(this.timer);
    this.state = 'reveal';
    const q = this.q, limit = q.time * 1000;
    const counts = q.choices.map(() => 0);
    for (const p of this.players.values()) {
      if (p.answer !== null) counts[p.answer]++;
      p.lastCorrect = p.answer === q.answer;
      if (p.lastCorrect) {
        p.streak++;
        // 500–1000 points depending on speed, plus up to +500 streak bonus
        p.lastPoints = Math.round(1000 * (1 - Math.min(1, p.answerMs / limit) / 2)) + Math.min(p.streak - 1, 5) * 100;
      } else { p.streak = 0; p.lastPoints = 0; }
      p.score += p.lastPoints;
    }
    this.ranked().forEach((p, i) => {
      p.lastResult = {
        t: 'result', correct: p.lastCorrect, answered: p.answer !== null, points: p.lastPoints,
        score: p.score, streak: p.streak, rank: i + 1, of: this.players.size, correctText: q.choices[q.answer],
      };
      this.toPlayer(p, p.lastResult);
    });
    this.hostView = { t: 'reveal', index: this.qi, total: this.total, text: q.q, choices: q.choices, answer: q.answer, counts };
    this.toHost(this.hostView);
  }

  scoreboard() {
    this.state = 'scoreboard';
    this.hostView = {
      t: 'scoreboard', last: this.qi === this.total - 1,
      top: this.ranked().slice(0, 5).map(p => ({ name: p.name, score: p.score, points: p.lastPoints, streak: p.streak })),
    };
    this.toHost(this.hostView);
  }

  podium() {
    clearTimeout(this.timer);
    this.state = 'podium';
    const ranked = this.ranked();
    this.hostView = { t: 'podium', title: this.quiz.title, top: ranked.slice(0, 10).map(p => ({ name: p.name, score: p.score })) };
    this.toHost(this.hostView);
    ranked.forEach((p, i) => this.toPlayer(p, { t: 'podium', rank: i + 1, of: ranked.length, score: p.score }));
  }

  // Bring a (re)connected host up to date.
  hostSnapshot() {
    this.toHost(this.createdMsg({ total: this.total }));
    this.lobbyUpdate();
    if (this.state === 'question') {
      this.toHost(this.questionMsg());
      const conn = this.connected();
      this.toHost({ t: 'answerCount', n: conn.filter(x => x.answer !== null).length, total: conn.length });
    } else if (this.state !== 'lobby') this.toHost(this.hostView);
  }

  // Bring a (re)connected player up to date.
  playerSnapshot(p) {
    send(p.ws, { t: 'joined', id: p.id, name: p.name, pin: this.pin, title: this.title, game: this.kind });
    if (this.state === 'question') send(p.ws, p.answer === null ? this.questionMsg() : { t: 'answered', choice: p.answer });
    else if (this.state === 'reveal' || this.state === 'scoreboard') send(p.ws, p.lastResult || { t: 'wait' });
    else if (this.state === 'podium') send(p.ws, p.view);
  }
}


// ----- Game 2: Snowball Rush (tap race) -----
const COUNTDOWN_MS = 3000;
const TAP_RATE = 14;        // max taps/second accepted per player (anti-cheat)
const GRACE_MS = 200;       // network slack after the clock hits zero

class RushGame extends Room {
  constructor(seconds) {
    super('Snowball Rush');
    this.kind = 'rush';
    this.seconds = Math.min(60, Math.max(5, Number(seconds) || 20));
  }

  next() {
    if (this.state === 'lobby') { if (this.players.size) this.start(); }
    else if (this.state === 'countdown' || this.state === 'play') this.finish();   // end early
  }

  startMsg() {
    const now = Date.now();
    return {
      t: 'rush_start',
      readyMs: Math.max(0, this.openAt - now),
      timeMs: Math.max(0, this.endAt - Math.max(now, this.openAt)),
      fullMs: this.seconds * 1000,
    };
  }

  start() {
    this.state = 'countdown';
    this.openAt = Date.now() + COUNTDOWN_MS;
    this.endAt = this.openAt + this.seconds * 1000;
    this.tickN = 0;
    for (const p of this.players.values()) { p.score = 0; p.tokens = TAP_RATE; p.lastTap = this.openAt; }
    const msg = this.startMsg();
    this.toHost(msg);
    for (const p of this.players.values()) this.toPlayer(p, msg);
    this.tick();
  }

  tick() {
    const now = Date.now();
    if (now >= this.endAt + GRACE_MS) return this.finish();
    if (this.state === 'countdown' && now >= this.openAt) this.state = 'play';
    const ranked = this.ranked();
    this.hostView = { t: 'rush_board', top: ranked.slice(0, 8).map(p => ({ name: p.name, score: p.score })), players: ranked.length };
    this.toHost(this.hostView);
    if (this.tickN++ % 4 === 0) {          // each player hears their own rank about once a second
      ranked.forEach((p, i) => send(p.ws, { t: 'rush_me', rank: i + 1, of: ranked.length, score: p.score }));
    }
    this.timer = setTimeout(() => this.tick(), 250);
  }

  tap(p, n) {
    const now = Date.now();
    if ((this.state !== 'play' && this.state !== 'countdown') || now < this.openAt || now > this.endAt + GRACE_MS) return;
    n = Math.floor(Number(n));
    if (!(n > 0)) return;
    p.tokens = Math.min(TAP_RATE, p.tokens + (now - p.lastTap) * TAP_RATE / 1000);
    p.lastTap = now;
    const take = Math.min(n, Math.floor(p.tokens), 30);
    p.tokens -= take;
    p.score += take;
  }

  finish() {
    if (this.state === 'podium' || this.state === 'lobby') return;
    clearTimeout(this.timer);
    this.state = 'podium';
    const ranked = this.ranked();
    this.hostView = { t: 'podium', title: this.title, top: ranked.slice(0, 10).map(p => ({ name: p.name, score: p.score })) };
    this.toHost(this.hostView);
    ranked.forEach((p, i) => this.toPlayer(p, { t: 'podium', rank: i + 1, of: ranked.length, score: p.score }));
  }
  podium() { this.finish(); }

  hostSnapshot() {
    this.toHost(this.createdMsg({}));
    this.lobbyUpdate();
    if (this.state === 'countdown' || this.state === 'play') { this.toHost(this.startMsg()); if (this.hostView) this.toHost(this.hostView); }
    else if (this.state === 'podium') this.toHost(this.hostView);
  }

  playerSnapshot(p) {
    send(p.ws, { t: 'joined', id: p.id, name: p.name, pin: this.pin, title: this.title, game: this.kind });
    if (this.state === 'countdown' || this.state === 'play') {
      if (p.tokens === undefined) { p.tokens = TAP_RATE; p.lastTap = Date.now(); }
      send(p.ws, this.startMsg());
    } else if (this.state === 'podium') send(p.ws, p.view);
  }
}

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, maxPayload: 512 * 1024 });

wss.on('connection', ws => {
  ws.role = null;   // 'host' | 'player'
  ws.on('message', buf => {
    let m;
    try { m = JSON.parse(buf); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    try { handle(ws, m); } catch (e) { send(ws, { t: 'error', msg: e.message }); }
  });
  ws.on('close', () => {
    const g = ws.game;
    if (!g) return;
    g.lastActive = Date.now();
    if (ws.role === 'host' && g.host === ws) g.host = null;
    if (ws.role === 'player' && ws.player && ws.player.ws === ws) {
      ws.player.ws = null;
      if (g.state === 'lobby') g.players.delete(ws.player.id);   // left the lobby
      g.lobbyUpdate();
      // Just update the count: phones drop briefly (screen lock), so let the timer end the question.
      if (g.state === 'question') {
        const conn = g.connected();
        g.toHost({ t: 'answerCount', n: conn.filter(x => x.answer !== null).length, total: conn.length });
      }
    }
  });
});

function handle(ws, m) {
  // ----- host -----
  if (m.t === 'create') {
    let g;
    if (m.game === 'rush') {
      g = new RushGame(m.seconds);
      console.log(`Game ${g.pin} created: Snowball Rush (${g.seconds}s)`);
    } else {
      const quiz = m.quiz ? validateQuiz(m.quiz) : validateQuiz(JSON.parse(fs.readFileSync(DEFAULT_QUIZ, 'utf8')));
      g = new Game(quiz);
      console.log(`Game ${g.pin} created: "${quiz.title}" (${quiz.questions.length} questions)`);
    }
    games.set(g.pin, g);
    g.host = ws; ws.role = 'host'; ws.game = g;
    return g.hostSnapshot();
  }
  if (m.t === 'resume') {
    const g = games.get(String(m.pin));
    if (!g || g.hostKey !== m.key) return send(ws, { t: 'gone' });
    if (g.host && g.host !== ws) g.host.close();
    g.host = ws; ws.role = 'host'; ws.game = g;
    return g.hostSnapshot();
  }
  if (ws.role === 'host') {
    const g = ws.game;
    g.lastActive = Date.now();
    if (m.t === 'next') return g.next();
    if (m.t === 'kick') {
      const p = g.players.get(m.id);
      if (p) { send(p.ws, { t: 'kicked' }); if (p.ws) p.ws.player = null; g.players.delete(p.id); g.lobbyUpdate(); }
      return;
    }
    if (m.t === 'end') { g.podium(); return; }
    return;
  }

  // ----- player -----
  if (m.t === 'join') {
    const g = games.get(String(m.pin || '').trim());
    if (!g) return send(ws, { t: 'error', msg: 'No game with that PIN', code: 'pin' });
    g.lastActive = Date.now();
    let p = typeof m.id === 'string' && g.players.get(m.id);
    if (p) {                                     // reconnect
      if (p.ws && p.ws !== ws) { p.ws.player = null; p.ws.close(); }
    } else {
      const name = String(m.name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
      if (!name) return send(ws, { t: 'error', msg: 'Please enter a nickname', code: 'name' });
      if ([...g.players.values()].some(x => x.name.toLowerCase() === name.toLowerCase()))
        return send(ws, { t: 'error', msg: 'That nickname is taken', code: 'name' });
      if (g.players.size >= MAX_PLAYERS) return send(ws, { t: 'error', msg: 'Game is full', code: 'pin' });
      if (g.state === 'podium') return send(ws, { t: 'error', msg: 'That game has finished', code: 'pin' });
      p = { id: crypto.randomUUID(), name, score: 0, streak: 0, answer: null, answerMs: null, lastPoints: 0, lastResult: null, view: null };
      g.players.set(p.id, p);
    }
    p.ws = ws; ws.role = 'player'; ws.game = g; ws.player = p;
    g.lobbyUpdate();
    if (g.state === 'question') {
      const conn = g.connected();
      g.toHost({ t: 'answerCount', n: conn.filter(x => x.answer !== null).length, total: conn.length });
    }
    return g.playerSnapshot(p);
  }
  if (m.t === 'answer' && ws.role === 'player' && ws.player && ws.game.answer) return ws.game.answer(ws.player, m.choice);
  if (m.t === 'tap' && ws.role === 'player' && ws.player && ws.game.tap) return ws.game.tap(ws.player, m.n);
}

// Drop abandoned games (no host for 30 min, or idle 6 h).
setInterval(() => {
  const now = Date.now();
  for (const [pin, g] of games) {
    if ((!g.host && now - g.lastActive > 30 * 60e3) || now - g.lastActive > 6 * 3600e3) {
      clearTimeout(g.timer);
      for (const p of g.players.values()) if (p.ws) p.ws.close();
      games.delete(pin);
    }
  }
}, 60e3).unref();

server.listen(PORT, () => {
  console.log(`\n🎄 Jingle Quiz running`);
  console.log(`   Host:    http://localhost:${PORT}/host`);
  for (const ip of lanAddresses()) console.log(`   Players: http://${ip}:${PORT}`);
  console.log('');
});
