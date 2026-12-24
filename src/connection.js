'use strict';
// WebSocket layer: parses incoming messages and routes them to the right game and role.
//
// Each socket is tagged with: ws.role ('host' | 'player'), ws.game (its Room) and, for players, ws.player.
const { WebSocketServer } = require('ws');
const {
  WS_MAX_PAYLOAD_BYTES, SOCKET_MESSAGES_PER_SECOND, SOCKET_MESSAGE_BURST, HEARTBEAT_INTERVAL_MS,
  JOIN_MAX_DISTINCT_WRONG_PINS, JOIN_WINDOW_MS, MAX_GAMES, MAX_UNFINISHED_GAMES_PER_IP,
} = require('./config');
const { send, sendError } = require('./messaging');
const { addGame, findGame, removeGame, countGames, countUnfinishedGamesFrom } = require('./registry');
const { createTokenBucket, createWrongPinLimiter } = require('./rate-limit');
const { clientIp } = require('./network');
const { checkHostPassword } = require('./host-auth');
const { createGame } = require('../games');

const ROLE = { HOST: 'host', PLAYER: 'player' };

const wrongPins = createWrongPinLimiter({ maxDistinct: JOIN_MAX_DISTINCT_WRONG_PINS, windowMs: JOIN_WINDOW_MS });

// A phone that has a seat in a game is a player, full stop: it cannot also host or take a second seat.
const isSeatedPlayer = socket => socket.role === ROLE.PLAYER && Boolean(socket.player);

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
  if (isSeatedPlayer(socket)) return;
  const denied = checkHostPassword(request.password, socket.ip);
  if (denied) return sendError(socket, denied, 'password');
  if (countGames() >= MAX_GAMES || countUnfinishedGamesFrom(socket.ip) >= MAX_UNFINISHED_GAMES_PER_IP)
    return sendError(socket, 'Too many games are running — finish or close one first');

  const game = createGame(request);
  game.creatorIp = socket.ip;
  addGame(game);
  game.attachHost(socket);
  bindSocket(socket, ROLE.HOST, game);
  game.hostSnapshot();
}

function resumeHost(socket, request) {
  if (isSeatedPlayer(socket)) return;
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
  if (isSeatedPlayer(socket)) return;     // one seat per connection (a kicked or dropped player gets a fresh connection / seat)
  if (wrongPins.isLocked(socket.ip)) return sendError(socket, 'Too many wrong PINs — wait a minute and try again', 'pin');
  const pin = String(request.pin || '').trim();
  const game = findGame(pin);
  if (!game) {
    wrongPins.recordWrongPin(socket.ip, pin);
    return sendError(socket, 'No game with that PIN', 'pin');
  }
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
  if (socket.role === ROLE.PLAYER && socket.player) {
    if (message.t === 'avatar') return socket.game.setAvatar(socket.player, message.avatar);
    socket.game.handlePlayerMessage(socket.player, message);
  }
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
    socket.isAlive = true;
    const allowance = createTokenBucket(SOCKET_MESSAGES_PER_SECOND, SOCKET_MESSAGE_BURST);

    // Without an 'error' listener the ws library throws on a bad frame (e.g. one over the size limit) and the whole
    // process, with every live game in it, goes down. The library closes the connection itself afterwards.
    socket.on('error', () => {});
    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('message', raw => {
      if (!allowance.take()) return socket.terminate();     // flooding: drop the connection (a real phone sends a message or two per round)
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      if (!message || typeof message.t !== 'string') return;
      try { routeMessage(socket, message); }
      catch (e) { sendError(socket, e.message); }
    });
    socket.on('close', () => handleDisconnect(socket));
  });

  // A phone that lost signal never says goodbye, so without this it would stay "connected" for minutes: counted in
  // "n/total answered" (the round would wait for it) and shown as online. Ping everyone; drop whoever did not answer last time.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive) { socket.terminate(); continue; }
      socket.isAlive = false;
      socket.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}

module.exports = { attachWebSocketServer };
