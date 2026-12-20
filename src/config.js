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
  // Cap on players one IP address may seat in a game (stops one person playing with several accounts). 0 = no cap.
  // Off by default because a venue's Wi-Fi may put every phone behind ONE public address; on a LAN every phone has
  // its own address, so e.g. MAX_PLAYERS_PER_IP=2 is safe there.
  MAX_PLAYERS_PER_IP: Math.max(0, Math.floor(Number(process.env.MAX_PLAYERS_PER_IP)) || 0),

  // ----- Abuse protection -----
  SOCKET_MESSAGES_PER_SECOND: 40,    // sustained rate one connection may send; a phone sends a message or two per round
  SOCKET_MESSAGE_BURST: 80,          // ... with this much headroom for short bursts. Beyond it the connection is dropped.
  HEARTBEAT_INTERVAL_MS: 20e3,       // ping every client; one that never answers is dropped (a dead phone stops counting as "connected")
  // Guessing PINs: an IP that tries this many DIFFERENT wrong PINs within the window is locked out for the rest of it.
  // (Counting different PINs, not attempts, means 300 phones reconnecting to one finished game are not locked out.)
  JOIN_MAX_DISTINCT_WRONG_PINS: 20,
  JOIN_WINDOW_MS: 60e3,
  MAX_GAMES: 200,                    // live games on the server
  MAX_UNFINISHED_GAMES_PER_IP: 5,    // games one IP may have created and not yet finished
  HOST_UPDATE_INTERVAL_MS: 120,      // live counters on the host screen (lobby list, "n/total answered") change at most this often

  // ----- Abandoned-game cleanup -----
  SWEEP_INTERVAL_MS: 60e3,
  HOSTLESS_GAME_TTL_MS: 30 * 60e3,   // no host connected for this long
  EMPTY_LOBBY_TTL_MS: 2 * 60e3,      // host left a lobby nobody had joined
  FINISHED_GAME_TTL_MS: 30 * 60e3,   // podium shown, then no activity for this long
  IDLE_GAME_TTL_MS: 6 * 3600e3,      // no activity at all for this long

  // ----- HTTP -----
  // A client that is slow to send its request (slowloris: hundreds of half-open connections held open on purpose) is cut off.
  HTTP_HEADERS_TIMEOUT_MS: 15e3,     // time allowed to send the request headers
  HTTP_REQUEST_TIMEOUT_MS: 30e3,     // time allowed to send the whole request
  HTTP_CONNECTION_CHECK_MS: 5e3,     // how often the server looks for connections past those limits (Node's default is 30 s)
  // The join QR code (/api/qr) is only ever requested by the host page, about once per game, so it can be limited hard
  // without touching players: recently built QR codes are kept, and building new ones is limited per IP.
  QR_CACHE_ENTRIES: 100,
  QR_BURST: 10,
  QR_BUILDS_PER_SECOND: 2,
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
