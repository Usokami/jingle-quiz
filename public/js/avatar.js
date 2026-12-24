// Drawing avatars (host and phones). Needs vendor/avataaars.js, avatar-parts.js and common.js loaded first.
// The art is Avataaars by Pablo Stanley (free for personal and commercial use), see js/vendor/LICENSE.
const avatarCache = new Map();          // "0,3,1,..." -> data: URL, so a 300-player list is only drawn once

function avatarUrl(avatar) {
  const key = avatar.join();
  if (!avatarCache.has(key)) {
    const options = {};
    AVATAR_PARTS.forEach((part, i) => { options[part.key] = [part.values[avatar[i]]]; });
    for (const optional of ['facialHair', 'accessories']) {
      const none = options[optional][0] === 'none';
      options[optional + 'Probability'] = none ? 0 : 100;
      if (none) delete options[optional];
    }
    options.facialHairColor = options.hairColor;
    options.accessoriesColor = ['262e33'];
    options.clothingGraphic = ['deer'];
    avatarCache.set(key, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(drawAvataaars(options)));
    if (avatarCache.size > 1000) avatarCache.delete(avatarCache.keys().next().value);
  }
  return avatarCache.get(key);
}

const avatarImage = (avatar, className = '') =>
  el('img', { class: ('avatar ' + className).trim(), src: avatarUrl(avatar), alt: '' });
