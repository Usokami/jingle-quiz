'use strict';
// RoundGame: the shared flow for games played in rounds where every player responds once per round
// (quiz answers, price guesses, ...). There is no countdown and no deadline: answers open the moment a round
// starts and the round ends only when the host presses Skip / Next.
//
//   lobby -> question -> reveal -> scoreboard -> (next round ...) -> podium
//
// A concrete game provides:
//   rounds                the list of rounds; each has a `time` in seconds, the scale for the speed bonus (not a deadline)
//   roundMsg()            the message that opens the current round
//   parseResponse(raw)    the player's response if valid, otherwise undefined
//   acceptedMsg(player)   confirmation sent to a player whose response was accepted
//   scoreRound()          updates every player's lastPoints/score; returns a summary for revealMsg()
//   sendResults()         sends each player their own result for the round (store it in player.lastResult)
//   revealMsg(summary)    the host's reveal screen
//   handlePlayerMessage() calls submit(player, value) for the game's own message type
const { Room } = require('./room');
const { send } = require('./messaging');
const { AUTO_NEXT_MS } = require('./config');

class RoundGame extends Room {
  constructor(title, rounds) {
    super(title);
    this.rounds = rounds;
    this.roundIndex = -1;
    this.autoNextTimer = null;          // moves reveal -> leaderboard -> next round by itself
    this.autoNextEndsAt = 0;
  }

  get round() { return this.rounds[this.roundIndex]; }
  get totalRounds() { return this.rounds.length; }

  // ----- Pictures: screens download the next round's picture before it is needed -----
  // Only one round ahead, and never while a question is open, so later pictures stay private.
  preloadNext(...sockets) {
    const next = this.rounds[this.roundIndex + 1];
    const url = this.state !== 'question' && next && (next.image || next.imageUrl);
    if (url) for (const socket of sockets) send(socket, { t: 'preload', url });
  }

  hostSnapshot() {
    super.hostSnapshot();
    this.preloadNext(this.host);
  }

  playerSnapshot(player) {
    super.playerSnapshot(player);
    this.preloadNext(player.ws);
  }

  // ----- Flow control (host presses "Next") -----
  next() {
    if (this.state === 'lobby') { if (this.players.size) this.nextRound(); }
    else if (this.state === 'question') this.reveal();           // skip / end early
    else if (this.state === 'reveal') this.scoreboard();
    else if (this.state === 'scoreboard') this.nextRound();
  }

  nextRound() {
    this.roundIndex++;
    if (this.roundIndex >= this.totalRounds) return this.podium();

    this.state = 'question';
    for (const p of this.players.values()) { p.answer = null; p.answerDelayMs = null; p.lastPoints = 0; p.lastResult = null; }
    this.answersOpenAt = Date.now();     // speed is measured from here

    const message = this.roundMsg();
    this.toHost(message);
    for (const p of this.players.values()) this.toPlayer(p, message);
    this.toHost(this.answerCountMsg());
    this.clearTimers();
  }

  // ----- Responses -----
  submit(player, rawResponse) {
    if (this.state !== 'question' || player.answer !== null) return;
    const response = this.parseResponse(rawResponse);
    if (response === undefined) return;

    player.answer = response;
    player.answerDelayMs = Date.now() - this.answersOpenAt;
    this.toPlayer(player, this.acceptedMsg(player));

    this.sendAnswerCount();     // the round ends only when the host presses Skip
  }

  // ----- Auto next: reveal -> leaderboard -> next round move on by themselves after AUTO_NEXT_MS -----
  scheduleAutoNext() {
    if (!AUTO_NEXT_MS) return;
    const state = this.state;
    this.autoNextEndsAt = Date.now() + AUTO_NEXT_MS;
    this.toHost({ t: 'autoNext', ms: AUTO_NEXT_MS });
    this.autoNextTimer = setTimeout(() => { if (this.state === state) this.next(); }, AUTO_NEXT_MS);
  }

  clearTimers() {
    super.clearTimers();
    clearTimeout(this.autoNextTimer);
    this.autoNextTimer = null;
  }

  // Phones drop briefly (screen lock), so a disconnect only updates the count.
  rosterChanged() {
    super.rosterChanged();
    if (this.state === 'question') this.sendAnswerCount();
  }

  // ----- Reveal / scoreboard -----
  reveal() {
    if (this.state !== 'question') return;
    this.clearTimers();
    this.state = 'reveal';
    const summary = this.scoreRound();
    this.sendResults();
    this.hostView = this.revealMsg(summary);
    this.toHost(this.hostView);
    this.preloadNext(this.host, ...[...this.players.values()].map(player => player.ws));
    this.scheduleAutoNext();
  }

  scoreboard() {
    this.clearTimers();
    this.state = 'scoreboard';
    this.hostView = {
      t: 'scoreboard', last: this.roundIndex === this.totalRounds - 1,
      // Every player, best first (the field is called "top" for historical reasons).
      top: this.ranked().map(p => ({ name: p.name, avatar: p.avatar, score: p.score, points: p.lastPoints, streak: p.streak })),
    };
    this.toHost(this.hostView);
    this.scheduleAutoNext();
  }

  // ----- Messages -----
  // How many connected players have answered, counted in one pass (this runs for every answer: up to 300 a second).
  answerCountMsg() {
    let n = 0, total = 0;
    for (const player of this.players.values()) {
      if (!player.ws) continue;
      total++;
      if (player.answer !== null) n++;
    }
    return { t: 'answerCount', n, total };
  }

  sendAnswerCount() { this.throttledToHost('answerCount', () => this.answerCountMsg()); }

  // ----- Reconnect state -----
  createdExtras() { return { total: this.totalRounds }; }

  sendHostState() {
    if (this.state === 'question') {
      this.toHost(this.roundMsg());
      this.toHost(this.answerCountMsg());
    } else if (this.state !== 'lobby') {
      this.toHost(this.hostView);
      if (this.autoNextTimer) this.toHost({ t: 'autoNext', ms: Math.max(0, this.autoNextEndsAt - Date.now()) });
    }
  }

  sendPlayerState(player) {
    // Plain send, not toPlayer(): replaying a screen must not overwrite the player's saved last view.
    const reply = message => send(player.ws, message);
    if (this.state === 'question') reply(player.answer === null ? this.roundMsg() : this.acceptedMsg(player));
    else if (this.state === 'reveal' || this.state === 'scoreboard') reply(player.lastResult || { t: 'wait' });
    else if (this.state === 'podium') reply(player.view);
  }
}

module.exports = { RoundGame };
