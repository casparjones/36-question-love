import { QUESTIONS } from './questions.js';
import { BROKERS, openSync, syncMode } from './sync.js';
import * as sound from './sound.js';

// Ablauf als Schrittfolge: 0 = Spielregeln, 1–36 = Fragen, 37 = Vorbereitung
// Blickkontakt, 38 = Timer. Jedes Gerät meldet, wie viele Schritte es bestätigt
// hat (ack). Der gemeinsame Schritt ist das Minimum beider Werte – es geht also
// erst weiter, wenn beide bestätigt haben.
const LAST_QUESTION = QUESTIONS.length;
const STEP_GAZE = LAST_QUESTION + 1;
const STEP_TIMER = LAST_QUESTION + 2;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const STORE_KEY = '36love';
const NAME_KEY = '36love:name';
const NAME_MAX = 24;
const LEAD_MS = 3000;
// So lange bleiben beide Daumen sichtbar, bevor die nächste Ansicht kommt.
const CHEER_MS = 1500;
// Jedes Gerät meldet sich regelmäßig. Bleibt das Gegenüber länger still, gilt
// seine Verbindung als verloren.
const BEAT_MS = 4000;
const PEER_TIMEOUT_MS = 14000;

const params = new URLSearchParams(location.search);
// ?t=10 verkürzt den Timer zum Ausprobieren auf 10 Sekunden.
const testSeconds = parseInt(params.get('t'), 10);
const TIMER_MS = (testSeconds > 0 && testSeconds <= 3600 ? testSeconds : 240) * 1000;

const el = {
  body: document.body,
  bar: document.getElementById('bar'),
  barCount: document.getElementById('bar-count'),
  barRound: document.getElementById('bar-round'),
  stage: document.getElementById('stage'),
  dock: document.getElementById('dock'),
  pair: document.getElementById('pair'),
  status: document.getElementById('status'),
  confirm: document.getElementById('confirm'),
  leave: document.getElementById('leave'),
  legendPeer: document.querySelector('.legend-peer'),
  net: document.getElementById('net'),
  theme: document.querySelector('meta[name="theme-color"]'),
};

const state = {
  phase: 'start', // start | invited | connecting | session | error
  invite: '', // Raumcode aus dem Einladungslink
  name: '',
  peerName: '',
  error: '',
  joinError: '',
  online: true,
  denied: false,
  full: false,
  room: '',
  me: '',
  host: false,
  ack: 0,
  peerId: null,
  peerAck: 0,
  peerLeft: false, // das Gegenüber hat die Runde ausdrücklich beendet
  peerAway: false, // das Gegenüber hat die Seite geschlossen oder neu geladen
  timerStart: 0,
  rang: false,
};

let sync = null;
let viewKey = '';
let ticker = null;
let chimed = false;
let wakeLock = null;
let leaveArmed = null;
let shownStep = null;
let cheerTimer = null;
let pulse = null;
let peerSeen = 0; // wann zuletzt ein neues Lebenszeichen ankam
let peerBeat;

// ------------------------------------------------------------ Hilfen

function randomChars(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

function normalizeCode(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function isValidCode(code) {
  return code.length === 7 && [...code].every((c) => ALPHABET.includes(c));
}

function prettyCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function shareUrl() {
  const url = new URL(location.origin + location.pathname);
  url.searchParams.set('r', state.room);
  if (params.has('t')) url.searchParams.set('t', params.get('t'));
  return url.toString();
}

function setUrlRoom(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('r', code);
  else url.searchParams.delete('r');
  history.replaceState(null, '', url);
}

function cleanName(input) {
  return String(input || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

// Der eigene Name bleibt auf dem Gerät gespeichert und ist beim nächsten Mal vorausgefüllt.
function rememberName(name) {
  state.name = cleanName(name);
  try {
    localStorage.setItem(NAME_KEY, state.name);
  } catch (_) {}
}

function recallName() {
  try {
    return cleanName(localStorage.getItem(NAME_KEY));
  } catch (_) {
    return '';
  }
}

function peerLabel(capital) {
  return state.peerName || (capital ? 'Dein Gegenüber' : 'dein Gegenüber');
}

function nameField() {
  return `
    <div class="field">
      <label class="field-label" for="name">Wie heißt du?</label>
      <input class="input" id="name" name="name" type="text" autocomplete="given-name" autocapitalize="words" spellcheck="false" maxlength="${NAME_MAX}" placeholder="Dein Vorname" value="${escapeHtml(state.name)}">
    </div>`;
}

function readName() {
  const input = document.getElementById('name');
  if (input) rememberName(input.value);
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Pro Tab gespeichert: übersteht ein Neuladen, und zwei Tabs im selben Browser
// bleiben zwei getrennte Teilnehmer.
function save() {
  if (state.phase !== 'session') return;
  const { room, me, host, ack, peerId, peerAck, peerName, timerStart, rang } = state;
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify({ room, me, host, ack, peerId, peerAck, peerName, timerStart, rang }));
  } catch (_) {}
}

function loadSaved() {
  try {
    return JSON.parse(sessionStorage.getItem(STORE_KEY)) || null;
  } catch (_) {
    return null;
  }
}

function clearSaved() {
  try {
    sessionStorage.removeItem(STORE_KEY);
  } catch (_) {}
}

async function keepAwake() {
  if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
    });
  } catch (_) {}
}

function step() {
  return state.peerId ? Math.min(state.ack, state.peerAck) : -1;
}

// ------------------------------------------------------------ Sitzung

function publish(extra) {
  if (!sync) return;
  sync.publish({
    v: 1,
    name: state.name,
    ack: state.ack,
    peer: state.peerId,
    seen: state.peerAck,
    beat: Date.now(), // Lebenszeichen: ändert sich mit jeder Meldung
    ...extra,
  });
}

function peerQuiet() {
  return Date.now() - peerSeen > PEER_TIMEOUT_MS;
}

// Der Browser bemerkt fehlendes Netz meist früher als die Sync-Verbindung.
function selfOnline() {
  return state.online && navigator.onLine !== false;
}

// Ist die eigene Verbindung weg, sagt die Stille nichts über das Gegenüber.
function peerGone() {
  return Boolean(state.peerId) && (state.peerAway || (selfOnline() && peerQuiet()));
}

function beat() {
  if (state.phase !== 'session') return;
  if (viewKey !== 'done') publish();
  render();
}

function onPeer(id, data) {
  if (state.phase !== 'session') return;
  if (data.will === true) {
    // Vom Broker statt vom Gerät: die Verbindung des Gegenübers ist abgerissen.
    // Die Meldung trägt keinen Stand; das nächste Lebenszeichen hebt sie auf.
    if (id === state.peerId && !state.peerAway && !state.peerLeft) {
      state.peerAway = true;
      render();
    }
    return;
  }
  const ack = Number.isInteger(data.ack) ? Math.max(0, Math.min(STEP_TIMER, data.ack)) : 0;
  const left = data.left === true;
  const away = data.away === true;
  let changed = false;
  let presence = false;

  if (!state.peerId) {
    // Das erste Gerät, das noch frei ist oder uns schon kennt, wird unser Gegenüber.
    if (data.peer && data.peer !== state.me) return;
    if (left || away) return; // Überbleibsel von jemandem, der schon gegangen ist
    state.peerId = id;
    changed = true;
  } else if (id !== state.peerId) {
    return; // drittes Gerät im Raum – ignorieren
  } else if (data.peer && data.peer !== state.me) {
    // Unser Gegenüber ist bereits mit einem anderen Gerät verbunden.
    state.full = true;
    render();
    return;
  }

  if (data.beat !== peerBeat) {
    peerBeat = data.beat;
    if (peerQuiet()) presence = true;
    peerSeen = Date.now();
  }
  if (left !== state.peerLeft || away !== state.peerAway) {
    state.peerLeft = left;
    state.peerAway = away;
    presence = true;
  }

  if (ack > state.peerAck) {
    state.peerAck = ack;
    changed = true;
  }
  const name = cleanName(data.name);
  const renamed = name !== state.peerName;
  state.peerName = name;
  if (changed) {
    save();
    publish();
    render();
  } else if (renamed) {
    save();
    render(true);
  } else {
    if (presence) render();
    // Das Gegenüber hat unseren Stand noch nicht – erneut senden.
    if (data.seen !== state.ack && !left && !away) publish();
  }
}

function onStatus(status) {
  const wasOnline = state.online;
  state.denied = status === 'denied';
  state.online = status === 'online';
  // Nach einer eigenen Unterbrechung dem Gegenüber Zeit für ein Lebenszeichen geben.
  if (state.online && !wasOnline) peerSeen = Date.now();
  render();
}

async function startSession({ room, host, saved }) {
  state.phase = 'connecting';
  state.error = '';
  state.full = false;
  render();

  const me = saved ? saved.me : randomChars(10);
  const brokerIndex = room ? ALPHABET.indexOf(room[6]) % BROKERS.length : null;
  const roomId = room ? room.slice(0, 6) : randomChars(6);

  try {
    sync = await openSync({ room: roomId, me, brokerIndex, onPeer, onStatus });
  } catch (err) {
    state.phase = 'error';
    state.error =
      syncMode() === 'firebase'
        ? 'Die Firebase-Datenbank ist nicht erreichbar. Prüfe die Adresse in config.js und die Zugriffsregeln.'
        : 'Die Verbindung konnte nicht aufgebaut werden. Prüfe deine Internetverbindung.';
    state.pending = { room, host, saved };
    render();
    return;
  }

  Object.assign(state, {
    phase: 'session',
    online: true,
    denied: false,
    room: room || roomId + ALPHABET[sync.brokerIndex],
    me,
    host,
    ack: saved ? saved.ack : 0,
    peerId: saved ? saved.peerId : null,
    peerAck: saved ? saved.peerAck : 0,
    peerName: saved ? saved.peerName || '' : '',
    peerLeft: false,
    peerAway: false,
    timerStart: saved ? saved.timerStart : 0,
    rang: saved ? saved.rang : false,
  });
  peerSeen = Date.now();
  peerBeat = undefined;
  clearInterval(pulse);
  pulse = setInterval(beat, BEAT_MS);
  setUrlRoom(state.room);
  save();
  publish();
  keepAwake();
  render();
}

function leaveSession() {
  // Dem Gegenüber Bescheid geben, bevor die Verbindung endet.
  if (sync && state.phase === 'session' && state.peerId) publish({ left: true });
  if (sync) sync.close();
  sync = null;
  clearInterval(pulse);
  pulse = null;
  clearSaved();
  clearInterval(ticker);
  ticker = null;
  clearTimeout(cheerTimer);
  cheerTimer = null;
  shownStep = null;
  chimed = false;
  sound.release();
  Object.assign(state, {
    phase: 'start',
    error: '',
    joinError: '',
    full: false,
    online: true,
    denied: false,
    room: '',
    invite: '',
    peerId: null,
    peerName: '',
    ack: 0,
    peerAck: 0,
    peerLeft: false,
    peerAway: false,
    timerStart: 0,
    rang: false,
  });
  setUrlRoom('');
  render();
}

function confirmStep() {
  sound.unlock();
  keepAwake();
  const current = step();
  if (current < 0 || current >= STEP_TIMER || state.ack > current) return;
  state.ack = current + 1;
  save();
  publish();
  render();
}

// ------------------------------------------------------------ Timer

function ensureTimer() {
  if (!state.timerStart) {
    // Beide Geräte erfahren fast gleichzeitig, dass beide bereit sind.
    state.timerStart = Date.now() + LEAD_MS;
    save();
  }
  sound.hold();
  if (!ticker) ticker = setInterval(tick, 200);
}

function tick() {
  const now = Date.now();
  const end = state.timerStart + TIMER_MS;

  if (now >= end) {
    clearInterval(ticker);
    ticker = null;
    if (!state.rang) {
      state.rang = true;
      save();
      sound.gong();
    }
    sound.release();
    render();
    return;
  }

  if (now >= state.timerStart && !chimed) {
    chimed = true;
    // Nur läuten, wenn der Start gerade eben war (nicht nach einem Neuladen).
    if (now - state.timerStart < 1500) sound.chime();
  }
  paintTimer();
}

function paintTimer() {
  const time = document.getElementById('timer-time');
  if (!time) return;
  const now = Date.now();
  const ring = document.getElementById('timer-ring');
  const note = document.getElementById('timer-note');
  const hint = document.getElementById('timer-hint');
  const circumference = 2 * Math.PI * 92;

  if (now < state.timerStart) {
    time.textContent = String(Math.ceil((state.timerStart - now) / 1000));
    note.textContent = 'Gleich geht es los. Legt die Geräte zur Seite.';
    ring.style.strokeDashoffset = '0';
  } else {
    const left = Math.max(0, state.timerStart + TIMER_MS - now);
    const seconds = Math.ceil(left / 1000);
    time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    note.textContent = 'Schaut euch schweigend in die Augen.';
    ring.style.strokeDashoffset = String(circumference * (1 - left / TIMER_MS));
  }
  hint.hidden = sound.isUnlocked();
}

// ------------------------------------------------------------ Ansichten

// Der angezeigte Schritt folgt dem gemeinsamen Schritt mit kurzer Verzögerung:
// Haben beide bestätigt, bleiben erst beide Daumen stehen, dann geht es weiter.
function displayStep() {
  const real = step();
  if (state.phase !== 'session') {
    shownStep = null;
    return real;
  }
  if (shownStep === null || shownStep < 0 || real <= shownStep) {
    shownStep = real;
    return real;
  }
  if (!cheerTimer) {
    cheerTimer = setTimeout(() => {
      cheerTimer = null;
      shownStep = step();
      render();
    }, CHEER_MS);
  }
  return shownStep;
}

function currentView(s) {
  if (state.phase !== 'session') return state.phase;
  if (state.full) return 'full';
  if (s < 0) return state.host ? 'lobby-host' : 'lobby-guest';
  // Während Timer und Abschluss liegen die Geräte beiseite – dort nicht stören.
  if (s <= STEP_GAZE) {
    if (state.peerLeft) return 'peer-left';
    if (peerGone()) return 'peer-lost';
  }
  if (s === 0) return 'intro';
  if (s <= LAST_QUESTION) return `q${s}`;
  if (s === STEP_GAZE) return 'gaze';
  return Date.now() >= (state.timerStart || Infinity) + TIMER_MS ? 'done' : 'timer';
}

function toneFor(view) {
  if (view === 'gaze' || view === 'timer' || view === 'done') return 'deep';
  if (view[0] === 'q' && /^q\d+$/.test(view)) {
    return ['dawn', 'dusk', 'night'][QUESTIONS[Number(view.slice(1)) - 1].round];
  }
  return 'dawn';
}

// Zwei Hälften desselben Herzens, entlang eines gezackten Risses getrennt.
function brokenHeart() {
  const shape = `
        <polygon points="48,102 100,154 152,102 128,78 100,78 72,78"/>
        <circle cx="72" cy="78" r="34"/>
        <circle cx="128" cy="78" r="34"/>`;
  const crack = '100,0 100,44 109,68 93,90 106,112 96,132 100,156 100,200';
  return `
    <svg class="heart heart-broken" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id="heart-cut-me"><polygon points="0,0 ${crack} 0,200"/></clipPath>
        <clipPath id="heart-cut-peer"><polygon points="200,0 ${crack} 200,200"/></clipPath>
      </defs>
      <g class="heart-half is-me"><g clip-path="url(#heart-cut-me)">${shape}
      </g></g>
      <g class="heart-half is-peer"><g clip-path="url(#heart-cut-peer)">${shape}
      </g></g>
    </svg>`;
}

const templates = {
  start: () => `
    <h1 class="title">36 Fragen zum Verlieben</h1>
    <p class="lead">Zwei Menschen, zwei Geräte, 36 Fragen – und am Ende vier Minuten, in denen ihr euch nur anseht. Nach dem Experiment des Psychologen Arthur Aron.</p>
    ${nameField()}
    <div class="actions">
      <button class="btn" type="button" data-action="create">Raum öffnen</button>
    </div>
    <form class="or" data-action="join" novalidate>
      <label class="field-label" for="code">Dein Gegenüber hat schon einen Raum geöffnet?</label>
      <div class="join">
        <input id="code" name="code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="Code eingeben">
        <button class="btn btn-outline" type="submit">Beitreten</button>
      </div>
      <p class="error" id="join-error" role="alert" ${state.joinError ? '' : 'hidden'}>${escapeHtml(state.joinError)}</p>
    </form>`,

  invited: () => `
    <h1 class="heading">Du bist zu 36 Fragen eingeladen</h1>
    <p class="lead">Ihr beantwortet sie zu zweit, jede Person auf ihrem eigenen Gerät. Am Ende seht ihr euch vier Minuten lang in die Augen.</p>
    <form class="stack" data-action="accept" novalidate>
      ${nameField()}
      <div class="actions">
        <button class="btn" type="submit">Beitreten</button>
      </div>
    </form>`,

  connecting: () => `
    <h1 class="heading waiting">Verbindung wird aufgebaut</h1>`,

  error: () => `
    <h1 class="heading">Keine Verbindung</h1>
    <p class="lead">${escapeHtml(state.error)}</p>
    <div class="actions">
      <button class="btn" type="button" data-action="retry">Erneut versuchen</button>
      <button class="quiet" type="button" data-action="leave">Zurück zum Anfang</button>
    </div>`,

  full: () => `
    <h1 class="heading">Dieser Raum ist schon besetzt</h1>
    <p class="lead">Hier sind bereits zwei Geräte verbunden. Öffnet gemeinsam einen neuen Raum.</p>
    <div class="actions">
      <button class="btn" type="button" data-action="leave">Zurück zum Anfang</button>
    </div>`,

  'peer-left': () => `
    ${brokenHeart()}
    <h1 class="heading">${escapeHtml(peerLabel(true))} hat die Runde verlassen</h1>
    <p class="lead">Die Verbindung wurde beendet. Wenn ihr weitermachen wollt, öffnet gemeinsam einen neuen Raum.</p>
    <div class="actions">
      <button class="btn" type="button" data-action="leave">Zurück zum Anfang</button>
    </div>`,

  'peer-lost': () => `
    ${brokenHeart()}
    <h1 class="heading">${escapeHtml(peerLabel(true))} hat die Verbindung verloren</h1>
    <p class="lead">Vielleicht wurde die Seite geschlossen oder das Internet ist weg. Sobald ${escapeHtml(peerLabel(false))} wieder da ist, geht es an derselben Stelle weiter.</p>
    <p class="lead waiting">Warte auf ${escapeHtml(peerLabel(false))}</p>
    <div class="actions">
      <button class="quiet" type="button" data-action="leave">Runde beenden</button>
    </div>`,

  'lobby-host': () => `
    <h1 class="heading">${state.name ? `${escapeHtml(state.name)}, hol dein Gegenüber dazu` : 'Hol dein Gegenüber dazu'}</h1>
    <div class="invite">
      <div class="qr" id="qr" role="img" aria-label="QR-Code mit dem Link zu diesem Raum"></div>
      <div class="invite-side">
        <p class="lead">Scanne den Code mit dem zweiten Gerät. Oder öffne dort diese Seite und gib den Code ein:</p>
        <p class="code">${prettyCode(state.room)}</p>
        <div class="actions">
          <button class="btn btn-outline" type="button" data-action="share">Link teilen</button>
        </div>
        <p class="lead waiting">Warte auf dein Gegenüber</p>
        <button class="quiet" type="button" data-action="leave">Raum schließen</button>
      </div>
    </div>`,

  'lobby-guest': () => `
    <h1 class="heading waiting">Suche dein Gegenüber</h1>
    <p class="lead">Raum <strong>${prettyCode(state.room)}</strong>. Lass das andere Gerät mit dem QR-Code geöffnet.</p>
    <div class="actions">
      <button class="quiet" type="button" data-action="leave">Abbrechen</button>
    </div>`,

  intro: () => `
    <h1 class="heading">${state.peerName ? `Du bist mit ${escapeHtml(state.peerName)} verbunden` : 'Ihr seid verbunden'}</h1>
    <ul class="rules">
      <li>Lest euch die Fragen abwechselnd vor.</li>
      <li>Beide beantworten jede Frage so ehrlich und ausführlich wie möglich.</li>
      <li>Weiter geht es erst, wenn ihr beide bestätigt habt.</li>
      <li>Plant etwa 45 bis 60 Minuten ungestörte Zeit ein.</li>
    </ul>`,

  gaze: () => `
    <h1 class="heading">Vier Minuten Blickkontakt</h1>
    <p class="lead">Setzt euch einander gegenüber und schaut euch schweigend in die Augen. Ein Gong beendet die vier Minuten – stellt den Ton an eurem Gerät laut.</p>`,

  timer: () => `
    <svg class="timer-figure" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <circle class="timer-track" cx="100" cy="100" r="92"/>
      <circle class="timer-ring" id="timer-ring" cx="100" cy="100" r="92" stroke-dasharray="${(2 * Math.PI * 92).toFixed(2)}" stroke-dashoffset="0"/>
      <circle class="timer-dot is-me" cx="100" cy="100" r="64"/>
      <circle class="timer-dot is-peer" cx="100" cy="100" r="64"/>
    </svg>
    <p class="timer-time" id="timer-time" role="timer"></p>
    <p class="timer-note" id="timer-note"></p>
    <button class="quiet" id="timer-hint" type="button" data-action="unlock" hidden>Tippe hier, damit der Gong zu hören ist</button>`,

  done: () => `
    <svg class="heart" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <g class="heart-beat">
        <polygon class="heart-body" points="48,102 100,154 152,102 128,78 100,78 72,78"/>
        <circle class="heart-lobe is-me" cx="72" cy="78" r="34"/>
        <circle class="heart-lobe is-peer" cx="128" cy="78" r="34"/>
      </g>
    </svg>
    <h1 class="title">Die vier Minuten sind um</h1>
    <p class="lead">Ihr habt alle 36 Fragen geteilt und euch vier Minuten lang angesehen. Der Rest gehört euch.</p>
    <div class="actions">
      <button class="btn" type="button" data-action="leave">Neuen Raum öffnen</button>
    </div>`,
};

function questionTemplate(n) {
  const q = QUESTIONS[n - 1];
  const intro = q.inRound === 1 ? `<p class="round-intro">Runde ${q.round + 1} beginnt: ${escapeHtml(q.roundTitle)}</p>` : '';
  return `${intro}<h1 class="question${q.text.length > 150 ? ' is-long' : ''}">${escapeHtml(q.text)}</h1>`;
}

function gapFor(s) {
  if (s <= 0) return 52;
  if (s <= LAST_QUESTION) return Math.round(46 - 34 * (s / LAST_QUESTION));
  return 6;
}

function render(force) {
  const s = displayStep();
  const view = currentView(s);
  const isQuestion = /^q\d+$/.test(view);
  const changed = force === true || view !== viewKey;

  if (changed) {
    viewKey = view;
    el.stage.innerHTML = isQuestion ? questionTemplate(s) : templates[view]();
    el.stage.classList.toggle('timer', view === 'timer' || view === 'done' || view === 'peer-left' || view === 'peer-lost');
    const tone = toneFor(view);
    el.body.dataset.tone = tone;
    el.theme.content = { dawn: '#FBE1D6', dusk: '#F3AB9C', night: '#4A1840', deep: '#1E0A22' }[tone];
    if (view === 'lobby-host') drawQr();
    disarmLeave();
    window.scrollTo(0, 0);
    el.stage.focus({ preventScroll: true });
  }

  // Kopfzeile
  el.bar.hidden = !isQuestion;
  if (isQuestion) {
    const q = QUESTIONS[s - 1];
    el.barCount.textContent = `Frage ${s} von ${LAST_QUESTION}`;
    el.barRound.textContent = q.roundTitle;
  }

  // Fußbereich mit den zwei Kreisen und der Bestätigung
  const showDock = view === 'intro' || view === 'gaze' || isQuestion;
  el.dock.hidden = !showDock;
  if (showDock) {
    const mine = state.ack > s;
    const theirs = state.peerAck > s;
    el.pair.style.setProperty('--gap', `${gapFor(s)}px`);
    el.pair.style.setProperty('--nudge', `${Math.max(0, Math.round((30 - gapFor(s)) / 2))}px`);
    el.pair.classList.toggle('me-ready', mine);
    el.pair.classList.toggle('peer-ready', theirs);
    el.pair.classList.toggle('both-ready', mine && theirs);
    el.confirm.disabled = mine;
    el.confirm.textContent = isQuestion ? 'Beantwortet – weiter' : 'Bereit';
    el.legendPeer.textContent = peerLabel(true);
    el.status.textContent = mine && theirs
      ? ''
      : mine
      ? `Warte auf ${peerLabel(false)} …`
      : theirs
        ? `${peerLabel(true)} wartet auf dich.`
        : '';
  }

  // Verbindungshinweis
  const inSession = state.phase === 'session';
  el.net.hidden = !inSession || (selfOnline() && !state.denied);
  el.net.textContent = state.denied
    ? 'Zugriff auf die Datenbank verweigert – Regeln prüfen.'
    : 'Verbindung unterbrochen – wird neu aufgebaut …';

  if (view === 'timer') {
    ensureTimer();
    paintTimer();
  }
}

function drawQr() {
  const box = document.getElementById('qr');
  if (!box || !window.qrcode) return;
  const qr = window.qrcode(0, 'M');
  qr.addData(shareUrl());
  qr.make();
  box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

// ------------------------------------------------------------ Eingaben

function disarmLeave() {
  clearTimeout(leaveArmed);
  leaveArmed = null;
  el.leave.textContent = 'Runde abbrechen';
}

el.leave.addEventListener('click', () => {
  // Zweimal tippen, damit die Runde nicht versehentlich endet.
  if (leaveArmed) {
    leaveSession();
    return;
  }
  el.leave.textContent = 'Zum Abbrechen noch einmal tippen';
  leaveArmed = setTimeout(disarmLeave, 4000);
});

el.confirm.addEventListener('click', confirmStep);

el.stage.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target || target.tagName === 'FORM') return;
  sound.unlock();
  switch (target.dataset.action) {
    case 'create':
      readName();
      startSession({ room: null, host: true });
      break;
    case 'retry':
      startSession(state.pending);
      break;
    case 'leave':
      leaveSession();
      break;
    case 'unlock':
      paintTimer();
      break;
    case 'share': {
      const url = shareUrl();
      try {
        if (navigator.share) {
          await navigator.share({ title: '36 Fragen zum Verlieben', url });
        } else {
          await navigator.clipboard.writeText(url);
          target.textContent = 'Link kopiert';
          setTimeout(() => {
            target.textContent = 'Link teilen';
          }, 2500);
        }
      } catch (_) {}
      break;
    }
  }
});

el.stage.addEventListener('submit', (event) => {
  event.preventDefault();
  sound.unlock();
  readName();
  if (event.target.dataset.action === 'accept') {
    startSession({ room: state.invite, host: false });
    return;
  }
  const code = normalizeCode(new FormData(event.target).get('code'));
  if (!isValidCode(code)) {
    state.joinError = 'Der Code hat sieben Zeichen, zum Beispiel K7MP-2QA.';
    const box = document.getElementById('join-error');
    box.textContent = state.joinError;
    box.hidden = false;
    return;
  }
  state.joinError = '';
  startSession({ room: code, host: false });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (state.phase === 'session') {
    keepAwake();
    // War das Gerät eingefroren, erst auf das nächste Lebenszeichen warten.
    peerSeen = Date.now();
  }
  // Lief der Timer im Hintergrund ab, holt tick() den Gong jetzt nach.
  if (ticker) tick();
  render();
});

// Tab geschlossen oder Seite verlassen: das Gegenüber erfährt es sofort. Nach
// einem Neuladen meldet sich das Gerät wieder und die Runde läuft weiter.
window.addEventListener('pagehide', () => {
  if (state.phase === 'session' && state.peerId) publish({ away: true });
});

window.addEventListener('offline', () => render());
window.addEventListener('online', () => {
  peerSeen = Date.now();
  render();
});

window.addEventListener('pageshow', (event) => {
  if (!event.persisted || state.phase !== 'session') return;
  peerSeen = Date.now();
  publish();
  render();
});

// ------------------------------------------------------------ Start

function boot() {
  const code = normalizeCode(params.get('r'));
  const saved = loadSaved();
  state.name = recallName();
  if (isValidCode(code)) {
    const resume = saved && saved.room === code ? saved : null;
    if (resume) {
      startSession({ room: code, host: resume.host, saved: resume });
    } else {
      // Neu über Link oder QR-Code dazugekommen: erst nach dem Namen fragen.
      state.phase = 'invited';
      state.invite = code;
      render();
    }
  } else {
    if (params.has('r')) state.joinError = 'Dieser Link enthält keinen gültigen Code.';
    render();
  }
}

boot();
