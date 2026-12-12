'use strict';
// Game 2: Guess the Price — a product picture appears, everyone types a price, the closest guess wins.
// The round loop (lobby -> question -> reveal -> scoreboard -> podium) lives in src/round-game.js.
//
// Scoring: points = round(1000 * max(0, 1 - |guess - actual| / actual)), so an exact guess earns 1000 and a guess
// off by 50% or more earns 0. Accurate guesses (see bonusMinAccuracy) also earn up to speedBonusMax extra points
// for answering quickly. Settings live in price.json; the items live in prices.json.
const fs = require('fs');
const crypto = require('crypto');
const { PRICE_CONFIG_PATH } = require('../src/config');
const { RoundGame } = require('../src/round-game');
const { loadPriceItems } = require('../src/price-data');

const MAX_POINTS = 1000;
const MAX_GUESS = 1e9;
const CLOSEST_GUESSES_SHOWN = 5;

const DEFAULT_CONFIG = {
  title: 'Guess the Price',
  currency: '฿',
  defaultRounds: 5,
  roundOptions: [3, 5, 8],
  defaultSeconds: 20,
  speedBonusMax: 100,
  bonusMinAccuracy: 0.9,
};

// ----- Configuration (price.json) -----
const clampNumber = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

function loadPriceConfig() {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(PRICE_CONFIG_PATH, 'utf8')); }
  catch (e) { console.warn('price.json not usable, using defaults:', e.message); }

  const options = Array.isArray(raw.roundOptions)
    ? raw.roundOptions.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 50).slice(0, 10) : [];
  return {
    title: String(raw.title || DEFAULT_CONFIG.title).slice(0, 60),
    currency: String(raw.currency ?? DEFAULT_CONFIG.currency).slice(0, 5),
    defaultRounds: clampNumber(raw.defaultRounds, DEFAULT_CONFIG.defaultRounds, 1, 50),
    roundOptions: options.length ? options : DEFAULT_CONFIG.roundOptions,
    defaultSeconds: clampNumber(raw.defaultSeconds, DEFAULT_CONFIG.defaultSeconds, 5, 120),
    speedBonusMax: clampNumber(raw.speedBonusMax, DEFAULT_CONFIG.speedBonusMax, 0, 500),
    bonusMinAccuracy: clampNumber(raw.bonusMinAccuracy, DEFAULT_CONFIG.bonusMinAccuracy, 0, 1),
  };
}

const config = loadPriceConfig();

// ----- Scoring -----
// 1000 when exact, falling linearly to 0 at 100% error.
function proximityPoints(guess, actualPrice) {
  return Math.round(MAX_POINTS * Math.max(0, 1 - Math.abs(guess - actualPrice) / actualPrice));
}

// A small extra for fast, accurate guesses: full bonus when instant, none at the buzzer.
function speedBonus(proximity, answerDelayMs, timeLimitMs) {
  if (proximity < MAX_POINTS * config.bonusMinAccuracy) return 0;
  return Math.round(config.speedBonusMax * (1 - Math.min(1, answerDelayMs / timeLimitMs)));
}

// ----- Game -----
class PriceGame extends RoundGame {
  constructor(items) {
    super(config.title, items);
    this.kind = 'price';
  }

  // ----- Player input: a guess is a plain number -----
  handlePlayerMessage(player, message) {
    if (message.t === 'guess') this.submit(player, message.guess);
  }

  parseResponse(guess) {
    return typeof guess === 'number' && Number.isFinite(guess) && guess >= 0 && guess <= MAX_GUESS
      ? Math.round(guess * 100) / 100 : undefined;
  }

  // ----- Scoring -----
  // Updates every player's score; returns what the host's reveal screen shows besides the actual price.
  scoreRound() {
    const item = this.round;
    const timeLimitMs = item.time * 1000;
    const guessers = [];
    for (const p of this.players.values()) {
      p.lastBonus = 0;
      let proximity = 0;
      if (p.answer !== null) {
        proximity = proximityPoints(p.answer, item.actualPrice);
        p.lastBonus = speedBonus(proximity, p.answerDelayMs, timeLimitMs);
        guessers.push(p);
      }
      p.lastPoints = proximity + p.lastBonus;
      p.score += p.lastPoints;
    }
    const byCloseness = (a, b) => Math.abs(a.answer - item.actualPrice) - Math.abs(b.answer - item.actualPrice);
    return {
      guessed: guessers.length,
      closest: guessers.sort(byCloseness).slice(0, CLOSEST_GUESSES_SHOWN)
        .map(p => ({ name: p.name, guess: p.answer, points: p.lastPoints })),
    };
  }

  sendResults() {
    const item = this.round;
    this.ranked().forEach((p, i) => {
      p.lastResult = {
        t: 'price_result', currency: config.currency, actualPrice: item.actualPrice, guess: p.answer,
        offPercent: p.answer === null ? null : Math.round(Math.abs(p.answer - item.actualPrice) / item.actualPrice * 100),
        points: p.lastPoints, bonus: p.lastBonus, score: p.score, rank: i + 1, of: this.players.size,
      };
      this.toPlayer(p, p.lastResult);
    });
  }

  // ----- Messages (the actual price is never sent before the reveal) -----
  roundMsg() {
    return {
      t: 'price_round', index: this.roundIndex, total: this.totalRounds, currency: config.currency,
      name: this.round.name, imageUrl: this.round.imageUrl, ...this.timingFields(),
    };
  }

  acceptedMsg(player) { return { t: 'price_locked', guess: player.answer, currency: config.currency }; }

  revealMsg(summary) {
    const item = this.round;
    return {
      t: 'price_reveal', index: this.roundIndex, total: this.totalRounds, currency: config.currency,
      name: item.name, imageUrl: item.imageUrl, actualPrice: item.actualPrice, players: this.players.size, ...summary,
    };
  }
}

// ----- Creating a game -----
const shuffled = list => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
};

function createPriceGame(request) {
  const items = loadPriceItems(config.defaultSeconds);
  const wanted = Number.isFinite(Number(request.rounds)) && Number(request.rounds) > 0 ? Math.floor(Number(request.rounds)) : config.defaultRounds;
  const game = new PriceGame(shuffled(items).slice(0, Math.min(wanted, items.length)));
  console.log(`Game ${game.pin} created: Guess the Price (${game.totalRounds} rounds)`);
  return game;
}

// The slice of the config the host's setup screen needs (served at /api/price).
function publicConfig() {
  let available = Infinity;
  try { available = loadPriceItems(config.defaultSeconds).length; } catch { /* shown when a game is created */ }
  const options = config.roundOptions.filter(n => n <= available);
  return {
    title: config.title, currency: config.currency,
    defaultRounds: config.defaultRounds, roundOptions: options.length ? options : [Math.min(config.defaultRounds, available)],
  };
}

module.exports = { PriceGame, createPriceGame, publicConfig, proximityPoints, speedBonus };
