'use strict';
// Room: everything every game type shares — PIN, host, players, lobby, reconnect snapshots, podium.
// Concrete games (games/quiz.js, games/price.js) extend it and add their own rules.
//
// Wire-protocol field names (t, pin, key, ...) are a contract with public/js/*.js; don't rename them.
const crypto = require('crypto');
const { PORT, MAX_PLAYERS, MAX_PLAYERS_PER_IP, MAX_NICKNAME_LENGTH, HOST_UPDATE_INTERVAL_MS } = require('./config');
const { lanAddresses } = require('./network');
const { send } = require('./messaging');
const { generatePin } = require('./registry');
const { cleanAvatar, randomAvatar } = require('../public/js/avatar-parts');

const PODIUM_SIZE = 10;

// Characters that draw nothing or reorder text: control codes, zero-width spaces/joiners, left-to-right / right-to-left
// marks and overrides (which can flip the text next to a name on the projector), and the byte-order mark. Without this
// "Bo<zero-width space>b" would look identical to "Bob" yet pass the duplicate-name check.
const INVISIBLE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

const normalizeNickname = raw =>
  String(raw || '').normalize('NFC').replace(/\s+/g, ' ').replace(INVISIBLE_CHARACTERS, '').replace(/ {2,}/g, ' ').trim().slice(0, MAX_NICKNAME_LENGTH);

class Room {
  constructor(title) {
    this.pin = generatePin();
    this.hostKey = crypto.randomUUID();   // lets the host page reconnect to its own game
    this.title = title;
    this.players = new Map();
    this.state = 'lobby';
    this.host = null;
    this.hostView = null;                 // last screen sent to the host, replayed on reconnect
    this.timer = null;
    this.hostThrottles = {};              // live counters sent to the host at a limited rate (see throttledToHost)
    this.lastActive = Date.now();
  }

  touch() { this.lastActive = Date.now(); }

  // ----- Outgoing messages -----
  toHost(message) { send(this.host, message); }
  toPlayer(player, message) { player.view = message; send(player.ws, message); }
  ranked() { return [...this.players.values()].sort((a, b) => b.score - a.score); }

  // The host screen shows counters that can change hundreds of times a second when a crowd joins or answers, and every
  // change redraws part of the page. The first change goes out at once; after that at most one update per
  // HOST_UPDATE_INTERVAL_MS, always built from the state at that moment, so the screen is never more than a beat behind.
  throttledToHost(key, buildMessage) {
    const slot = this.hostThrottles[key] || (this.hostThrottles[key] = { timer: null, dirty: false });
    if (slot.timer) { slot.dirty = true; return; }
    this.toHost(buildMessage());
    slot.timer = setTimeout(() => {
      slot.timer = null;
      if (slot.dirty) { slot.dirty = false; this.throttledToHost(key, buildMessage); }
    }, HOST_UPDATE_INTERVAL_MS);
  }

  lobbyUpdate() {
    this.throttledToHost('lobby', () =>
      ({ t: 'lobby', players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, avatar: p.avatar, on: !!p.ws })) }));
  }

  createdMsg() {
    return {
      t: 'created', game: this.kind, pin: this.pin, key: this.hostKey, title: this.title,
      lan: lanAddresses(), port: PORT, ...this.createdExtras(),
    };
  }

  joinedMsg(player) {
    return { t: 'joined', id: player.id, name: player.name, pin: this.pin, title: this.title, game: this.kind, avatar: player.avatar };
  }

  // ----- Host connection -----
  attachHost(socket) {
    if (this.host && this.host !== socket) this.host.close();
    this.host = socket;
  }

  detachHost(socket) {
    if (this.host === socket) this.host = null;
  }

  // ----- Player roster -----
  // Seats a new player, or reattaches a returning one (by id). Returns { player } or { error }.
  joinPlayer(socket, { id, name, avatar }) {
    let player = typeof id === 'string' && this.players.get(id);
    if (player) {
      if (player.ws && player.ws !== socket) { player.ws.player = null; player.ws.close(); }
    } else {
      const nickname = normalizeNickname(name);
      const error = this.admissionError(nickname, socket.ip);
      if (error) return { error };
      player = this.createPlayer(nickname, socket.ip, avatar);
      this.players.set(player.id, player);
    }
    player.ws = socket;
    return { player };
  }

  admissionError(nickname, ip) {
    if (!nickname) return { msg: 'Please enter a nickname', code: 'name' };
    const taken = [...this.players.values()].some(p => p.name.toLowerCase() === nickname.toLowerCase());
    if (taken) return { msg: 'That nickname is taken', code: 'name' };
    if (this.players.size >= MAX_PLAYERS) return { msg: 'Game is full', code: 'pin' };
    if (MAX_PLAYERS_PER_IP && [...this.players.values()].filter(p => p.ip === ip).length >= MAX_PLAYERS_PER_IP)
      return { msg: 'Too many players are joining from this device or network', code: 'name' };
    if (this.state === 'podium') return { msg: 'That game has finished', code: 'pin' };
    return null;
  }

  createPlayer(name, ip, avatar) {
    return {
      id: crypto.randomUUID(), name, avatar: cleanAvatar(avatar) || randomAvatar(), ip, ws: null, view: null,
      score: 0, streak: 0, answer: null, answerDelayMs: null, lastPoints: 0, lastResult: null,
    };
  }

  // Dressing up is for the lobby: once the game starts, the character stays as it is.
  setAvatar(player, raw) {
    const avatar = this.state === 'lobby' && cleanAvatar(raw);
    if (!avatar) return;
    player.avatar = avatar;
    this.lobbyUpdate();
  }

  playerDisconnected(player) {
    player.ws = null;
    if (this.state === 'lobby') this.players.delete(player.id);   // left before the game started
    this.rosterChanged();
  }

  kick(playerId) {
    const player = this.players.get(playerId);
    if (!player) return;
    send(player.ws, { t: 'kicked' });
    if (player.ws) player.ws.player = null;
    this.players.delete(player.id);
    this.lobbyUpdate();
  }

  // Called whenever someone joins or drops. Games extend this to refresh their own counters.
  rosterChanged() { this.lobbyUpdate(); }

  // ----- Reconnect snapshots: bring a (re)connected screen up to date -----
  hostSnapshot() {
    this.toHost(this.createdMsg());
    this.lobbyUpdate();
    this.sendHostState();
  }

  playerSnapshot(player) {
    send(player.ws, this.joinedMsg(player));
    this.sendPlayerState(player);
  }

  // ----- Podium (shared final screen) -----
  showPodium() {
    this.clearTimers();
    this.state = 'podium';
    const ranked = this.ranked();
    this.hostView = {
      t: 'podium', title: this.title,
      top: ranked.slice(0, PODIUM_SIZE).map(p => ({ name: p.name, avatar: p.avatar, score: p.score })),
    };
    this.toHost(this.hostView);
    ranked.forEach((p, i) => this.toPlayer(p, { t: 'podium', rank: i + 1, of: ranked.length, score: p.score }));
  }

  // The host backed out before starting. Tells everyone and shuts the room down; returns false once play has begun.
  cancel() {
    if (this.state !== 'lobby') return false;
    for (const player of this.players.values()) send(player.ws, { t: 'cancelled' });
    this.dispose();
    return true;
  }

  dispose() {
    this.clearTimers();
    for (const slot of Object.values(this.hostThrottles)) { clearTimeout(slot.timer); slot.timer = null; slot.dirty = false; }
    for (const player of this.players.values()) if (player.ws) player.ws.close();
  }

  // Stops every pending timer of this room (games with extra timers extend this).
  clearTimers() { clearTimeout(this.timer); }

  // ----- Hooks for concrete games -----
  createdExtras() { return {}; }
  sendHostState() {}
  sendPlayerState(_player) {}
  handlePlayerMessage(_player, _message) {}
  next() {}
  podium() { this.showPodium(); }
}

module.exports = { Room };
