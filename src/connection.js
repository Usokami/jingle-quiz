'use strict';
// WebSocket layer: parses incoming messages and routes them to the right game and role.
//
// Each socket is tagged with: ws.role ('host' | 'player'), ws.game (its Room) and, for players, ws.player.
const { WebSocketServer } = require('ws');
const { WS_MAX_PAYLOAD_BYTES } = require('./config');
const { send, sendError } = require('./messaging');
const { addGame, findGame, removeGame } = require('./registry');
const { clientIp } = require('./network');
const { checkHostPassword } = require('./host-auth');
const { createGame } = require('../games');

const ROLE = { HOST: 'host', PLAYER: 'player' };

function bindSocket(socket, role, game, player) {
  socket.role = role;
  socket.game = game;
  if (player) socket.player = player;
}

// ----- Host messages -----
// Lets the host page verify the password before it shows the game choices. (Creating a game checks it again.)
function checkHostAccess(socket, request) {
  const denied = checkHostPassword(request.password, socket.ip);
  if (denied) return sendError(socket, denied, 'password');
  send(socket, { t: 'authOk' });
}

function createGameForHost(socket, request) {
  const denied = checkHostPassword(request.password, socket.ip);
  if (denied) return sendError(socket, denied, 'password');

  const game = createGame(request);
  addGame(game);
  game.attachHost(socket);
  bindSocket(socket, ROLE.HOST, game);
  game.hostSnapshot();
}

function resumeHost(socket, request) {
  const game = findGame(String(request.pin));
  if (!game || game.hostKey !== request.key) return send(socket, { t: 'gone' });
  game.attachHost(socket);
  bindSocket(socket, ROLE.HOST, game);
  game.hostSnapshot();
}

function handleHostMessage(game, message) {
  game.touch();
  switch (message.t) {
    case 'next': return game.next();
    case 'kick': return game.kick(message.id);
    case 'end': if (game.state !== 'podium') game.podium(); return;
    case 'cancel': if (game.cancel()) removeGame(game.pin); return;
  }
}

// ----- Player messages -----
function joinGame(socket, request) {
  const game = findGame(String(request.pin || '').trim());
  if (!game) return sendError(socket, 'No game with that PIN', 'pin');
  game.touch();

  const { player, error } = game.joinPlayer(socket, request);
  if (error) return sendError(socket, error.msg, error.code);

  bindSocket(socket, ROLE.PLAYER, game, player);
  game.rosterChanged();
  game.playerSnapshot(player);
}

// ----- Routing -----
function routeMessage(socket, message) {
  if (message.t === 'auth') return checkHostAccess(socket, message);
  if (message.t === 'create') return createGameForHost(socket, message);
  if (message.t === 'resume') return resumeHost(socket, message);
  if (socket.role === ROLE.HOST) return handleHostMessage(socket.game, message);
  if (message.t === 'join') return joinGame(socket, message);
  if (socket.role === ROLE.PLAYER && socket.player) socket.game.handlePlayerMessage(socket.player, message);
}

function handleDisconnect(socket) {
  const game = socket.game;
  if (!game) return;
  game.touch();
  if (socket.role === ROLE.HOST) game.detachHost(socket);
  if (socket.role === ROLE.PLAYER && socket.player && socket.player.ws === socket) game.playerDisconnected(socket.player);
}

function attachWebSocketServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, maxPayload: WS_MAX_PAYLOAD_BYTES });

  wss.on('connection', (socket, request) => {
    socket.role = null;
    socket.ip = clientIp(request);
    socket.on('message', raw => {
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      if (!message || typeof message.t !== 'string') return;
      try { routeMessage(socket, message); }
      catch (e) { sendError(socket, e.message); }
    });
    socket.on('close', () => handleDisconnect(socket));
  });
  return wss;
}

module.exports = { attachWebSocketServer };
