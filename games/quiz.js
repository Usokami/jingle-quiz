'use strict';
// Game 1: Christmas Quiz — multiple-choice questions, faster correct answers score more.
// The round loop (lobby -> question -> reveal -> scoreboard -> podium) lives in src/round-game.js.
const { RoundGame } = require('../src/round-game');
const { validateQuiz, loadDefaultQuiz } = require('../src/quiz-data');

// Scoring: 500–1000 points depending on speed, plus a streak bonus of +100 per extra correct answer (max +500).
const MAX_POINTS = 1000;
const STREAK_BONUS = 100;
const MAX_STREAK_BONUS_STEPS = 5;

function pointsForCorrectAnswer(answerDelayMs, timeLimitMs, streak) {
  const speedFraction = Math.min(1, answerDelayMs / timeLimitMs);
  const speedPoints = Math.round(MAX_POINTS * (1 - speedFraction / 2));
  return speedPoints + Math.min(streak - 1, MAX_STREAK_BONUS_STEPS) * STREAK_BONUS;
}

class QuizGame extends RoundGame {
  constructor(quiz) {
    super(quiz.title, quiz.questions);
    this.kind = 'quiz';
    this.quiz = quiz;
  }

  // ----- Player input: an answer is the index of the chosen choice -----
  handlePlayerMessage(player, message) {
    if (message.t === 'answer') this.submit(player, message.choice);
  }

  parseResponse(choice) {
    return Number.isInteger(choice) && choice >= 0 && choice < this.round.choices.length ? choice : undefined;
  }

  // ----- Scoring -----
  // Updates every player's streak/score for this question; returns how many picked each choice.
  scoreRound() {
    const question = this.round;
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

  sendResults() {
    const question = this.round;
    this.ranked().forEach((p, i) => {
      p.lastResult = {
        t: 'result', correct: p.lastCorrect, answered: p.answer !== null, points: p.lastPoints,
        score: p.score, streak: p.streak, rank: i + 1, of: this.players.size, correctText: question.choices[question.answer],
      };
      this.toPlayer(p, p.lastResult);
    });
  }

  // ----- Messages -----
  roundMsg() {
    return {
      t: 'question', index: this.roundIndex, total: this.totalRounds,
      text: this.round.q, choices: this.round.choices, image: this.round.image, ...this.timingFields(),
    };
  }

  acceptedMsg(player) { return { t: 'answered', choice: player.answer }; }

  revealMsg(answerCounts) {
    const question = this.round;
    return {
      t: 'reveal', index: this.roundIndex, total: this.totalRounds, text: question.q,
      choices: question.choices, answer: question.answer, counts: answerCounts, image: question.image,
    };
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
