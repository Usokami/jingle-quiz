// Guess the Price — host (projector) side.
// Self-contained: injects its own game card, screens and styles, and plugs into host.js through
// registerGame() (see common.js). The leaderboard between rounds and the final podium are host.js's
// shared #scoreboard / #podium screens. Relies on the host page's shared classes (.screen, .top, .wide,
// .circle, .count, .rows, .row, .gamecard, .backBtn) and on the server's price_* messages.
(() => {
  const timers = createTimerController();
  let sendToServer = () => {};

  // ----- Markup and styles -----
  document.head.append(el('style', {}, `
    .price-stage { display: flex; align-items: center; justify-content: center; gap: 48px; flex: 1; flex-wrap: wrap; }
    .price-item { background: #fff; color: #1a1a1a; border-radius: 22px; padding: 18px 26px 14px; text-align: center; box-shadow: 0 8px 0 rgba(0,0,0,.25); }
    .price-item img { width: min(48vh, 80vw); height: min(36vh, 60vw); object-fit: contain; display: block; }
    .price-item h2 { margin: 8px 0 0; font-size: clamp(1.4rem, 3.4vw, 2.6rem); }
    .price-side { display: flex; flex-direction: column; align-items: center; gap: 16px; min-width: 200px; }
    .price-side small { font-weight: 700; color: var(--muted); font-size: 1.2rem; }
    .price-actual { font-size: clamp(3rem, 11vw, 7.5rem); font-weight: 900; color: var(--gold); line-height: 1; }
    .price-closest-title { margin: 0; font-weight: 800; font-size: 1.4rem; color: var(--muted); }
    .price-closest .row { animation-delay: 0s; }
  `));

  document.querySelector('.games').insertAdjacentHTML('beforeend', `
    <button class="gamecard" id="pickPrice">
      <span class="ico">🏷️</span><h2>Guess the Price</h2>
      <p>A product appears — type your price guess. The closest guess scores the most.</p>
    </button>`);

  document.body.insertAdjacentHTML('beforeend', `
    <section class="screen" id="setupPrice" hidden style="justify-content:center">
      <h1 class="logo">🏷️ Guess the <span>Price</span></h1>
      <div class="card" style="width:min(460px,100%)">
        <label class="opts"><span style="font-weight:700">Number of rounds</span>
          <select id="priceRounds" class="field" style="font-size:1.1rem"></select></label>
        <button class="btn" id="createPrice">Create game</button>
        <button class="btn ghost backBtn">← Back</button>
        <p class="err" id="priceErr"></p>
      </div>
    </section>

    <section class="screen" id="priceRound" hidden>
      <div class="top wide">
        <span class="pill" id="priceNum"></span>
        <span class="pill">PIN <span id="pricePin"></span></span>
        <button class="btn ghost" id="priceSkip">Skip ⏭</button>
      </div>
      <div class="timerbar wide"><div id="priceBar"></div></div>
      <div class="price-stage wide">
        <div class="price-item pop"><img id="priceImg" alt=""><h2 id="priceName"></h2></div>
        <div class="price-side">
          <div class="big" id="priceReady" style="font-size:6rem"></div>
          <div class="circle" id="priceTime" hidden></div>
          <div class="count"><b id="priceAnswers">0</b>guesses</div>
        </div>
      </div>
    </section>

    <section class="screen" id="priceReveal" hidden>
      <div class="top wide">
        <span class="pill" id="priceRevealNum"></span>
        <button class="btn green" id="priceRevealNext">Next ▶</button>
      </div>
      <div class="price-stage wide">
        <div class="price-item"><img id="priceRevealImg" alt=""><h2 id="priceRevealName"></h2></div>
        <div class="price-side">
          <small>Actual price</small>
          <div class="price-actual pop" id="priceActual"></div>
          <small id="priceGuessedCount"></small>
        </div>
      </div>
      <p class="price-closest-title" id="priceClosestTitle">Closest guesses</p>
      <div class="rows wide price-closest" id="priceClosest" style="width:min(800px,100%);gap:8px"></div>
    </section>`);

  // ----- Setup screen -----
  // Round choices come from price.json via the server.
  fetch('/api/price').then(r => r.json()).then(config => {
    $('#priceRounds').replaceChildren(...config.roundOptions.map(rounds =>
      el('option', rounds === config.defaultRounds ? { value: rounds, selected: '' } : { value: rounds }, rounds + ' rounds')));
  }).catch(() => {});

  $('#pickPrice').onclick = () => show('setupPrice');
  $('#createPrice').onclick = () => sendToServer({ t: 'create', game: 'price', rounds: Number($('#priceRounds').value) });
  $('#priceSkip').onclick = $('#priceRevealNext').onclick = () => sendToServer({ t: 'next' });

  // ----- Helpers -----
  const formatPrice = (currency, amount) => currency + amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const roundLabel = m => `Round ${m.index + 1} of ${m.total}`;

  // Shows a product picture; a broken link just leaves the name visible.
  function setPicture(img, url) {
    img.style.visibility = '';
    img.onerror = () => { img.style.visibility = 'hidden'; };
    img.src = url;
  }

  // ----- Live screens -----
  function showRound(m) {
    timers.stop();
    $('#priceNum').textContent = roundLabel(m);
    $('#priceName').textContent = m.name;
    setPicture($('#priceImg'), m.imageUrl);
    $('#priceAnswers').textContent = '0';
    $('#priceTime').hidden = true;
    $('#priceReady').hidden = false;
    $('#priceBar').style.transform = 'scaleX(1)';
    show('priceRound');

    timers.afterReady(m.readyMs, $('#priceReady'), () => {
      $('#priceReady').hidden = true;
      $('#priceTime').hidden = false;
      timers.run($('#priceBar'), $('#priceTime'), m.timeMs, m.fullMs);
    });
  }

  function showReveal(m) {
    timers.stop();
    $('#priceRevealNum').textContent = roundLabel(m);
    $('#priceRevealName').textContent = m.name;
    setPicture($('#priceRevealImg'), m.imageUrl);
    $('#priceActual').textContent = formatPrice(m.currency, m.actualPrice);
    $('#priceGuessedCount').textContent = `${m.guessed} of ${m.players} guessed`;
    $('#priceClosestTitle').hidden = m.closest.length === 0;
    $('#priceClosest').replaceChildren(...m.closest.map((guess, i) => el('div', { class: 'row' },
      el('span', {}, `${i + 1}. ${guess.name}`),
      el('span', {}, formatPrice(m.currency, guess.guess), el('span', { class: 'pts' }, '+' + guess.points)))));
    show('priceReveal');
  }

  // ----- Message handling -----
  // Return true to consume a message; false lets the host page handle it too.
  const consumingHandlers = {
    price_round: showRound,
    price_reveal: showReveal,
  };
  const observingHandlers = {                 // react, but let host.js process the message as well
    error(m) { if (m.code !== 'password') $('#priceErr').textContent = m.msg; },   // password errors show on the home screen
    created(m) { $('#pricePin').textContent = m.pin; },
    answerCount(m) { $('#priceAnswers').textContent = `${m.n}/${m.total}`; },
    podium() { timers.stop(); },
    gone() { timers.stop(); },
  };

  registerGame({
    init(context) { sendToServer = context.send; },
    onMsg(m) {
      if (Object.hasOwn(consumingHandlers, m.t)) { consumingHandlers[m.t](m); return true; }
      if (Object.hasOwn(observingHandlers, m.t)) observingHandlers[m.t](m);
      return false;
    },
  });
})();
