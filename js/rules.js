// Hoodwink rules. Pure functions: no Firebase, no screen. Runs in the browser and in Node for tests.
(function (root) {
  const RULES = { truthPoints: 3, foolPoints: 3, favPoints: 2, maxLie: 60, maxPlayers: 8, writeSecs: 120, voteSecs: 90 };

  const norm = s => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const bare = s => norm(s).replace(/^(a|an|the|some) /, '');
  const words = s => { const n = norm(s); return n ? n.split(' ').length : 0; };
  // How answers are shown: all caps, single spaces, no full stop.
  const tidy = s => String(s || '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').toUpperCase().slice(0, RULES.maxLie);

  function shuffle(arr, rand) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // Exact match against the truth's accepted wordings, ignoring case, punctuation and a leading a/an/the.
  function isTruth(text, fact) {
    const b = bare(text);
    return !!b && [...fact.a, ...(fact.ok || [])].some(t => bare(t) === b);
  }

  // Near-duplicate check, used to keep house fakes distinct from players' lies.
  const STOP = new Set('a an the of to in on for and with his her their its by at from as was is'.split(' '));
  const content = s => norm(s).split(' ').filter(w => w && !STOP.has(w));
  function similar(x, y) {
    const a = bare(x), b = bare(y);
    if (!a || !b) return false;
    if (a === b) return true;
    if ((a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b))) return true;
    const A = new Set(content(x)), B = new Set(content(y));
    if (!A.size || !B.size) return false;
    let n = 0; A.forEach(w => { if (B.has(w)) n++; });
    return n / Math.min(A.size, B.size) >= 0.6;
  }

  // Lengths to aim for this round: anywhere from one word shorter than the shortest lie to one longer than the longest.
  function lengthRange(lieTexts) {
    const w = lieTexts.map(words).filter(Boolean);
    if (!w.length) return [1, 4];
    return [Math.max(1, Math.min(...w) - 1), Math.max(...w) + 1];
  }
  // Pick a random target length in the range, then the item closest to it (ties broken at random).
  function pickByLength(pool, range, rand) {
    if (!pool.length) return null;
    const target = range[0] + Math.floor(rand() * (range[1] - range[0] + 1));
    const scored = shuffle(pool, rand).map(t => ({ t, d: Math.abs(words(t) - target) }));
    scored.sort((x, y) => x.d - y.d);
    return scored[0].t;
  }

  // How many house fakes to add, by number of different player lies.
  // With 5 or more players there are no house fakes, unless missing or merged lies leave fewer than 5 answers.
  const houseCount = (nLies, nPlayers) => nPlayers >= 5 ? Math.max(0, 4 - nLies) : nLies <= 1 ? 3 : nLies === 2 ? 2 : 1;

  // lies: [{id, text}] from players. Returns the answers to vote on, and who wrote the exact truth.
  function buildOptions(fact, lies, rand, nPlayers) {
    rand = rand || Math.random;
    const truthers = [], groups = [];
    for (const l of lies) {
      const text = tidy(l.text);
      if (!text) continue;
      if (isTruth(text, fact)) { truthers.push(l.id); continue; }
      const g = groups.find(x => bare(x.text) === bare(text));
      if (g) g.authors.push(l.id); else groups.push({ text, authors: [l.id] });
    }
    const range = lengthRange(lies.map(l => l.text));
    const options = [{ kind: 'truth', text: tidy(pickByLength(fact.a, range, rand)), authors: [] }];
    groups.forEach(g => options.push({ kind: 'lie', text: g.text, authors: g.authors }));
    let pool = fact.fakes.filter(f => !options.some(o => similar(o.text, f)) && ![...fact.a, ...(fact.ok || [])].some(t => similar(t, f)));
    for (let i = houseCount(groups.length, nPlayers || lies.length); i > 0 && pool.length; i--) {
      const pick = pickByLength(pool, range, rand);
      options.push({ kind: 'house', text: tidy(pick), authors: [] });
      pool = pool.filter(f => f !== pick && !similar(f, pick));
    }
    return { options: shuffle(options, rand).map((o, i) => Object.assign(o, { oid: 'o' + i })), truthers };
  }

  // A lie is ruled "too close to the truth" when more than half of the players who didn't write it say so.
  function rulings(options, flags, playerIds) {
    const out = [];
    for (const o of options) {
      if (o.kind !== 'lie') continue;
      const judges = playerIds.filter(id => !o.authors.includes(id));
      const yes = judges.filter(id => (flags[id] || []).includes(o.oid)).length;
      if (judges.length && yes * 2 > judges.length) out.push(o.oid);
    }
    return out;
  }

  // votes and favs: {playerId: oid}. truthers: wrote the exact truth (they score at once and only pick a favourite).
  // ruled: oids of lies ruled too close (no points for fooling, but favourite points still count).
  // idle: players who handed nothing in. Only used for the booby prizes.
  function scoreRound(options, votes, favs, truthers, ruled, idle) {
    ruled = ruled || [];
    const by = {}; options.forEach(o => { by[o.oid] = o; });
    const deltas = {}, add = (id, n) => { deltas[id] = (deltas[id] || 0) + n; };
    const rows = options.map(o => ({ oid: o.oid, voters: [], fans: [], points: {}, writers: o.kind === 'truth' ? truthers.slice() : [] }));
    const row = {}; rows.forEach(r => { row[r.oid] = r; });
    const stats = {};
    const st = (id, k) => { stats[id] = stats[id] || { fooled: 0, found: 0, fans: 0, house: 0, duped: 0, ignored: 0, idle: 0 }; stats[id][k]++; };
    truthers.forEach(id => { add(id, RULES.truthPoints); row[options.find(o => o.kind === 'truth').oid].points[id] = RULES.truthPoints; });
    for (const voter of Object.keys(votes)) {
      if (truthers.includes(voter)) continue;
      const o = by[votes[voter]];
      if (!o || o.authors.includes(voter)) continue;
      row[o.oid].voters.push(voter);
      if (o.kind === 'truth' || ruled.includes(o.oid)) { add(voter, RULES.truthPoints); row[o.oid].points[voter] = (row[o.oid].points[voter] || 0) + RULES.truthPoints; st(voter, 'found'); }
      else if (o.kind === 'lie') o.authors.forEach(a => { add(a, RULES.foolPoints); row[o.oid].points[a] = (row[o.oid].points[a] || 0) + RULES.foolPoints; st(a, 'fooled'); });
      else st(voter, 'house');
      if (o.kind !== 'truth' && !ruled.includes(o.oid)) st(voter, 'duped');
    }
    for (const id of Object.keys(favs || {})) {
      const o = by[favs[id]];
      if (!o || o.authors.includes(id)) continue;
      row[o.oid].fans.push(id);
      o.authors.forEach(a => { add(a, RULES.favPoints); row[o.oid].points[a] = (row[o.oid].points[a] || 0) + RULES.favPoints; st(a, 'fans'); });
    }
    options.forEach(o => { if (o.kind === 'lie' && !row[o.oid].voters.length && !row[o.oid].fans.length) o.authors.forEach(a => st(a, 'ignored')); });
    (idle || []).forEach(id => st(id, 'idle'));
    return { deltas, rows, stats };
  }

  const addUp = (a, b) => { const o = Object.assign({}, a || {}); for (const k in b || {}) o[k] = (o[k] || 0) + b[k]; return o; };
  function addStats(a, b) {
    const o = JSON.parse(JSON.stringify(a || {}));
    for (const id in b || {}) { o[id] = o[id] || { fooled: 0, found: 0, house: 0 }; for (const k in b[id]) o[id][k] = (o[id][k] || 0) + b[id][k]; }
    return o;
  }

  // Questions you've never played come first (in random order), then the ones played longest ago.
  function pickFacts(allIds, played, n, rand) {
    rand = rand || Math.random;
    const never = shuffle(allIds.filter(id => !played[id]), rand);
    const old = allIds.filter(id => played[id]).sort((a, b) => played[a] - played[b]);
    return never.concat(old).slice(0, n);
  }

  // Words that aren't in the dictionary. Numbers and words of one letter are fine.
  function oddWords(text, dict) {
    if (!dict) return [];
    const out = [];
    for (let w of String(text).toLowerCase().replace(/[’]/g, "'").split(/[^a-z0-9']+/)) {
      w = w.replace(/^'+|'+$/g, '').replace(/'s$/, '');
      if (w.length < 2 || /\d/.test(w) || dict.has(w) || dict.has(w.replace(/'/g, ''))) continue;
      if (!out.includes(w)) out.push(w);
    }
    return out;
  }

  // The lie that fooled the most people so far this game. The earlier one keeps it on a tie.
  // The best-loved player lie of the game so far: most favourite votes, then most players fooled. The earlier one keeps it on a tie.
  function bestLie(prev, factId, options, rows, ruled) {
    let top = prev || null;
    const better = (a, b) => !b || a.n > b.n || (a.n === b.n && a.fooled > (b.fooled || 0));
    for (const o of options) {
      if (o.kind !== 'lie') continue;
      const r = rows.find(x => x.oid === o.oid), c = { id: factId, text: o.text, authors: o.authors, n: r.fans.length, fooled: ruled.includes(o.oid) ? 0 : r.voters.length };
      if (c.n + c.fooled > 0 && better(c, top)) top = c;
    }
    return top;
  }

  // One round's answers, for building a bank of human-written lies. No names.
  function roundRecord(room, gid, round, fact, options, rows, rawById, truthers, ruled) {
    const rowBy = {}; (rows || []).forEach(r => { rowBy[r.oid] = r; });
    const truth = options.find(o => o.kind === 'truth');
    return {
      room, gid, round, factId: fact.id, q: fact.q, at: Date.now(), players: Object.keys(rawById).length + 0,
      truth: truth.text, truthPicked: (rowBy[truth.oid] || { voters: [] }).voters.length, truthFavourite: ((rowBy[truth.oid] || {}).fans || []).length,
      wroteTruth: (truthers || []).map(id => rawById[id] || '').filter(Boolean),
      answers: options.filter(o => o.kind !== 'truth').map(o => ({
        kind: o.kind, shown: o.text, raw: o.authors.map(a => rawById[a] || '').filter(Boolean),
        writers: o.authors.length, fooled: (rowBy[o.oid] || { voters: [] }).voters.length, favourite: ((rowBy[o.oid] || {}).fans || []).length, tooClose: (ruled || []).includes(o.oid),
      })),
    };
  }

  const api = { RULES, norm, bare, words, tidy, shuffle, isTruth, similar, lengthRange, pickByLength, houseCount, buildOptions, rulings, scoreRound, addUp, addStats, pickFacts, oddWords, bestLie, roundRecord };
  root.Hoodwink = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
