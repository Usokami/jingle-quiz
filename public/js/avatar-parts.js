// What an avatar can be made of. Used by the pages (drawing and editing) and by the server (checking what a phone sends).
// An avatar travels as a short list of numbers: one index into each part's `values`, in the order of AVATAR_PARTS.
(() => {
  const CLOTH_COLORS = ['ff5c5c', '25557c', '5199e4', '65c9ff', 'a7ffc4', 'ffffb1', 'ffafb9', 'ff488e', 'e6e6e6', '262e33'];

  // key = the Avataaars option name; 'none' leaves that part off; `color: true` parts are picked from swatches.
  const AVATAR_PARTS = [
    { key: 'skinColor', color: true, values: ['ffdbb4', 'edb98a', 'f8d25c', 'fd9841', 'd08b5b', 'ae5d29', '614335'] },
    { key: 'top', values: ['shortFlat', 'shortRound', 'shortCurly', 'shortWaved', 'theCaesar', 'sides', 'shaggy', 'frizzle',
      'bob', 'bun', 'curly', 'curvy', 'straight01', 'straight02', 'longButNotTooLong', 'miaWallace', 'bigHair', 'fro', 'dreads',
      'winterHat1', 'winterHat02', 'winterHat03', 'winterHat04', 'hat', 'turban', 'hijab'] },
    { key: 'hairColor', color: true, values: ['2c1b18', '4a312c', '724133', 'a55728', 'b58143', 'd6b370', 'ecdcbf', 'c93305', 'f59797', 'e8e1e1'] },
    { key: 'hatColor', color: true, values: CLOTH_COLORS },
    { key: 'eyes', values: ['default', 'happy', 'wink', 'hearts', 'surprised', 'squint', 'side', 'closed', 'eyeRoll', 'winkWacky', 'xDizzy'] },
    { key: 'mouth', values: ['smile', 'default', 'twinkle', 'tongue', 'eating', 'serious', 'grimace', 'screamOpen', 'disbelief', 'concerned'] },
    { key: 'facialHair', values: ['none', 'beardLight', 'beardMedium', 'beardMajestic', 'moustacheFancy', 'moustacheMagnum'] },
    { key: 'clothing', values: ['hoodie', 'shirtCrewNeck', 'shirtVNeck', 'shirtScoopNeck', 'collarAndSweater', 'blazerAndShirt',
      'blazerAndSweater', 'overall', 'graphicShirt'] },
    { key: 'clothesColor', color: true, values: CLOTH_COLORS },
    { key: 'accessories', values: ['none', 'round', 'prescription01', 'prescription02', 'wayfarers', 'sunglasses', 'kurt', 'eyepatch'] },
    // Computer science gear: not part of Avataaars, drawn on top by avatar.js. Keep new parts at the end (see cleanAvatar).
    { key: 'gear', values: ['none', 'headset', 'vrHeadset', 'laptop', 'codeBubble', 'binary', 'idCard', 'bug'] },
  ];

  // A clean copy of a valid avatar, otherwise null.
  // A character saved before `gear` existed is one number short: it keeps its look and gets no gear.
  const cleanAvatar = raw => {
    if (!Array.isArray(raw)) return null;
    const full = raw.length === AVATAR_PARTS.length - 1 ? [...raw, 0] : raw.slice();
    return full.length === AVATAR_PARTS.length
      && AVATAR_PARTS.every((part, i) => Number.isInteger(full[i]) && full[i] >= 0 && full[i] < part.values.length)
      ? full : null;
  };

  const randomAvatar = () => AVATAR_PARTS.map(part =>
    part.values[0] === 'none' && Math.random() < .7 ? 0 : Math.floor(Math.random() * part.values.length));

  const api = { AVATAR_PARTS, cleanAvatar, randomAvatar };
  if (typeof module === 'object') module.exports = api; else Object.assign(window, api);
})();
