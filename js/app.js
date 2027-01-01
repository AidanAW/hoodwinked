// Hoodwink on phones: rooms, syncing and screens. Rules live in rules.js.
//
// Firebase Realtime Database, under hoodwink/:
//   rooms/CODE/meta            { made, by }
//   rooms/CODE/game            { rev, json }   the shared game G, written by the host
//   rooms/CODE/players/UID     each player's own name, lie, vote and too-close flags
//   played/FACTID              when a question was last played (so new games pick fresh ones)
//   answers/ID, notes/ID       round log and playtest notes, without names
(function () {
const H = window.Hoodwink, FACTS = window.HOODWINK_FACTS, FBY = {};
FACTS.forEach(f => { FBY[f.id] = f; });
const ROOT = 'hoodwink/';
firebase.initializeApp(window.FIREBASE_CONFIG);
const db = firebase.database();

const $ = id => document.getElementById(id);
const app = $('app'), foot = $('foot'), statusEl = $('status');
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('hoodwink.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hoodwink.' + k, JSON.stringify(v)); } catch {} },
};
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; e.append(c instanceof Node ? c : document.createTextNode(String(c))); }
  return e;
}

/* ---------- State ---------- */
const S = { uid: null, room: '', G: null, rev: 0, P: {}, played: {}, dict: null, ready: false, online: true,
  nick: store.get('name', ''), codeIn: '', draft: '', editing: false, lieMsg: '', oddOk: '', rounds: 6, confirm: null, toast: '', notice: '', busy: false };
let listeners = [], clockGap = 0;
const now = () => Date.now() + clockGap;      // the server's clock, so every phone shows the same countdown

const me = () => S.P[S.uid];
// The host can remove people from the lobby. G.removed holds the joinedAt of the visit that was ended, so joining again undoes it.
const removed = id => !!S.P[id] && !!S.G && (S.G.removed || {})[id] === (S.P[id].joinedAt || 0);
const joined = () => !!me() && !me().left && !removed(S.uid);
const isHost = () => !!(S.G && S.G.hostId === S.uid);
const nameOf = id => (S.P[id] && S.P[id].name) || 'Someone';
const players = () => Object.keys(S.P).filter(id => !S.P[id].left && !removed(id)).sort((a, b) => (S.P[a].joinedAt || 0) - (S.P[b].joinedAt || 0));
const fact = () => S.G && FBY[S.G.factId];
const cleanName = v => String(v || '').trim().slice(0, 16);
const newCode = () => Array.from({ length: 4 }, () => 'BCDFGHJKLMNPQRSTVWXZ'[Math.random() * 20 | 0]).join('');
const link = () => location.origin + location.pathname + '#' + S.room;
const roomRef = p => db.ref(ROOT + 'rooms/' + S.room + (p ? '/' + p : ''));

function fail(e) { console.error(e); S.toast = 'Couldn\'t save that: ' + (e && e.message || e) + '. Check your connection and try again.'; paint(); }
function writeGame(patch) {
  const G = Object.assign({}, S.G, patch);
  S.G = G; S.rev++; paint();
  roomRef('game').set({ rev: S.rev, json: JSON.stringify(G) }).catch(fail);
}
function savePlayer(patch) {
  const doc = Object.assign({ name: cleanName(S.nick), joinedAt: Date.now(), online: true }, me() || {}, patch);
  S.P = Object.assign({}, S.P, { [S.uid]: doc }); paint();
  return roomRef('players/' + S.uid).set(doc).catch(fail);
}

/* ---------- Rooms ---------- */
function off() { listeners.forEach(f => f()); listeners = []; }
function on(ref, fn) { const cb = s => fn(s.val()); ref.on('value', cb, e => { S.notice = 'Lost touch with the room: ' + e.message; paint(); }); listeners.push(() => ref.off('value', cb)); }
function watch(code) {
  off();
  S.room = code; store.set('room', code); history.replaceState(null, '', '#' + code);
  on(roomRef('game'), v => {
    if (!v) { S.G = null; paint(); return; }
    if (v.rev < S.rev && S.G) return;
    S.rev = v.rev; const was = S.G && S.G.phase + S.G.round + S.G.gid;
    S.G = JSON.parse(v.json);
    if (was !== S.G.phase + S.G.round + S.G.gid) { S.editing = false; S.lieMsg = ''; S.oddOk = ''; if (S.G.phase !== 'write') S.draft = ''; }
    hostDuties(); paint();
  });
  on(roomRef('players'), v => { S.P = v || {}; hostDuties(); paint(); });
  on(db.ref('.info/connected'), v => {
    S.online = !!v;
    if (v && S.P[S.uid]) { const r = roomRef('players/' + S.uid + '/online'); r.onDisconnect().set(false); r.set(true); }
    paint();
  });
}
function leave() {
  if (S.room && me()) roomRef('players/' + S.uid).update({ left: true, online: false });
  off(); S.room = ''; S.G = null; S.P = {}; S.rev = 0; S.confirm = null;
  store.set('room', ''); history.replaceState(null, '', location.pathname); paint(true);
}
function needNick() { if (cleanName(S.nick)) { store.set('name', cleanName(S.nick)); return false; } S.toast = 'Add your name first.'; paint(); return true; }
async function hostRoom() {
  if (needNick() || S.busy) return;
  S.busy = true; paint();
  try {
    let code; do code = newCode(); while ((await db.ref(ROOT + 'rooms/' + code + '/meta').get()).exists());
    await db.ref(ROOT + 'rooms/' + code + '/meta').set({ made: Date.now(), by: S.uid });
    S.room = code; S.rev = 0; S.P = {};
    await savePlayer({ name: cleanName(S.nick), joinedAt: Date.now(), left: null });
    S.G = null; writeGame(freshGame());
    watch(code);
  } catch (e) { fail(e); }
  S.busy = false; paint(true);
}
async function joinRoom(code) {
  if (needNick() || S.busy) return;
  code = String(code || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 4) { S.toast = 'Room codes have 4 letters.'; return paint(); }
  S.busy = true; paint();
  try {
    if (!(await db.ref(ROOT + 'rooms/' + code + '/meta').get()).exists()) { S.toast = 'There\'s no room called ' + code + '.'; }
    else {
      S.room = code;
      const mine = (await roomRef('players/' + S.uid).get()).val();
      const g = (await roomRef('game').get()).val(), ended = !!mine && !!g && (JSON.parse(g.json).removed || {})[S.uid] === (mine.joinedAt || 0);      // removed by the host, and now back
      S.P = mine ? { [S.uid]: mine } : {};
      await savePlayer({ name: cleanName(S.nick), left: null, joinedAt: mine && !mine.left && !ended ? mine.joinedAt : Date.now() });
      watch(code);
    }
  } catch (e) { fail(e); }
  S.busy = false; paint(true);
}
const freshGame = () => ({ v: 1, gid: 'g' + Date.now().toString(36), hostId: S.uid, phase: 'lobby', times: store.get('times', null) || { write: H.RULES.writeSecs, vote: H.RULES.voteSecs }, round: 0, totalRounds: S.rounds, order: [], factId: null, options: [], truthers: [], results: null, base: {}, baseStats: {}, scores: {}, stats: {} });

/* ---------- Host actions ---------- */
const R = H.RULES;
function markPlayed(id) { S.played[id] = Date.now(); db.ref(ROOT + 'played/' + id).set(S.played[id]).catch(() => {}); }
const until = secs => secs ? now() + secs * 1000 : null;      // no time limit: no deadline
const mins = n => !n ? 'No limit' : n === 90 ? '1½ min' : n / 60 + ' min';
const timesOf = () => Object.assign({ write: R.writeSecs, vote: R.voteSecs }, S.G && S.G.times);
function setTime(k, v) { const t = Object.assign(timesOf(), { [k]: v }); store.set('times', t); writeGame({ times: t }); }
const timeSetting = (k, label, list) => [h('h3', { text: label }), h('div', { class: 'seg', 'data-time': k }, list.map(n => { const on = timesOf()[k] === n; return h('button', { class: on ? 'on' : '', 'aria-pressed': String(on), onclick: () => setTime(k, n), text: mins(n) }); }))];
const timeSettings = () => timeSetting('write', 'Time to write', [60, 120, 180, 0]).concat(timeSetting('vote', 'Time to vote', [60, 90, 120, 0]));
const timeNote = () => { const t = timesOf(), say = (n, w) => n ? mins(n) + ' to ' + w : 'no time limit to ' + w; return 'You\'ll have ' + say(t.write, 'write') + ' and ' + say(t.vote, 'vote') + '.'; };
// Each player's record says which game and round it belongs to, so nothing carries over by accident.
const key = () => S.G.gid + ':' + S.G.round;
const wrote = id => { const p = S.P[id]; return !!p && p.lieR === key() && !!p.lie; };
const voteOf = id => { const p = S.P[id]; return p && p.voteR === key() && p.vote || null; };
const favOf = id => { const p = S.P[id]; return p && p.favR === key() && p.fav || null; };
const isTruther = id => (S.G.truthers || []).includes(id);
const voted = id => !!favOf(id) && (isTruther(id) || !!voteOf(id));
const locked = id => { const p = S.P[id]; return !!p && p.lockR === key() && voted(id); };
function start() {
  if (!isHost()) return;
  const order = H.pickFacts(FACTS.map(f => f.id), S.played, S.rounds);
  markPlayed(order[0]);
  writeGame({ phase: 'write', began: Date.now(), deadline: until(timesOf().write), round: 1, totalRounds: order.length, order, factId: order[0], options: [], truthers: [], results: null, base: {}, baseStats: {}, baseBest: null, best: null, scores: {}, stats: {} });
}
const liesNow = () => players().filter(wrote).map(id => ({ id, text: S.P[id].lie }));
function shuffle() {
  if (!isHost() || S.G.phase !== 'write') return;
  const { options, truthers } = H.buildOptions(fact(), liesNow(), Math.random, players().length);
  writeGame({ phase: 'vote', deadline: until(timesOf().vote), options, truthers });
}
function score(ruled) {
  const G = S.G, votes = {}, favs = {};
  players().forEach(id => { if (voteOf(id)) votes[id] = voteOf(id); if (favOf(id)) favs[id] = favOf(id); });
  const r = H.scoreRound(G.options, votes, favs, G.truthers || [], ruled, players().filter(id => !wrote(id) && (S.P[id].joinedAt || 0) < (G.began || 0)));
  return { results: { round: G.round, rows: r.rows, deltas: r.deltas, ruled }, scores: H.addUp(G.base, r.deltas), stats: H.addStats(G.baseStats, r.stats), best: H.bestLie(G.baseBest, G.factId, G.options, r.rows, ruled) };
}
function reveal() {
  if (!isHost() || S.G.phase !== 'vote') return;
  S.G = Object.assign({}, S.G, { base: S.G.scores || {}, baseStats: S.G.stats || {}, baseBest: S.G.best || null });
  writeGame(Object.assign({ phase: 'reveal' }, score([])));
}
// While the reveal is up, players can call a lie too close to the truth. The host re-scores when the majority changes.
function hostDuties() {
  const G = S.G;
  if (!isHost() || !G || G.phase !== 'reveal' || !G.results) return;
  const flags = {};
  players().forEach(id => { const p = S.P[id]; if (p.closeR === G.round + ':' + G.gid) flags[id] = p.close || []; });
  const ruled = H.rulings(G.options, flags, players());
  if (ruled.join() !== (G.results.ruled || []).join()) writeGame(score(ruled));
}
const addTime = () => writeGame({ deadline: Math.max(S.G.deadline || 0, now()) + 30000 });
// Runs twice a second. The host's phone moves the game on when everyone is in, or when time runs out.
function tick() {
  const G = S.G, el = $('timer');
  const running = !!(G && S.room && G.deadline && (G.phase === 'write' || G.phase === 'vote'));
  el.hidden = !running; document.body.classList.toggle('timing', running);
  if (running) { const n = Math.max(0, Math.ceil((G.deadline - now()) / 1000)); el.textContent = Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); el.classList.toggle('low', n <= 10); }
  if (!G || !S.room || !joined() || (G.phase !== 'write' && G.phase !== 'vote')) return;
  const left = G.deadline ? G.deadline - now() : Infinity;
  if (G.phase === 'write' && left <= 0 && S.timedOut !== G.deadline) { S.timedOut = G.deadline; if (!wrote(S.uid)) handInDraft(); }
  if (!isHost()) return;
  const ids = players();
  if (!ids.length) return;
  // the pause lets half-finished answers arrive from other phones first
  if (G.phase === 'write' && (ids.every(wrote) || (left < -2500 && ids.some(wrote)))) shuffle();
  else if (G.phase === 'vote' && (ids.every(locked) || left < -1500)) reveal();
}
setInterval(tick, 500);
function logRound() {
  const G = S.G, raw = {};
  players().forEach(id => { if (wrote(id)) raw[id] = S.P[id].lie; });
  const rec = H.roundRecord(S.room, G.gid, G.round, fact(), G.options, G.results.rows, raw, G.truthers, G.results.ruled);
  rec.players = players().length;
  db.ref(ROOT + 'answers/' + S.room + '-' + G.gid + '-r' + G.round).set(rec).catch(() => {});
}
function next() {
  if (!isHost()) return;
  const G = S.G;
  if (G.results) logRound();
  if (G.round >= G.totalRounds) return writeGame({ phase: 'final' });
  const r = G.round + 1;
  markPlayed(G.order[r - 1]);
  writeGame({ phase: 'write', began: Date.now(), deadline: until(timesOf().write), round: r, factId: G.order[r - 1], options: [], truthers: [], results: null });
}
function endNow() { if (S.G.results) logRound(); writeGame({ phase: 'final' }); }
function playAgain() { S.confirm = null; writeGame(Object.assign(freshGame(), { hostId: S.uid })); }
function remove(id) {
  if (S.P[id].online !== false && !confirm('Remove ' + nameOf(id) + '? They can join again with the code.')) return;
  writeGame({ removed: Object.assign({}, S.G.removed, { [id]: S.P[id].joinedAt || 0 }) });
}
function takeOver() { S.confirm = null; writeGame({ hostId: S.uid }); }

/* ---------- Player actions ---------- */
function submitLie() {
  const G = S.G, text = S.draft.replace(/\s+/g, ' ').trim().slice(0, H.RULES.maxLie);
  if (!text) { S.lieMsg = 'Write something first.'; return dyn(); }
  if (!G || G.phase !== 'write') return;
  const odd = H.oddWords(text, S.dict);
  if (odd.length && S.oddOk !== text.toUpperCase()) {
    S.oddOk = text.toUpperCase();
    S.lieMsg = 'Check the spelling of ' + odd.map(w => w.toUpperCase()).join(', ') + '. A typo can give you away. Names are fine. Tap again to lock it in.';
    return dyn();
  }
  S.editing = false; S.lieMsg = ''; S.draft = ''; S.oddOk = '';
  savePlayer({ lieR: key(), lie: text });
}
function handInDraft() {          // time's up: whatever is written goes in, with no spelling check
  const text = S.draft.replace(/\s+/g, ' ').trim().slice(0, R.maxLie);
  if (H.norm(text)) { S.editing = false; S.lieMsg = ''; savePlayer({ lieR: key(), lie: text }); }
}
function vote(oid) { savePlayer({ voteR: key(), vote: oid, lockR: null }); }
const favour = oid => savePlayer({ favR: key(), fav: oid, lockR: null });
const lockIn = () => savePlayer({ lockR: key() });
function flag(oid) {
  const G = S.G, k = G.round + ':' + G.gid, p = me() || {};
  const cur = p.closeR === k ? (p.close || []) : [];
  savePlayer({ closeR: k, close: cur.includes(oid) ? cur.filter(x => x !== oid) : cur.concat(oid) });
}

/* ---------- Pieces ---------- */
function prompt(f, fill) {
  const [a, b] = f.q.split('____');
  return h('p', { class: 'q' }, a, h('span', { class: 'blank' }, fill || '\u00a0?\u00a0'), b);
}
function qCard(extra) {
  const G = S.G;
  return h('div', { class: 'card' }, h('div', { class: 'bar' }, h('div', { class: 'rnd', text: 'ROUND ' + G.round + ' OF ' + G.totalRounds }), isHost() && G.deadline ? h('button', { class: 'more', onclick: addTime, text: '+30s' }) : null), prompt(fact(), extra && extra.fill), extra && extra.after);
}
function nameField() {
  return [h('label', { for: 'nick', text: 'Your name' }),
    h('input', { type: 'text', id: 'nick', maxlength: '16', autocomplete: 'nickname', value: S.nick, placeholder: 'e.g. Sam', oninput: e => { S.nick = e.target.value; } })];
}
const rosterBox = role => h('div', { class: 'roster', 'data-role': role });
const hostBar = (label, fn) => h('div', { class: 'hostbar' }, h('button', { class: 'btn wide', 'data-role': 'hostbtn', onclick: fn, text: label }));
const list = ids => { const n = ids.map(nameOf); return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1]; };
const SUM = window.makeSummary({ h, R, nameOf, list, me: () => S.uid, bar: 'chips', words: { spotted: 'found the truth', knew: 'wrote the truth', close: 'picked a lie ruled too close', nothing: 'Nothing this round',
  from: { truth: 'from finding the truth', fool: 'from fooling people', fav: 'from favourites' } } });
const howTo = () => h('ol', { class: 'steps' },
  h('li', null, 'Everyone sees a strange-but-true fact with a word missing.'),
  h('li', null, 'Write a fake answer convincing enough to fool your friends. Everything is shown in capitals, so handwriting-style tells disappear.'),
  h('li', null, 'With fewer than 5 players, the house slips in a few fake answers of its own.'),
  h('li', null, 'Vote for the real one, and for your favourite answer. Find the truth for ' + R.truthPoints + ' points. Get ' + R.foolPoints + ' points for every player who falls for your lie, and ' + R.favPoints + ' for every player who picks it as their favourite.'),
  h('li', null, 'The host sets the time limits, and can add time during a round. The game moves on as soon as everyone is in.'),
  h('li', null, 'If you write the exact truth, you get the ' + R.truthPoints + ' points and only pick a favourite.'),
  h('li', null, 'Was a lie so close to the truth it wasn\'t fair? At the reveal, call it "too close". If most players agree, its voters get the truth points and its writer gets nothing for fooling them.'));

/* ---------- Views ---------- */
function heroArt() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 360 200'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Three answer cards fanned out, one stamped with a question mark');
  svg.innerHTML = '<g transform="translate(180 190)">' +
    [-16, 0, 16].map((r, i) => '<g transform="rotate(' + r + ') translate(-62 -175)"><rect width="124" height="164" rx="14" fill="#fff" stroke="#0b3d2f" stroke-width="3"/>' +
      '<rect x="16" y="26" width="' + [80, 92, 70][i] + '" height="9" rx="4" fill="#cfdad4"/><rect x="16" y="44" width="' + [92, 60, 88][i] + '" height="9" rx="4" fill="#cfdad4"/><rect x="16" y="62" width="' + [56, 84, 64][i] + '" height="9" rx="4" fill="#cfdad4"/>' +
      (i === 2 ? '<g transform="translate(62 116) rotate(-14)"><circle r="30" fill="none" stroke="#ff5d3a" stroke-width="5"/><text y="13" text-anchor="middle" font-family="Bowlby One,Impact,sans-serif" font-size="38" fill="#ff5d3a">?</text></g>' :
        '<rect x="16" y="104" width="44" height="9" rx="4" fill="#cfdad4"/>') + '</g>').join('') + '</g>';
  return svg;
}
function vHome() {
  const invited = (location.hash.slice(1).match(/^[A-Za-z]{4}$/) || [''])[0].toUpperCase();
  if (invited && !S.codeIn) S.codeIn = invited;
  const code = h('input', { type: 'text', id: 'code', maxlength: '4', autocomplete: 'off', autocapitalize: 'characters', value: S.codeIn, placeholder: 'ABCD',
    oninput: e => { S.codeIn = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') joinRoom(S.codeIn); } });
  return [h('section', { class: 'hero' }, heroArt(), h('h1', null, 'Lie well. ', h('em', null, 'Spot the truth.')),
      h('p', null, 'A bluffing game for 2 to 8 players in the same room, each on their own phone.')),
    h('div', { class: 'card' }, h('h2', { text: invited ? 'You\'re invited to room ' + invited : 'Play' }), nameField(), h('div', { class: 'gap' }),
      h('div', { class: 'duo' }, h('div', null, h('label', { for: 'code', text: 'Room code' }), code), h('button', { class: 'btn', onclick: () => joinRoom(S.codeIn), disabled: S.busy || null, text: 'Join' })),
      h('div', { class: 'gap' }),
      invited ? null : h('button', { class: 'btn wide ghost', onclick: hostRoom, disabled: S.busy || null, text: 'Start a new room' }),
      S.notice ? h('p', { class: 'msg', role: 'alert', text: S.notice }) : null),
    h('div', { class: 'card' }, h('h3', { text: 'How to play' }), howTo())];
}
function shareButton() {
  const b = h('button', { class: 'btn ghost', text: 'Share the link' });
  b.onclick = async () => {
    try { if (navigator.share) await navigator.share({ title: 'Hoodwink', text: 'Play Hoodwink with me. Room ' + S.room, url: link() }); else { await navigator.clipboard.writeText(link()); b.textContent = 'Link copied'; } }
    catch (e) { if (e.name !== 'AbortError') b.textContent = link(); }
  };
  return b;
}
function vLobby() {
  const fresh = FACTS.filter(f => !S.played[f.id]).length;
  const out = [h('div', { class: 'card' }, h('h2', { text: 'Room' }), h('div', { class: 'code', text: S.room }),
    h('p', { class: 'muted', text: 'Friends can join with this code or the link.' }), shareButton(),
    h('h3', { style: 'margin-top:16px', text: 'Players' }), rosterBox('lobby'))];
  if (!joined()) out.push(h('div', { class: 'card' }, removed(S.uid) ? h('p', { text: 'The host removed you from the lobby. You can join again.' }) : null, nameField(), h('div', { class: 'gap' }), h('button', { class: 'btn wide', onclick: () => joinRoom(S.room), text: 'Join the game' })));
  else if (isHost()) {
    out.push(h('div', { class: 'card' }, h('h3', { text: 'Rounds' }),
      h('div', { class: 'seg' }, [4, 6, 8].map(n => h('button', { class: S.rounds === n ? 'on' : '', 'aria-pressed': String(S.rounds === n), onclick: () => { S.rounds = n; paint(true); }, text: String(n) }))),
      timeSettings(),
      h('p', { class: 'muted small', text: 'Best with 3 to 8 players. With fewer than 5, the house slips in fake answers of its own; with 5 or more, every lie is a player\'s.' }),
      h('p', { class: 'small', text: fresh + ' of ' + FACTS.length + ' questions never played. New ones come first, then the ones played longest ago.' })));
    out.push(hostBar('Start the game', start));
  } else out.push(h('div', { class: 'card' }, h('p', { text: 'You\'re in. Waiting for ' + nameOf(S.G.hostId) + ' to start. ' + timeNote() })));
  out.push(h('div', { class: 'card' }, h('h3', { text: 'How to play' }), howTo()));
  return out;
}
function vWrite() {
  const p = me(), done = joined() && wrote(S.uid), out = [];
  if (!joined()) {
    out.push(qCard());
    out.push(h('div', { class: 'card' }, h('p', { text: 'A game is under way. Jump in!' }), nameField(), h('div', { class: 'gap' }), h('button', { class: 'btn wide', onclick: () => joinRoom(S.room), text: 'Join the game' })));
  } else if (!done || S.editing) {
    const ta = h('textarea', { id: 'lie', maxlength: String(H.RULES.maxLie), autocapitalize: 'characters', spellcheck: 'true', placeholder: 'YOUR MOST CONVINCING FAKE…', oninput: e => { S.draft = e.target.value; } });
    ta.value = S.draft;
    out.push(qCard({ after: [h('label', { for: 'lie', text: 'Fill the blank with a lie' }), ta,
      h('p', { class: 'msg', 'data-role': 'liemsg', 'aria-live': 'polite' }),
      h('button', { class: 'btn wide', onclick: submitLie, text: 'Lock in my lie' }),
      h('p', { class: 'muted small', text: 'Keep it short and natural. Answers that look like everyone else\'s are hardest to spot.' })] }));
  } else {
    out.push(qCard({ after: [h('p', { class: 'muted', text: 'Your lie is in:' }), h('p', { class: 'q', text: H.tidy(p.lie) }),
      h('button', { class: 'btn ghost', onclick: () => { S.editing = true; S.draft = p.lie; savePlayer({ lieR: null, lie: null }); }, text: 'Change it' })] }));
  }
  out.push(h('div', { class: 'card' }, h('h3', { text: 'Who\'s written a lie' }), rosterBox('lies')));
  return out;
}
const icon = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
const tickIcon = () => icon('<path fill="none" stroke="currentColor" stroke-width="2.800" stroke-linecap="round" stroke-linejoin="round" d="M4 13l5.500 5.500L20 6"/>');
const star = () => icon('<path fill="currentColor" d="M12 2.800l2.800 5.900 6.400.8-4.700 4.400 1.200 6.400L12 17.200l-5.700 3.100 1.200-6.400-4.700-4.400 6.400-.8z"/>');
function vVote() {
  const G = S.G, mine = voteOf(S.uid), fav = favOf(S.uid), truther = joined() && isTruther(S.uid), out = [qCard()];
  if (truther) out.push(h('div', { class: 'note', text: 'Plot twist: your answer was the real one! You get ' + R.truthPoints + ' points. Just pick your favourite answer.' }));
  const pick = (o, kind, on, fn, label, ic) => h('button', { class: 'pick ' + kind + (on ? ' on' : ''), 'aria-pressed': String(on), 'aria-label': label + ': ' + o.text, onclick: () => fn(o.oid) }, ic(), label);
  const opts = G.options.map(o => {
    const own = o.authors.includes(S.uid);
    return h('div', { class: 'choice' + (mine === o.oid ? ' real' : ''), 'data-oid': o.oid }, h('div', { class: 't', text: o.text }),
      own ? h('p', { class: 'own', text: 'Your lie' }) : !joined() ? null
        : h('div', { class: 'picks', style: truther ? 'grid-template-columns:1fr' : null }, truther ? null : pick(o, 'real', mine === o.oid, vote, 'True', tickIcon), pick(o, 'fav', fav === o.oid, favour, 'Favourite', star)));
  });
  out.push(h('div', { class: 'card' }, h('h3', { text: !joined() ? 'Join next round to vote' : truther ? 'Pick your favourite' : 'Which is true? And which do you like best?' }),
    joined() && !truther ? h('p', { class: 'muted small', text: 'They can be the same one. Your favourite earns its writer ' + R.favPoints + ' points.' }) : null, h('div', { class: 'opts' }, opts)));
  out.push(h('div', { class: 'card' }, h('h3', { text: 'Locked in' }), rosterBox('votes')));
  if (joined()) out.push(h('div', { class: 'hostbar' }, h('button', { class: 'btn wide', disabled: !voted(S.uid) || locked(S.uid) || null, onclick: lockIn,
    text: locked(S.uid) ? 'Locked in. Tap a choice to change it' : voted(S.uid) ? 'Lock in my votes' : truther ? 'Pick your favourite' : 'Pick the true one and a favourite' })));
  return out;
}
function vReveal() {
  const G = S.G, f = fact(), res = G.results || { rows: [], ruled: [] }, ruled = res.ruled || [];
  const rowBy = {}; res.rows.forEach(r => { rowBy[r.oid] = r; });
  const truth = G.options.find(o => o.kind === 'truth');
  const n = o => rowBy[o.oid] ? rowBy[o.oid].voters.length + (rowBy[o.oid].fans || []).length : 0;
  const others = G.options.filter(o => o.kind !== 'truth').sort((a, b) => n(b) - n(a));
  const key = G.round + ':' + G.gid, myFlags = me() && me().closeR === key ? (me().close || []) : [];
  const card = o => {
    const r = rowBy[o.oid] || { voters: [], fans: [], points: {}, writers: [] }, close = ruled.includes(o.oid), fans = r.fans || [];
    const tags = [];
    if (o.kind === 'truth') tags.push(h('span', { class: 'tag true', text: 'THE TRUTH' }));
    else if (o.kind === 'house') tags.push(h('span', { class: 'tag', text: 'HOUSE LIE' }));
    else tags.push(h('span', { class: 'tag', text: o.authors.map(nameOf).join(' & ') + '\'s lie' }));
    if (close) tags.push(h('span', { class: 'tag close', text: 'RULED TOO CLOSE' }));
    const got = [];
    if (r.writers.length) got.push(SUM.src('truth', R.truthPoints, 'written by ' + list(r.writers)));
    if (r.voters.length) got.push(o.kind === 'truth' || close ? SUM.src('truth', R.truthPoints, (r.voters.length > 1 ? 'each to ' : 'to ') + list(r.voters)) : SUM.src('fool', o.kind === 'lie' ? R.foolPoints * r.voters.length : 0, 'fooled ' + list(r.voters)));
    if (fans.length) got.push(SUM.src('fav', o.kind === 'lie' ? R.favPoints * fans.length : 0, 'favourite of ' + list(fans)));
    if (!got.length) got.push(h('span', { class: 'src nil', text: o.kind === 'truth' ? 'Nobody found it' : 'Fooled nobody' }));
    let fl = null;
    if (o.kind === 'lie') {
      const judges = players().filter(id => !o.authors.includes(id));
      const yes = judges.filter(id => { const p = S.P[id]; return p.closeR === key && (p.close || []).includes(o.oid); }).length;
      const can = joined() && !o.authors.includes(S.uid);
      const label = (myFlags.includes(o.oid) ? '✓ ' : '') + 'Too close to the truth' + (yes ? ' (' + yes + ' of ' + judges.length + ')' : '');
      fl = can ? h('button', { class: 'flag' + (myFlags.includes(o.oid) ? ' on' : ''), 'aria-pressed': String(myFlags.includes(o.oid)), onclick: () => flag(o.oid), text: label })
        : yes ? h('div', { class: 'who', text: yes + ' of ' + judges.length + ' say it\'s too close to the truth' }) : null;
    }
    return h('div', { class: 'res' + (o.kind === 'truth' ? ' truth' : close ? ' close' : '') }, h('div', { class: 't', text: o.text }), h('div', null, tags),
      h('div', { class: 'srcs' }, got),
      close ? h('div', { class: 'who', text: 'Its voters get the truth points; no points for fooling them. Favourite points still count.' }) : null, fl);
  };
  const out = [h('div', { class: 'card' }, h('div', { class: 'rnd', text: 'ROUND ' + G.round + ' OF ' + G.totalRounds }), h('h3', { text: 'Scores so far' }), SUM.round(G, players())),
    h('div', { class: 'card' }, prompt(f, truth ? truth.text : f.a[0].toUpperCase()), h('div', { class: 'note', text: f.note }))];
  out.push(h('div', { class: 'card' }, h('h3', { text: 'The reveal' }), others.map(card), truth ? card(truth) : null));
  if (isHost()) {
    const last = G.round >= G.totalRounds;
    out.push(h('div', { class: 'hostbar' }, h('button', { class: 'btn wide', onclick: next, text: last ? 'See final results' : 'Next round' }),
      last ? null : h('button', { class: 'link', onclick: endNow, text: 'End the game now' })));
  }
  return out;
}
// The prizes. k is the statistic, art the picture (js/art.js).
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const often = n => n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times';
const HONOURS = [
  { k: 'fooled', art: 'fox', name: "Master Liar", why: "Fooled the most players", unit: n => 'fooled ' + plural(n, 'player') },
  { k: 'found', art: 'hound', name: "Truth Hound", why: "Sniffed out the most truths", unit: n => 'found ' + plural(n, 'truth') },
  { k: 'fans', art: 'peacock', name: "Crowd Pleaser", why: "Won the most favourite votes", unit: n => plural(n, 'favourite vote') }];
const SHAMES = [
  { k: 'duped', art: 'fish', name: "Hook, Line and Sinker", why: "Fell for the most lies", unit: n => 'fell for ' + (n === 1 ? '1 lie' : n + ' lies') },
  { k: 'house', art: 'house', name: "House Guest", why: "Believed the house most", unit: n => 'believed the house ' + often(n) },
  { k: 'ignored', art: 'squib', name: "Damp Squib", why: "Lies that fooled nobody and nobody liked best", unit: n => (n === 1 ? '1 lie' : n + ' lies') + ' fooled and charmed nobody' },
  { k: 'idle', art: 'cat', name: "Cat Got Your Tongue", why: "Wrote nothing at all", unit: n => 'wrote nothing ' + often(n) }];
const openPrize = k => { S.openPrize = k; paint(); };
function vFinal() {
  const G = S.G, sc = G.scores || {}, ids = players(), top = Math.max(0, ...ids.map(id => sc[id] || 0)), winners = ids.filter(id => (sc[id] || 0) === top);
  const shames = SHAMES.map(p => SUM.prize(G, p, false, S.openPrize, openPrize)).filter(Boolean);
  return [h('div', { class: 'card win' }, heroArt(), h('h2', { text: list(winners) + (winners.length > 1 ? ' tie!' : ' wins!') }), h('p', { class: 'muted', text: 'With ' + plural(top, 'point') + (winners.length > 1 ? ' each.' : '.') })),
    h('div', { class: 'card' }, h('h3', { text: 'Final scores' }), SUM.final(G, ids)),
    h('div', { class: 'card' }, h('h3', { text: 'Top tricksters' }), h('p', { class: 'muted small', text: 'Tap one to see who came second and third.' }), HONOURS.map(p => SUM.prize(G, p, true, S.openPrize, openPrize))),
    shames.length ? h('div', { class: 'card' }, h('h3', { text: 'The hoodwinked' }), shames) : null,
    G.best ? h('div', { class: 'card' }, h('h3', { text: 'Lie of the game' }), prompt(FBY[G.best.id], G.best.text), h('p', { class: 'muted', style: 'margin:8px 0 0', text: 'The best-loved lie, by ' + list(G.best.authors) + ': ' + (G.best.n ? plural(G.best.n, 'favourite vote') : 'no favourite votes') + (G.best.fooled ? ', and it fooled ' + plural(G.best.fooled, 'player') : '') + '.' })) : null,
    isHost() ? hostBar('Play again', playAgain) : h('div', { class: 'card' }, h('p', { class: 'muted', text: 'Waiting for ' + nameOf(G.hostId) + ' to start another game.' }))];
}
const vMessage = (title, body) => [h('div', { class: 'card' }, h('h2', { text: title }), h('p', { class: 'muted', text: body }))];

/* ---------- Rendering ---------- */
let lastKey = '', toastFor = '';
function viewKey() {
  const G = S.G, p = me();
  return [S.ready, S.room, S.busy, G && G.phase, G && G.round, G && G.gid, G && G.hostId, G && (G.options || []).length, joined(),
    p && p.lieR, p && p.lie, p && p.voteR, p && p.vote, p && p.favR, p && p.fav, p && p.lockR, G && G.phase === 'lobby' && JSON.stringify(G.times), p && p.closeR, p && (p.close || []).join(), S.openPrize, S.editing, S.rounds, S.confirm, (G && G.truthers || []).join(),
    G && G.results && (G.results.ruled || []).join(), G && G.phase === 'reveal' && JSON.stringify(players().map(id => [S.P[id].closeR, S.P[id].close])), S.notice, Object.keys(S.played).length].join('|');
}
function paint(force) {
  const k = viewKey();
  if (force || k !== lastKey) { lastKey = k; build(); }
  dyn();
}
function build() {
  let v;
  if (!S.ready) v = vMessage('Shuffling the deck…', S.notice || 'Connecting to the game.');
  else if (!S.room) v = vHome();
  else if (!S.G) v = vMessage('Loading the room…', '');
  else v = { lobby: vLobby, write: vWrite, vote: vVote, reveal: vReveal, final: vFinal }[S.G.phase]?.() || vHome();
  const focusId = document.activeElement && document.activeElement.id;
  app.replaceChildren(...v.filter(Boolean)); tick();
  if (focusId && focusId !== 'notedraft') { const el = $(focusId); if (el) { el.focus(); if (el.setSelectionRange && el.value) el.setSelectionRange(el.value.length, el.value.length); } }

  const f = [];
  if (S.room && S.G) {
    if (joined() && !isHost() && S.G.phase !== 'final') f.push(h('button', { class: 'link', onclick: () => { S.confirm = 'host'; paint(); }, text: 'Host gone quiet? Take over hosting' }));
    if (isHost() && S.G.phase !== 'lobby' && S.G.phase !== 'final') f.push(h('button', { class: 'link', onclick: () => { S.confirm = 'new'; paint(); }, text: 'Start a fresh game' }));
    f.push(h('button', { class: 'link', onclick: () => { S.confirm = 'leave'; paint(); }, text: 'Leave room ' + S.room }));
  }
  foot.replaceChildren(...f);
  document.querySelectorAll('.modal').forEach(m => m.remove());
  if (S.confirm) {
    const c = { new: ['Start a fresh game?', 'This ends the current game for everyone. Players stay in the room.', 'Start fresh', playAgain],
      host: ['Take over as host?', 'Only do this if the host has left. Your phone will run the game from now on.', 'Take over', takeOver],
      leave: ['Leave this room?', 'You can come back with the code ' + S.room + '.', 'Leave', leave] }[S.confirm];
    document.body.append(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'card' }, h('h3', { text: c[0] }), h('p', { class: 'muted', text: c[1] }),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: c[3], text: c[2] }), h('button', { class: 'btn ghost', onclick: () => { S.confirm = null; paint(); }, text: 'Cancel' })))));
  }
}
function dyn() {
  const G = S.G;
  if (G && S.room && G.phase !== 'lobby' && joined()) { statusEl.hidden = false; statusEl.textContent = (!S.online ? 'Reconnecting… · ' : '') + ((G.scores && G.scores[S.uid]) || 0) + ' pts'; }
  else if (S.room && !S.online) { statusEl.hidden = false; statusEl.textContent = 'Reconnecting…'; }
  else statusEl.hidden = true;
  if (S.online && document.body.classList.contains('timing')) statusEl.hidden = true;      // the timer takes its place
  const ids = players();
  const fill = (role, doneFn) => {
    const box = document.querySelector('[data-role="' + role + '"]'); if (!box) return;
    box.replaceChildren(...ids.map(id => {
      const d = doneFn ? doneFn(S.P[id], id) : false;
      return h('span', { class: 'chip' + (d ? ' done' : '') + (S.P[id].online === false ? ' away' : '') }, doneFn ? (d ? '✓ ' : '… ') : '', nameOf(id), G && id === G.hostId ? h('b', { text: ' · host' }) : null, role === 'lobby' && isHost() && id !== S.uid ? h('button', { type: 'button', class: 'rm', 'aria-label': 'Remove ' + nameOf(id), onclick: () => remove(id), text: '×' }) : null);
    }));
  };
  fill('lobby', null);
  if (G) {
    fill('lies', (p, id) => wrote(id));
    fill('votes', (p, id) => locked(id));
  }
  const btn = document.querySelector('[data-role="hostbtn"]');
  if (btn && G) {
    if (G.phase === 'lobby') btn.disabled = ids.length < 2;
  }
  const msg = document.querySelector('[data-role="liemsg"]'); if (msg) msg.textContent = S.lieMsg;
  let toast = $('toast');
  if (S.toast && toastFor !== S.toast) { const t = toastFor = S.toast; setTimeout(() => { if (S.toast === t) { S.toast = ''; toastFor = ''; dyn(); } }, 4000); }
  if (S.toast) { if (!toast) { toast = h('div', { id: 'toast', class: 'note', role: 'status' }); document.body.append(toast); } toast.textContent = S.toast; }
  else if (toast) toast.remove();
}

/* ---------- Playtest notes: a shared list Claude reads later ---------- */
const notesEl = $('notes'), notesBtn = $('notesBtn');
const N = { open: false, draft: '', list: [], sub: false, msg: '' };
function watchNotes() {
  if (N.sub || !S.uid) return;
  N.sub = true;
  db.ref(ROOT + 'notes').orderByChild('at').limitToLast(10).on('value', s => { N.list = Object.values(s.val() || {}).sort((x, y) => (y.at || 0) - (x.at || 0)); listNotes(); }, () => {});
}
function saveNote() {
  const text = N.draft.trim().slice(0, 1000);
  if (!text) return;
  if (!S.uid) { N.msg = 'Notes need the game to be connected first.'; return listNotes(); }
  const G = S.G;
  const doc = { text, name: cleanName(S.nick), at: Date.now(), room: S.room || null, gid: G ? G.gid : null, round: G ? G.round : null, phase: G ? G.phase : null, factId: G ? G.factId || null : null };
  N.draft = ''; N.msg = 'Saved. Thanks!';
  const ta = $('notedraft'); if (ta) ta.value = '';
  listNotes();
  db.ref(ROOT + 'notes/n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).set(doc).catch(fail);
}
function buildNotes() {
  notesEl.hidden = !N.open; notesBtn.setAttribute('aria-expanded', String(N.open));
  if (!N.open) return;
  watchNotes();
  const ta = h('textarea', { id: 'notedraft', maxlength: '1000', placeholder: 'Anything broken, unfair or fun? Saved with the current round.', oninput: e => { N.draft = e.target.value; } });
  ta.value = N.draft;
  notesEl.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'Notes for Claude' }),
    h('p', { class: 'muted small', text: 'Anyone can read these notes, and Claude reads them when asked to improve the game. Leave personal details out.' }),
    ta, h('div', { class: 'gap' }),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: saveNote, text: 'Save note' }), h('button', { class: 'btn ghost', onclick: () => { N.open = false; buildNotes(); }, text: 'Close' })),
    h('p', { class: 'msg', 'data-role': 'notemsg', 'aria-live': 'polite' }),
    h('ul', { class: 'nl', 'data-role': 'notelist' })));
  listNotes();
}
function listNotes() {
  const m = notesEl.querySelector('[data-role="notemsg"]'); if (m) m.textContent = N.msg;
  const ul = notesEl.querySelector('[data-role="notelist"]'); if (!ul) return;
  ul.replaceChildren(...N.list.map(n => h('li', null, String(n.text || ''), h('small', { text: (n.name || 'Someone') + ' · ' + new Date(n.at || 0).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + (n.round ? ' · round ' + n.round : '') }))));
}
notesBtn.addEventListener('click', () => { N.open = !N.open; N.msg = ''; buildNotes(); if (N.open) $('notedraft')?.focus(); });

/* ---------- Boot ---------- */
fetch('dictionary.txt').then(r => r.ok ? r.text() : '').then(t => { if (t) S.dict = new Set(t.split(' ')); }).catch(() => {});
paint();
firebase.auth().onAuthStateChanged(async u => {
  if (!u) return firebase.auth().signInAnonymously().catch(e => { S.notice = 'Could not sign in: ' + e.message; paint(true); });
  S.uid = u.uid;
  db.ref(ROOT + 'played').on('value', s => { S.played = s.val() || {}; paint(); }, () => {});
  const invited = (location.hash.slice(1).match(/^[A-Za-z]{4}$/) || [''])[0].toUpperCase(), back = invited || store.get('room', '');
  if (back) try {                                 // come straight back after a reload or a locked phone
    const mine = (await db.ref(ROOT + 'rooms/' + back + '/players/' + S.uid).get()).val();
    if (mine && !mine.left) { S.P = { [S.uid]: mine }; watch(back); }
  } catch {}
  S.ready = true; paint(true);
});
window.addEventListener('hashchange', () => { if (!S.room) paint(true); });
})();
