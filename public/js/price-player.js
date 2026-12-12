// Guess the Price — player (phone) side.
// Self-contained: injects its own screens and styles, and plugs into play.js through registerGame()
// (see common.js). Relies on the player page's shared classes (.screen, .bar, .pill, .mark) and on the
// server's price_* messages. The final podium is play.js's shared #podium screen.
(() => {
  const timers = createTimerController();
  let sendToServer = () => {};

  // ----- Markup and styles -----
  document.head.append(el('style', {}, `
    .price-photo { width: min(86vw, 360px); height: min(26vh, 230px); object-fit: contain; background: #fff; border-radius: 18px; padding: 8px; display: block; }
    #priceGuess.screen { justify-content: flex-start; padding: 16px; gap: 10px; }
    #priceGuess h2, #priceReady h2 { margin: 0; font-size: 1.5rem; max-width: 600px; }
    .price-form { width: min(420px, 100%); display: flex; flex-direction: column; gap: 10px; }
    .price-input { position: relative; }
    .price-input span { position: absolute; left: 16px; top: 50%; transform: translateY(-50%); font-weight: 900; font-size: 1.4rem; color: #555; }
    .price-input input { padding-left: 44px; }
    #priceResult.good { background: linear-gradient(var(--green), #135d33); }
    #priceResult.bad { background: linear-gradient(var(--red), #7d1522); }
    .price-compare { display: flex; gap: 28px; justify-content: center; }
    .price-compare small { display: block; opacity: .85; font-weight: 700; }
    .price-compare b { font-size: 1.9rem; }
  `));

  document.body.insertAdjacentHTML('beforeend', `
    <section class="screen" id="priceReady" hidden>
      <p class="sub" id="priceReadyNum"></p>
      <img class="price-photo" id="priceReadyImg" alt="">
      <h2 id="priceReadyName"></h2>
      <p class="big pop" id="priceCount"></p>
    </section>

    <section class="screen" id="priceGuess" hidden>
      <div class="bar"><span id="priceGuessNum"></span><span class="pill" id="priceTimeLeft"></span></div>
      <div class="timerbar"><div id="priceGuessBar"></div></div>
      <img class="price-photo" id="priceGuessImg" alt="">
      <h2 id="priceGuessName"></h2>
      <form class="price-form" id="priceForm">
        <div class="price-input">
          <span id="priceCurrency"></span>
          <input class="field" id="priceInput" type="number" inputmode="decimal" step="any" min="0"
                 placeholder="Your guess" autocomplete="off" aria-label="Your price guess">
        </div>
        <button class="btn" id="priceSubmit">Lock in my guess</button>
        <p class="err" id="priceError"></p>
      </form>
    </section>

    <section class="screen" id="priceLocked" hidden>
      <div class="mark pop">🔒</div>
      <h2 style="margin:0">Guess locked in!</h2>
      <p class="big" id="priceLockedGuess" style="font-size:3rem"></p>
      <p class="sub">Waiting for the others…</p>
    </section>

    <section class="screen" id="priceResult" hidden>
      <div class="mark pop" id="priceResMark"></div>
      <h2 id="priceResTitle" style="margin:0;font-size:2rem"></h2>
      <div class="price-compare">
        <div><small>Actual price</small><b id="priceResActual"></b></div>
        <div><small>Your guess</small><b id="priceResGuess"></b></div>
      </div>
      <p id="priceResOff" style="margin:0;font-weight:700"></p>
      <span class="pill" id="priceResPoints"></span>
      <p class="sub" id="priceResRank"></p>
    </section>`);

  // ----- Helpers -----
  const formatPrice = (currency, amount) => currency + amount.toLocaleString('en-US', { maximumFractionDigits: 2 });

  function setPicture(img, url) {
    img.style.visibility = '';
    img.onerror = () => { img.style.visibility = 'hidden'; };
    img.src = url;
  }

  // How accurate the guess was: the points without the speed bonus (0 to 1000).
  const accuracyPoints = m => m.points - (m.bonus || 0);

  // How the result is described. Judged on accuracy only, so a quick answer never upgrades the label.
  function verdict(m) {
    const accuracy = accuracyPoints(m);
    if (m.guess === null) return { mark: '⌛', title: "Time's up" };
    if (accuracy >= 950) return { mark: '🎯', title: 'Spot on!' };
    if (accuracy >= 800) return { mark: '🔥', title: 'So close!' };
    if (accuracy >= 500) return { mark: '👍', title: 'Not bad' };
    return { mark: '😅', title: 'Way off' };
  }

  // ----- Guess form -----
  $('#priceForm').addEventListener('submit', event => {
    event.preventDefault();
    const text = $('#priceInput').value.trim();
    const guess = Number(text);
    if (!text || !Number.isFinite(guess) || guess < 0) { $('#priceError').textContent = 'Type a price, like 1250'; return; }
    $('#priceError').textContent = '';
    sendToServer({ t: 'guess', guess });
  });

  // ----- Screens -----
  function showRound(m) {
    timers.stop();
    const label = `${m.index + 1} / ${m.total}`;

    const openGuessing = () => {
      $('#priceGuessNum').textContent = label;
      $('#priceGuessName').textContent = m.name;
      setPicture($('#priceGuessImg'), m.imageUrl);
      $('#priceCurrency').textContent = m.currency;
      $('#priceInput').value = '';
      $('#priceError').textContent = '';
      show('priceGuess');
      $('#priceInput').focus();
      timers.run($('#priceGuessBar'), $('#priceTimeLeft'), m.timeMs, m.fullMs);
    };

    if (m.readyMs > 0) {
      $('#priceReadyNum').textContent = 'Round ' + label;
      $('#priceReadyName').textContent = m.name;
      setPicture($('#priceReadyImg'), m.imageUrl);
      show('priceReady');
    }
    timers.afterReady(m.readyMs, $('#priceCount'), openGuessing);
  }

  function showLocked(m) {
    timers.stop();
    $('#priceLockedGuess').textContent = formatPrice(m.currency, m.guess);
    show('priceLocked');
  }

  function showResult(m) {
    timers.stop();
    const { mark, title } = verdict(m);
    $('#priceResult').className = 'screen ' + (accuracyPoints(m) >= 500 ? 'good' : 'bad');
    $('#priceResMark').textContent = mark;
    $('#priceResTitle').textContent = title;
    $('#priceResActual').textContent = formatPrice(m.currency, m.actualPrice);
    $('#priceResGuess').textContent = m.guess === null ? '—' : formatPrice(m.currency, m.guess);
    $('#priceResOff').textContent = m.guess === null ? 'You did not guess in time'
      : m.offPercent === 0 ? 'Right on the money'
      : `${m.offPercent}% too ${m.guess > m.actualPrice ? 'high' : 'low'}`;
    $('#priceResPoints').textContent = '+' + m.points + ' points' + (m.bonus ? ` (incl. +${m.bonus} speed bonus)` : '');
    $('#priceResRank').textContent = `You're #${m.rank} of ${m.of}`;
    $('#meScore').textContent = m.score;
    show('priceResult');
  }

  // ----- Message handling -----
  const consumingHandlers = {
    price_round: showRound,
    price_locked: showLocked,
    price_result: showResult,
  };

  registerGame({
    init(context) { sendToServer = context.send; },

    // Return true to consume a message; false lets the player page handle it too.
    onMsg(m) {
      if (Object.hasOwn(consumingHandlers, m.t)) { consumingHandlers[m.t](m); return true; }
      if (['podium', 'kicked', 'cancelled'].includes(m.t)) timers.stop();
      return false;
    },
  });
})();
