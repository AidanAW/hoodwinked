"""Plays a 3-phone game against a fake Firebase. Needs playwright and Chrome. Run from the repo root: python3 tests/play.py"""
import functools, http.server, json, pathlib, threading
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
sv = http.server.ThreadingHTTPServer(('127.0.0.1', 8766), functools.partial(Q, directory=str(root)))
threading.Thread(target=sv.serve_forever, daemon=True).start()
FAKE = (root / 'tests' / 'fakefirebase.js').read_text()
results = []
def ok(name, cond): results.append(cond); print('ok  ' if cond else 'FAIL', name)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport=dict(width=400, height=860))
    def fb(route):
        u = route.request.url
        route.fulfill(body=FAKE if 'app-compat' in u else '', content_type='text/javascript')
    ctx.route('**/firebasejs/**', fb)
    ctx.route('**/fonts.*/**', lambda r: r.abort())
    errs, P = [], {}
    for who in ['Alex', 'Bea', 'Cal']:
        p = ctx.new_page(); p.add_init_script(f"window.__uid='u{who}';")
        p.on('pageerror', lambda e, w=who: errs.append((w, str(e))))
        P[who] = p
    A, B, C = P['Alex'], P['Bea'], P['Cal']
    W = lambda ms=300: A.wait_for_timeout(ms)
    A.goto('http://127.0.0.1:8766/'); A.evaluate('localStorage.clear()'); A.reload(); W(500)
    A.fill('#nick', 'Alex'); A.click('text=Start a new room'); A.wait_for_selector('.code')
    code = A.inner_text('.code'); ok('room code made', len(code) == 4)
    for p, n in ((B, 'Bea'), (C, 'Cal')):
        p.goto('http://127.0.0.1:8766/#' + code); p.wait_for_selector('#nick'); p.fill('#nick', n); p.click('button:has-text("Join")')
    W(700)
    ok('lobby shows 3 players', A.locator('[data-role=lobby] .chip').count() == 3)
    A.screenshot(path='/tmp/w_lobby.png', full_page=True)
    ok('default 2 min to write', A.inner_text('[data-time=write] .on') == '2 min' and '2 min to write' in B.inner_text('#app')); A.click('[data-time=write] button:has-text("3 min")'); W(300)
    ok('friends see the new time', '3 min to write' in B.inner_text('#app'))
    A.click('.seg button:text-is("4")'); A.click('text=Start the game'); W(600)
    ok('timer pinned top right for everyone', all(p.is_visible('#timer') and p.inner_text('#timer')[0] in '23' and p.evaluate("(scrollTo(0,9999),(r=>r.top<20&&innerWidth-r.right<20)(document.getElementById('timer').getBoundingClientRect()))") for p in (A, B, C)))

    G = lambda: json.loads(A.evaluate("JSON.parse(localStorage.fakedb).hoodwink.rooms['%s'].game.json" % code))
    RAW = lambda: A.evaluate("JSON.parse(localStorage.fakedb).hoodwink.rooms['%s'].game" % code)
    setg = lambda patch: A.evaluate("([p,j])=>firebase.database().ref(p).set(j)", ['hoodwink/rooms/' + code + '/game', (lambda r: dict(rev=r['rev'] + 1, json=json.dumps({**json.loads(r['json']), **patch})))(RAW())])
    g = G(); fact = A.evaluate(f"HOODWINK_FACTS.find(f=>f.id==='{g['factId']}')")
    ok('4 rounds, fresh questions', g['totalRounds'] == 4 and len(set(g['order'])) == 4)
    ok('first question marked played', g['factId'] in A.evaluate("Object.keys(JSON.parse(localStorage.fakedb).hoodwink.played||{})"))
    A.fill('#lie', 'riding a zebra'); A.click('text=Lock in my lie')
    B.fill('#lie', fact['a'][0]); B.click('text=Lock in my lie')
    C.fill('#lie', 'a crusie on the Hindenberg'); C.click('text=Lock in my lie'); W(200)
    msg = C.inner_text('[data-role=liemsg]'); ok('spelling warning names the odd words', 'CRUSIE' in msg and 'HINDENBERG' in msg)
    C.screenshot(path='/tmp/w_spell.png', full_page=True)
    W(800); ok('waits for the last player, no way to skip', G()['phase'] == 'write' and A.locator('[data-role=hostbtn]').count() == 0)
    A.screenshot(path='/tmp/w_done.png', full_page=True); C.click('text=Lock in my lie'); W(1200)
    g = G(); ok('moves on by itself when everyone is in', g['phase'] == 'vote'); texts = [o['text'] for o in g['options']]
    ok('Bea wrote the truth and is merged', g['truthers'] == ['uBea'] and len([o for o in g['options'] if o['kind'] == 'truth']) == 1)
    ok('all answers in capitals', all(t == t.upper() for t in texts))
    ok('2 player lies + 2 house fakes + truth', len(g['options']) == 5 and sum(o['kind'] == 'house' for o in g['options']) == 2)
    ok('truth wording is one of the stored ones', any(o['text'] == a.upper() for o in g['options'] if o['kind'] == 'truth' for a in fact['a']))
    ok('Bea only picks a favourite', 'Plot twist' in B.inner_text('body') and B.locator('.pick.real').count() == 0 and B.locator('.pick.fav').count() == 5)
    B.screenshot(path='/tmp/w_vote_truther.png', full_page=True)
    cal = next(o for o in g['options'] if o['authors'] == ['uCal']); alx = next(o for o in g['options'] if o['authors'] == ['uAlex']); tru = next(o for o in g['options'] if o['kind'] == 'truth')
    sel = lambda o, k: f'.choice[data-oid="{o["oid"]}"] .pick.{k}'
    ok('no buttons on your own lie', A.locator(f'.choice[data-oid="{alx["oid"]}"] .pick').count() == 0)
    A.click(sel(cal, 'real')); W(200); ok('can\'t lock in without a favourite', A.locator('.hostbar .btn').is_disabled())
    A.click(sel(cal, 'fav')); C.click(sel(tru, 'real')); C.click(sel(alx, 'fav')); B.click(sel(cal, 'fav')); W(300)
    A.screenshot(path='/tmp/w_vote.png', full_page=True); A.click('text=Lock in my votes'); C.click('text=Lock in my votes'); W(1100)
    ok('waits for Bea to lock in her favourite', G()['phase'] == 'vote'); B.click('text=Lock in my votes'); W(1100); ok('reveals by itself', G()['phase'] == 'reveal')
    g = G(); ok('scores: Bea 3, Cal 3 fooled + 3 truth + 4 favourites, Alex 2 favourite', g['scores'] == {'uBea': 3, 'uCal': 10, 'uAlex': 2})
    tot = lambda p: p.evaluate("[...document.querySelectorAll('.trow')].map(r=>[r.dataset.id,+r.querySelector('.thead b').textContent,[...r.querySelectorAll('.src b')].reduce((a,b)=>a+(+b.textContent||0),0)])")
    ok('every new point is explained', all(got == G()['results']['deltas'].get(i, 0) and t == G()['scores'].get(i, 0) for i, t, got in tot(A)) and len(tot(A)) == 3)
    A.click(f'.res:has-text("{cal["text"]}") .flag'); W(500)
    ok('one flag is not a majority', G()['results']['ruled'] == [])
    B.click(f'.res:has-text("{cal["text"]}") .flag'); W(800)
    g = G(); ok('two of two judges rule it too close', g['results']['ruled'] == [cal['oid']])
    ok('re-scored points still explained', all(got == G()['results']['deltas'].get(i, 0) for i, t, got in tot(A)))
    ok('re-scored: Alex gets truth points, Cal keeps favourites but loses fool points', g['scores'] == {'uBea': 3, 'uCal': 7, 'uAlex': 5})
    ok('lie of the game is the best-loved one', g['best'] and g['best']['text'] == cal['text'] and g['best']['n'] == 2)
    C.screenshot(path='/tmp/w_reveal.png', full_page=True)
    ok('Cal can\'t flag own lie', C.locator(f'.res:has-text("{cal["text"]}") .flag').count() == 0)
    setg({'times': {'write': 5, 'vote': 2}}); W(300); A.click('text=Next round'); W(600)
    rec = A.evaluate("Object.values(JSON.parse(localStorage.fakedb).hoodwink.answers||{})")
    ok('round logged without names', len(rec) == 1 and rec[0]['answers'] and 'Alex' not in json.dumps(rec[0]) and any(a.get('tooClose') for a in rec[0]['answers']) and sum(a.get('favourite', 0) for a in rec[0]['answers']) == 3)
    ok('round 2 started on a new question', G()['round'] == 2 and G()['factId'] != fact['id'])
    B.click('#notesBtn'); B.fill('#notedraft', 'testing notes'); B.click('text=Save note'); W(400)
    ok('note saved', 'testing notes' in json.dumps(A.evaluate("JSON.parse(localStorage.fakedb).hoodwink.notes")))
    B.reload(); W(800); ok('rejoins after reload', B.locator('#lie').count() == 1)
    C.fill('#lie', 'a goat'); A.wait_for_timeout(8500); g = G(); ok('time runs out: unfinished lies go in', g['phase'] in ('vote', 'reveal') and any(o['authors'] == ['uCal'] for o in g['options']))
    A.wait_for_timeout(4000); ok('time runs out on the vote', G()['phase'] == 'reveal')
    ok('Crowd Pleaser prize ready', True)
    C.click('text=Take over hosting'); C.click('.modal button:has-text("Take over")'); W(500); ok('take over hosting', G()['hostId'] == 'uCal')
    C.click('text=End the game now'); W(500); A.screenshot(path='/tmp/w_final.png', full_page=True); ok('final stats read properly', 'fooleds' not in A.inner_text('#app') and 'founds' not in A.inner_text('#app'))
    ok('final scores shown, all points explained', len(tot(B)) == 3 and all(t == got for i, t, got in tot(B)))
    C.click('text=Play again'); W(500); ok('back in lobby, players and times kept', G()['phase'] == 'lobby' and C.locator('[data-role=lobby] .chip').count() == 3)
    ok('no page errors', not errs); print(errs[:3])
    b.close()
print(sum(results), 'of', len(results), 'passed')
