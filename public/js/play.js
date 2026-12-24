// Player (phone) page: joins a game by PIN and renders each server message.
// Guess the Price's screens live in price-player.js and plug in through registerGame().
//
// Sections: configuration · state · network · join form · message handlers · question screens

// ===== Configuration =====
const SESSION_KEY_PREFIX = 'jq:';                          // localStorage: remembers who we are in each game
const PODIUM_MEDALS = ['trophy', 'silver', 'bronze'];
const PARTICIPATION_MEDAL = 'gift';
const MIN_STREAK_TO_SHOW = 2;

// ===== Saved session (so a refresh or dropped connection rejoins as the same player) =====
const sessionKey = gamePin => SESSION_KEY_PREFIX + gamePin;
const loadSession = gamePin => gamePin ? JSON.parse(localStorage.getItem(sessionKey(gamePin)) || 'null') : null;
const saveSession = (gamePin, value) => localStorage.setItem(sessionKey(gamePin), JSON.stringify(value));
const clearSession = gamePin => localStorage.removeItem(sessionKey(gamePin));

// ===== State =====
let pin = (new URLSearchParams(location.search).get('pin') || '').trim();
let session = loadSession(pin);        // { id, name } once the server has accepted us, else just { name }
let hasJoined = false;

// ===== Network =====
const connection = connect(rejoinIfSaved, onMessage);
const sendToServer = message => connection.send(message);
initGames({ send: sendToServer });

const avatarEditor = createAvatarEditor($('#avatarEditor'), avatar => {
  $('#meAvatar').src = avatarUrl(avatar);
  sendToServer({ t: 'avatar', avatar });
});

function rejoinIfSaved() {
  if (session) sendToServer({ t: 'join', pin, id: session.id, name: session.name, avatar: avatarEditor.get() });
}

// ===== Join form =====
$('#pin').value = pin;
(pin ? $('#name') : $('#pin')).focus();

$('#joinForm').addEventListener('submit', event => {
  event.preventDefault();
  pin = $('#pin').value.trim();
  const name = $('#name').value.trim();
  if (!pin) return $('#joinErr').textContent = 'Enter the game PIN';
  if (!name) return $('#joinErr').textContent = 'Pick a nickname';
  $('#joinErr').textContent = '';
  session = { name };
  sendToServer({ t: 'join', pin, name, avatar: avatarEditor.get() });
});

// ===== Message handlers (one per server message type) =====
const messageHandlers = {
  error(m) {
    if (!hasJoined) { session = null; clearSession(pin); show('join'); }   // join attempt rejected: back to the form
    $('#joinErr').textContent = m.msg;
  },

  joined(m) {
    hasJoined = true;
    session = { id: m.id, name: m.name };
    saveSession(m.pin, session);
    history.replaceState(null, '', '/play?pin=' + m.pin);
    $('#me').hidden = false;
    $('#meName').textContent = m.name;
    avatarEditor.set(m.avatar);                       // the server's copy is what everyone else sees
    $('#meAvatar').src = avatarUrl(avatarEditor.get());
    setTheme(m.game);                                // each game has its own look (themes.css)
    show('lobby');
  },

  question: showQuestion,

  answered: showAnswered,

  result(m) {
    const outcome = m.correct ? 'correct' : m.answered ? 'wrong' : 'noAnswer';
    $('#result').className = 'screen ' + (m.correct ? 'good' : 'bad');
    $('#resMark').textContent = { correct: '✅', wrong: '❌', noAnswer: '⌛' }[outcome];
    $('#resTitle').textContent = { correct: 'Correct!', wrong: 'Not quite', noAnswer: 'No answer' }[outcome];
    $('#resPoints').textContent = '+' + m.points + ' points';
    $('#resStreak').textContent = m.streak >= MIN_STREAK_TO_SHOW ? `🔥 Answer streak: ${m.streak}` : '';
    $('#resRank').textContent = `You're #${m.rank} of ${m.of}`;
    $('#resCorrect').textContent = m.correct ? '' : 'Correct answer: ' + m.correctText;
    $('#meScore').textContent = m.score;
    show('result');
  },

  wait() { show('wait'); },

  podium(m) {
    $('#podMark').replaceChildren(uiIcon(PODIUM_MEDALS[m.rank - 1] || PARTICIPATION_MEDAL, 'medal'));
    $('#podTitle').textContent = m.rank <= PODIUM_MEDALS.length ? `You placed #${m.rank}!` : `You finished #${m.rank} of ${m.of}`;
    $('#podScore').textContent = m.score + ' points';
    $('#meScore').textContent = m.score;
    clearSession(pin);
    show('podium');
  },

  kicked() { leaveGame('kicked'); },
  cancelled() { leaveGame('cancelled'); },       // host backed out of the lobby
};

// Stops reconnecting, forgets this game and shows a final screen.
function leaveGame(finalScreenId) {
  connection.stop();
  clearSession(pin);
  setTheme();
  $('#me').hidden = true;
  show(finalScreenId);
}

function onMessage(m) {
  if (dispatchGame(m)) return;            // a game module may consume it (price_*)
  const handler = messageHandlers[m.t];
  if (handler) handler(m);
}

// ===== Answering =====
// The "locked in" screen: the server's confirmation shows it, but so does the tap itself, so the phone reacts at once
// instead of waiting for a round trip on a busy network. If the server did not take the answer, the result screen that
// follows (or the question it replays after a reconnect) replaces it.
function showAnswered(m) {
  const typed = m.text !== undefined;                 // a typed answer shows what was typed
  $('#answeredSym').textContent = typed ? '' : SYMBOLS[m.choice];
  $('#answeredText').hidden = !typed;
  $('#answeredText').textContent = typed ? m.text : '';
  show('answered');
}

// Sends an answer and, only if it really went out, shows the locked-in screen straight away.
function submitAnswer(message, shown) {
  if (sendToServer(message)) showAnswered(shown);
}

// ===== Typed answers =====
$('#ansTextForm').addEventListener('submit', event => {
  event.preventDefault();
  const text = $('#ansTextInput').value.trim();
  if (!text) { $('#ansTextError').textContent = 'Type your answer first · พิมพ์คำตอบก่อน'; return; }
  $('#ansTextError').textContent = '';
  submitAnswer({ t: 'answer', text }, { text });
});

// ===== Question screens =====
function showQuestion(m) {
  $('#ansText').textContent = m.text;
  setPicture($('#ansImage'), m.image);
  const typed = m.type === 'text';                  // typed question: a text box instead of buttons
  $('#ansChoices').hidden = typed;
  $('#ansTextForm').hidden = !typed;
  if (typed) {
    $('#ansTextInput').value = '';
    $('#ansTextError').textContent = '';
  } else {
    const buttons = $('#ansChoices');
    buttons.replaceChildren(...m.choices.map((text, i) =>
      el('button', { class: 'choice c' + i, onclick: () => submitAnswer({ t: 'answer', choice: i }, { choice: i }) },
        el('span', { class: 'sym' }, SYMBOLS[i]), el('span', {}, text))));
    buttons.style.gridTemplateRows = m.choices.length > 2 ? '1fr 1fr' : '1fr';
  }
  show('answer');
  if (typed) $('#ansTextInput').focus();
}
