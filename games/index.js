'use strict';
// The list of playable games. To add a game: write games/<name>.js exporting a create function
// and register it here (plus a pair of screens in public/js — see rush-host.js / rush-player.js).
const { createQuizGame } = require('./quiz');
const { createRushGame } = require('./rush');

const GAME_FACTORIES = new Map([
  ['quiz', createQuizGame],
  ['rush', createRushGame],
]);

// `request` is the host's "create" message; request.game picks the game (quiz is the default).
function createGame(request) {
  const create = GAME_FACTORIES.get(request.game) || createQuizGame;
  return create(request);
}

module.exports = { createGame };
