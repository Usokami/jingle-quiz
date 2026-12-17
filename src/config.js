'use strict';
// Central configuration: every tunable constant of the server lives here.
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');

module.exports = {
  // ----- Paths -----
  ROOT_DIR,
  PUBLIC_DIR: path.join(ROOT_DIR, 'public'),
  DEFAULT_QUIZ_PATH: path.join(ROOT_DIR, 'questions.json'),
  PRICE_CONFIG_PATH: path.join(ROOT_DIR, 'price.json'),
  PRICE_DATA_PATH: path.join(ROOT_DIR, 'prices.json'),

  // ----- Server -----
  PORT: Number(process.env.PORT) || 3000,
  WS_MAX_PAYLOAD_BYTES: 512 * 1024,

  // ----- Host access -----
  // Set HOST_PASSWORD to require a password before anyone can create a game (recommended when public).
  HOST_PASSWORD: process.env.HOST_PASSWORD || '',
  AUTH_MAX_FAILURES: 5,              // wrong attempts allowed per IP ...
  AUTH_WINDOW_MS: 60e3,              // ... within this window, then locked out until it passes
  // Behind a reverse proxy (Render sets RENDER) the real client IP is in X-Forwarded-For.
  TRUST_PROXY: process.env.TRUST_PROXY === '1' || Boolean(process.env.RENDER),

  // ----- Rounds -----
  // When every player has answered, the host sees a countdown of this many seconds and then the round
  // reveals by itself (the host can still press Skip). Set AUTO_SKIP_SECONDS=0 to reveal immediately.
  AUTO_SKIP_MS: (() => { const s = Number(process.env.AUTO_SKIP_SECONDS ?? 5); return (Number.isFinite(s) && s >= 0 ? s : 5) * 1000; })(),
  // Off by default: the game waits for the host's Next button after the reveal and after the leaderboard.
  // Set AUTO_NEXT_SECONDS=15 (any number of seconds) and it moves on by itself after that long (Next still goes sooner).
  AUTO_NEXT_MS: (() => { const s = Number(process.env.AUTO_NEXT_SECONDS ?? 0); return (Number.isFinite(s) && s >= 0 ? s : 0) * 1000; })(),

  // ----- Players -----
  MAX_PLAYERS: 300,
  MAX_NICKNAME_LENGTH: 20,

  // ----- Abandoned-game cleanup -----
  SWEEP_INTERVAL_MS: 60e3,
  HOSTLESS_GAME_TTL_MS: 30 * 60e3,   // no host connected for this long
  IDLE_GAME_TTL_MS: 6 * 3600e3,      // no activity at all for this long

  // ----- HTTP -----
  PAGE_ROUTES: { '/': '/index.html', '/host': '/host.html', '/play': '/play.html' },
  MIME_TYPES: {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
  },
};
