// A stand-in for the Firebase compat SDK, for tests. Pages in one browser share the database through localStorage.
(function () {
  const KEY = 'fakedb';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const parts = p => String(p).split('/').filter(Boolean);
  const getAt = (o, p) => parts(p).reduce((a, k) => (a == null ? undefined : a[k]), o);
  function setAt(o, p, v) {
    const ks = parts(p); if (!ks.length) return v ?? {};
    let a = o; for (const k of ks.slice(0, -1)) { if (typeof a[k] !== 'object' || a[k] == null) a[k] = {}; a = a[k]; }
    const last = ks[ks.length - 1];
    if (v == null) delete a[last]; else a[last] = JSON.parse(JSON.stringify(v));
    return o;
  }
  const subs = [];
  function notify() { for (const s of subs) { const j = JSON.stringify(s.read()); if (j !== s.last) { s.last = j; s.cb(snap(s.read())); } } }
  window.addEventListener('storage', e => { if (e.key === KEY) notify(); });
  const snap = v => ({ val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))), exists: () => v !== undefined && v !== null });
  const write = (p, v) => { localStorage.setItem(KEY, JSON.stringify(setAt(load(), p, v))); setTimeout(notify, 5); return Promise.resolve(); };
  function ref(path, q) {
    const r = {
      on(ev, cb) {
        const read = path === '.info/connected' ? () => true : () => { let v = getAt(load(), path); if (q && v) { const e = Object.entries(v).sort((a, b) => (a[1][q.child] || 0) - (b[1][q.child] || 0)).slice(-q.last); v = Object.fromEntries(e); } return v; };
        const s = { cb, read, last: JSON.stringify(read()), path }; subs.push(s); setTimeout(() => cb(snap(read())), 5); r._s = r._s || []; r._s.push(s); return cb;
      },
      off(ev, cb) { for (let i = subs.length - 1; i >= 0; i--) if (subs[i].path === path && (!cb || subs[i].cb === cb)) subs.splice(i, 1); },
      set: v => write(path, v),
      update: o => { const cur = getAt(load(), path) || {}; return write(path, Object.assign({}, cur, o)); },
      get: () => Promise.resolve(snap(getAt(load(), path))),
      onDisconnect: () => ({ set: () => Promise.resolve() }),
      orderByChild: child => ({ limitToLast: last => ref(path, { child, last }) }),
      child: c => ref(path + '/' + c),
    };
    return r;
  }
  window.firebase = {
    initializeApp() {},
    auth: () => ({ onAuthStateChanged(cb) { setTimeout(() => cb({ uid: window.__uid }), 10); }, signInAnonymously: () => Promise.resolve() }),
    database: () => ({ ref }),
  };
})();
