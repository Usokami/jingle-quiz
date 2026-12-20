'use strict';
// RoundGame: the shared flow for games played in timed rounds where every player responds once per round
// (quiz answers, price guesses, ...).
//
//   lobby -> question -> reveal -> scoreboard -> (next round ...) -> podium
//
// A concrete game provides:
//   rounds                the list of rounds; each has a `time` in seconds
//   roundMsg()            the message that opens the current round (spread timingFields() into it)
//   parseResponse(raw)    the player's response if valid, otherwise undefined
//   acceptedMsg(player)   confirmation sent to a player whose response was accepted
//   scoreRound()          updates every player's lastPoints/score; returns a summary for revealMsg()
//   sendResults()         sends each player their own result for the round (store it in player.lastResult)
//   revealMsg(summary)    the host's reveal screen
//   handlePlayerMessage() calls submit(player, value) for the game's own message type
const { Room } = require('./room');
const { send } = require('./messaging');
const { AUTO_SKIP_MS, AUTO_NEXT_MS } = require('./config');

const ROUND_READY_MS = 4000;          // "get ready" pause before responses open
const LATE_RESPONSE_GRACE_MS = 250;   // network slack after the clock hits zero

class RoundGame extends Room {
  constructor(title, rounds) {
    super(title);
    this.rounds = rounds;
    this.roundIndex = -1;
    this.autoSkipTimer = null;          // counts down after everyone has answered
    this.autoSkipEndsAt = 0;
    this.autoNextTimer = null;          // moves reveal -> leaderboard -> next round by itself
    this.autoNextEndsAt = 0;
  }

  get round() { return this.rounds[this.roundIndex]; }
  get totalRounds() { return this.rounds.length; }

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
    this.answersOpenAt = Date.now() + ROUND_READY_MS;
    this.answersCloseAt = this.answersOpenAt + this.round.time * 1000;

    const message = this.roundMsg();
    this.toHost(message);
    for (const p of this.players.values()) this.toPlayer(p, message);
    this.toHost(this.answerCountMsg());

    this.clearTimers();
    this.timer = setTimeout(() => this.reveal(), this.answersCloseAt - Date.now() + LATE_RESPONSE_GRACE_MS);
  }

  // ----- Responses -----
  submit(player, rawResponse) {
    if (this.state !== 'question' || player.answer !== null) return;
    const now = Date.now();
    if (now < this.answersOpenAt || now > this.answersCloseAt + LATE_RESPONSE_GRACE_MS) return;
    const response = this.parseResponse(rawResponse);
    if (response === undefined) return;

    player.answer = response;
    player.answerDelayMs = now - this.answersOpenAt;
    this.toPlayer(player, this.acceptedMsg(player));

    this.sendAnswerCount();
    const { n, total } = this.answerCountMsg();
    if (n >= total) this.everyoneAnswered();
  }

  // ----- Auto skip: everyone answered, so count down on the host screen and reveal by itself -----
  everyoneAnswered() {
    if (!AUTO_SKIP_MS) return this.reveal();     // 0 = reveal immediately
    if (this.autoSkipTimer) return;
    this.autoSkipEndsAt = Date.now() + AUTO_SKIP_MS;
    this.toHost({ t: 'autoSkip', ms: AUTO_SKIP_MS });
    this.autoSkipTimer = setTimeout(() => this.reveal(), AUTO_SKIP_MS);
  }

  // Somebody new is still to answer (a late joiner): the countdown no longer applies.
  cancelAutoSkip() {
    if (!this.autoSkipTimer) return;
    clearTimeout(this.autoSkipTimer);
    this.autoSkipTimer = null;
    this.toHost({ t: 'autoSkipCancel' });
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
    clearTimeout(this.autoSkipTimer);
    this.autoSkipTimer = null;
    clearTimeout(this.autoNextTimer);
    this.autoNextTimer = null;
  }

  // Phones drop briefly (screen lock), so a disconnect only updates the count; the timer ends the round.
  rosterChanged() {
    super.rosterChanged();
    if (this.state !== 'question') return;
    this.sendAnswerCount();
    const { n, total } = this.answerCountMsg();
    if (n < total) this.cancelAutoSkip();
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
    this.scheduleAutoNext();
  }

  scoreboard() {
    this.clearTimers();
    this.state = 'scoreboard';
    this.hostView = {
      t: 'scoreboard', last: this.roundIndex === this.totalRounds - 1,
      // Every player, best first (the field is called "top" for historical reasons).
      top: this.ranked().map(p => ({ name: p.name, score: p.score, points: p.lastPoints, streak: p.streak })),
    };
    this.toHost(this.hostView);
    this.scheduleAutoNext();
  }

  // ----- Messages -----
  timingFields() {
    const now = Date.now();
    const timeLimitMs = this.round.time * 1000;
    return {
      readyMs: Math.max(0, this.answersOpenAt - now),
      timeMs: Math.max(0, Math.min(timeLimitMs, this.answersCloseAt - now)),
      fullMs: timeLimitMs,
    };
  }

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
      if (this.autoSkipTimer) this.toHost({ t: 'autoSkip', ms: Math.max(0, this.autoSkipEndsAt - Date.now()) });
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
