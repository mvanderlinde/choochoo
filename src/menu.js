// The start screen (Play and Settings) and the grown-ups' settings dialog, with its PIN keypad.
import { settings, save, QUALITY_LEVELS, STIM_LEVELS, FUEL_MIN, FUEL_MAX } from './settings.js';

const LABEL = { off: 'Off', on: 'On', low: 'Low', medium: 'Medium', high: 'High', normal: 'Normal', less: 'Less', least: 'Least' };
const QUALITY_NOTE = {
  low: 'Smoothest on older tablets and phones: no shadows, fewer trees.',
  medium: 'A balance: softer shadows and a few less trees.',
  high: 'The full picture, for newer devices.',
};
const STIM_NOTE = {
  normal: 'Everything on: voices, horns, bells, flashing lights, weather and full speed.',
  less: 'Quieter, with a softer horn the train only blows when asked, softer bells, no bells for button mashing, a gentler top speed, lighter weather and slightly softer colours.',
  least: 'Calmest: quiet sounds, no voices, bells or ships\' horns, a soft horn only when asked, crossing lights that stay on instead of flashing, no rain, snow or falling leaves, slow and steady, and muted colours.',
};

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
// buttons answer on pointerdown (quick for little fingers, and no ghost clicks on touch screens)
function tap(btn, fn) {
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
  btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn(); } });
}

// startEl: the start overlay. onPlay: starts the game. onQualityChange: reloads with the new quality.
export function startMenu(startEl, { onPlay, onQualityChange, inGame = () => false }) {
  const loadedQuality = settings.quality;
  startEl.replaceChildren();
  startEl.append(el('div', 'title', '🚂 Choo Choo!'));
  const row = el('div', 'startBtns');
  const play = el('button', 'big play', '▶ Play');
  const gear = el('button', 'big gear', '⚙️ Settings');
  row.append(play, gear);
  startEl.append(row);
  tap(play, () => { if (!dialog) onPlay(); });
  tap(gear, () => openSettings());

  let dialog = null, keyHandler = null;
  function close() {
    dialog?.remove(); dialog = null;
    if (keyHandler) removeEventListener('keydown', keyHandler, true);
    keyHandler = null;
  }
  function show(panel) {
    if (!dialog) {
      dialog = el('div', '', null); dialog.id = 'settings';
      document.body.append(dialog);
    }
    dialog.replaceChildren(panel);
  }
  // all keys go to the dialog while it's open (none reach the game)
  function keys(fn) {
    if (keyHandler) removeEventListener('keydown', keyHandler, true);
    keyHandler = (e) => {
      if (e.target.tagName === 'INPUT') return; // (the fuel slider takes its own arrow keys)
      e.stopPropagation(); if (!e.metaKey && !e.ctrlKey) fn(e);
    };
    addEventListener('keydown', keyHandler, true);
  }

  function openSettings() {
    if (!settings.pin) return mainPanel();
    keypad('Grown-ups only', 'Enter the settings PIN', (code, again) => {
      if (code === settings.pin) mainPanel(); else again('Wrong PIN. Try again.');
    }, 'Forgot it? Open the game with ?resetpin added to the address.');
  }

  // a 4-digit keypad: done(code, again) gets each full code; again(message) clears it for another go
  function keypad(title, sub, done, foot, onCancel = null) {
    const panel = el('div', 'panel pinPanel');
    const x = el('button', 'x', '✕'); x.setAttribute('aria-label', 'Close');
    tap(x, () => cancel());
    const msg = el('p', 'sub', sub);
    const dots = el('div', 'dots');
    for (let i = 0; i < 4; i++) dots.append(el('span'));
    const pad = el('div', 'keypad');
    let code = '';
    const draw = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i < code.length));
    const again = (m) => {
      code = ''; draw(); msg.textContent = m; msg.classList.add('err');
      dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
    };
    const digit = (d) => {
      if (code.length >= 4) return;
      code += d; draw();
      if (code.length === 4) { const c = code; setTimeout(() => done(c, again), 150); }
    };
    const back = () => { code = code.slice(0, -1); draw(); };
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']) {
      const b = el('button', k === '' ? 'blank' : '', k);
      if (k === '⌫') { b.setAttribute('aria-label', 'Delete'); tap(b, back); } else if (k) tap(b, () => digit(k));
      else b.disabled = true;
      pad.append(b);
    }
    panel.append(x, el('h2', '', title), msg, dots, pad);
    if (foot) panel.append(el('p', 'foot', foot));
    show(panel);
    keys((e) => {
      if (/^\d$/.test(e.key)) digit(e.key);
      else if (e.key === 'Backspace') back();
      else if (e.key === 'Escape') cancel();
    });
    // closing the keypad goes back to the settings, or out of them if we were unlocking
    function cancel() { if (onCancel) onCancel(); else if (settings.pin && !unlocked) close(); else mainPanel(); }
  }
  let unlocked = false;

  function choice(levels, current, pick) {
    const g = el('div', 'seg');
    for (const lv of levels) {
      const b = el('button', lv === current ? 'sel' : '', LABEL[lv]);
      tap(b, () => pick(lv));
      g.append(b);
    }
    return g;
  }

  function mainPanel() {
    unlocked = true;
    const panel = el('div', 'panel');
    const x = el('button', 'x', '✕'); x.setAttribute('aria-label', 'Close');
    tap(x, finish);
    panel.append(x, el('h2', '', 'Settings'));

    panel.append(el('h3', '', 'Quality'));
    panel.append(choice(QUALITY_LEVELS, settings.quality, (lv) => { settings.quality = lv; save(); mainPanel(); }));
    panel.append(el('p', 'note', QUALITY_NOTE[settings.quality] + (inGame() ? ' Changing it starts the ride again.' : '')));

    panel.append(el('h3', '', 'Stimulation level'));
    panel.append(choice(STIM_LEVELS, settings.stim, (lv) => { settings.stim = lv; save(); mainPanel(); }));
    panel.append(el('p', 'note', STIM_NOTE[settings.stim]));

    panel.append(el('h3', '', 'Fuel'));
    panel.append(choice(['off', 'on'], settings.fuel ? 'on' : 'off', (v) => { settings.fuel = v === 'on'; save(); mainPanel(); }));
    if (settings.fuel) {
      panel.append(el('p', 'note', 'A fuel gauge runs down while you play. When it\'s empty, the ride ends at the next station or depot.'));
      const label = el('h3', '', '');
      const slider = el('input', 'slider');
      Object.assign(slider, { type: 'range', min: FUEL_MIN, max: FUEL_MAX, step: 1, value: settings.fuelMinutes });
      slider.setAttribute('aria-label', 'Fuel limit in minutes');
      const showLimit = () => { label.textContent = `Fuel limit: ${slider.value} minutes`; };
      showLimit();
      slider.addEventListener('input', () => { settings.fuelMinutes = Number(slider.value); save(); showLimit(); });
      const ends = el('div', 'sliderEnds');
      ends.append(el('span', '', `${FUEL_MIN} min`), el('span', '', `${FUEL_MAX} min`));
      panel.append(label, slider, ends);
    } else {
      panel.append(el('p', 'note', 'Play for as long as you like.'));
    }

    panel.append(el('h3', '', 'Settings PIN'));
    const pinRow = el('div', 'pinRow');
    if (settings.pin) {
      pinRow.append(el('span', 'note', 'On: the PIN is needed to open Settings, and to play again when the fuel runs out.'));
      const change = el('button', 'small', 'Change PIN'), off = el('button', 'small', 'Turn off');
      tap(change, () => newPin());
      tap(off, () => { settings.pin = null; save(); mainPanel(); });
      pinRow.append(change, off);
    } else {
      pinRow.append(el('span', 'note', 'Off: anyone can open Settings.'));
      const set = el('button', 'small', 'Set a PIN');
      tap(set, () => newPin());
      pinRow.append(set);
    }
    panel.append(pinRow);

    const done = el('button', 'big play done', 'Done');
    tap(done, finish);
    panel.append(done);
    show(panel);
    keys((e) => { if (e.key === 'Escape') finish(); });
  }

  function newPin() {
    keypad('New PIN', 'Pick 4 digits', (first) => {
      keypad('New PIN', 'Enter it again to check', (second, again) => {
        if (second !== first) return again('Those didn\'t match. Enter it again.');
        settings.pin = first; save(); mainPanel();
      });
    });
  }

  function finish() {
    unlocked = false;
    close();
    if (settings.quality !== loadedQuality) onQualityChange();
  }

  return {
    get open() { return !!dialog; },
    // the PIN, if one's set, before something only grown-ups should do (then onOk); ✕ or Escape backs out
    askPin(sub, onOk) {
      if (!settings.pin) return onOk();
      keypad('Grown-ups only', sub, (code, again) => {
        if (code === settings.pin) { close(); onOk(); } else again('Wrong PIN. Try again.');
      }, 'Forgot it? Open the game with ?resetpin added to the address.', close);
    },
  };
}
