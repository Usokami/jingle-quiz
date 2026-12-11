'use strict';
// Game 2: Snowball Rush — tap race. Settings live in rush.json (see loadRushConfig for the allowed ranges).
//
// Flow:  lobby -> countdown -> play -> podium
const fs = require('fs');
const { RUSH_CONFIG_PATH } = require('../src/config');
const { Room } = require('../src/room');
const { send } = require('../src/messaging');

const TICK_MS = 250;                    // leaderboard refresh rate
const RANK_UPDATE_EVERY_TICKS = 4;      // each player hears their own rank about once a second
const LEADERBOARD_SIZE = 8;
const MAX_TAPS_PER_MESSAGE = 30;
const MIN_SECONDS = 5;
const MAX_SECONDS = 60;

const DEFAULT_CONFIG = {
  title: 'Snowball Rush',
  defaultSeconds: 20,
  secondsOptions: [10, 20, 30, 45, 60],
  countdownMs: 3000,
  maxTapsPerSecond: 14,
  graceMs: 200,
};

// ----- Configuration (rush.json) -----
const clampNumber = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

function loadRushConfig() {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(RUSH_CONFIG_PATH, 'utf8')); }
  catch (e) { console.warn('rush.json not usable, using defaults:', e.message); }

  const options = Array.isArray(raw.secondsOptions)
    ? raw.secondsOptions.map(Number).filter(n => n >= MIN_SECONDS && n <= MAX_SECONDS).slice(0, 10)
    : [];
  return {
    title: String(raw.title || DEFAULT_CONFIG.title).slice(0, 60),
    secondsOptions: options.length ? options : DEFAULT_CONFIG.secondsOptions,
    defaultSeconds: clampNumber(raw.defaultSeconds, DEFAULT_CONFIG.defaultSeconds, MIN_SECONDS, MAX_SECONDS),
    countdownMs: clampNumber(raw.countdownMs, DEFAULT_CONFIG.countdownMs, 0, 10000),
    maxTapsPerSecond: clampNumber(raw.maxTapsPerSecond, DEFAULT_CONFIG.maxTapsPerSecond, 1, 50),
    graceMs: clampNumber(raw.graceMs, DEFAULT_CONFIG.graceMs, 0, 1000),
  };
}

const config = loadRushConfig();

// The slice of the config the host's setup screen needs (served at /api/rush).
const publicConfig = () => ({
  title: config.title, defaultSeconds: config.defaultSeconds, secondsOptions: config.secondsOptions,
});

// ----- Game -----
class RushGame extends Room {
  constructor(seconds) {
    super(config.title);
    this.kind = 'rush';
    this.seconds = clampNumber(seconds || config.defaultSeconds, config.defaultSeconds, MIN_SECONDS, MAX_SECONDS);
  }

  // ----- Flow control (host presses "Next" / "End now") -----
  next() {
    if (this.state === 'lobby') { if (this.players.size) this.start(); }
    else if (this.state === 'countdown' || this.state === 'play') this.finish();   // end early
  }

  start() {
    this.state = 'countdown';
    this.tapsOpenAt = Date.now() + config.countdownMs;
    this.tapsCloseAt = this.tapsOpenAt + this.seconds * 1000;
    this.tickCount = 0;
    for (const p of this.players.values()) { p.score = 0; this.resetTapAllowance(p, this.tapsOpenAt); }

    const message = this.startMsg();
    this.toHost(message);
    for (const p of this.players.values()) this.toPlayer(p, message);
    this.tick();
  }

  tick() {
    const now = Date.now();
    if (now >= this.tapsCloseAt + config.graceMs) return this.finish();
    if (this.state === 'countdown' && now >= this.tapsOpenAt) this.state = 'play';

    const ranked = this.ranked();
    this.hostView = {
      t: 'rush_board', players: ranked.length,
      top: ranked.slice(0, LEADERBOARD_SIZE).map(p => ({ name: p.name, score: p.score })),
    };
    this.toHost(this.hostView);
    if (this.tickCount++ % RANK_UPDATE_EVERY_TICKS === 0) {
      ranked.forEach((p, i) => send(p.ws, { t: 'rush_me', rank: i + 1, of: ranked.length, score: p.score }));
    }
    this.timer = setTimeout(() => this.tick(), TICK_MS);
  }

  finish() {
    if (this.state === 'podium' || this.state === 'lobby') return;
    this.showPodium();
  }

  podium() { this.finish(); }

  // ----- Taps (with a server-side rate limit so auto-clickers can't win) -----
  handlePlayerMessage(player, message) {
    if (message.t === 'tap') this.tap(player, message.n);
  }

  tap(player, count) {
    const now = Date.now();
    const roundOpen = (this.state === 'play' || this.state === 'countdown')
      && now >= this.tapsOpenAt && now <= this.tapsCloseAt + config.graceMs;
    if (!roundOpen) return;
    count = Math.floor(Number(count));
    if (!(count > 0)) return;

    // Token bucket: the allowance refills at maxTapsPerSecond and holds at most one second's worth.
    const rate = config.maxTapsPerSecond;
    player.tapAllowance = Math.min(rate, player.tapAllowance + (now - player.lastTapAt) * rate / 1000);
    player.lastTapAt = now;
    const accepted = Math.min(count, Math.floor(player.tapAllowance), MAX_TAPS_PER_MESSAGE);
    player.tapAllowance -= accepted;
    player.score += accepted;
  }

  resetTapAllowance(player, at) {
    player.tapAllowance = config.maxTapsPerSecond;
    player.lastTapAt = at;
  }

  // ----- Messages -----
  startMsg() {
    const now = Date.now();
    return {
      t: 'rush_start',
      readyMs: Math.max(0, this.tapsOpenAt - now),
      timeMs: Math.max(0, this.tapsCloseAt - Math.max(now, this.tapsOpenAt)),
      fullMs: this.seconds * 1000,
    };
  }

  // ----- Reconnect state -----
  sendHostState() {
    if (this.state === 'countdown' || this.state === 'play') {
      this.toHost(this.startMsg());
      if (this.hostView) this.toHost(this.hostView);
    } else if (this.state === 'podium') this.toHost(this.hostView);
  }

  sendPlayerState(player) {
    if (this.state === 'countdown' || this.state === 'play') {
      if (player.tapAllowance === undefined) this.resetTapAllowance(player, Date.now());   // joined mid-round
      send(player.ws, this.startMsg());
    } else if (this.state === 'podium') send(player.ws, player.view);
  }
}

function createRushGame(request) {
  const game = new RushGame(request.seconds);
  console.log(`Game ${game.pin} created: Snowball Rush (${game.seconds}s)`);
  return game;
}

module.exports = { RushGame, createRushGame, publicConfig, loadRushConfig };
