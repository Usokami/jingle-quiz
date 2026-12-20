// Guess the Price — host (projector) side.
// Self-contained: injects its own game card, screens and styles, and plugs into host.js through
// registerGame() (see common.js). The leaderboard between rounds and the final podium are host.js's
// shared #scoreboard / #podium screens. Relies on the host page's shared classes (.screen, .top, .wide,
// .circle, .count, .rows, .row, .gamecard) and on the server's price_* messages.
(() => {
  const timers = createTimerController();
  let sendToServer = () => {};
  let endGame = () => {};

  // ----- Markup and styles -----
  document.head.append(el('style', {}, `
    .price-stage { display: flex; align-items: center; justify-content: center; gap: 40px; flex-wrap: wrap; }
    .price-item { background: #fff; color: #1a1a1a; border-radius: 22px; padding: 18px 26px 14px; text-align: center; box-shadow: 0 8px 0 rgba(0,0,0,.25); }
    .price-item img { width: min(48vh, 80vw); height: min(36vh, 60vw); object-fit: contain; display: block; }
    .price-item h2 { margin: 8px 0 0; font-size: clamp(1.4rem, 3.4vw, 2.6rem); }
    .price-side { display: flex; flex-direction: column; align-items: center; gap: 16px; min-width: 200px; }
    .price-side small { font-weight: 700; color: var(--muted); font-size: 1.2rem; }
    .price-actual { font-size: clamp(3rem, 11vw, 7.5rem); font-weight: 900; color: var(--gold); line-height: 1; }
    .price-closest-title { margin: 0; font-weight: 800; font-size: 1.4rem; color: var(--muted); }
    .price-closest .row { animation-delay: 0s; }
    .price-closest-box { min-width: min(340px, 100%); }
    #priceReveal .price-item { padding: 12px 18px 10px; }
    #priceReveal .price-item img { width: var(--price-pic); height: var(--price-pic); }
    #priceReveal .price-item h2 { font-size: clamp(1.2rem, 2.4vw, 1.9rem); }
    #priceReveal .price-actual { font-size: clamp(2.6rem, 7vw, 5rem); }
    #priceReveal .chart-bar { height: clamp(50px, 12vh, 150px); }
    #priceReveal .chart-tile { min-height: 64px; }
    /* Round and reveal share one layout so the picture stays put: picture in the middle of the screen,
       timer / actual price on its left, guess count / closest guesses on its right. --price-pic is the picture's side. */
    #priceRound, #priceReveal { --price-pic: clamp(240px, min(100vh - 340px, 44vw), 860px); }
    #priceReveal { --price-pic: clamp(160px, min(100vh - 640px, 30vw), 520px); }
    #priceRound .price-stage, #priceReveal .price-stage { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 32px; align-items: center; width: min(1500px, 100%); }
    #priceRound .price-item img { width: var(--price-pic); height: var(--price-pic); }
    #priceRound .price-item h2 { font-size: clamp(1.6rem, 3.4vh, 2.8rem); }
    #priceReveal .price-closest-box { min-width: 0; }
    @media (max-width: 900px) {
      #priceRound, #priceReveal { --price-pic: clamp(200px, 70vw, 420px); }
      #priceRound .price-stage, #priceReveal .price-stage { grid-template-columns: minmax(0, 1fr); justify-items: center; }
      #priceRound .price-item, #priceReveal .price-item { order: -1; }
      #priceReveal .price-closest-box { min-width: min(340px, 100%); }
    }
    .price-closest-box .row { padding: 8px 16px; font-size: 1.15rem; border-radius: 10px; }
    .price-closest-box .row .pts { font-size: .85rem; margin-left: 6px; }
  `));

  document.querySelector('.games').insertAdjacentHTML('beforeend', `
    <button class="gamecard theme-card-market" id="pickPrice">
      <h2>กาดม่วนก๊วนCS</h2>
      <p>A product appears — type your price guess. The closest guess scores the most.</p>
    </button>`);

  document.body.insertAdjacentHTML('beforeend', `
    <section class="screen" id="priceRound" hidden>
      <div class="top wide">
        <button class="btn danger" id="priceEnd">End game</button>
        <span class="top-info"><span class="pill">PIN <span id="pricePin"></span></span><span class="pill round-badge" id="priceNum"></span></span>
        <button class="btn ghost" id="priceSkip">Skip</button>
      </div>
      <div class="timerbar wide"><div id="priceBar"></div></div>
      <div class="price-stage wide">
        <div class="price-side">
          <div class="big" id="priceReady" style="font-size:6rem"></div>
          <div class="circle" id="priceTime" hidden></div>
        </div>
        <div class="price-item pop"><img id="priceImg" alt=""><h2 id="priceName"></h2></div>
        <div class="price-side">
          <div class="count"><b id="priceAnswers">0</b>guesses</div>
        </div>
      </div>
    </section>

    <section class="screen" id="priceReveal" hidden>
      <div class="top wide">
        <button class="btn danger" id="priceRevealEnd">End game</button>
        <span class="pill round-badge" id="priceRevealNum"></span>
        <button class="btn green" id="priceRevealNext">Next</button>
      </div>
      <div class="price-stage wide">
        <div class="price-side">
          <small>Actual price</small>
          <div class="price-actual pop" id="priceActual"></div>
          <small id="priceGuessedCount"></small>
        </div>
        <div class="price-item"><img id="priceRevealImg" alt=""><h2 id="priceRevealName"></h2></div>
        <div class="price-closest-box">
          <p class="price-closest-title" id="priceClosestTitle">Closest guesses</p>
          <div class="rows price-closest" id="priceClosest"></div>
        </div>
      </div>
      <div class="chart wide" id="priceChart"></div>
    </section>`);

  // ----- Choosing the game creates it straight away (rounds come from price.json) -----
  $('#pickPrice').onclick = () => sendToServer({ t: 'create', game: 'price' });
  $('#priceSkip').onclick = $('#priceRevealNext').onclick = () => sendToServer({ t: 'next' });
  $('#priceEnd').onclick = $('#priceRevealEnd').onclick = () => endGame();

  // ----- Helpers -----
  const formatPrice = (currency, amount) => currency + amount.toLocaleString('en-US', { maximumFractionDigits: 2 });

  // ----- Live screens -----
  function showRound(m) {
    timers.stop();
    $('#priceNum').textContent = 'Round ' + (m.index + 1);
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
    $('#priceRevealNum').textContent = 'Round ' + (m.index + 1);
    $('#priceRevealName').textContent = m.name;
    setPicture($('#priceRevealImg'), m.imageUrl);
    $('#priceActual').textContent = formatPrice(m.currency, m.actualPrice);
    $('#priceGuessedCount').textContent = `${m.guessed} of ${m.players} guessed`;
    $('#priceClosestTitle').hidden = m.closest.length === 0;
    const bands = [
      { label: 'Within 10%', sub: 'ใกล้มาก', className: 'ok', mark: '✔' },
      { label: '10–25% off', sub: 'คลาด 10–25%', className: 'near' },
      { label: '25–50% off', sub: 'คลาด 25–50%', className: 'far' },
      { label: '50%+ off', sub: 'คลาดเกิน 50%', className: 'bad' },
    ];
    renderChart($('#priceChart'), [
      ...bands.map((band, i) => ({ ...band, count: m.bands[i], highlight: i === 0, dim: i !== 0 })),
      { label: 'No guess', sub: 'ไม่ได้ทาย', count: m.players - m.guessed, className: 'none', dim: true },
    ], { total: m.players });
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
    created(m) { $('#pricePin').textContent = m.pin; },
    answerCount(m) { $('#priceAnswers').textContent = `${m.n}/${m.total}`; },
    podium() { timers.stop(); },
    gone() { timers.stop(); },
  };

  registerGame({
    init(context) { sendToServer = context.send; endGame = context.endGame; },
    onMsg(m) {
      if (Object.hasOwn(consumingHandlers, m.t)) { consumingHandlers[m.t](m); return true; }
      if (Object.hasOwn(observingHandlers, m.t)) observingHandlers[m.t](m);
      return false;
    },
  });
})();
