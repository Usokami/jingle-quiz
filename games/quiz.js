'use strict';
// Game 1: Christmas Quiz — multiple-choice questions, faster correct answers score more.
//
// Flow:  lobby -> question -> reveal -> scoreboard -> (next question ... ) -> podium
const { Room } = require('../src/room');
const { send } = require('../src/messaging');
const { validateQuiz, loadDefaultQuiz } = require('../src/quiz-data');

const QUESTION_READY_MS = 4000;       // "get ready" pause before answers open
const LATE_ANSWER_GRACE_MS = 250;     // network slack after the clock hits zero
const SCOREBOARD_SIZE = 5;

// Scoring: 500–1000 points depending on speed, plus a streak bonus of +100 per extra correct answer (max +500).
const MAX_POINTS = 1000;
const STREAK_BONUS = 100;
const MAX_STREAK_BONUS_STEPS = 5;

function pointsForCorrectAnswer(answerDelayMs, timeLimitMs, streak) {
  const speedFraction = Math.min(1, answerDelayMs / timeLimitMs);
  const speedPoints = Math.round(MAX_POINTS * (1 - speedFraction / 2));
  return speedPoints + Math.min(streak - 1, MAX_STREAK_BONUS_STEPS) * STREAK_BONUS;
}

class QuizGame extends Room {
  constructor(quiz) {
    super(quiz.title);
    this.kind = 'quiz';
    this.quiz = quiz;
    this.questionIndex = -1;
  }

  get question() { return this.quiz.questions[this.questionIndex]; }
  get totalQuestions() { return this.quiz.questions.length; }

  // ----- Flow control (host presses "Next") -----
  next() {
    if (this.state === 'lobby') { if (this.players.size) this.nextQuestion(); }
    else if (this.state === 'question') this.reveal();           // skip / end early
    else if (this.state === 'reveal') this.scoreboard();
    else if (this.state === 'scoreboard') this.nextQuestion();
  }

  nextQuestion() {
    this.questionIndex++;
    if (this.questionIndex >= this.totalQuestions) return this.podium();

    this.state = 'question';
    for (const p of this.players.values()) { p.answer = null; p.answerDelayMs = null; p.lastPoints = 0; p.lastResult = null; }
    this.answersOpenAt = Date.now() + QUESTION_READY_MS;
    this.answersCloseAt = this.answersOpenAt + this.question.time * 1000;

    const message = this.questionMsg();
    this.toHost(message);
    for (const p of this.players.values()) this.toPlayer(p, message);
    this.toHost(this.answerCountMsg());

    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.reveal(), this.answersCloseAt - Date.now() + LATE_ANSWER_GRACE_MS);
  }

  // ----- Answers -----
  handlePlayerMessage(player, message) {
    if (message.t === 'answer') this.answer(player, message.choice);
  }

  answer(player, choice) {
    if (this.state !== 'question' || player.answer !== null) return;
    const now = Date.now();
    if (now < this.answersOpenAt || now > this.answersCloseAt + LATE_ANSWER_GRACE_MS) return;
    if (!Number.isInteger(choice) || choice < 0 || choice >= this.question.choices.length) return;

    player.answer = choice;
    player.answerDelayMs = now - this.answersOpenAt;
    this.toPlayer(player, { t: 'answered', choice });

    const count = this.answerCountMsg();
    this.toHost(count);
    if (count.n >= count.total) this.reveal();   // everyone answered: no need to wait
  }

  // Phones drop briefly (screen lock), so a disconnect only updates the count; the timer ends the question.
  rosterChanged() {
    super.rosterChanged();
    if (this.state === 'question') this.toHost(this.answerCountMsg());
  }

  // ----- Reveal / scoreboard -----
  reveal() {
    if (this.state !== 'question') return;
    clearTimeout(this.timer);
    this.state = 'reveal';
    const question = this.question;

    const answerCounts = this.scoreRound(question);
    this.sendResults(question);

    this.hostView = {
      t: 'reveal', index: this.questionIndex, total: this.totalQuestions, text: question.q,
      choices: question.choices, answer: question.answer, counts: answerCounts,
    };
    this.toHost(this.hostView);
  }

  // Updates every player's streak/score for this question; returns how many picked each choice.
  scoreRound(question) {
    const timeLimitMs = question.time * 1000;
    const answerCounts = question.choices.map(() => 0);
    for (const p of this.players.values()) {
      if (p.answer !== null) answerCounts[p.answer]++;
      p.lastCorrect = p.answer === question.answer;
      if (p.lastCorrect) {
        p.streak++;
        p.lastPoints = pointsForCorrectAnswer(p.answerDelayMs, timeLimitMs, p.streak);
      } else {
        p.streak = 0;
        p.lastPoints = 0;
      }
      p.score += p.lastPoints;
    }
    return answerCounts;
  }

  sendResults(question) {
    this.ranked().forEach((p, i) => {
      p.lastResult = {
        t: 'result', correct: p.lastCorrect, answered: p.answer !== null, points: p.lastPoints,
        score: p.score, streak: p.streak, rank: i + 1, of: this.players.size, correctText: question.choices[question.answer],
      };
      this.toPlayer(p, p.lastResult);
    });
  }

  scoreboard() {
    this.state = 'scoreboard';
    this.hostView = {
      t: 'scoreboard', last: this.questionIndex === this.totalQuestions - 1,
      top: this.ranked().slice(0, SCOREBOARD_SIZE)
        .map(p => ({ name: p.name, score: p.score, points: p.lastPoints, streak: p.streak })),
    };
    this.toHost(this.hostView);
  }

  // ----- Messages -----
  questionMsg() {
    const now = Date.now();
    const timeLimitMs = this.question.time * 1000;
    return {
      t: 'question', index: this.questionIndex, total: this.totalQuestions,
      text: this.question.q, choices: this.question.choices,
      readyMs: Math.max(0, this.answersOpenAt - now),
      timeMs: Math.max(0, Math.min(timeLimitMs, this.answersCloseAt - now)),
      fullMs: timeLimitMs,
    };
  }

  answerCountMsg() {
    const connected = this.connected();
    return { t: 'answerCount', n: connected.filter(p => p.answer !== null).length, total: connected.length };
  }

  // ----- Reconnect state -----
  createdExtras() { return { total: this.totalQuestions }; }

  sendHostState() {
    if (this.state === 'question') {
      this.toHost(this.questionMsg());
      this.toHost(this.answerCountMsg());
    } else if (this.state !== 'lobby') this.toHost(this.hostView);
  }

  sendPlayerState(player) {
    // Plain send, not toPlayer(): replaying a screen must not overwrite the player's saved last view.
    const reply = message => send(player.ws, message);
    if (this.state === 'question') reply(player.answer === null ? this.questionMsg() : { t: 'answered', choice: player.answer });
    else if (this.state === 'reveal' || this.state === 'scoreboard') reply(player.lastResult || { t: 'wait' });
    else if (this.state === 'podium') reply(player.view);
  }
}

// Builds a game from the host's "create" request: their own quiz JSON, or the built-in questions.json.
function createQuizGame(request) {
  const quiz = request.quiz ? validateQuiz(request.quiz) : loadDefaultQuiz();
  const game = new QuizGame(quiz);
  console.log(`Game ${game.pin} created: "${quiz.title}" (${quiz.questions.length} questions)`);
  return game;
}

module.exports = { QuizGame, createQuizGame };
