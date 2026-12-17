'use strict';
// Loading and validating quiz definitions (questions.json or a quiz pasted on the host screen).
const fs = require('fs');
const { DEFAULT_QUIZ_PATH } = require('./config');
const { isImageUrl } = require('./image-url');

const LIMITS = {
  maxQuestions: 100,
  minChoices: 2,
  maxChoices: 4,
  maxTitleLength: 100,
  maxQuestionLength: 300,
  maxChoiceLength: 120,
  maxTypedAnswers: 10,          // accepted spellings per typed question
  maxTypedAnswerLength: 60,
  defaultSeconds: 20,
  minSeconds: 5,
  maxSeconds: 120,
};

// Multiple choice: "choices" plus "answer" = index of the right one (0 = first).
function validateChoices(raw, number) {
  const choices = Array.isArray(raw.choices) ? raw.choices.map(c => String(c).slice(0, LIMITS.maxChoiceLength)) : [];
  if (choices.length < LIMITS.minChoices || choices.length > LIMITS.maxChoices)
    throw new Error(`Question ${number}: needs 2–4 "choices"`);

  const answer = Number(raw.answer);
  if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)
    throw new Error(`Question ${number}: "answer" must be a choice index 0–${choices.length - 1}`);
  return { choices, answer };
}

// Typed answer ("type": "text"): "answers" lists every spelling that counts as correct.
function validateTypedAnswers(raw, number) {
  const answers = Array.isArray(raw.answers)
    ? raw.answers.map(a => String(a).trim().slice(0, LIMITS.maxTypedAnswerLength)).filter(Boolean) : [];
  if (!answers.length || answers.length > LIMITS.maxTypedAnswers)
    throw new Error(`Question ${number}: a typed question needs 1–${LIMITS.maxTypedAnswers} "answers"`);
  return { type: 'text', answers };
}

function validateQuestion(raw, number) {
  if (!raw || typeof raw.q !== 'string' || !raw.q.trim()) throw new Error(`Question ${number}: missing "q" text`);

  const type = raw.type == null || raw.type === '' || raw.type === 'choice' ? 'choice' : raw.type;
  if (type !== 'choice' && type !== 'text')
    throw new Error(`Question ${number}: "type" must be "text" (typed answer) or left out (multiple choice)`);
  const answerFields = type === 'text' ? validateTypedAnswers(raw, number) : validateChoices(raw, number);

  const time = Math.min(LIMITS.maxSeconds, Math.max(LIMITS.minSeconds, Number(raw.time) || LIMITS.defaultSeconds));

  // Optional picture shown with the question ("What is this?" style questions).
  const image = raw.image == null || raw.image === '' ? undefined : raw.image;
  if (image !== undefined && !isImageUrl(image))
    throw new Error(`Question ${number}: "image" must be a /img/... path or an http(s) address`);

  return { q: raw.q.trim().slice(0, LIMITS.maxQuestionLength), ...answerFields, time, ...(image && { image }) };
}

// Returns a clean { title, questions } or throws an Error whose message is shown to the host.
function validateQuiz(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.questions) || !raw.questions.length)
    throw new Error('Quiz needs a non-empty "questions" array');
  if (raw.questions.length > LIMITS.maxQuestions) throw new Error(`At most ${LIMITS.maxQuestions} questions`);
  return {
    title: String(raw.title || 'Quiz').slice(0, LIMITS.maxTitleLength),
    questions: raw.questions.map((question, index) => validateQuestion(question, index + 1)),
  };
}

function loadDefaultQuiz() {
  return validateQuiz(JSON.parse(fs.readFileSync(DEFAULT_QUIZ_PATH, 'utf8')));
}

module.exports = { validateQuiz, loadDefaultQuiz };
