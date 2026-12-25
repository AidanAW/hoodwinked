// The scoreboard and prizes, shared by Duperonomy, Stanza and Deliver and Hoodwink. Each game has its own copy, words, pictures and colours.
// Points come from three places: truth (spotting or knowing the real one), fool (fooling people) and fav (favourite votes).
window.makeSummary = function (o) {
  const h = o.h, R = o.R, W = o.words, SVG = 'http://www.w3.org/2000/svg';
  function svg(markup, vb, cls) { const s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', vb); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls); s.innerHTML = markup; return s; }

  // Where one player's points came from this round.
  function sources(G, id) {
    const out = [], ruled = G.results.ruled || [];
    G.options.forEach(x => {
      const r = G.results.rows.find(y => y.oid === x.oid), fans = r.fans || [];
      if (r.writers.includes(id)) out.push({ k: 'truth', n: R.truthPoints, text: W.knew });
      if (r.voters.includes(id) && (x.kind === 'truth' || ruled.includes(x.oid))) out.push({ k: 'truth', n: R.truthPoints, text: x.kind === 'truth' ? W.spotted : W.close });
      if (x.kind !== 'truth' && x.authors.includes(id) && !ruled.includes(x.oid)) {
        if (r.voters.length) out.push({ k: 'fool', n: r.voters.length * R.foolPoints, text: 'fooled ' + o.list(r.voters) });
        if (fans.length) out.push({ k: 'fav', n: fans.length * R.favPoints, text: 'favourite of ' + o.list(fans) });
      }
    });
    return ['truth', 'fool', 'fav'].flatMap(k => out.filter(g => g.k === k));
  }
  const src = (k, n, text) => h('span', { class: 'src ' + k }, h('i'), h('b', { text: n ? '+' + n : '' }), h('span', { text }));

  // One bar: a leaf or chip for each point, coloured by where it came from. Very high scores shrink to fit.
  const WIDE = 300, bit = {
    vine: (x, i, s, c) => '<path ' + c + ' d="M' + x + ' 14q' + s * .46 + ' ' + (i % 2 ? -13 : 13) + ' ' + s * 1.05 + ' ' + (i % 2 ? -10 : 10) + 'q' + -s * .25 + ' ' + (i % 2 ? 10 : -10) + ' ' + -s * 1.05 + ' ' + (i % 2 ? 10 : -10) + 'z"/>',
    laurel: (x, i, s, c) => [-1, 1].map(d => '<ellipse ' + c + ' cx="' + (x + s * .55) + '" cy="' + (14 + d * 6.5) + '" rx="' + s * .62 + '" ry="3.700" transform="rotate(' + d * 28 + ' ' + (x + s * .55) + ' ' + (14 + d * 6.5) + ')"/>').join(''),
    chips: (x, i, s, c) => '<g ' + c + '><circle cx="' + (x + 10) + '" cy="14" r="10"/><circle class="in" cx="' + (x + 10) + '" cy="14" r="6"/></g>',
  }[o.bar];
  function bar(segs, max, animate) {
    const px = Math.min(13, (WIDE - 24) / Math.max(1, max)), step = Math.max(6.5, px);
    let sum = 0, i = 0, out = '', fresh = 0;
    segs.forEach(g => { sum += g.n; for (const end = Math.round(sum * px / step); i < end; i++) { const one = bit(+(2 + i * step).toFixed(1), i, step, 'class="bit ' + g.k + '"'); out += animate && g.k !== 'old' ? '<g class="new" style="animation-delay:' + fresh++ * 60 + 'ms">' + one + '</g>' : one; } });
    const end = 2 + i * step, stem = o.bar === 'chips' ? '' : '<path class="stem" d="M0 14H' + end + '"/>';
    return svg(stem + out + (o.bar === 'vine' ? '<circle class="berry" cx="' + (end + 6) + '" cy="14" r="6"/>' : !i ? '<circle class="none" cx="8" cy="14" r="5"/>' : ''), '0 0 ' + WIDE + ' 28', 'grow');
  }
  function rows(ids, sc, segsOf, linesOf, animate) {
    const max = Math.max(1, ...ids.map(id => sc[id] || 0));
    return h('div', { class: 'tally' }, ids.map(id => h('div', { class: 'trow', 'data-id': id },
      h('div', { class: 'thead' }, h('span', { text: o.nameOf(id) + (id === o.me() ? ' (you)' : '') }), h('b', { text: String(sc[id] || 0) })), bar(segsOf(id), max, animate), h('div', { class: 'srcs' }, linesOf(id)))));
  }
  const sorted = (ids, sc) => ids.slice().sort((a, b) => (sc[b] || 0) - (sc[a] || 0));
  let shown = '';
  function round(G, ids) {                    // after each round: old points plain, new ones in colour
    const sc = G.scores || {}, key = G.gid + G.round, animate = shown !== key; shown = key;
    const of = {}; ids.forEach(id => { of[id] = sources(G, id); });
    return rows(sorted(ids, sc), sc, id => { const got = of[id]; return [{ k: 'old', n: (sc[id] || 0) - got.reduce((a, g) => a + g.n, 0) }].concat(got); },
      id => of[id].length ? of[id].map(g => src(g.k, g.n, g.text)) : h('span', { class: 'src nil', text: W.nothing }), animate);
  }
  function final(G, ids) {                    // the whole game, coloured by source
    const sc = G.scores || {}, st = G.stats || {}, key = G.gid + 'final', animate = shown !== key; shown = key;
    const parts = id => { const s = st[id] || {}, fool = (s.fooled || 0) * R.foolPoints, fav = (s.fans || 0) * (R.favPoints || 0); return [{ k: 'truth', n: (sc[id] || 0) - fool - fav }, { k: 'fool', n: fool }, { k: 'fav', n: fav }].filter(g => g.n > 0); };
    return rows(sorted(ids, sc), sc, parts, id => parts(id).map(g => src(g.k, g.n, W.from[g.k])), animate);
  }

  const PLACES = ['', '1st', '2nd', '3rd'], art = k => h('span', { class: 'art' }, svg('<g stroke="#241a12" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">' + window.ART[k] + '</g>', '0 0 200 200'));
  function ranking(stats, k) {                // ties share a place, zeros don't count
    const all = Object.keys(stats || {}).map(id => ({ id, n: stats[id][k] || 0 })).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
    return all.map(x => Object.assign(x, { place: 1 + all.filter(y => y.n > x.n).length })).filter(x => x.place <= 3);
  }
  function prize(G, p, big, open, toggle) {
    const all = ranking(G.stats, p.k), first = all.filter(x => x.place === 1), isOpen = open === p.k;
    if (!first.length) return big ? h('div', { class: 'prize big none' }, art(p.art), h('div', { class: 'who' }, h('div', { class: 'pname', text: p.name }), h('div', { class: 'muted', text: 'Nobody earned it this time.' }))) : null;
    return h('div', { class: 'prize' + (big ? ' big' : ''), 'data-prize': p.k },
      h('button', { class: 'phead', 'aria-expanded': String(isOpen), onclick: () => toggle(isOpen ? '' : p.k) }, art(p.art),
        h('span', { class: 'who' }, h('span', { class: 'pname', text: p.name }), h('span', { class: 'winner', text: o.list(first.map(x => x.id)) }), h('span', { class: 'muted', text: p.unit(first[0].n) + (first.length > 1 ? ' each' : '') })),
        svg('<path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/>', '0 0 24 24', 'chev')),
      isOpen ? h('div', { class: 'places' }, h('p', { class: 'muted', text: p.why }), h('ol', null, all.map(x => h('li', null, h('b', { text: PLACES[x.place] }), h('span', { text: o.nameOf(x.id) + (x.id === o.me() ? ' (you)' : '') }), h('span', { class: 'muted', text: p.unit(x.n) })))),
        all.length === first.length ? h('p', { class: 'muted', text: 'Nobody else got any.' }) : null) : null);
  }
  return { sources, src, round, final, ranking, prize };
};
