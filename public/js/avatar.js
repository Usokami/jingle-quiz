// Drawing avatars (host and phones). Needs vendor/avataaars.js, avatar-parts.js and common.js loaded first.
// The art is Avataaars by Pablo Stanley (free for personal and commercial use), see js/vendor/LICENSE.
// Computer science gear, in the same 280x280 coordinates as the Avataaars drawing.
const GEAR_ART = {
  headset: `<path d="M75 110C70-6 210-6 205 110" stroke="#262e33" stroke-width="11"/>
    <path d="M73 130Q76 172 121 165" stroke="#262e33" stroke-width="6" stroke-linecap="round"/>
    <rect x="114" y="156" width="22" height="16" rx="8" fill="#262e33"/>
    <rect x="60" y="92" width="28" height="50" rx="13" fill="#262e33"/><rect x="192" y="92" width="28" height="50" rx="13" fill="#262e33"/>
    <rect x="65" y="103" width="8" height="28" rx="4" fill="#3ee68a"/><rect x="207" y="103" width="8" height="28" rx="4" fill="#3ee68a"/>`,
  vrHeadset: `<rect x="70" y="102" width="140" height="16" fill="#3a444c"/>
    <rect x="86" y="84" width="108" height="54" rx="18" fill="#e8edf2" stroke="#262e33" stroke-width="5"/>
    <rect x="96" y="94" width="88" height="32" rx="12" fill="#262e33"/><path d="M106 110h22M152 110h22" stroke="#4fd8ff" stroke-width="7" stroke-linecap="round"/>`,
  laptop: `<rect x="66" y="188" width="148" height="80" rx="9" fill="#c9d1d9" stroke="#59636e" stroke-width="5"/>
    <path d="M122 213l-18 15 18 15M158 213l18 15-18 15M147 208l-14 40" stroke="#25557c" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="46" y="266" width="188" height="14" rx="6" fill="#8b959f"/>`,
  codeBubble: `<path d="M180 12h84a12 12 0 0 1 12 12v44a12 12 0 0 1-12 12h-52l-26 22 6-22h-12a12 12 0 0 1-12-12V24a12 12 0 0 1 12-12z" fill="#fff" stroke="#262e33" stroke-width="5"/>
    <path d="M200 31l-17 15 17 15M244 31l17 15-17 15M230 26l-16 40" stroke="#25557c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
  binary: `<g fill="#3ee68a" stroke="#0b3d22" stroke-width="5" paint-order="stroke" font-family="monospace" font-weight="bold" font-size="38" text-anchor="middle">
    <text x="34" y="52">1</text><text x="58" y="100">0</text><text x="28" y="152">1</text><text x="46" y="204">0</text>
    <text x="246" y="52">0</text><text x="222" y="100">1</text><text x="252" y="152">0</text><text x="234" y="204">1</text></g>`,
  idCard: `<path d="M106 196l34 40 34-40" stroke="#f5b700" stroke-width="9" stroke-linejoin="round"/>
    <rect x="108" y="230" width="64" height="46" rx="7" fill="#fff" stroke="#262e33" stroke-width="4"/>
    <rect x="108" y="230" width="64" height="12" rx="5" fill="#f5b700"/>
    <text x="140" y="268" fill="#262e33" font-family="sans-serif" font-weight="bold" font-size="25" text-anchor="middle">CS</text>`,
  bug: `<g transform="translate(184 54) rotate(35)">
    <path d="M-20-12l-16-10M-22 4h-19M-20 19l-16 11M20-12l16-10M22 4h19M20 19l16 11M-8-30l-9-14M8-30l9-14" stroke="#262e33" stroke-width="5" stroke-linecap="round"/>
    <circle cy="-22" r="14" fill="#262e33"/><ellipse cy="6" rx="24" ry="29" fill="#7ed957" stroke="#262e33" stroke-width="5"/>
    <path d="M0-20v54" stroke="#262e33" stroke-width="4"/><g fill="#262e33"><circle cx="-11" cy="-3" r="5"/><circle cx="11" cy="-3" r="5"/><circle cx="-11" cy="17" r="5"/><circle cx="11" cy="17" r="5"/></g></g>`,
};

const avatarCache = new Map();          // "0,3,1,..." -> data: URL, so a 300-player list is only drawn once

function avatarUrl(avatar) {
  const key = avatar.join();
  if (!avatarCache.has(key)) {
    const options = {};
    AVATAR_PARTS.forEach((part, i) => { options[part.key] = [part.values[avatar[i]]]; });
    const gear = GEAR_ART[options.gear[0]] || '';
    delete options.gear;
    for (const optional of ['facialHair', 'accessories']) {
      const none = options[optional][0] === 'none';
      options[optional + 'Probability'] = none ? 0 : 100;
      if (none) delete options[optional];
    }
    options.facialHairColor = options.hairColor;
    options.accessoriesColor = ['262e33'];
    options.clothingGraphic = ['deer'];
    avatarCache.set(key, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(drawAvataaars(options).replace(/<\/svg>\s*$/, gear + '</svg>')));
    if (avatarCache.size > 1000) avatarCache.delete(avatarCache.keys().next().value);
  }
  return avatarCache.get(key);
}

const avatarImage = (avatar, className = '') =>
  el('img', { class: ('avatar ' + className).trim(), src: avatarUrl(avatar), alt: '' });
