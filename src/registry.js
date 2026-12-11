'use strict';
// All live games, keyed by PIN, plus PIN generation and cleanup of abandoned games.
const crypto = require('crypto');
const { SWEEP_INTERVAL_MS, HOSTLESS_GAME_TTL_MS, IDLE_GAME_TTL_MS } = require('./config');

const games = new Map();

function generatePin() {
  let pin;
  do { pin = String(crypto.randomInt(100000, 1000000)); } while (games.has(pin));
  return pin;
}

const addGame = game => games.set(game.pin, game);
const findGame = pin => games.get(pin);
const removeGame = pin => games.delete(pin);

function isAbandoned(game, now) {
  const idleMs = now - game.lastActive;
  return (!game.host && idleMs > HOSTLESS_GAME_TTL_MS) || idleMs > IDLE_GAME_TTL_MS;
}

function sweepAbandonedGames() {
  const now = Date.now();
  for (const [pin, game] of games) {
    if (!isAbandoned(game, now)) continue;
    game.dispose();
    games.delete(pin);
  }
}

function startSweeper() {
  setInterval(sweepAbandonedGames, SWEEP_INTERVAL_MS).unref();
}

module.exports = { generatePin, addGame, findGame, removeGame, startSweeper };
