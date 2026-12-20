'use strict';
// Helpers shared by the security tests: start a throw-away server, talk to it over HTTP / WebSocket, measure it.
//
// SAFETY: every test attacks a server that the test itself starts, on 127.0.0.1. There is deliberately no setting that
// points a test at another address, so these floods cannot be aimed at a deployed site by accident.
//
// TEST_ROOT=<folder> runs the same tests against another copy of the project (e.g. an older commit checked out with
// `git worktree add`), to prove a test really fails against the bug it was written for.
const WebSocket = require('ws');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const REPO_ROOT = path.join(__dirname, '..');
const SERVER_ROOT = process.env.TEST_ROOT ? path.resolve(process.env.TEST_ROOT) : REPO_ROOT;
const LOOPBACK = '127.0.0.1';
const PRELOAD = path.join(__dirname, 'preload.js');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ----- Sizes -----
// FLOOD_SCALE=0.2 for a quick run on a small machine, 3 for a heavy one. Socket counts are also kept under the open-file limit.
const FLOOD_SCALE = Number(process.env.FLOOD_SCALE) > 0 ? Number(process.env.FLOOD_SCALE) : 1;

function openFileLimit() {
  try { return Number(/Max open files\s+(\d+)/.exec(fs.readFileSync('/proc/self/limits', 'utf8'))[1]); }
  catch { return 1024; }
}
// How many sockets a test may open (each side of a connection needs a descriptor, and the server needs spare ones too).
const scaled = (count, { sockets = false } = {}) => {
  const wanted = Math.max(1, Math.round(count * FLOOD_SCALE));
  return sockets ? Math.min(wanted, Math.max(50, Math.floor((openFileLimit() - 200) / 2))) : wanted;
};

// ----- Server processes -----
const servers = new Set();
const clients = new Set();

function killEverything() {
  for (const client of clients) { try { client.ws.terminate(); } catch {} }
  for (const server of servers) { try { server.child.kill('SIGKILL'); } catch {} }
  clients.clear(); servers.clear();
}
process.on('exit', killEverything);

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, LOOPBACK, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

const readProc = (pid, file) => fs.readFileSync(`/proc/${pid}/${file}`, 'utf8');

// env: extra environment variables (HOST_PASSWORD, RENDER, ...). overrides: config constants to change (needs the preload).
async function startServer(env = {}, overrides = null) {
  const port = await freePort();
  const args = overrides ? ['-r', PRELOAD, 'server.js'] : ['server.js'];
  // The developer's own shell must not leak into the test server (a stray HOST_PASSWORD or RENDER would change what is tested).
  const inherited = { ...process.env };
  for (const name of ['HOST_PASSWORD', 'RENDER', 'TRUST_PROXY', 'MAX_PLAYERS_PER_IP', 'AUTO_SKIP_SECONDS', 'AUTO_NEXT_SECONDS']) delete inherited[name];
  const childEnv = { ...inherited, PORT: String(port), TEST_SERVER_ROOT: SERVER_ROOT, ...env };
  if (overrides) childEnv.CFG_OVERRIDES = JSON.stringify(overrides);
  const child = spawn('node', args, { cwd: SERVER_ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  for (let i = 0; i < 60 && !log.includes('running'); i++) await sleep(100);
  if (!log.includes('running')) { child.kill('SIGKILL'); throw new Error('server did not start:\n' + log); }

  const server = {
    port, child, log: () => log,
    alive: () => child.exitCode === null && child.signalCode === null,
    rssMb: () => Number(/VmRSS:\s+(\d+)/.exec(readProc(child.pid, 'status'))[1]) / 1024,
    cpuSeconds: () => { const f = readProc(child.pid, 'stat').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / 100; },
    stop() { try { child.kill('SIGKILL'); } catch {} servers.delete(server); },
  };
  servers.add(server);
  return server;
}

// ----- HTTP -----
function httpGet(port, requestPath, headers = {}, method = 'GET') {
  return new Promise(resolve => {
    const started = Date.now();
    const request = http.request({ host: LOOPBACK, port, path: requestPath, method, headers, agent: false }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body, headers: response.headers, ms: Date.now() - started }));
    });
    request.on('error', error => resolve({ error: error.code || error.message, ms: Date.now() - started }));
    request.setTimeout(10000, () => request.destroy(new Error('timeout')));
    request.end();
  });
}

// ----- WebSocket -----
class Client {
  constructor(port, headers = {}) { this.port = port; this.headers = headers; this.msgs = []; this.closed = false; }

  async open() {
    this.ws = new WebSocket(`ws://${LOOPBACK}:${this.port}`, { headers: this.headers });
    clients.add(this);
    this.ws.on('message', raw => { const message = JSON.parse(raw); message._at = Date.now(); this.msgs.push(message); });
    this.ws.on('close', () => { this.closed = true; clients.delete(this); });
    this.ws.on('error', () => {});
    await new Promise((resolve, reject) => { this.ws.on('open', resolve); this.ws.on('error', reject); });
    return this;
  }

  send(message) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(message)); }

  async waitFor(predicate, ms = 5000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const found = this.msgs.find(predicate);
      if (found) return found;
      await sleep(20);
    }
    return null;
  }

  // Sends one message and returns the next message the server sends back (null if none arrives in time).
  async ask(message, ms = 3000) {
    const before = this.msgs.length;
    this.send(message);
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.msgs.length > before) return this.msgs[before];
      await sleep(5);
    }
    return null;
  }

  last(type) { return [...this.msgs].reverse().find(m => m.t === type); }
  close() { try { this.ws.close(); } catch {} }
}

// fakeIp: with RENDER=1 the server trusts the LAST entry of X-Forwarded-For, so tests can pose as different addresses.
async function connect(port, fakeIp) {
  return new Client(port, fakeIp ? { 'X-Forwarded-For': fakeIp } : {}).open();
}

async function makeHost(port, game = 'quiz', extra = {}) {
  const host = await connect(port);
  host.send({ t: 'create', game, ...extra });
  const created = await host.waitFor(m => m.t === 'created');
  if (!created) throw new Error('host could not create a game: ' + JSON.stringify(host.msgs));
  host.pin = created.pin;
  host.key = created.key;
  return host;
}

async function makePlayer(port, pin, name, fakeIp) {
  const player = await connect(port, fakeIp);
  player.send({ t: 'join', pin, name });
  player.joined = await player.waitFor(m => m.t === 'joined' || m.t === 'error', 3000);
  return player;
}

const lobbyCount = host => { const lobby = host.last('lobby'); return lobby ? lobby.players.length : 0; };

module.exports = {
  LOOPBACK, SERVER_ROOT, REPO_ROOT, FLOOD_SCALE, scaled, sleep,
  startServer, killEverything, httpGet, Client, connect, makeHost, makePlayer, lobbyCount,
};
