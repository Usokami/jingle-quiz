'use strict';
// All live games, keyed by PIN, plus PIN generation and cleanup of abandoned games.
const crypto = require('crypto');
const { SWEEP_INTERVAL_MS, HOSTLESS_GAME_TTL_MS, EMPTY_LOBBY_TTL_MS, FINISHED_GAME_TTL_MS, IDLE_GAME_TTL_MS } = require('./config');

const games = new Map();

function generatePin() {
  let pin;
  do { pin = String(crypto.randomInt(100000, 1000000)); } while (games.has(pin));
  return pin;
}

const addGame = game => games.set(game.pin, game);
const findGame = pin => games.get(pin);
const removeGame = pin => games.delete(pin);

const countGames = () => games.size;

// Games `ip` created that have not reached the podium yet (a host may only have a few going at once).
function countUnfinishedGamesFrom(ip) {
  let count = 0;
  for (const game of games.values()) if (game.creatorIp === ip && game.state !== 'podium') count++;
  return count;
}

function isAbandoned(game, now) {
  const idleMs = now - game.lastActive;
  if (idleMs > IDLE_GAME_TTL_MS) return true;
  if (game.state === 'podium') return idleMs > FINISHED_GAME_TTL_MS;                       // finished: nothing left to play
  if (!game.host) {
    if (game.state === 'lobby' && game.players.size === 0) return idleMs > EMPTY_LOBBY_TTL_MS;   // host left before anyone joined
    return idleMs > HOSTLESS_GAME_TTL_MS;
  }
  return false;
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

module.exports = { generatePin, addGame, findGame, removeGame, countGames, countUnfinishedGamesFrom, startSweeper };
