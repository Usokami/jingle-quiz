// The phone's "dress up your character" panel, shown in the lobby while waiting for the host.
const AVATAR_KEY = 'jq:avatar';                      // localStorage: the same character in the next game
const AVATAR_TABS = [
  { label: '🙂 Face', parts: { skinColor: 'Skin', eyes: 'Eyes', mouth: 'Mouth', facialHair: 'Beard' } },
  { label: '🎩 Hair & hats', parts: { top: 'Style', hairColor: 'Hair colour', hatColor: 'Hat colour' } },
  { label: '👕 Clothes', parts: { clothing: 'Outfit', clothesColor: 'Colour' } },
  { label: '👓 Glasses', parts: { accessories: 'Glasses' } },
  { label: '💻 CS', parts: { gear: 'Computer science gear' } },
];

const savedAvatar = () => {
  try { return cleanAvatar(JSON.parse(localStorage.getItem(AVATAR_KEY))) || randomAvatar(); } catch { return randomAvatar(); }
};

// onChange(avatar) is called after every tap. Returns { get, set }.
function createAvatarEditor(container, onChange) {
  let avatar = savedAvatar();
  let tab = 0;
  localStorage.setItem(AVATAR_KEY, JSON.stringify(avatar));

  const preview = avatarImage(avatar, 'avatar-preview');
  const tabs = el('div', { class: 'avatar-tabs' });
  const options = el('div', { class: 'avatar-options' });
  const dice = el('button', { class: 'btn ghost avatar-dice', type: 'button', onclick: () => change(randomAvatar()) }, '🎲 Random');
  container.replaceChildren(preview, dice, tabs, options);

  function change(next) {
    avatar = next;
    localStorage.setItem(AVATAR_KEY, JSON.stringify(avatar));
    render();
    onChange(avatar);
  }

  function optionButton(part, index, value, label) {
    const chosen = avatar[index] === value;
    const next = avatar.slice();
    next[index] = value;
    const button = el('button', {
      type: 'button', class: (part.color ? 'swatch' : 'thumb') + (chosen ? ' chosen' : ''),
      'aria-label': `${label}: ${part.values[value]}`, 'aria-pressed': String(chosen), onclick: () => change(next),
    });
    if (part.color) button.style.background = '#' + part.values[value];
    else button.append(avatarImage(next));
    return button;
  }

  function render() {
    preview.src = avatarUrl(avatar);
    tabs.replaceChildren(...AVATAR_TABS.map((t, i) => el('button', {
      type: 'button', class: i === tab ? 'chosen' : '', onclick: () => { tab = i; render(); options.scrollTop = 0; },
    }, t.label)));
    const scroll = options.scrollTop;
    options.replaceChildren(...Object.entries(AVATAR_TABS[tab].parts).flatMap(([key, label]) => {
      const index = AVATAR_PARTS.findIndex(part => part.key === key);
      const part = AVATAR_PARTS[index];
      return [el('h3', {}, label), el('div', { class: 'avatar-row' }, ...part.values.map((_, v) => optionButton(part, index, v, label)))];
    }));
    options.scrollTop = scroll;
  }

  render();
  return {
    get: () => avatar,
    set(next) { const clean = cleanAvatar(next); if (clean && clean.join() !== avatar.join()) { avatar = clean; render(); } },
  };
}
