# Hoodwink

A bluffing party game for 2 to 8 players in the same room, each on their own phone. Everyone writes a fake answer to a strange-but-true fact, the house adds a few fakes of its own, and everyone votes for the one they think is real.

Runs on GitHub Pages with Firebase Realtime Database (the project shared with Sketchy and Down to the Letter). No Claude account needed.

## Rules in short

- Everyone votes for the answer they think is true and for their favourite (it can be the same one; not your own).
- Find the truth: 3 points. Each player who falls for your lie: 3 points. Each player who picks your lie as their favourite: 2 points.
- Write the exact truth (any accepted wording) and it merges with the truth: you get 3 points and only pick a favourite.
- At the reveal, anyone can call a player's lie "too close to the truth". If more than half of the players who didn't write it agree, its voters get the truth points and its writer gets nothing for fooling them (favourite points still count).
- With 5 or more players there are no house fakes (unless merged or missing lies leave fewer than 5 answers).
- Everything is shown in capitals. The truth is shown in one of 2-3 stored wordings, and the house fakes are picked by length, both aimed at a random length within the range the players wrote (one word either side), so neither stands out.
- Before a lie is locked in, words not in the dictionary are flagged so typos don't give anyone away. Names are fine; tap again to send.
- New games use questions never played before, then the ones played longest ago.

## Files

| File | What it is |
|---|---|
| `index.html`, `style.css` | Page and look |
| `js/rules.js` | Rules and scoring, no Firebase (testable in Node) |
| `js/app.js` | Rooms, syncing and screens |
| `js/facts.js` | The question bank. Generated: edit `tools/facts_old.py` / `tools/facts_new.py`, then run `python3 tools/build_facts.py` |
| `dictionary.txt` | Words for the spelling check. Built by `tools/build_dictionary.py` from SCOWL (see `tools/SCOWL-COPYRIGHT.txt`) plus every word in the question bank |
| `js/config.js` | Firebase web config, shared with Sketchy (not secret; access is controlled by the rules) |
| `firebase-rules.txt` | Security rules for this game's data |
| `claude-version/` | The original version played inside Claude, with an AI host. Kept for reference |
| `tests/play.py` | Plays a 3-phone game against a fake Firebase (needs playwright and Chrome) |

## Firebase

Data lives under `hoodwink/`. To set it up, open Realtime Database > Rules, paste the contents of `firebase-rules.txt` straight after `"rules": {` (next to the `letter` block), and publish.

- `hoodwink/rooms/CODE`: the players and the current game. Anyone signed in who knows the code can read it, answers included, so the game trusts players not to dig.
- `hoodwink/played`: when each question was last played, shared by all rooms.
- `hoodwink/answers` and `hoodwink/notes`: round logs (every lie as typed, how many it fooled) and playtest notes, without names. Publicly readable, and can't be edited.

## Time limits

The host sets them in the lobby (default 2 minutes to write, 1½ to vote, or no limit), and they stay on that phone for next time. The countdown is pinned to the top right on every phone. The game moves on when everyone has locked in or time runs out.

## Scores and prizes

`js/summary.js` draws the scoreboard (each point coloured by where it came from) and the prizes. Duperonomy, Stanza and Deliver and Hoodwinked each keep a copy of the same file, so copy any change across. The prizes and their names are in `js/app.js` (HONOURS and SHAMES), and the pictures in `js/art.js`.
