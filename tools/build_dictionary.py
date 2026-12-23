"""Builds dictionary.txt (lower-case words, space-separated) for the spelling check.
Needs the npm package wordlist-english (SCOWL, size 60) unpacked at /tmp/wl/package; see tools/SCOWL-COPYRIGHT.txt.
Every word in the fact bank is added too, so real answers are never flagged."""
import glob, json, pathlib, re, subprocess
root = pathlib.Path(__file__).resolve().parent.parent
words = set()
for f in glob.glob('/tmp/wl/package/*-words-*.json'):
    if int(f.rsplit('-', 1)[1][:-5]) <= 60:
        words |= {w.lower() for w in json.load(open(f))}
facts = json.loads(subprocess.run(['node', '-e', "require('./js/facts.js');process.stdout.write(JSON.stringify(globalThis.HOODWINK_FACTS))"],
                                  cwd=root, capture_output=True, text=True, check=True).stdout)
for f in facts:
    for t in [f['q'], f['note'], *f['a'], *f['ok'], *f['fakes']]:
        words |= set(re.findall(r"[a-z]+", t.lower().replace('’', "'").replace("'s ", ' ')))
words |= set('mr mrs ms dr st mt ok tv usa uk us eu nasa fbi cia nsa ufo dna mph kph km cm mm kg lb oz am pm ad bc ce bce id vs etc'.split())
words = sorted(w for w in words if re.fullmatch(r"[a-z']+", w))
(root / 'dictionary.txt').write_text(' '.join(words))
print(len(words), 'words')
