'use strict';
// Game 1: Christmas Quiz — each question is multiple choice or a typed answer; faster correct answers score more.
// The round loop (lobby -> question -> reveal -> scoreboard -> podium) lives in src/round-game.js.
const { RoundGame } = require('../src/round-game');
const { validateQuiz, loadDefaultQuiz } = require('../src/quiz-data');

// Scoring: 500–1000 points depending on speed, plus a streak bonus of +100 per extra correct answer (max +500).
// A correct answer sent after the question timer ran out earns a flat LATE_POINTS instead.
const LATE_POINTS = 50;
const MAX_POINTS = 1000;
const STREAK_BONUS = 100;
const MAX_STREAK_BONUS_STEPS = 5;
const MAX_TYPED_ANSWER_LENGTH = 100;
const QUESTION_TIMER_MS = 30e3;      // shown on the host screen; at zero a sound plays, the question stays open

function pointsForCorrectAnswer(answerDelayMs, timeLimitMs, streak) {
  const speedFraction = Math.min(1, answerDelayMs / timeLimitMs);
  const speedPoints = Math.round(MAX_POINTS * (1 - speedFraction / 2));
  return speedPoints + Math.min(streak - 1, MAX_STREAK_BONUS_STEPS) * STREAK_BONUS;
}

// ----- Typed answers: forgiving comparison -----
// Capitals, spaces, punctuation and Thai-vs-Arabic digits do not matter: "น้อง แมว" matches "น้องแมว", "CAT" matches "cat".
// Small spelling slips earn the points too:
//  - Thai tone marks (่ ้ ๊ ๋) and the silencer ์ are ignored, "เเ" counts as "แ" and "ํา" as "ำ";
//  - typos are forgiven (a wrong, missing, extra or swapped letter), scaled to the length of the accepted answer:
//    under 4 characters must be exact, 4-7 may have one typo, 8 or more may have two.
// Answers that contain digits (years, quantities...) are always compared exactly.
const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const IGNORED_CHARACTERS = /[\s\u200b-\u200d\ufeff.,!?'"“”‘’`´()[\]{}\-_/\\:;]+/g;
const TONE_AND_SILENCER_MARKS = /[\u0e48-\u0e4c]/g;

function normalizeTypedAnswer(text) {
  return String(text).normalize('NFC').toLowerCase()
    .replace(/[๐-๙]/g, digit => THAI_DIGITS.indexOf(digit))
    .replace(IGNORED_CHARACTERS, '')
    .replace(TONE_AND_SILENCER_MARKS, '')
    .replace(/เเ/g, 'แ')
    .replace(/\u0e4d\u0e32/g, '\u0e33');
}

const allowedTypos = length => (length >= 8 ? 2 : length >= 4 ? 1 : 0);

// True when `a` can become `b` with at most `limit` edits (insert, delete, replace, or swap two neighbours).
function withinTypos(a, b, limit) {
  const x = Array.from(a), y = Array.from(b);
  if (Math.abs(x.length - y.length) > limit) return false;
  let beforePrevious = null;
  let previous = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) row[j] = Math.min(row[j], beforePrevious[j - 2] + 1);
    }
    beforePrevious = previous;
    previous = row;
  }
  return previous[y.length] <= limit;
}

function isCorrectTypedAnswer(typed, acceptedAnswers) {
  const normalized = normalizeTypedAnswer(typed);
  if (normalized === '') return false;
  return acceptedAnswers.some(answer => {
    const accepted = normalizeTypedAnswer(answer);
    if (accepted === normalized) return true;
    return !/\d/.test(accepted) && withinTypos(normalized, accepted, allowedTypos(Array.from(accepted).length));
  });
}

const isTypedQuestion = question => !!question && question.type === 'text';

class QuizGame extends RoundGame {
  constructor(quiz) {
    super(quiz.title, quiz.questions);
    this.kind = 'quiz';
    this.quiz = quiz;
  }

  // ----- Player input: the index of the chosen choice, or (typed questions) the typed text -----
  handlePlayerMessage(player, message) {
    if (message.t !== 'answer') return;
    this.submit(player, isTypedQuestion(this.round) ? message.text : message.choice);
  }

  parseResponse(raw) {
    if (isTypedQuestion(this.round)) {
      if (typeof raw !== 'string') return undefined;
      return raw.trim().slice(0, MAX_TYPED_ANSWER_LENGTH) || undefined;
    }
    return Number.isInteger(raw) && raw >= 0 && raw < this.round.choices.length ? raw : undefined;
  }

  // ----- Scoring -----
  // Updates every player's streak/score for this question. Returns what the host's reveal screen needs:
  // how many picked each choice, or (typed questions) how many were right, wrong or silent.
  scoreRound() {
    const question = this.round;
    const typed = isTypedQuestion(question);
    const timeLimitMs = question.time * 1000;
    const answerCounts = typed ? null : question.choices.map(() => 0);
    const tally = { correct: 0, wrong: 0, none: 0 };

    for (const p of this.players.values()) {
      if (!typed && p.answer !== null) answerCounts[p.answer]++;
      p.lastCorrect = p.answer !== null
        && (typed ? isCorrectTypedAnswer(p.answer, question.answers) : p.answer === question.answer);
      tally[p.answer === null ? 'none' : p.lastCorrect ? 'correct' : 'wrong']++;

      if (p.lastCorrect) {
        p.streak++;
        p.lastPoints = p.answerDelayMs > QUESTION_TIMER_MS ? LATE_POINTS : pointsForCorrectAnswer(p.answerDelayMs, timeLimitMs, p.streak);
      } else {
        p.streak = 0;
        p.lastPoints = 0;
      }
      p.score += p.lastPoints;
    }
    return typed ? tally : answerCounts;
  }

  sendResults() {
    const question = this.round;
    const correctText = isTypedQuestion(question) ? question.answers[0] : question.choices[question.answer];
    this.ranked().forEach((p, i) => {
      p.lastResult = {
        t: 'result', correct: p.lastCorrect, answered: p.answer !== null, points: p.lastPoints,
        score: p.score, streak: p.streak, rank: i + 1, of: this.players.size, correctText,
      };
      this.toPlayer(p, p.lastResult);
    });
  }

  // ----- Messages (accepted answers are only ever sent in the reveal) -----
  roundMsg() {
    const question = this.round;
    return {
      t: 'question', index: this.roundIndex, total: this.totalRounds, text: question.q,
      ...(isTypedQuestion(question) ? { type: 'text' } : { choices: question.choices }),
      image: question.image,
      timerMs: Math.max(0, this.answersOpenAt + QUESTION_TIMER_MS - Date.now()),   // what is left, so a host refresh does not restart it
    };
  }

  acceptedMsg(player) {
    return isTypedQuestion(this.round) ? { t: 'answered', text: player.answer } : { t: 'answered', choice: player.answer };
  }

  revealMsg(summary) {
    const question = this.round;
    const base = { t: 'reveal', index: this.roundIndex, total: this.totalRounds, text: question.q, image: question.image };
    return isTypedQuestion(question)
      ? { ...base, type: 'text', answers: question.answers, stats: summary }
      : { ...base, choices: question.choices, answer: question.answer, counts: summary, players: this.players.size };
  }
}

// Builds a game from the host's "create" request: their own quiz JSON, or the built-in questions.json.
function createQuizGame(request) {
  const quiz = request.quiz ? validateQuiz(request.quiz) : loadDefaultQuiz();
  const game = new QuizGame(quiz);
  console.log(`Game ${game.pin} created: "${quiz.title}" (${quiz.questions.length} questions)`);
  return game;
}

module.exports = { QuizGame, createQuizGame, normalizeTypedAnswer, isCorrectTypedAnswer };
